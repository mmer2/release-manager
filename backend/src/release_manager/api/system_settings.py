"""Administrator view of the app's configuration, a test email, and the GitHub merge check.

Environment settings are read-only here: the App URL decides where reset links point, so it must
not be editable by anyone who signs in. The GitHub token and re-check interval live in the
database and are edited here.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from release_manager.api.deps import get_settings_dep, require
from release_manager.api.schemas.system_settings import (
    AppUrlRequest,
    EmailSettingsOut,
    EmailSettingsRequest,
    GitHubSettingsOut,
    GitHubSettingsRequest,
    GitHubTokenRequest,
    SecretOut,
    SettingOut,
    SystemSettingsOut,
)
from release_manager.config import Settings
from release_manager.db import get_db
from release_manager.domain import audit_actions
from release_manager.domain.roles import Permission
from release_manager.errors import EmailFailed, ValidationFailed
from release_manager.models.user import User
from release_manager.services import audit, github_settings, system_settings
from release_manager.services import email as email_service
from release_manager.services.ses import SES_REGIONS

router = APIRouter(prefix="/api/v1/system-settings", tags=["system-settings"])

Admin = Annotated[User, Depends(require(Permission.MANAGE_SYSTEM))]
Db = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings_dep)]


def _github_out(db: Session, settings: Settings) -> GitHubSettingsOut:
    row = github_settings.load(db)
    set_by = db.get(User, row.token_set_by) if row.token_set_by else None
    unreadable = github_settings.is_unreadable(row, settings.secret_key.get_secret_value())
    return GitHubSettingsOut.from_row(row, set_by=set_by, unreadable=unreadable)


def _settings_out(db: Session, settings: Settings, actor: User) -> SystemSettingsOut:
    eff = system_settings.effective(db, settings)
    ses_secret_set = eff.ses_secret_access_key is not None or not eff.ses_secret_readable
    return SystemSettingsOut(
        app_url=SettingOut(value=eff.app_url, source=eff.app_url_source),
        email=EmailSettingsOut(
            provider=eff.provider,
            provider_source=eff.provider_source,
            email_from=SettingOut(value=eff.email_from, source=eff.email_from_source),
            resend_api_key=SecretOut(
                set=eff.resend_api_key_source != "unset",
                readable=eff.resend_api_key_readable,
                source=eff.resend_api_key_source,
            ),
            ses_access_key_id=system_settings.mask_key_id(eff.ses_access_key_id),
            ses_secret_access_key=SecretOut(
                set=ses_secret_set,
                readable=eff.ses_secret_readable,
                source="page" if ses_secret_set else "unset",
            ),
            ses_region=eff.ses_region,
            configured=eff.configured,
            regions=list(SES_REGIONS),
        ),
        row_version=system_settings.load(db).row_version,
        test_recipient=actor.email,
        github=_github_out(db, settings),
    )


@router.get("")
def read_system_settings(actor: Admin, db: Db, settings: AppSettings) -> SystemSettingsOut:
    return _settings_out(db, settings, actor)


@router.patch("/app-url")
def update_app_url(
    body: AppUrlRequest, actor: Admin, db: Db, settings: AppSettings
) -> SystemSettingsOut:
    system_settings.update_app_url(
        db, actor, settings, app_url=body.app_url, row_version=body.row_version
    )
    db.commit()
    return _settings_out(db, settings, actor)


@router.put("/email")
def update_email_settings(
    body: EmailSettingsRequest, actor: Admin, db: Db, settings: AppSettings
) -> SystemSettingsOut:
    """Saved without asking the provider: Send test email is the check."""
    system_settings.update_email(
        db,
        actor,
        settings,
        provider=body.provider,
        email_from=body.email_from,
        resend_api_key=body.resend_api_key,
        ses_access_key_id=body.ses_access_key_id,
        ses_secret_access_key=body.ses_secret_access_key,
        ses_region=body.ses_region,
        row_version=body.row_version,
    )
    db.commit()
    return _settings_out(db, settings, actor)


@router.put("/github/token")
def set_github_token(
    body: GitHubTokenRequest, actor: Admin, db: Db, settings: AppSettings
) -> GitHubSettingsOut:
    github_settings.set_token(
        db, actor, body.token, settings.secret_key.get_secret_value(), row_version=body.row_version
    )
    db.commit()
    return _github_out(db, settings)


@router.delete("/github/token", status_code=204)
def remove_github_token(row_version: int, actor: Admin, db: Db) -> Response:
    github_settings.remove_token(db, actor, row_version=row_version)
    db.commit()
    return Response(status_code=204)


@router.post("/github/test")
def test_github_token(_: Admin, db: Db, settings: AppSettings) -> GitHubSettingsOut:
    """Asks GitHub who the saved token reads as. Not audited: it changes no setting."""
    github_settings.check_token(db, settings.secret_key.get_secret_value())
    db.commit()
    return _github_out(db, settings)


@router.patch("/github")
def update_github_settings(
    body: GitHubSettingsRequest, actor: Admin, db: Db, settings: AppSettings
) -> GitHubSettingsOut:
    github_settings.update_settings(
        db, actor, recheck_minutes=body.recheck_minutes, row_version=body.row_version
    )
    db.commit()
    return _github_out(db, settings)


@router.post("/test-email", status_code=204)
def send_test_email(actor: Admin, db: Db, settings: AppSettings) -> Response:
    if not actor.email:
        raise ValidationFailed("Add an email to your account first.", code="no_email")
    eff = system_settings.effective(db, settings)
    message = email_service.EmailMessage(
        to=actor.email,
        subject="Release Manager test email",
        text=(
            "This is a test email from Release Manager.\n\n"
            f"Emails from {eff.link_base} reach you at this address.\n"
        ),
        html=(
            '<div style="font-family: Poppins, Arial, sans-serif; color: #291e51;">'
            "<p>This is a test email from Release Manager.</p>"
            "<p>Emails from this app reach you at this address.</p></div>"
        ),
    )
    # Sent in the request: the Administrator is waiting to hear whether it worked.
    try:
        email_service.sender_for(eff, secure_cookies=settings.secure_cookies).send(message)
    except email_service.EmailSendError as exc:
        raise EmailFailed(f"The email could not be sent: {exc}") from None
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.EMAIL_TEST_SENT,
        entity_type="user",
        entity_id=str(actor.id),
        changes={"to": actor.email},
    )
    db.commit()
    return Response(status_code=204)
