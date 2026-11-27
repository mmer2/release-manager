import uuid

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session

from release_manager.domain.roles import Role
from release_manager.models import AuditEvent, User


def _make_user(username: str) -> User:
    return User(
        username=username,
        display_name=username.title(),
        role=Role.READER,
        password_hash="x",
    )


def _insert_audit(db: Session) -> int:
    event = AuditEvent(action="user.create", entity_type="user", entity_id=str(uuid.uuid4()))
    db.add(event)
    db.flush()
    return event.id


def test_audit_event_update_rejected(db_session: Session) -> None:
    event_id = _insert_audit(db_session)
    with pytest.raises(DBAPIError, match="append-only"):
        with db_session.begin_nested():
            db_session.execute(
                text("UPDATE audit_event SET action = 'x' WHERE id = :id"), {"id": event_id}
            )


def test_audit_event_delete_rejected(db_session: Session) -> None:
    event_id = _insert_audit(db_session)
    with pytest.raises(DBAPIError, match="append-only"):
        with db_session.begin_nested():
            db_session.execute(text("DELETE FROM audit_event WHERE id = :id"), {"id": event_id})


def test_username_unique(db_session: Session) -> None:
    db_session.add(_make_user("bob"))
    db_session.flush()
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(_make_user("bob"))
            db_session.flush()
