"""Single-use, short-lived password reset links.

Only the SHA-256 of a token is stored. Every way a token can be unusable (unknown, used,
expired, superseded, account deactivated) looks the same to the caller.
"""

import hashlib
import secrets
from datetime import timedelta

from sqlalchemy import delete, or_, select, update
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.domain import audit_actions
from release_manager.errors import InvalidResetLink
from release_manager.models.password_reset import PasswordResetToken
from release_manager.models.user import User
from release_manager.services import audit, passwords, sessions

TOKEN_LIFETIME = timedelta(minutes=30)
_KEEP_SPENT_FOR = timedelta(days=7)


def _hash(raw_token: str) -> bytes:
    return hashlib.sha256(raw_token.encode()).digest()


def issue(db: Session, user: User) -> str:
    """Start a reset for an active user and return the raw token; older links stop working."""
    now = utcnow()
    cutoff = now - _KEEP_SPENT_FOR
    db.execute(
        delete(PasswordResetToken).where(
            or_(PasswordResetToken.used_at < cutoff, PasswordResetToken.expires_at < cutoff)
        )
    )
    db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
    )
    raw = secrets.token_urlsafe(32)
    db.add(
        PasswordResetToken(
            user_id=user.id,
            token_hash=_hash(raw),
            created_at=now,
            expires_at=now + TOKEN_LIFETIME,
        )
    )
    audit.record(
        db,
        actor_id=None,
        action=audit_actions.AUTH_PASSWORD_RESET_REQUESTED,
        entity_type="user",
        entity_id=str(user.id),
    )
    db.flush()
    return raw


def find_usable(db: Session, raw_token: str) -> PasswordResetToken | None:
    if not raw_token:
        return None
    row = db.execute(
        select(PasswordResetToken)
        .join(User, User.id == PasswordResetToken.user_id)
        .where(
            PasswordResetToken.token_hash == _hash(raw_token),
            PasswordResetToken.used_at.is_(None),
            PasswordResetToken.expires_at > utcnow(),
            User.is_active.is_(True),
        )
    ).scalar_one_or_none()
    return row


def confirm(db: Session, raw_token: str, new_password: str) -> User:
    """Set a new password from a reset link. Flushes only; the caller commits."""
    token = find_usable(db, raw_token)
    if token is None:
        raise InvalidResetLink()
    # Row lock: two tabs confirming the same link must not both succeed.
    user = db.execute(
        select(User)
        .where(User.id == token.user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()
    db.refresh(token, with_for_update=True)
    if token.used_at is not None:
        raise InvalidResetLink()
    passwords.validate_new_password(new_password, username=user.username, field="new_password")

    now = utcnow()
    user.password_hash = passwords.hash_password(new_password)
    user.must_change_password = False
    user.failed_login_count = 0
    user.locked_until = None
    user.updated_at = now
    user.row_version += 1
    db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
    )
    sessions.revoke_all(db, user.id)
    audit.record(
        db,
        actor_id=user.id,
        action=audit_actions.AUTH_PASSWORD_RESET_COMPLETED,
        entity_type="user",
        entity_id=str(user.id),
    )
    db.flush()
    db.refresh(token)
    return user
