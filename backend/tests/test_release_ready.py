"""Marking a release ready, and moving it back to planning."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_destination
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.release import Release
from release_manager.models.user import User

VERSION = "2523"
BASE = f"/api/v1/releases/{VERSION}"
NOT_PLANNING = "Only a release in planning can be marked ready."
NOT_READY = "Only a ready release can go back to planning."
STALE = "This release was changed by someone else. Reload and try again."


def _setup(client: TestClient, db: Session, status: str = "planning") -> str:
    """Admin signed in, with one release in `status`; returns the CSRF token."""
    csrf = admin_login(client, db)
    admin = db.scalars(select(User).where(User.username == "root")).one()
    db.add(
        Release(
            version=VERSION,
            branch=VERSION,
            status=status,
            created_by=admin.id,
            owner_id=admin.id,
        )
    )
    db.commit()
    return csrf


def _release(db: Session) -> Release:
    db.expire_all()
    return db.scalars(select(Release).where(Release.version == VERSION)).one()


def _post(client: TestClient, csrf: str, path: str, **body: Any) -> Any:
    return client.post(f"{BASE}/{path}", json=body, headers=csrf_headers(csrf))


def _moves(db: Session) -> list[AuditEvent]:
    db.expire_all()
    actions = (audit_actions.RELEASE_MARKED_READY, audit_actions.RELEASE_RETURNED_TO_PLANNING)
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action.in_(actions)).order_by(AuditEvent.id))
    )


def _assert_refused(response: Any, code: str, message: str) -> None:
    assert response.status_code == 409, response.text
    assert response.json()["error"] == {"code": code, "message": message}


@pytest.mark.parametrize(
    ("path", "before", "after", "action"),
    [
        ("ready", "planning", "ready", "release.marked_ready"),
        ("planning", "ready", "planning", "release.returned_to_planning"),
    ],
    ids=["mark-ready", "back-to-planning"],
)
def test_move_bumps_row_version_and_audits_once(
    client: TestClient, db_session: Session, path: str, before: str, after: str, action: str
) -> None:
    csrf = _setup(client, db_session, before)

    response = _post(client, csrf, path, row_version=1)

    assert response.status_code == 200, response.text
    assert (response.json()["status"], response.json()["row_version"]) == (after, 2)
    release = _release(db_session)
    assert (release.status, release.row_version) == (after, 2)
    [event] = _moves(db_session)
    assert event.action == action
    assert event.changes == {"status": {"from": before, "to": after}}
    assert event.release_id == release.id


@pytest.mark.parametrize("path", ["ready", "planning"])
@pytest.mark.parametrize("status", ["completed", "cancelled"])
@pytest.mark.parametrize("row_version", [1, 0], ids=["current", "stale"])
def test_move_refused_on_read_only_release(
    client: TestClient, db_session: Session, path: str, status: str, row_version: int
) -> None:
    csrf = _setup(client, db_session, status)

    _assert_refused(
        _post(client, csrf, path, row_version=row_version),
        "release_read_only",
        f"This release is {status}, so it can't be changed.",
    )

    release = _release(db_session)
    assert (release.status, release.row_version) == (status, 1)
    assert _moves(db_session) == []


@pytest.mark.parametrize(
    ("path", "status", "message"),
    [
        ("ready", "ready", NOT_PLANNING),
        ("ready", "in_progress", NOT_PLANNING),
        ("planning", "planning", NOT_READY),
        ("planning", "in_progress", NOT_READY),
    ],
)
def test_move_refused_from_other_statuses(
    client: TestClient, db_session: Session, path: str, status: str, message: str
) -> None:
    csrf = _setup(client, db_session, status)

    _assert_refused(_post(client, csrf, path, row_version=1), "invalid_transition", message)

    release = _release(db_session)
    assert (release.status, release.row_version) == (status, 1)
    assert _moves(db_session) == []


@pytest.mark.parametrize(("path", "status"), [("ready", "planning"), ("planning", "ready")])
def test_stale_row_version_refused(
    client: TestClient, db_session: Session, path: str, status: str
) -> None:
    csrf = _setup(client, db_session, status)

    _assert_refused(_post(client, csrf, path, row_version=0), "stale_row_version", STALE)

    assert _release(db_session).status == status
    assert _moves(db_session) == []


def test_mark_ready_twice_audits_once(client: TestClient, db_session: Session) -> None:
    csrf = _setup(client, db_session)
    first = _post(client, csrf, "ready", row_version=1)

    second = _post(client, csrf, "ready", row_version=first.json()["row_version"])

    _assert_refused(second, "invalid_transition", NOT_PLANNING)
    assert len(_moves(db_session)) == 1


def test_back_to_planning_refused_once_started(client: TestClient, db_session: Session) -> None:
    """Starting doesn't bump row_version, so only the status check can catch this race."""
    csrf = _setup(client, db_session, "ready")
    release = _release(db_session)
    release.status = "in_progress"
    db_session.commit()

    response = _post(client, csrf, "planning", row_version=1)

    _assert_refused(response, "invalid_transition", NOT_READY)
    assert _release(db_session).status == "in_progress"


def test_cancel_from_ready(client: TestClient, db_session: Session) -> None:
    csrf = _setup(client, db_session, "ready")

    response = _post(client, csrf, "cancel", row_version=1, reason="Pulled")

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "cancelled"


def test_ready_release_is_writable(client: TestClient, db_session: Session) -> None:
    csrf = _setup(client, db_session, "ready")

    response = client.patch(
        BASE, json={"row_version": 1, "summary_md": "Late note"}, headers=csrf_headers(csrf)
    )

    assert response.status_code == 200, response.text
    assert (response.json()["status"], response.json()["summary_md"]) == ("ready", "Late note")


def test_reopened_unstarted_release_needs_marking_ready_again(
    client: TestClient, db_session: Session
) -> None:
    csrf = _setup(client, db_session, "ready")
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    rd = _post(client, csrf, "destinations", destination_id=str(europe.id))
    assert rd.status_code == 201, rd.text
    added = _post(
        client, csrf, "runbook/steps", title="Flush cache", destination_ids=[rd.json()["id"]]
    )
    assert added.status_code == 201, added.text
    tick = f"runbook/steps/{added.json()[0]['id']}/status"

    def move(path: str, **body: Any) -> str:
        row_version = _release(db_session).row_version
        response = _post(client, csrf, path, row_version=row_version, **body)
        assert response.status_code == 200, response.text
        status: str = response.json()["status"]
        return status

    assert move("cancel", reason="Pulled") == "cancelled"
    assert move("reopen", reason="Back on") == "planning"
    _assert_refused(
        _post(client, csrf, tick, **{"from": "not_started", "to": "done"}),
        "release_in_planning",
        "Steps can be recorded once this release is marked ready.",
    )

    assert move("ready") == "ready"
    ticked = _post(client, csrf, tick, **{"from": "not_started", "to": "done"})
    assert ticked.status_code == 200, ticked.text
    assert _release(db_session).status == "in_progress"
