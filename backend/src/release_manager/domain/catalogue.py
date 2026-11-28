"""The one definition of component and destination text rules (shared by API and services)."""

import re
from enum import StrEnum

NAME_MIN = 1
NAME_MAX = 100
DESCRIPTION_MAX = 500
CODE_PATTERN = r"^[A-Z0-9_-]{1,16}$"

NAME_MESSAGE = f"Use {NAME_MIN}–{NAME_MAX} characters."
DESCRIPTION_MESSAGE = f"Use at most {DESCRIPTION_MAX} characters."
CODE_MESSAGE = "Use 1–16 letters, numbers, dashes or underscores."


class DeploymentMethod(StrEnum):
    AZURE_DEVOPS_PIPELINE = "azure_devops_pipeline"
    BAMBOO = "bamboo"


DEPLOYMENT_METHOD_LABELS = {
    DeploymentMethod.AZURE_DEVOPS_PIPELINE: "Azure DevOps Pipeline",
    DeploymentMethod.BAMBOO: "Bamboo",
}

_CODE_RE = re.compile(CODE_PATTERN)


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


def normalize_code(raw: str) -> str:
    stripped = raw.strip()
    # Check before upper-casing: "ß" upper-cases to "SS" and "ı" to "I", which would slip through.
    if not stripped.isascii():
        raise InvalidCatalogueText(CODE_MESSAGE)
    code = stripped.upper()
    if not _CODE_RE.fullmatch(code):
        raise InvalidCatalogueText(CODE_MESSAGE)
    return code
