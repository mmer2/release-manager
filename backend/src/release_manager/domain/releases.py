"""The one definition of release text rules and status transitions (API and services share it)."""

import re
from enum import StrEnum
from typing import Protocol
from urllib.parse import urlsplit

from release_manager.domain.roles import Role

VERSION_MAX = 32
VERSION_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9._-]*$"
BRANCH_MAX = 200
SUMMARY_MAX = 20_000
REASON_MAX = 500
LINK_LABEL_MAX = 100
LINK_URL_MAX = 2_000
MAX_LINKS = 20

VERSION_MESSAGE = f"Use 1–{VERSION_MAX} letters, numbers, dots, dashes or underscores."
BRANCH_MESSAGE = f"Use up to {BRANCH_MAX} characters with no spaces."
SUMMARY_MESSAGE = "Use at most 20,000 characters."
REASON_MESSAGE = f"Give a reason (up to {REASON_MAX} characters)."
LINK_LABEL_MESSAGE = f"Use 1–{LINK_LABEL_MAX} characters."
LINK_URL_MESSAGE = "Enter a link starting with http:// or https://."
TOO_MANY_LINKS_MESSAGE = f"A release can have at most {MAX_LINKS} links."
CHOOSE_ACTIVE_COMPONENT_MESSAGE = "Choose an active component."
DUPLICATE_COMPONENT_MESSAGE = "Each component can be added once."
OWNER_MESSAGE = "Choose an active Admin or Release Admin."

# Roles that may own a release; the owner-candidates query filters on the same set.
OWNER_ROLES = frozenset({Role.ADMIN, Role.RELEASE_ADMIN})

_VERSION_RE = re.compile(VERSION_PATTERN)
_WHITESPACE_RE = re.compile(r"\s")
_URL_SCHEMES = frozenset({"http", "https"})


class ReleaseStatus(StrEnum):
    PLANNING = "planning"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


# Releases in these states reject every write except reopen.
READ_ONLY = frozenset({ReleaseStatus.COMPLETED, ReleaseStatus.CANCELLED})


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
    if len(branch) > BRANCH_MAX or _WHITESPACE_RE.search(branch):
        raise InvalidReleaseText(BRANCH_MESSAGE, field="git_branch")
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


def normalize_link_label(raw: str) -> str:
    label = raw.strip()
    if not 1 <= len(label) <= LINK_LABEL_MAX:
        raise InvalidReleaseText(LINK_LABEL_MESSAGE, field="label")
    return label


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
