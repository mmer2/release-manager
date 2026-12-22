import logging
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.api.deps import (
    SESSION_COOKIE,
    current_session,
    current_user_allow_pending,
    get_settings_dep,
)
from release_manager.api.schemas.auth import (
    ChangePasswordRequest,
    LoginRequest,
    MeResponse,
    PasswordResetCheck,
    PasswordResetConfirm,
    PasswordResetRequest,
)
from release_manager.clock import utcnow
from release_manager.config import Settings
from release_manager.db import SessionFactory, get_db, get_session_factory
from release_manager.domain import audit_actions
from release_manager.domain.roles import ROLE_PERMISSIONS
from release_manager.errors import AuthenticationFailed, InvalidResetLink, TooManyRequests
from release_manager.logging_setup import request_id_var
from release_manager.models.session import UserSession
from release_manager.models.user import User
from release_manager.services import audit, password_reset, reset_email, sessions, system_settings
from release_manager.services import auth as auth_service
from release_manager.services import email as email_service
from release_manager.services.rate_limit import (
    login_limiter,
    password_change_limiter,
    reset_request_email_limiter,
    reset_request_ip_limiter,
    reset_token_limiter,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _me(user: User, raw_token: str, settings: Settings) -> MeResponse:
    return MeResponse(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        permissions=sorted(p.value for p in ROLE_PERMISSIONS[user.role]),
        must_change_password=user.must_change_password,
        csrf_token=sessions.csrf_token(raw_token, settings),
    )


def _set_session_cookie(response: Response, raw: str, settings: Settings) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        raw,
        max_age=int(settings.session_absolute.total_seconds()),
        httponly=True,
        samesite="lax",
        path="/",
        secure=settings.secure_cookies,
    )


@router.post("/login")
def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> MeResponse:
    ip = request.client.host if request.client else "unknown"
    if not login_limiter.hit(ip):
        logger.warning("login rate limit exceeded request_id=%s ip=%s", request_id_var.get(), ip)
        raise TooManyRequests("Too many sign-in attempts. Try again later.", code="rate_limited")
    try:
        user, raw = auth_service.login(db, body.username, body.password, settings)
    except AuthenticationFailed:
        db.commit()  # failure audit rows and the lockout counter must persist
        raise
    # Rotate: an incoming still-valid session token must not outlive this sign-in.
    old_raw = request.cookies.get(SESSION_COOKIE)
    if old_raw:
        old = sessions.resolve(db, old_raw, settings, touch=False)
        if old is not None:
            old.revoked_at = utcnow()
    db.commit()
    _set_session_cookie(response, raw, settings)
    return _me(user, raw, settings)


@router.post("/logout", status_code=204)
def logout(
    auth: Annotated[tuple[User, UserSession], Depends(current_session)],
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> Response:
    user, session = auth
    session.revoked_at = utcnow()
    audit.record(
        db,
        actor_id=user.id,
        action=audit_actions.AUTH_LOGOUT,
        entity_type="user",
        entity_id=str(user.id),
    )
    db.commit()
    response = Response(status_code=204)
    response.delete_cookie(
        SESSION_COOKIE,
        httponly=True,
        samesite="lax",
        path="/",
        secure=settings.secure_cookies,
    )
    return response


@router.get("/me")
def me(
    request: Request,
    auth: Annotated[tuple[User, UserSession], Depends(current_session)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> MeResponse:
    user = auth[0]
    raw = request.cookies[SESSION_COOKIE]  # current_session guarantees it is present
    return _me(user, raw, settings)


@router.post("/change-password")
def change_password(
    body: ChangePasswordRequest,
    response: Response,
    user: Annotated[User, Depends(current_user_allow_pending)],
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> MeResponse:
    if not password_change_limiter.hit(str(user.id)):
        logger.warning("password change rate limit exceeded user_id=%s", user.id)
        raise TooManyRequests("Too many attempts. Try again later.", code="rate_limited")
    try:
        raw = auth_service.change_password(
            db, user, body.current_password, body.new_password, settings
        )
    except AuthenticationFailed:
        db.commit()  # failure audit rows, lockout counter and session revocation must persist
        raise
    db.commit()
    _set_session_cookie(response, raw, settings)
    return _me(user, raw, settings)


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _issue_and_send_reset(email: str, sessions_for: SessionFactory, settings: Settings) -> None:
    """Everything that depends on whether the account exists, run after the response.

    Doing the lookup and token write here keeps the 202 equally fast for known and unknown
    addresses, and a slow or failing provider never changes what the caller sees.
    """
    masked = email_service.mask_email(email)
    try:
        with sessions_for() as db:
            user = db.execute(
                select(User).where(User.email == email, User.is_active.is_(True))
            ).scalar_one_or_none()
            if user is None:
                logger.info("password reset requested for no active account email=%s", masked)
                return
            # Read at send time, in this task's own session: a change saved on the page
            # applies to the next email.
            eff = system_settings.effective(db, settings)
            raw = password_reset.issue(db, user)
            message = reset_email.build(user, raw, eff.link_base)
            db.commit()
        email_service.sender_for(eff, secure_cookies=settings.secure_cookies).send(message)
    except email_service.EmailSendError as exc:
        logger.error("password reset email failed to=%s: %s", masked, exc)
    except Exception:
        # A background task has no caller to report to; the log is the only trace.
        logger.exception("password reset failed email=%s", masked)


@router.post("/password-reset/request", status_code=202)
def request_password_reset(
    body: PasswordResetRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    sessions_for: Annotated[SessionFactory, Depends(get_session_factory)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> Response:
    """Always 202: the answer, and how long it takes, never reveal whether an account exists."""
    accepted = Response(status_code=202)
    if not reset_request_ip_limiter.hit(_client_ip(request)) or not (
        reset_request_email_limiter.hit(body.email)
    ):
        logger.warning(
            "password reset rate limit exceeded email=%s", email_service.mask_email(body.email)
        )
        return accepted
    background_tasks.add_task(_issue_and_send_reset, body.email, sessions_for, settings)
    return accepted


def _limit_token_attempts(request: Request) -> None:
    if not reset_token_limiter.hit(_client_ip(request)):
        raise TooManyRequests("Too many attempts. Try again later.", code="rate_limited")


@router.post("/password-reset/check", status_code=204)
def check_password_reset(
    body: PasswordResetCheck,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    _limit_token_attempts(request)
    if password_reset.find_usable(db, body.token) is None:
        raise InvalidResetLink()
    return Response(status_code=204)


@router.post("/password-reset/confirm", status_code=204)
def confirm_password_reset(
    body: PasswordResetConfirm,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    _limit_token_attempts(request)
    password_reset.confirm(db, body.token, body.new_password)
    db.commit()
    return Response(status_code=204)
