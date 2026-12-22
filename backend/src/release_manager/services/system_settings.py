"""The settings saved on the System Settings page, merged with the server environment.

Every email and every emailed link goes through effective(): a value saved on the page wins,
otherwise the environment's applies. A provider chosen on the page brings its own From and
credentials, so values from two places are never mixed into one sender.
"""

from dataclasses import dataclass, field
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.config import Settings
from release_manager.domain.app_url import normalise_app_url
from release_manager.models.system_settings import SystemSettings
from release_manager.services.secret_box import open_sealed

__all__ = ["EffectiveSettings", "Source", "effective", "load", "normalise_app_url"]

Source = Literal["page", "environment", "unset"]
Provider = Literal["off", "resend", "ses"]

RESEND_KEY_PURPOSE = "resend-api-key"
SES_SECRET_PURPOSE = "ses-secret-access-key"  # noqa: S105 (a key-derivation label)
DEV_LINK_BASE = "http://localhost:5173"


@dataclass(frozen=True)
class EffectiveSettings:
    app_url: str | None
    app_url_source: Source
    provider: Provider
    provider_source: Source
    email_from: str | None
    email_from_source: Source
    resend_api_key_source: Source
    resend_api_key_readable: bool
    ses_access_key_id: str | None
    ses_secret_readable: bool
    ses_region: str | None
    # Secrets: kept out of repr so a logged or printed value never shows them.
    resend_api_key: str | None = field(default=None, repr=False)
    ses_secret_access_key: str | None = field(default=None, repr=False)

    @property
    def link_base(self) -> str:
        """Base for links in emails; the Vite dev server when no app URL is set anywhere."""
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


def _pick(page: str | None, env: str | None) -> tuple[str | None, Source]:
    if page is not None:
        return page, "page"
    if env is not None:
        return env, "environment"
    return None, "unset"


def _opened(ciphertext: str | None, secret_key: str, purpose: str) -> tuple[str | None, bool]:
    """The secret and whether it could be read; a value that can't be read counts as unset."""
    if ciphertext is None:
        return None, True
    value = open_sealed(ciphertext, secret_key, purpose=purpose)
    return value, value is not None


def effective(db: Session, settings: Settings) -> EffectiveSettings:
    row = load(db)
    secret_key = settings.secret_key.get_secret_value()
    env_key = settings.resend_api_key.get_secret_value() if settings.resend_api_key else None
    app_url, app_url_source = _pick(row.app_url, settings.app_url)

    if row.email_provider is None:
        # Nothing chosen on the page: today's environment-only behaviour.
        provider: Provider = "resend" if env_key else "off"
        email_from, from_source = _pick(row.email_from, settings.email_from)
        return EffectiveSettings(
            app_url=app_url,
            app_url_source=app_url_source,
            provider=provider,
            provider_source="environment",
            email_from=email_from,
            email_from_source=from_source,
            resend_api_key=env_key,
            resend_api_key_source="environment" if env_key else "unset",
            resend_api_key_readable=True,
            ses_access_key_id=None,
            ses_secret_access_key=None,
            ses_secret_readable=True,
            ses_region=None,
        )

    resend_key, resend_readable = _opened(
        row.resend_api_key_ciphertext, secret_key, RESEND_KEY_PURPOSE
    )
    ses_secret, ses_readable = _opened(
        row.ses_secret_access_key_ciphertext, secret_key, SES_SECRET_PURPOSE
    )
    return EffectiveSettings(
        app_url=app_url,
        app_url_source=app_url_source,
        provider=row.email_provider,  # type: ignore[arg-type]  # the CHECK constraint
        provider_source="page",
        email_from=row.email_from,
        email_from_source="page" if row.email_from else "unset",
        resend_api_key=resend_key,
        resend_api_key_source="page" if row.resend_api_key_ciphertext else "unset",
        resend_api_key_readable=resend_readable,
        ses_access_key_id=row.ses_access_key_id,
        ses_secret_access_key=ses_secret,
        ses_secret_readable=ses_readable,
        ses_region=row.ses_region,
    )
