"""The one definition of runbook template step text rules (shared by API and services)."""

import re
from enum import StrEnum

TITLE_MIN = 1
TITLE_MAX = 200
MARKDOWN_MAX = 20_000
ALLOWED_PLACEHOLDERS = frozenset({"release.version"})

TITLE_MESSAGE = f"Use {TITLE_MIN}–{TITLE_MAX} characters."
MARKDOWN_MESSAGE = "Use at most 20,000 characters."
DESTINATION_PLACEHOLDER_MESSAGE = (
    "{{destination.code}} can't be used here: global template steps run once per release."
)
_DESTINATION_PLACEHOLDER = "destination.code"


class TemplatePhase(StrEnum):
    PRE_DEPLOYMENT = "pre_deployment"
    POST_DEPLOYMENT = "post_deployment"


# Anything between double braces is a placeholder attempt; matching loosely lets typos
# such as "{{ release.version }}" be reported instead of silently shipping unsubstituted.
_PLACEHOLDER_RE = re.compile(r"\{\{([^{}]*)\}\}")


class InvalidTemplateText(ValueError):
    """A title, Markdown body or placeholder that breaks the rules; the message is user-facing."""

    def __init__(self, message: str, *, field: str) -> None:
        super().__init__(message)
        self.field = field


def normalize_title(raw: str) -> str:
    title = raw.strip()
    if not TITLE_MIN <= len(title) <= TITLE_MAX:
        raise InvalidTemplateText(TITLE_MESSAGE, field="title")
    return title


def check_markdown(raw: str, *, field: str) -> str:
    # Not trimmed: leading indentation is meaningful in Markdown.
    if len(raw) > MARKDOWN_MAX:
        raise InvalidTemplateText(MARKDOWN_MESSAGE, field=field)
    return raw


def check_placeholders(text: str, *, field: str) -> None:
    for match in _PLACEHOLDER_RE.finditer(text):
        name = match.group(1)
        if name in ALLOWED_PLACEHOLDERS:
            continue
        if name == _DESTINATION_PLACEHOLDER:
            raise InvalidTemplateText(DESTINATION_PLACEHOLDER_MESSAGE, field=field)
        raise InvalidTemplateText(
            f"Unknown placeholder {{{{{name}}}}}. Use {{{{release.version}}}}.", field=field
        )
