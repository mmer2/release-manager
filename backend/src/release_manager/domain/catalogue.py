"""The one definition of component and destination text rules (shared by API and services)."""

import re
from enum import StrEnum

NAME_MIN = 1
NAME_MAX = 100
DESCRIPTION_MAX = 500
TEAM_MAX = 60
CODE_PATTERN = r"^[A-Z0-9_-]{1,16}$"
# owner (100) + "/" + repo (100): GitHub's own limits on each part.
GITHUB_REPO_MAX = 201
DEPLOYMENT_ORDER_MIN = 1
DEPLOYMENT_ORDER_MAX = 999

NAME_MESSAGE = f"Use {NAME_MIN}–{NAME_MAX} characters."
DESCRIPTION_MESSAGE = f"Use at most {DESCRIPTION_MAX} characters."
TEAM_MESSAGE = f"Use at most {TEAM_MAX} characters."
CODE_MESSAGE = "Use 1–16 letters, numbers, dashes or underscores."
GITHUB_REPO_MESSAGE = "Enter a GitHub repository, like example-org/example-repo."
DEPLOYMENT_ORDER_MESSAGE = (
    f"Enter a whole number from {DEPLOYMENT_ORDER_MIN} to {DEPLOYMENT_ORDER_MAX}, "
    "or leave it empty."
)


class DeploymentMethod(StrEnum):
    AZURE_DEVOPS_PIPELINE = "azure_devops_pipeline"
    BAMBOO = "bamboo"


_CODE_RE = re.compile(CODE_PATTERN)
_GITHUB_REPO_RE = re.compile(r"(?P<owner>[A-Za-z0-9._-]{1,100})/(?P<repo>[A-Za-z0-9._-]{1,100})")
_GITHUB_URL_PREFIX_RE = re.compile(r"https?://(?:www\.)?github\.com/", re.IGNORECASE)


class InvalidCatalogueText(ValueError):
    """A name, description or code that breaks the rules; the message is user-facing."""


def normalize_name(raw: str) -> str:
    name = raw.strip()
    if not NAME_MIN <= len(name) <= NAME_MAX:
        raise InvalidCatalogueText(NAME_MESSAGE)
    return name


def normalize_description(raw: str) -> str:
    description = raw.strip()
    if len(description) > DESCRIPTION_MAX:
        raise InvalidCatalogueText(DESCRIPTION_MESSAGE)
    return description


def normalize_team(raw: str) -> str:
    """Collapse whitespace runs too, so "Payments  Core" and "Payments Core" are one team."""
    team = " ".join(raw.split())
    if len(team) > TEAM_MAX:
        raise InvalidCatalogueText(TEAM_MESSAGE)
    return team


def normalize_code(raw: str) -> str:
    stripped = raw.strip()
    # Check before upper-casing: "ß" upper-cases to "SS" and "ı" to "I", which would slip through.
    if not stripped.isascii():
        raise InvalidCatalogueText(CODE_MESSAGE)
    code = stripped.upper()
    if not _CODE_RE.fullmatch(code):
        raise InvalidCatalogueText(CODE_MESSAGE)
    return code


def normalize_github_repo(raw: str) -> str:
    """Accept owner/repo or a github.com URL to it; store owner/repo. Blank means none."""
    value = raw.strip()
    if not value:
        return ""
    url = _GITHUB_URL_PREFIX_RE.match(value)
    if url:
        value = value[url.end() :].removesuffix("/").removesuffix(".git")
    match = _GITHUB_REPO_RE.fullmatch(value)
    # "." and ".." are path segments, not names GitHub allows.
    if not match or {match["owner"], match["repo"]} & {".", ".."}:
        raise InvalidCatalogueText(GITHUB_REPO_MESSAGE)
    return value


def repo_key(repo: str) -> str:
    """GitHub names are case-insensitive, so compare and de-duplicate on this."""
    return repo.lower()
