import hashlib
import hmac
import secrets
import uuid

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.config import Settings
from release_manager.models.session import UserSession
from release_manager.models.user import User


def _hash(raw_token: str) -> bytes:
    return hashlib.sha256(raw_token.encode()).digest()


def create(db: Session, user: User, settings: Settings) -> str:
    """Start a session and return the raw token; only its hash is stored."""
    raw = secrets.token_urlsafe(32)
    now = utcnow()
    db.add(
        UserSession(
            token_hash=_hash(raw),
            user_id=user.id,
            created_at=now,
            last_seen_at=now,
            expires_at=now + settings.session_absolute,
        )
    )
    db.flush()
    return raw


def resolve(db: Session, raw_token: str, settings: Settings, *, touch: bool) -> UserSession | None:
    row = db.execute(
        select(UserSession, User.is_active)
        .join(User, User.id == UserSession.user_id)
        .where(UserSession.token_hash == _hash(raw_token))
    ).first()
    if row is None:
        return None
    session, user_active = row
    now = utcnow()
    if (
        session.revoked_at is not None
        or not user_active
        or now >= session.expires_at
        or now - session.last_seen_at >= settings.session_idle
    ):
        return None
    if touch:
        session.last_seen_at = now
        db.flush()
    return session


def revoke_all(db: Session, user_id: uuid.UUID, *, except_id: uuid.UUID | None = None) -> int:
    stmt = (
        update(UserSession)
        .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=utcnow())
        .returning(UserSession.id)
    )
    if except_id is not None:
        stmt = stmt.where(UserSession.id != except_id)
    return len(db.execute(stmt).all())


def csrf_token(raw_token: str, settings: Settings) -> str:
    key = settings.secret_key.get_secret_value().encode()
    return hmac.new(key, raw_token.encode(), hashlib.sha256).hexdigest()
