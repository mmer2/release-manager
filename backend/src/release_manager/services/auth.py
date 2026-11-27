import logging
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.errors import AuthenticationFailed
from release_manager.models.user import User
from release_manager.services import audit, passwords, sessions

logger = logging.getLogger(__name__)

MAX_FAILED_LOGINS = 5
LOCKOUT_DURATION = timedelta(minutes=15)


def _verify(user: User | None, password: str) -> bool:
    """Spend one Argon2 verification (unknown users use DUMMY_HASH) so timing is uniform."""
    if len(password) > passwords.MAX_LENGTH:
        return False
    hashed = user.password_hash if user is not None else passwords.DUMMY_HASH
    try:
        ok = passwords.verify_password(password, hashed)
    except Exception:
        # A malformed stored hash must not become a 500 or an account-existence oracle.
        logger.error(
            "password verification raised for user_id=%s",
            user.id if user is not None else None,
            exc_info=True,
        )
        return False
    return ok and user is not None


def login(db: Session, username: str, password: str, settings: Settings) -> tuple[User, str]:
    """Return the user and a new raw session token, or raise AuthenticationFailed.

    On failure this only flushes audit rows; the caller must commit before re-raising.
    """
    username = username.lower()
    # Row lock serialises concurrent attempts so the failure counter cannot be raced.
    user = db.execute(
        select(User).where(User.username == username).with_for_update()
    ).scalar_one_or_none()

    if user is None or not user.is_active:
        _verify(None, password)
        audit.record(
            db,
            actor_id=None,
            action=audit_actions.AUTH_LOGIN_FAILED,
            entity_type="user",
            changes={"username": username},
        )
        raise AuthenticationFailed()

    now = utcnow()
    if user.locked_until is not None and user.locked_until > now:
        # Burn the same Argon2 time as other failures; the user's own password is never checked.
        _verify(None, password)
        audit.record(
            db,
            actor_id=user.id,
            action=audit_actions.AUTH_LOGIN_FAILED,
            entity_type="user",
            entity_id=str(user.id),
            changes={"reason": "locked"},
        )
        raise AuthenticationFailed()
    if user.locked_until is not None:
        # Lock has expired: start a fresh run of failures.
        user.locked_until = None
        user.failed_login_count = 0

    if not _verify(user, password):
        user.failed_login_count += 1
        audit.record(
            db,
            actor_id=user.id,
            action=audit_actions.AUTH_LOGIN_FAILED,
            entity_type="user",
            entity_id=str(user.id),
            changes={"reason": "bad_password"},
        )
        if user.failed_login_count >= MAX_FAILED_LOGINS:
            user.locked_until = now + LOCKOUT_DURATION
            audit.record(
                db,
                actor_id=user.id,
                action=audit_actions.AUTH_LOCKED_OUT,
                entity_type="user",
                entity_id=str(user.id),
                changes={"locked_until": user.locked_until},
            )
        db.flush()
        raise AuthenticationFailed()

    user.failed_login_count = 0
    user.locked_until = None
    token = sessions.create(db, user, settings)
    audit.record(
        db,
        actor_id=user.id,
        action=audit_actions.AUTH_LOGIN_SUCCEEDED,
        entity_type="user",
        entity_id=str(user.id),
    )
    return user, token
