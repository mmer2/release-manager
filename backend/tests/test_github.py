import json
import logging
import socket
import threading
from collections.abc import Iterator
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pytest

from release_manager.services import github
from release_manager.services.github import (
    FoundPull,
    GitHubClient,
    GitHubUnauthorized,
    GitHubUnavailable,
    PullResult,
    decrypt_token,
    encrypt_token,
)

TOKEN = "github_pat_example"  # noqa: S105 (placeholder)
SECRET_A = "a" * 40
SECRET_B = "b" * 40


class _GitHub:
    """Canned answers by path: (status, headers, json body)."""

    def __init__(self) -> None:
        self.routes: dict[str, tuple[int, dict[str, str], Any]] = {}
        self.requests: list[dict[str, Any]] = []


@pytest.fixture
def fake_github() -> Iterator[tuple[str, _GitHub]]:
    state = _GitHub()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 (http.server API)
            state.requests.append({"path": self.path, "headers": dict(self.headers)})
            status, headers, body = state.routes.get(self.path, (404, {}, {"message": "Not Found"}))
            payload = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            for name, value in headers.items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args: Any) -> None:
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}", state
    finally:
        server.shutdown()
        server.server_close()


def test_token_round_trips() -> None:
    ciphertext = encrypt_token(TOKEN, SECRET_A)
    assert TOKEN not in ciphertext
    assert decrypt_token(ciphertext, SECRET_A) == TOKEN


def test_token_from_another_secret_reads_as_none() -> None:
    assert decrypt_token(encrypt_token(TOKEN, SECRET_A), SECRET_B) is None
    assert decrypt_token("not a fernet token", SECRET_A) is None


def test_login_sends_expected_headers(fake_github: tuple[str, _GitHub]) -> None:
    url, state = fake_github
    state.routes["/user"] = (200, {}, {"login": "sam-okafor"})
    assert GitHubClient(TOKEN, base_url=url).login() == "sam-okafor"
    (request,) = state.requests
    # Header names are case-insensitive, and urllib capitalises them its own way.
    headers = {name.lower(): value for name, value in request["headers"].items()}
    assert headers["authorization"] == f"Bearer {TOKEN}"
    assert headers["accept"] == "application/vnd.github+json"
    assert headers["x-github-api-version"] == "2022-11-28"
    assert headers["user-agent"] == "release-manager"


PULL = "/repos/example-org/core/pulls/7"


@pytest.mark.parametrize(
    ("status", "headers", "body", "expected"),
    [
        (
            200,
            {},
            {"merged": True, "merged_at": "2026-12-18T01:02:03Z", "state": "closed"},
            PullResult("merged", datetime(2026, 12, 18, 1, 2, 3, tzinfo=UTC)),
        ),
        (200, {}, {"merged": False, "state": "open"}, PullResult("open", None)),
        (200, {}, {"merged": False, "state": "closed"}, PullResult("closed", None)),
        (404, {}, {"message": "Not Found"}, PullResult("unknown", None)),
        (
            403,
            {"x-ratelimit-remaining": "1"},
            {"message": "Resource not accessible"},
            PullResult("unknown", None),
        ),
    ],
)
def test_pull_request_maps_status(
    fake_github: tuple[str, _GitHub],
    status: int,
    headers: dict[str, str],
    body: Any,
    expected: PullResult,
) -> None:
    url, state = fake_github
    state.routes[PULL] = (status, headers, body)
    assert GitHubClient(TOKEN, base_url=url).pull_request("example-org", "core", 7) == expected


@pytest.mark.parametrize(
    ("status", "headers", "message", "logged"),
    [
        (404, {}, "Not Found", "GitHub answered 404 (Not Found)"),
        (
            403,
            {"x-accepted-github-permissions": "pull_requests=read"},
            "Resource not accessible by personal access token",
            "GitHub answered 403 (Resource not accessible by personal access token); "
            "the token needs pull_requests=read",
        ),
    ],
)
def test_unknown_pull_request_says_why(
    fake_github: tuple[str, _GitHub],
    caplog: pytest.LogCaptureFixture,
    status: int,
    headers: dict[str, str],
    message: str,
    logged: str,
) -> None:
    """Can't check is explained in the log: missing PR or what the token lacks, never the token."""
    url, state = fake_github
    state.routes[PULL] = (status, headers, {"message": message})
    caplog.set_level(logging.INFO)
    assert GitHubClient(TOKEN, base_url=url).pull_request("example-org", "core", 7) == PullResult(
        "unknown", None
    )
    lines = [r.getMessage() for r in caplog.records if r.name == "release_manager.services.github"]
    assert lines == [f"pull request can't be checked pr=example-org/core#7: {logged}"]
    assert TOKEN not in caplog.text


@pytest.mark.parametrize(
    ("status", "headers"),
    [
        (403, {"x-ratelimit-remaining": "0"}),
        (429, {"retry-after": "60"}),
        (500, {}),
        (503, {}),
    ],
)
def test_pull_request_transient_raises(
    fake_github: tuple[str, _GitHub], status: int, headers: dict[str, str]
) -> None:
    url, state = fake_github
    state.routes[PULL] = (status, headers, {"message": "slow down"})
    with pytest.raises(GitHubUnavailable) as caught:
        GitHubClient(TOKEN, base_url=url).pull_request("example-org", "core", 7)
    assert TOKEN not in str(caught.value)


def test_pull_request_timeout_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    # A listener that accepts but never answers.
    silent = socket.socket()
    silent.bind(("127.0.0.1", 0))
    silent.listen()
    monkeypatch.setattr(github, "_TIMEOUT_SECONDS", 0.2)
    try:
        url = f"http://127.0.0.1:{silent.getsockname()[1]}"
        with pytest.raises(GitHubUnavailable):
            GitHubClient(TOKEN, base_url=url).pull_request("example-org", "core", 7)
    finally:
        silent.close()


def test_unreachable_raises() -> None:
    free = socket.socket()
    free.bind(("127.0.0.1", 0))
    port = free.getsockname()[1]
    free.close()
    with pytest.raises(GitHubUnavailable):
        GitHubClient(TOKEN, base_url=f"http://127.0.0.1:{port}").login()


def test_unauthorized_raises(fake_github: tuple[str, _GitHub]) -> None:
    url, state = fake_github
    state.routes["/user"] = (401, {}, {"message": "Bad credentials"})
    state.routes[PULL] = (401, {}, {"message": "Bad credentials"})
    client = GitHubClient(TOKEN, base_url=url)
    with pytest.raises(GitHubUnauthorized) as on_login:
        client.login()
    with pytest.raises(GitHubUnauthorized) as on_pull:
        client.pull_request("example-org", "core", 7)
    for exc in (on_login.value, on_pull.value):
        assert TOKEN not in str(exc)
    assert TOKEN not in repr(client)


BRANCH_PULLS = (
    "/repos/example-org/example-repo/pulls?head=example-org%3Arelease%2F2701&state=all&per_page=100"
)


def _pull(number: int, state: str, merged_at: str | None) -> dict[str, Any]:
    return {
        "number": number,
        "state": state,
        "merged_at": merged_at,
        "html_url": f"https://example.invalid/not-canonical/{number}",
    }


def test_pulls_for_branch_maps_status(fake_github: tuple[str, _GitHub]) -> None:
    url, state = fake_github
    state.routes[BRANCH_PULLS] = (
        200,
        {},
        [
            _pull(1, "closed", "2026-12-18T01:02:03Z"),
            _pull(2, "open", None),
            _pull(3, "closed", None),
        ],
    )
    found = GitHubClient(TOKEN, base_url=url).pulls_for_branch(
        "example-org", "example-repo", "release/2701"
    )
    base = "https://github.com/example-org/example-repo/pull"
    assert found == [
        FoundPull(1, f"{base}/1", "merged", datetime(2026, 12, 18, 1, 2, 3, tzinfo=UTC)),
        FoundPull(2, f"{base}/2", "open", None),
        FoundPull(3, f"{base}/3", "closed", None),
    ]
    assert [r["path"] for r in state.requests] == [BRANCH_PULLS]


def test_pulls_for_branch_empty(fake_github: tuple[str, _GitHub]) -> None:
    url, state = fake_github
    state.routes[BRANCH_PULLS] = (200, {}, [])
    client = GitHubClient(TOKEN, base_url=url)
    assert client.pulls_for_branch("example-org", "example-repo", "release/2701") == []


def test_pulls_for_branch_more_pages_uses_the_first(
    fake_github: tuple[str, _GitHub], caplog: pytest.LogCaptureFixture
) -> None:
    url, state = fake_github
    link = '<https://api.github.com/repositories/1/pulls?page=2>; rel="next"'
    state.routes[BRANCH_PULLS] = (200, {"Link": link}, [_pull(2, "open", None)])
    caplog.set_level(logging.INFO)
    found = GitHubClient(TOKEN, base_url=url).pulls_for_branch(
        "example-org", "example-repo", "release/2701"
    )
    assert found is not None
    assert [p.number for p in found] == [2]
    assert "more than one page" in caplog.text
    assert TOKEN not in caplog.text


@pytest.mark.parametrize(
    ("status", "headers"),
    [(404, {}), (403, {"x-ratelimit-remaining": "1"})],
)
def test_pulls_for_branch_unseen(
    fake_github: tuple[str, _GitHub], status: int, headers: dict[str, str]
) -> None:
    url, state = fake_github
    state.routes[BRANCH_PULLS] = (status, headers, {"message": "Not Found"})
    client = GitHubClient(TOKEN, base_url=url)
    assert client.pulls_for_branch("example-org", "example-repo", "release/2701") is None


@pytest.mark.parametrize(
    ("status", "headers"),
    [
        (403, {"x-ratelimit-remaining": "0"}),
        (429, {"retry-after": "60"}),
        (500, {}),
    ],
)
def test_pulls_for_branch_transient(
    fake_github: tuple[str, _GitHub], status: int, headers: dict[str, str]
) -> None:
    url, state = fake_github
    state.routes[BRANCH_PULLS] = (status, headers, {"message": "slow down"})
    with pytest.raises(GitHubUnavailable) as caught:
        GitHubClient(TOKEN, base_url=url).pulls_for_branch(
            "example-org", "example-repo", "release/2701"
        )
    assert TOKEN not in str(caught.value)


def test_pulls_for_branch_unauthorized(fake_github: tuple[str, _GitHub]) -> None:
    url, state = fake_github
    state.routes[BRANCH_PULLS] = (401, {}, {"message": "Bad credentials"})
    with pytest.raises(GitHubUnauthorized) as caught:
        GitHubClient(TOKEN, base_url=url).pulls_for_branch(
            "example-org", "example-repo", "release/2701"
        )
    assert TOKEN not in str(caught.value)


def test_client_for_builds_a_client() -> None:
    client = github.client_for(TOKEN)
    assert isinstance(client, GitHubClient)
    assert TOKEN not in repr(client)
