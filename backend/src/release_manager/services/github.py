"""GitHub, read-only: who a token reads as, and whether a pull request has merged.

The token is a secret. It is encrypted at rest with a key derived from SECRET_KEY, travels only in
the Authorization header, and never appears in an exception message, a repr or a log line.
"""

import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

from release_manager.services import secret_box

logger = logging.getLogger(__name__)

GITHUB_API = "https://api.github.com"
_TIMEOUT_SECONDS: float = 10
# Fixed: tokens saved under this purpose must keep opening.
_TOKEN_PURPOSE = "github-token"  # noqa: S105 (a key-derivation label, not a secret)

PullStatus = Literal["open", "merged", "closed", "unknown"]


@dataclass(frozen=True)
class PullResult:
    status: PullStatus
    merged_at: datetime | None


@dataclass(frozen=True)
class FoundPull:
    number: int
    url: str
    status: PullStatus
    merged_at: datetime | None


class GitHubUnauthorized(Exception):
    """GitHub refused the token (401): it is wrong, expired or revoked."""


class GitHubUnavailable(Exception):
    """No answer worth keeping: rate limited, a server error, a timeout or no connection."""


def encrypt_token(token: str, secret_key: str) -> str:
    return secret_box.seal(token, secret_key, purpose=_TOKEN_PURPOSE)


def decrypt_token(ciphertext: str, secret_key: str) -> str | None:
    """None when the token can't be read, as after SECRET_KEY changes."""
    return secret_box.open_sealed(ciphertext, secret_key, purpose=_TOKEN_PURPOSE)


def _rate_limited(exc: urllib.error.HTTPError) -> bool:
    if exc.code not in (403, 429):
        return False
    return exc.headers.get("x-ratelimit-remaining") == "0" or "retry-after" in exc.headers


class GitHubClient:
    def __init__(self, token: str, base_url: str = GITHUB_API) -> None:
        self._token = token
        self._base_url = base_url.rstrip("/")

    def __repr__(self) -> str:
        return f"GitHubClient(base_url={self._base_url!r})"

    def _get(self, path: str) -> Any:
        """The JSON body of a 2xx answer; HTTPError (closed) for any other status."""
        return self._get_with_link(path)[0]

    def _get_with_link(self, path: str) -> tuple[Any, str]:
        """Like _get, plus the Link header ('' when absent), which says whether more pages exist."""
        request = urllib.request.Request(  # noqa: S310 (fixed https API, or a test server)
            f"{self._base_url}{path}",
            headers={
                "Authorization": f"Bearer {self._token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "release-manager",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=_TIMEOUT_SECONDS) as response:  # noqa: S310
                body = json.loads(response.read() or b"null")
                return body, response.headers.get("Link") or ""
        except urllib.error.HTTPError as exc:
            # The error carries the open response; left to GC it holds the connection.
            with exc:
                if exc.code == 401:
                    raise GitHubUnauthorized("GitHub didn't accept the token.") from None
                if _rate_limited(exc) or exc.code >= 500:
                    raise GitHubUnavailable(f"GitHub answered {exc.code}.") from None
                # The body is gone once the error closes: keep GitHub's reason for the log.
                exc.msg = _refusal(exc)
                raise
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
            raise GitHubUnavailable(f"GitHub unreachable: {exc.__class__.__name__}") from None

    def login(self) -> str:
        try:
            body = self._get("/user")
        except urllib.error.HTTPError as exc:
            raise GitHubUnavailable(f"GitHub answered {exc.code}.") from None
        login = body.get("login") if isinstance(body, dict) else None
        if not isinstance(login, str):
            raise GitHubUnavailable("GitHub's answer had no login.")
        return login

    def pull_request(self, owner: str, repo: str, number: int) -> PullResult:
        try:
            body = self._get(f"/repos/{owner}/{repo}/pulls/{number}")
        except urllib.error.HTTPError as exc:
            if exc.code in (403, 404):
                # Not found, or the token can't see the repo: nothing a retry would change.
                logger.info(
                    "pull request can't be checked pr=%s/%s#%s: %s",
                    owner,
                    repo,
                    number,
                    exc.msg,
                )
                return PullResult("unknown", None)
            raise GitHubUnavailable(f"GitHub answered {exc.code}.") from None
        if not isinstance(body, dict):
            raise GitHubUnavailable("GitHub's answer was not a pull request.")
        if body.get("merged") is True:
            merged_at = body.get("merged_at")
            return PullResult(
                "merged", datetime.fromisoformat(merged_at) if isinstance(merged_at, str) else None
            )
        return PullResult("open" if body.get("state") == "open" else "closed", None)

    def pulls_for_branch(self, owner: str, repo: str, branch: str) -> list[FoundPull] | None:
        """PRs whose head is `owner:branch`, first page only. None: the repo can't be seen."""
        head = urllib.parse.quote(f"{owner}:{branch}", safe="")
        try:
            body, link = self._get_with_link(
                f"/repos/{owner}/{repo}/pulls?head={head}&state=all&per_page=100"
            )
        except urllib.error.HTTPError as exc:
            if exc.code in (403, 404):
                logger.info(
                    "pull requests can't be listed repo=%s/%s branch=%s: %s",
                    owner,
                    repo,
                    branch,
                    exc.msg,
                )
                return None
            raise GitHubUnavailable(f"GitHub answered {exc.code}.") from None
        if not isinstance(body, list):
            raise GitHubUnavailable("GitHub's answer was not a list of pull requests.")
        if 'rel="next"' in link:
            logger.info(
                "more than one page of pull requests, using the first repo=%s/%s branch=%s",
                owner,
                repo,
                branch,
            )
        return [_found_pull(owner, repo, item) for item in body if isinstance(item, dict)]


def _found_pull(owner: str, repo: str, item: dict[str, Any]) -> FoundPull:
    merged_at = item.get("merged_at")
    merged = datetime.fromisoformat(merged_at) if isinstance(merged_at, str) else None
    status: PullStatus = "merged" if merged else "open" if item.get("state") == "open" else "closed"
    number = item.get("number")
    if not isinstance(number, int):
        raise GitHubUnavailable("GitHub's answer had a pull request without a number.")
    return FoundPull(number, f"https://github.com/{owner}/{repo}/pull/{number}", status, merged)


def _refusal(exc: urllib.error.HTTPError) -> str:
    """GitHub's reason for a 403/404, for the log: its message and any permission it wants."""
    message = ""
    try:
        body = json.loads(exc.read(2048) or b"{}")
        if isinstance(body, dict) and isinstance(body.get("message"), str):
            # GitHub's own words, but still outside text: one short line in the log.
            message = " ".join(body["message"].split())[:200]
    except (OSError, ValueError):
        pass
    reason = f"GitHub answered {exc.code}" + (f" ({message})" if message else "")
    wanted = exc.headers.get("x-accepted-github-permissions") if exc.headers else None
    return f"{reason}; the token needs {wanted}" if wanted else reason


def client_for(token: str) -> GitHubClient:
    """The one place a client is built, so tests can stand in for GitHub."""
    return GitHubClient(token)
