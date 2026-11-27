from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from release_manager.config import Settings
from release_manager.db import get_db
from release_manager.domain.roles import Permission, has_permission
from release_manager.errors import AuthenticationRequired, PermissionDenied
from release_manager.models.session import UserSession
from release_manager.models.user import User
from release_manager.services import sessions

SESSION_COOKIE = "rm_session"


def get_settings_dep(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def current_session(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> tuple[User, UserSession]:
    raw = request.cookies.get(SESSION_COOKIE)
    if not raw:
        raise AuthenticationRequired()
    # Background polling must not keep an otherwise idle session alive.
    touch = request.headers.get("X-Background-Refresh") != "1"
    session = sessions.resolve(db, raw, settings, touch=touch)
    if session is None:
        raise AuthenticationRequired()
    user = db.get(User, session.user_id)
    if user is None:
        raise AuthenticationRequired()
    if touch:
        # Persist last_seen_at on GET routes; dependencies must not write anything before auth.
        db.commit()
    return user, session


def current_user_allow_pending(
    auth: Annotated[tuple[User, UserSession], Depends(current_session)],
) -> User:
    """For routes usable during a forced password change (me, logout, change-password)."""
    return auth[0]


def current_user(user: Annotated[User, Depends(current_user_allow_pending)]) -> User:
    if user.must_change_password:
        raise PermissionDenied("Change your password to continue.", code="password_change_required")
    return user


def require(perm: Permission) -> Callable[..., User]:
    def dependency(user: Annotated[User, Depends(current_user)]) -> User:
        if not has_permission(user.role, perm):
            raise PermissionDenied()
        return user

    return dependency
