import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from release_manager.api.deps import (
    SESSION_COOKIE,
    current_session,
    current_user_allow_pending,
    get_settings_dep,
)
from release_manager.api.schemas.auth import ChangePasswordRequest, LoginRequest, MeResponse
from release_manager.clock import utcnow
from release_manager.config import Settings
from release_manager.db import get_db
from release_manager.domain import audit_actions
from release_manager.domain.roles import ROLE_PERMISSIONS
from release_manager.errors import AuthenticationFailed, TooManyRequests
from release_manager.logging_setup import request_id_var
from release_manager.models.session import UserSession
from release_manager.models.user import User
from release_manager.services import audit, sessions
from release_manager.services import auth as auth_service
from release_manager.services.rate_limit import login_limiter, password_change_limiter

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
