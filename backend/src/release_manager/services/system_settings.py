"""The app URL and email settings, saved on the System Settings page.

The page's row is the only source: nothing is read from the environment. Every email and
every emailed link goes through effective(), which opens the saved secrets.
"""

import logging
import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass, field
from email.utils import parseaddr
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.domain.app_url import normalise_app_url
from release_manager.domain.identity import InvalidIdentity, normalize_email
from release_manager.errors import Conflict, ValidationFailed
from release_manager.models.system_settings import SystemSettings
from release_manager.models.user import User
from release_manager.services import audit
from release_manager.services.secret_box import open_sealed, seal
from release_manager.services.ses import SES_REGIONS

__all__ = [
    "EffectiveSettings",
    "effective",
    "load",
    "mask_key_id",
    "normalise_app_url",
    "update_app_url",
    "update_email",
    "update_release_emails",
]

logger = logging.getLogger(__name__)

Provider = Literal["off", "resend", "ses"]

RESEND_KEY_PURPOSE = "resend-api-key"
SES_SECRET_PURPOSE = "ses-secret-access-key"  # noqa: S105 (a key-derivation label)
DEV_LINK_BASE = "http://localhost:5173"


@dataclass(frozen=True)
class EffectiveSettings:
    app_url: str | None
    provider: Provider
    email_from: str | None
    resend_api_key_set: bool
    resend_api_key_readable: bool
    ses_access_key_id: str | None
    ses_secret_set: bool
    ses_secret_readable: bool
    ses_region: str | None
    # Secrets: kept out of repr so a logged or printed value never shows them.
    resend_api_key: str | None = field(default=None, repr=False)
    ses_secret_access_key: str | None = field(default=None, repr=False)

    @property
    def link_base(self) -> str:
        """Base for links in emails; the Vite dev server when no app URL is saved."""
        return self.app_url or DEV_LINK_BASE

    @property
    def configured(self) -> bool:
        if self.provider == "off" or not (self.app_url and self.email_from):
            return False
        if self.provider == "resend":
            return self.resend_api_key is not None
        return bool(self.ses_access_key_id and self.ses_secret_access_key and self.ses_region)


def load(db: Session, *, lock: bool = False) -> SystemSettings:
    statement = select(SystemSettings).where(SystemSettings.id == 1)
    if lock:
        # populate_existing: a row already in the session is refreshed from the locked read.
        statement = statement.with_for_update().execution_options(populate_existing=True)
    return db.execute(statement).scalar_one()


def _opened(ciphertext: str | None, secret_key: str, purpose: str) -> tuple[str | None, bool]:
    """The secret and whether it could be read; a value that can't be read counts as unset."""
    if ciphertext is None:
        return None, True
    value = open_sealed(ciphertext, secret_key, purpose=purpose)
    return value, value is not None


def effective(db: Session, settings: Settings) -> EffectiveSettings:
    row = load(db)
    secret_key = settings.secret_key.get_secret_value()
    resend_key, resend_readable = _opened(
        row.resend_api_key_ciphertext, secret_key, RESEND_KEY_PURPOSE
    )
    ses_secret, ses_readable = _opened(
        row.ses_secret_access_key_ciphertext, secret_key, SES_SECRET_PURPOSE
    )
    return EffectiveSettings(
        app_url=row.app_url,
        provider=row.email_provider or "off",  # type: ignore[arg-type]  # the CHECK constraint
        email_from=row.email_from,
        resend_api_key=resend_key,
        resend_api_key_set=row.resend_api_key_ciphertext is not None,
        resend_api_key_readable=resend_readable,
        ses_access_key_id=row.ses_access_key_id,
        ses_secret_access_key=ses_secret,
        ses_secret_set=row.ses_secret_access_key_ciphertext is not None,
        ses_secret_readable=ses_readable,
        ses_region=row.ses_region,
    )


RequestedProvider = Literal["off", "resend", "ses"]

APP_URL_MISSING = "Enter the address people use to reach this app."
FROM_MISSING = "Enter the sender address."
FROM_MALFORMED = "Enter an address like Release Manager <releases@example.com>."
RESEND_KEY_MISSING = "Enter the API key."
SES_KEY_ID_MISSING = "Enter the access key ID."
SES_SECRET_MISSING = "Enter the secret access key."  # noqa: S105 (copy, not a secret)
KEY_SHAPE = "Paste the key without spaces or line breaks."


def _clean_key(value: str) -> bool:
    """A key is one unbroken run of visible characters; anything else breaks the request header."""
    return value.isprintable() and not any(c.isspace() for c in value)


REGION_MISSING = "Choose a region."
RELEASE_EMAILS_MAX = 50
RELEASE_EMAILS_TOO_MANY = f"Enter up to {RELEASE_EMAILS_MAX} addresses."
# Only bare addresses: these are left by a pasted name, link or list, and would be saved as an
# address that can never be reached.
_NOT_BARE = re.compile(r"""[<>(),:;"\x00-\x1f\x7f]|^'|'$|\.$""")
_ADDRESS = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def mask_key_id(key_id: str | None) -> str | None:
    """An access key ID as the page and history show it: its last four characters."""
    return None if key_id is None else "…" + key_id[-4:]


def _ensure_current(row: SystemSettings, row_version: int) -> None:
    if row.row_version != row_version:
        raise Conflict(
            "The system settings were changed by someone else. Reload and try again.",
            code="stale_row_version",
        )


def _blank_is_none(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


def _sender_address(value: str | None) -> str:
    """The From line as typed, or ValidationFailed: "Name <a@b.c>" or a bare "a@b.c"."""
    if value is None:
        raise ValueError(FROM_MISSING)
    name, address = parseaddr(value)
    bare = value if not name and "<" not in value else None
    if not address or not _ADDRESS.match(address) or (bare is not None and bare != address):
        raise ValueError(FROM_MALFORMED)
    return value


def _touch(row: SystemSettings, actor: User) -> None:
    row.row_version += 1
    row.updated_by = actor.id
    row.updated_at = utcnow()


def update_app_url(
    db: Session, actor: User, settings: Settings, *, app_url: str | None, row_version: int
) -> SystemSettings:
    """Sets the address; it can be changed but not cleared, since every email needs it."""
    value = _blank_is_none(app_url)
    try:
        if value is None:
            raise ValueError(APP_URL_MISSING)
        value = normalise_app_url(value, require_https=settings.secure_cookies)
        if len(value) > 500:
            raise ValueError("Enter an address of up to 500 characters.")
    except ValueError as exc:
        raise ValidationFailed(
            str(exc), fields=[{"field": "app_url", "message": str(exc)}]
        ) from None
    row = load(db, lock=True)
    _ensure_current(row, row_version)
    if row.app_url == value:
        return row
    before = row.app_url
    row.app_url = value
    _touch(row, actor)
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.SYSTEM_APP_URL_UPDATED,
        entity_type="system_settings",
        entity_id="1",
        changes={"app_url": {"from": before, "to": value}},
    )
    logger.info("app url updated to=%s", value)
    return row


@dataclass
class _Email:
    """The email columns of the row, as they will be after a save."""

    provider: str | None
    email_from: str | None
    resend: str | None
    key_id: str | None
    secret: str | None
    region: str | None


def _email_of(row: SystemSettings) -> _Email:
    return _Email(
        row.email_provider,
        row.email_from,
        row.resend_api_key_ciphertext,
        row.ses_access_key_id,
        row.ses_secret_access_key_ciphertext,
        row.ses_region,
    )


def _changes(before: _Email, after: _Email) -> dict[str, Any]:
    changes: dict[str, Any] = {}
    for key, old, new in (
        ("provider", before.provider, after.provider),
        ("email_from", before.email_from, after.email_from),
        ("ses_region", before.region, after.region),
        ("ses_access_key_id", mask_key_id(before.key_id), mask_key_id(after.key_id)),
    ):
        if old != new:
            changes[key] = {"from": old, "to": new}
    # Secrets only as whether one was entered or removed: never the value or its ciphertext.
    for key, old, new in (
        ("resend_api_key", before.resend, after.resend),
        ("ses_secret_access_key", before.secret, after.secret),
    ):
        if old != new:
            changes[key] = "set" if new is not None else "cleared"
    return changes


def update_email(
    db: Session,
    actor: User,
    settings: Settings,
    *,
    provider: RequestedProvider,
    email_from: str | None,
    resend_api_key: str | None,
    ses_access_key_id: str | None,
    ses_secret_access_key: str | None,
    ses_region: str | None,
    row_version: int,
) -> SystemSettings:
    """Saves the provider and its settings. An omitted credential keeps its saved value.

    "off" clears every credential; changing provider clears the other one's credentials.
    """
    secret_key = settings.secret_key.get_secret_value()
    row = load(db, lock=True)
    _ensure_current(row, row_version)
    before = _email_of(row)
    after = _resolve_email(
        before,
        secret_key,
        provider=provider,
        email_from=_blank_is_none(email_from),
        resend_api_key=_blank_is_none(resend_api_key),
        ses_access_key_id=_blank_is_none(ses_access_key_id),
        ses_secret_access_key=_blank_is_none(ses_secret_access_key),
        ses_region=_blank_is_none(ses_region),
    )
    changes = _changes(before, after)
    if not changes:
        return row
    row.email_provider = after.provider
    row.email_from = after.email_from
    row.resend_api_key_ciphertext = after.resend
    row.ses_access_key_id = after.key_id
    row.ses_secret_access_key_ciphertext = after.secret
    row.ses_region = after.region
    _touch(row, actor)
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.EMAIL_SETTINGS_UPDATED,
        entity_type="system_settings",
        entity_id="1",
        changes=changes,
    )
    logger.info("email settings updated provider=%s changed=%s", after.provider, sorted(changes))
    return row


def _release_addresses(emails: Sequence[str]) -> list[str]:
    """The list as saved: trimmed, lower-case, without repeats or blanks, in order."""
    addresses: set[str] = set()
    for raw in emails:
        # Zero-width characters come along with a paste and can't be seen to be removed.
        typed = "".join(c for c in raw if unicodedata.category(c) != "Cf").strip()
        if not typed:
            continue
        try:
            if _NOT_BARE.search(typed):
                raise InvalidIdentity
            addresses.add(normalize_email(typed))
        except InvalidIdentity:
            message = f"“{typed}” isn't an email address."
            raise ValidationFailed(
                message, fields=[{"field": "emails", "message": message}]
            ) from None
    if len(addresses) > RELEASE_EMAILS_MAX:
        raise ValidationFailed(
            RELEASE_EMAILS_TOO_MANY,
            fields=[{"field": "emails", "message": RELEASE_EMAILS_TOO_MANY}],
        )
    return sorted(addresses)


def update_release_emails(
    db: Session, actor: User, *, emails: Sequence[str], row_version: int
) -> SystemSettings:
    """Replaces who every release email goes to. An empty list turns release emails off."""
    after = _release_addresses(emails)
    row = load(db, lock=True)
    _ensure_current(row, row_version)
    before = set(row.release_emails)
    if before == set(after):
        return row
    row.release_emails = after
    _touch(row, actor)
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.RELEASE_EMAILS_UPDATED,
        entity_type="system_settings",
        entity_id="1",
        changes={"added": sorted(set(after) - before), "removed": sorted(before - set(after))},
    )
    logger.info("release emails updated count=%s", len(after))
    return row


def _readable(ciphertext: str | None, secret_key: str, purpose: str) -> str | None:
    """A saved secret worth keeping: one that still opens."""
    if ciphertext is None or open_sealed(ciphertext, secret_key, purpose=purpose) is None:
        return None
    return ciphertext


def _resolve_email(
    before: _Email,
    secret_key: str,
    *,
    provider: RequestedProvider,
    email_from: str | None,
    resend_api_key: str | None,
    ses_access_key_id: str | None,
    ses_secret_access_key: str | None,
    ses_region: str | None,
) -> _Email:
    errors: list[dict[str, str]] = []

    def check_from() -> str | None:
        try:
            return _sender_address(email_from)
        except ValueError as exc:
            errors.append({"field": "email_from", "message": str(exc)})
            return None

    if provider == "off":
        kept_from = before.email_from
        if email_from is not None:
            kept_from = check_from()
        after = _Email("off", kept_from, None, None, None, None)
    elif provider == "resend":
        sender = check_from()
        resend: str | None
        if resend_api_key is not None and not _clean_key(resend_api_key):
            resend = None
            errors.append({"field": "resend_api_key", "message": KEY_SHAPE})
        elif resend_api_key is not None:
            resend = seal(resend_api_key, secret_key, purpose=RESEND_KEY_PURPOSE)
        else:
            resend = _readable(before.resend, secret_key, RESEND_KEY_PURPOSE)
            if resend is None:
                errors.append({"field": "resend_api_key", "message": RESEND_KEY_MISSING})
        after = _Email("resend", sender, resend, None, None, None)
    else:
        sender = check_from()
        key_id = ses_access_key_id or before.key_id
        if key_id is None:
            errors.append({"field": "ses_access_key_id", "message": SES_KEY_ID_MISSING})
        elif not _clean_key(key_id):
            errors.append({"field": "ses_access_key_id", "message": KEY_SHAPE})
        secret: str | None
        if ses_secret_access_key is not None and not _clean_key(ses_secret_access_key):
            secret = None
            errors.append({"field": "ses_secret_access_key", "message": KEY_SHAPE})
        elif ses_secret_access_key is not None:
            secret = seal(ses_secret_access_key, secret_key, purpose=SES_SECRET_PURPOSE)
        elif key_id != before.key_id:
            # A secret belongs to its key ID: a new ID needs its own secret.
            secret = None
        else:
            secret = _readable(before.secret, secret_key, SES_SECRET_PURPOSE)
        if secret is None and ses_secret_access_key is None:
            errors.append({"field": "ses_secret_access_key", "message": SES_SECRET_MISSING})
        region = ses_region or before.region
        if region not in SES_REGIONS:
            errors.append({"field": "ses_region", "message": REGION_MISSING})
        after = _Email("ses", sender, None, key_id, secret, region)
    if errors:
        raise ValidationFailed(errors[0]["message"], fields=errors)
    return after
