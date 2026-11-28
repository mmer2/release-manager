import enum
import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.logging_setup import request_id_var
from release_manager.models.audit import AuditEvent
from release_manager.services import audit
from release_manager.services.audit import client_ip_var


def _count(db: Session) -> int:
    return db.execute(select(func.count()).select_from(AuditEvent)).scalar_one()


def test_record_captures_request_context(db_session: Session) -> None:
    rid = request_id_var.set("abc")
    ip = client_ip_var.set("10.0.0.1")
    try:
        event = audit.record(
            db_session,
            actor_id=None,
            action=audit_actions.AUTH_LOGIN_FAILED,
            entity_type="user",
        )
    finally:
        client_ip_var.reset(ip)
        request_id_var.reset(rid)
    db_session.refresh(event)
    assert event.request_id == "abc"
    assert event.ip == "10.0.0.1"
    assert event.occurred_at.tzinfo is not None


def test_record_without_context_stores_none(db_session: Session) -> None:
    event = audit.record(db_session, actor_id=None, action="x.y", entity_type="user")
    assert event.request_id is None
    assert event.ip is None


def test_record_redacts_secrets(db_session: Session) -> None:
    event = audit.record(
        db_session,
        actor_id=None,
        action=audit_actions.USER_UPDATED,
        entity_type="user",
        changes={
            "password": "x",
            "nested": {"token": "y"},
            "items": [{"csrf_token": "z", "ok": 1}],
            "role": "reader",
        },
    )
    db_session.refresh(event)
    assert event.changes == {
        "password": "[redacted]",
        "nested": {"token": "[redacted]"},
        "items": [{"csrf_token": "[redacted]", "ok": 1}],
        "role": "reader",
    }


def test_diff_only_changed() -> None:
    assert audit.diff({"a": 1, "b": 2}, {"a": 1, "b": 3}) == {"b": {"from": 2, "to": 3}}


def test_diff_serialises_values() -> None:
    class Color(enum.Enum):
        RED = "red"

    u = uuid.uuid4()
    d = datetime(2026, 1, 1, tzinfo=UTC)
    assert audit.diff({"u": None, "d": None, "c": None}, {"u": u, "d": d, "c": Color.RED}) == {
        "u": {"from": None, "to": str(u)},
        "d": {"from": None, "to": d.isoformat()},
        "c": {"from": None, "to": "red"},
    }


def test_record_does_not_commit(db_session: Session) -> None:
    before = _count(db_session)
    savepoint = db_session.begin_nested()
    audit.record(db_session, actor_id=None, action="x.y", entity_type="user")
    assert _count(db_session) == before + 1
    savepoint.rollback()
    assert _count(db_session) == before


def test_record_redacts_case_insensitively(db_session: Session) -> None:
    event = audit.record(
        db_session,
        actor_id=None,
        action="x.y",
        entity_type="user",
        changes={"TOKEN": "a", "items": [{"Password": "b", "ok": 1}]},
    )
    db_session.refresh(event)
    assert event.changes == {"TOKEN": "[redacted]", "items": [{"Password": "[redacted]", "ok": 1}]}


def test_record_serialises_non_json_values(db_session: Session) -> None:
    uid = uuid.uuid4()
    at = datetime.now(UTC)
    event = audit.record(
        db_session,
        actor_id=None,
        action="x.y",
        entity_type="user",
        changes={"id": uid, "at": at, "nested": {"role": Role.READER}},
    )
    db_session.refresh(event)
    assert event.changes == {"id": str(uid), "at": at.isoformat(), "nested": {"role": "reader"}}


def test_record_rejects_unsupported_type(db_session: Session) -> None:
    with pytest.raises(TypeError, match="nested.bad"):
        audit.record(
            db_session,
            actor_id=None,
            action="x.y",
            entity_type="user",
            changes={"nested": {"bad": object()}},
        )
