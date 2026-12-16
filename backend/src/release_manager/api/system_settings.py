"""Administrator view of the app's configuration, and a test email to prove sending works.

Settings come from the environment and are read-only here: the App URL decides where reset
links point, so it must not be editable by anyone who signs in.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from release_manager.api.deps import get_settings_dep, require
from release_manager.api.schemas.system_settings import SystemSettingsOut
from release_manager.config import Settings
from release_manager.db import get_db
from release_manager.domain import audit_actions
from release_manager.domain.roles import Permission
from release_manager.errors import EmailFailed, ValidationFailed
from release_manager.models.user import User
from release_manager.services import audit
from release_manager.services import email as email_service

router = APIRouter(prefix="/api/v1/system-settings", tags=["system-settings"])

Admin = Annotated[User, Depends(require(Permission.MANAGE_SYSTEM))]
Db = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings_dep)]


@router.get("")
def read_system_settings(actor: Admin, settings: AppSettings) -> SystemSettingsOut:
    return SystemSettingsOut(
        app_url=settings.app_url,
        email_configured=settings.email_configured,
        email_from=settings.email_from,
        test_recipient=actor.email,
    )


@router.post("/test-email", status_code=204)
def send_test_email(actor: Admin, db: Db, settings: AppSettings) -> Response:
    if not actor.email:
        raise ValidationFailed("Add an email to your account first.", code="no_email")
    message = email_service.EmailMessage(
        to=actor.email,
        subject="Release Manager test email",
        text=(
            "This is a test email from Release Manager.\n\n"
            f"Emails from {settings.link_base} reach you at this address.\n"
        ),
        html=(
            '<div style="font-family: Poppins, Arial, sans-serif; color: #291e51;">'
            "<p>This is a test email from Release Manager.</p>"
            "<p>Emails from this app reach you at this address.</p></div>"
        ),
    )
    # Sent in the request: the Administrator is waiting to hear whether it worked.
    try:
        email_service.sender_for(settings).send(message)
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
