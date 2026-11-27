"""Audit-coverage gate: every mutating route must write exactly one audit event.

Plans 2 and 3: append a RouteCase to MUTATING_ROUTES for every new POST/PUT/PATCH/DELETE route
(except login, logout and change-password, which have dedicated tests). The payload must make a
real change, because a no-op update intentionally writes no audit row.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from factories import login, make_user
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.user import User
from release_manager.services import users as user_service

TEMP = "temporary-pass-phrase"  # noqa: S105 (test fixture value)


@dataclass(frozen=True)
class Context:
    """Pre-made rows a case can target. Extend (don't replace) when adding routes."""

    actor: User
    target: User


@dataclass(frozen=True)
class RouteCase:
    id: str
    method: str
    path: Callable[[Context], str]
    payload: Callable[[Context], dict[str, Any]]
    expected_action: str


MUTATING_ROUTES: list[RouteCase] = [
    RouteCase(
        id="create-user",
        method="POST",
        path=lambda ctx: "/api/v1/users",
        payload=lambda ctx: {
            "username": "newuser",
            "display_name": "New User",
            "role": "reader",
            "temporary_password": TEMP,
        },
        expected_action=audit_actions.USER_CREATED,
    ),
    RouteCase(
        id="update-user",
        method="PATCH",
        path=lambda ctx: f"/api/v1/users/{ctx.target.id}",
        payload=lambda ctx: {"row_version": ctx.target.row_version, "role": "contributor"},
        expected_action=audit_actions.USER_UPDATED,
    ),
    RouteCase(
        id="reset-password",
        method="POST",
        path=lambda ctx: f"/api/v1/users/{ctx.target.id}/reset-password",
        payload=lambda ctx: {"temporary_password": TEMP},
        expected_action=audit_actions.USER_PASSWORD_RESET,
    ),
]


def _count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(AuditEvent)) or 0


@pytest.mark.parametrize("case", MUTATING_ROUTES, ids=lambda c: c.id)
def test_every_mutating_route_writes_exactly_one_audit_event(
    case: RouteCase, client: TestClient, db_session: Session
) -> None:
    actor = make_user(db_session, username="root", role=Role.ADMIN)
    target = make_user(db_session, username="target", role=Role.READER)
    ctx = Context(actor=actor, target=target)
    csrf = login(client, "root")
    before = _count(db_session)
    last_id = db_session.scalar(select(func.max(AuditEvent.id))) or 0

    response = client.request(
        case.method, case.path(ctx), json=case.payload(ctx), headers={"X-CSRF-Token": csrf}
    )

    assert response.status_code in (200, 201), response.text
    assert _count(db_session) == before + 1
    new = db_session.scalars(select(AuditEvent).where(AuditEvent.id > last_id)).one()
    assert new.action == case.expected_action
    assert new.actor_user_id == actor.id


def test_audit_failure_rolls_back_change(
    client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_user(db_session, username="root", role=Role.ADMIN)
    csrf = login(client, "root")

    def boom(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("audit store unavailable")

    # Patch where services/users.py looks it up.
    monkeypatch.setattr(user_service.audit, "record", boom)
    # Same app and db override as `client`, but surface server errors as 500 responses.
    quiet = TestClient(client.app, raise_server_exceptions=False)
    quiet.cookies.update(client.cookies)

    response = quiet.post(
        "/api/v1/users",
        json={
            "username": "carol",
            "display_name": "Carol",
            "role": "reader",
            "temporary_password": TEMP,
        },
        headers={"X-CSRF-Token": csrf},
    )

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    assert db_session.scalar(select(User).where(User.username == "carol")) is None
