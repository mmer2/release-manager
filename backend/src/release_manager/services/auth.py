import logging
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.errors import AuthenticationFailed, ValidationFailed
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


def _record_change_failure(db: Session, user: User, reason: str) -> None:
    audit.record(
        db,
        actor_id=user.id,
        action=audit_actions.AUTH_PASSWORD_CHANGE_FAILED,
        entity_type="user",
        entity_id=str(user.id),
        changes={"reason": reason},
    )


def change_password(
    db: Session, user: User, current_password: str, new_password: str, settings: Settings
) -> str:
    """Change an authenticated user's password and return the new raw session token.

    Wrong-password attempts count toward the same lockout as sign-in. When the current
    password is wrong this flushes audit/lockout rows and raises AuthenticationFailed;
    the caller must commit before re-raising.
    """
    # Row lock serialises concurrent attempts so the failure counter cannot be raced.
    locked_user = db.execute(
        select(User)
        .where(User.id == user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()
    user = locked_user
    now = utcnow()
    incorrect = "Current password is incorrect."

    if user.locked_until is not None and user.locked_until > now:
        _verify(None, current_password)  # timing parity; the real hash is never checked
        _record_change_failure(db, user, "locked")
        raise AuthenticationFailed(incorrect)
    if user.locked_until is not None:
        user.locked_until = None
        user.failed_login_count = 0

    if not _verify(user, current_password):
        user.failed_login_count += 1
        _record_change_failure(db, user, "bad_password")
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
            # The session guessing the password is presumed hostile.
            sessions.revoke_all(db, user.id)
        db.flush()
        raise AuthenticationFailed(incorrect)

    passwords.validate_new_password(new_password, username=user.username, field="new_password")
    if new_password == current_password:
        message = "Choose a password different from your current one."
        raise ValidationFailed(
            message, code="weak_password", fields=[{"field": "new_password", "message": message}]
        )
    user.password_hash = passwords.hash_password(new_password)
    user.must_change_password = False
    user.failed_login_count = 0
    user.locked_until = None
    # Every session, including the caller's, dies so a stolen token cannot survive the change.
    sessions.revoke_all(db, user.id)
    token = sessions.create(db, user, settings)
    audit.record(
        db,
        actor_id=user.id,
        action=audit_actions.AUTH_PASSWORD_CHANGED,
        entity_type="user",
        entity_id=str(user.id),
    )
    return token
