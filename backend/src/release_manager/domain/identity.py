"""The one definition of username, display-name and email rules (API schemas and CLI share it)."""

import re

USERNAME_MIN = 3
USERNAME_MAX = 64
USERNAME_PATTERN = r"^[a-z0-9._-]+$"
DISPLAY_NAME_MIN = 1
DISPLAY_NAME_MAX = 100
# RFC 5321 caps a forward path at 254 characters.
EMAIL_MAX = 254

USERNAME_MESSAGE = (
    f"Use {USERNAME_MIN}–{USERNAME_MAX} lower-case letters, numbers, dots, dashes or underscores."
)
DISPLAY_NAME_MESSAGE = f"Use {DISPLAY_NAME_MIN}–{DISPLAY_NAME_MAX} characters."
EMAIL_MESSAGE = "Enter an email address like name@example.com."

_USERNAME_RE = re.compile(USERNAME_PATTERN)
# Deliberately loose: one @, no spaces, a dot in the domain. Deliverability isn't checked.
_EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


class InvalidIdentity(ValueError):
    """A username or display name that breaks the rules; the message is user-facing."""


def normalize_username(raw: str) -> str:
    username = raw.lower()
    if not USERNAME_MIN <= len(username) <= USERNAME_MAX or not _USERNAME_RE.fullmatch(username):
        raise InvalidIdentity(USERNAME_MESSAGE)
    return username


def normalize_display_name(raw: str) -> str:
    name = raw.strip()
    if not DISPLAY_NAME_MIN <= len(name) <= DISPLAY_NAME_MAX:
        raise InvalidIdentity(DISPLAY_NAME_MESSAGE)
    return name


def normalize_email(raw: str) -> str:
    # Stored lower-case so uniqueness is case-insensitive. Strictly the local part may be
    # case-sensitive, but no real mail system treats it so and near-duplicates would confuse.
    email = raw.strip().lower()
    if len(email) > EMAIL_MAX or not _EMAIL_RE.fullmatch(email):
        raise InvalidIdentity(EMAIL_MESSAGE)
    return email
