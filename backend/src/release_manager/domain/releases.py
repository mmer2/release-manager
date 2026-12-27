"""The one definition of release text rules and status transitions (API and services share it)."""

import re
from dataclasses import dataclass
from enum import StrEnum
from typing import Protocol
from urllib.parse import urlsplit

from release_manager.domain.roles import Role

VERSION_MAX = 32
BRANCH_MAX = 255
VERSION_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9._-]*$"
SUMMARY_MAX = 20_000
REASON_MAX = 500
LINK_URL_MAX = 2_000
MAX_PULL_REQUESTS = 20
# Postgres integer: the number column can't hold more.
PULL_REQUEST_NUMBER_MAX = 2_147_483_647

VERSION_MESSAGE = f"Use 1–{VERSION_MAX} letters, numbers, dots, dashes or underscores."
BRANCH_MESSAGE = "Enter a Git branch name, like 2701."
SUMMARY_MESSAGE = "Use at most 20,000 characters."
REASON_MESSAGE = f"Give a reason (up to {REASON_MAX} characters)."
LINK_URL_MESSAGE = "Enter a link starting with http:// or https://."
PULL_REQUEST_URL_MESSAGE = (
    "Enter a GitHub pull request link: github.com/<org>/<repo>/pull/<number>."
)
PULL_REQUEST_DUPLICATE_MESSAGE = "This PR is already on the release."
PULL_REQUEST_DETECTED_MESSAGE = (
    "This PR was found on GitHub and can't be edited. Remove it instead."
)
TOO_MANY_PULL_REQUESTS_MESSAGE = f"A release can have at most {MAX_PULL_REQUESTS} PRs."
CHOOSE_ACTIVE_COMPONENT_MESSAGE = "Choose an active component."
DUPLICATE_COMPONENT_MESSAGE = "Each component can be added once."
OWNER_MESSAGE = "Choose an active Admin or Release Admin."

# Roles that may own a release; the owner-candidates query filters on the same set.
OWNER_ROLES = frozenset({Role.ADMIN, Role.RELEASE_ADMIN})

_VERSION_RE = re.compile(VERSION_PATTERN)
_WHITESPACE_RE = re.compile(r"\s")
# The characters git check-ref-format forbids anywhere in a ref name, plus whitespace and controls.
_BRANCH_RE = re.compile(r"[^\s\x00-\x1f\x7f~^:?*\[\\]+")
_URL_SCHEMES = frozenset({"http", "https"})


class ReleaseStatus(StrEnum):
    PLANNING = "planning"
    READY = "ready"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


# Releases in these states reject every write except reopen.
READ_ONLY = frozenset({ReleaseStatus.COMPLETED, ReleaseStatus.CANCELLED})


# The plan (details, PRs, destinations, components and runbook) is settled in these states.
_LOCKED_WORDS = {ReleaseStatus.READY: "ready", ReleaseStatus.IN_PROGRESS: "in progress"}


def plan_locked_message(status: ReleaseStatus) -> str:
    return f"This release is {_LOCKED_WORDS[status]}. Move it back to planning to change it."


def can_mark_ready(status: ReleaseStatus) -> bool:
    return status == ReleaseStatus.PLANNING


def can_return_to_planning(status: ReleaseStatus) -> bool:
    """Only before the first step is recorded: after that the release is in progress."""
    return status == ReleaseStatus.READY


def can_cancel(status: ReleaseStatus) -> bool:
    return status not in READ_ONLY


def can_reopen(status: ReleaseStatus) -> bool:
    return status in READ_ONLY


class OwnerLike(Protocol):
    @property
    def is_active(self) -> bool: ...

    @property
    def role(self) -> Role: ...


def is_eligible_owner(user: OwnerLike) -> bool:
    """Checked when an owner is chosen; an owner who later loses eligibility stays on."""
    return user.is_active and user.role in OWNER_ROLES


class InvalidReleaseText(ValueError):
    """A release or link field that breaks the rules; the message is user-facing."""

    def __init__(self, message: str, *, field: str) -> None:
        super().__init__(message)
        self.field = field


def normalize_version(raw: str) -> str:
    version = raw.strip()
    if len(version) > VERSION_MAX or not _VERSION_RE.fullmatch(version):
        raise InvalidReleaseText(VERSION_MESSAGE, field="version")
    return version


def normalize_branch(raw: str) -> str:
    branch = raw.strip()
    if (
        not 1 <= len(branch) <= BRANCH_MAX
        or not _BRANCH_RE.fullmatch(branch)
        or ".." in branch
        or branch.startswith(("-", "/"))
        or branch.endswith(("/", ".lock"))
    ):
        raise InvalidReleaseText(BRANCH_MESSAGE, field="branch")
    return branch


def check_summary(raw: str) -> str:
    # Not trimmed: leading indentation is meaningful in Markdown.
    if len(raw) > SUMMARY_MAX:
        raise InvalidReleaseText(SUMMARY_MESSAGE, field="summary_md")
    return raw


def normalize_reason(raw: str) -> str:
    reason = raw.strip()
    if not 1 <= len(reason) <= REASON_MAX:
        raise InvalidReleaseText(REASON_MESSAGE, field="reason")
    return reason


def normalize_link_url(raw: str) -> str:
    url = raw.strip()
    if not 1 <= len(url) <= LINK_URL_MAX or _WHITESPACE_RE.search(url):
        raise InvalidReleaseText(LINK_URL_MESSAGE, field="url")
    try:
        parts = urlsplit(url)
        # hostname parsing validates the netloc (a malformed IPv6 literal raises ValueError).
        host = parts.hostname
    except ValueError:
        raise InvalidReleaseText(LINK_URL_MESSAGE, field="url") from None
    if parts.scheme not in _URL_SCHEMES or not host:
        raise InvalidReleaseText(LINK_URL_MESSAGE, field="url")
    return url


# GitHub's own characters for owners and repos. Anything after the number (/files, /commits,
# ?w=1, #issuecomment-9) is a view of the same PR and is dropped.
_PULL_REQUEST_RE = re.compile(
    r"https?://(?:www\.)?github\.com/"
    r"(?P<owner>[A-Za-z0-9._-]{1,100})/(?P<repo>[A-Za-z0-9._-]{1,100})"
    r"/pull/(?P<number>[1-9][0-9]*)(?:[/?#].*)?",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class PullRequestRef:
    owner: str
    repo: str
    number: int

    @property
    def url(self) -> str:
        return f"https://github.com/{self.owner}/{self.repo}/pull/{self.number}"

    @property
    def ref(self) -> str:
        return f"{self.owner}/{self.repo}#{self.number}"

    @property
    def key(self) -> str:
        """GitHub treats owner and repo case-insensitively, so duplicates are found on this."""
        return self.ref.lower()


def parse_pull_request_url(raw: str) -> PullRequestRef:
    url = raw.strip()
    invalid = InvalidReleaseText(PULL_REQUEST_URL_MESSAGE, field="url")
    if len(url) > LINK_URL_MAX or _WHITESPACE_RE.search(url):
        raise invalid
    match = _PULL_REQUEST_RE.fullmatch(url)
    if match is None or match["repo"] in {".", ".."} or match["owner"] in {".", ".."}:
        raise invalid
    number = int(match["number"])
    if number > PULL_REQUEST_NUMBER_MAX:
        raise invalid
    return PullRequestRef(owner=match["owner"], repo=match["repo"], number=number)
