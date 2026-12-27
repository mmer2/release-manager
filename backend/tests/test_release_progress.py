"""Destination progress, Mark complete and the Reopen rule (Slice 5, Task 3)."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_destination, while_planning
from factories import login, make_user
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.destination import Destination
from release_manager.models.release import Release
from release_manager.models.user import User

RELEASES = "/api/v1/releases"
VERSION = "2525"
BASE = f"{RELEASES}/{VERSION}"
STALE_RELEASE = "This release was changed by someone else. Reload and try again."
PROGRESS_KEYS = {"status", "done_count", "total_count", "started_at", "completed_at"}


# --- helpers -------------------------------------------------------------------------------


def _admin(client: TestClient, db: Session) -> tuple[str, User]:
    csrf = admin_login(client, db)
    admin = db.scalars(select(User).where(User.username == "root")).one()
    return csrf, admin


def _make_release(
    db: Session, creator: User, version: str = VERSION, status: str = "ready"
) -> Release:
    release = Release(
        version=version, branch=version, status=status, created_by=creator.id, owner_id=creator.id
    )
    db.add(release)
    db.flush()
    return release


def _rd(
    client: TestClient, db: Session, csrf: str, destination: Destination, version: str = VERSION
) -> str:
    with while_planning(db, version):
        response = client.post(
            f"{RELEASES}/{version}/destinations",
            json={"destination_id": str(destination.id)},
            headers=csrf_headers(csrf),
        )
    assert response.status_code == 201, response.text
    rd_id: str = response.json()["id"]
    return rd_id


def _ad_hoc(client: TestClient, db: Session, csrf: str, title: str, rd: str) -> str:
    with while_planning(db, VERSION):
        response = client.post(
            f"{BASE}/runbook/steps",
            json={"title": title, "destination_ids": [rd]},
            headers=csrf_headers(csrf),
        )
    assert response.status_code == 201, response.text
    step_id: str = response.json()[0]["id"]
    return step_id


def _status(
    client: TestClient, csrf: str, step_id: str, frm: str, to: str, reason: str | None = None
) -> dict[str, Any]:
    body: dict[str, Any] = {"from": frm, "to": to}
    if reason is not None:
        body["reason"] = reason
    response = client.post(
        f"{BASE}/runbook/steps/{step_id}/status", json=body, headers=csrf_headers(csrf)
    )
    assert response.status_code == 200, response.text
    out: dict[str, Any] = response.json()
    return out


def _release(client: TestClient, version: str = VERSION) -> dict[str, Any]:
    response = client.get(f"{RELEASES}/{version}")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _complete(client: TestClient, csrf: str, row_version: int | None = None) -> Any:
    if row_version is None:
        row_version = _release(client)["row_version"]
    return client.post(
        f"{BASE}/complete", json={"row_version": row_version}, headers=csrf_headers(csrf)
    )


def _transition(client: TestClient, csrf: str, action: str, version: str = VERSION) -> Any:
    return client.post(
        f"{RELEASES}/{version}/{action}",
        json={"row_version": _release(client, version)["row_version"], "reason": "Because"},
        headers=csrf_headers(csrf),
    )


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def _error(response: Any) -> dict[str, Any]:
    error: dict[str, Any] = response.json()["error"]
    return error


def _runbook_destination(client: TestClient, rd: str) -> dict[str, Any]:
    response = client.get(f"{BASE}/runbook")
    assert response.status_code == 200, response.text
    [book] = [b for b in response.json()["destinations"] if b["id"] == rd]
    assert isinstance(book, dict)
    return book


def _release_destination(client: TestClient, rd: str) -> dict[str, Any]:
    [out] = [d for d in _release(client)["destinations"] if d["id"] == rd]
    assert isinstance(out, dict)
    return out


def _progress(out: dict[str, Any]) -> tuple[str, int, int]:
    return out["status"], out["done_count"], out["total_count"]


def _setup(client: TestClient, db: Session) -> tuple[str, User, str]:
    """Admin signed in, a planning release with one destination (Europe) and no steps."""
    csrf, admin = _admin(client, db)
    _make_release(db, admin)
    europe = make_destination(db, "Europe", "EU", 1)
    db.commit()
    return csrf, admin, _rd(client, db, csrf, europe)


# --- progress ------------------------------------------------------------------------------


def test_destination_progress_counts_skipped_as_finished(
    client: TestClient, db_session: Session
) -> None:
    csrf, _, eu = _setup(client, db_session)
    first = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    second = _ad_hoc(client, db_session, csrf, "Warm cache", eu)
    book = _runbook_destination(client, eu)
    assert PROGRESS_KEYS <= set(book)
    assert _progress(book) == ("not_started", 0, 2)
    assert book["started_at"] is None

    _status(client, csrf, first, "not_started", "skipped", "Not needed")
    assert _progress(_runbook_destination(client, eu)) == ("in_progress", 1, 2)
    done = _status(client, csrf, second, "not_started", "done")

    for out in (_runbook_destination(client, eu), _release_destination(client, eu)):
        assert PROGRESS_KEYS <= set(out)
        assert _progress(out) == ("completed", 2, 2)
        assert out["completed_at"] == done["step"]["completed"]["at"]
        assert out["started_at"] is not None


def test_zero_step_destination_is_not_started_and_blocks_complete(
    client: TestClient, db_session: Session
) -> None:
    csrf, _, eu = _setup(client, db_session)
    release = db_session.scalars(select(Release).where(Release.version == VERSION)).one()
    release.status = "in_progress"
    db_session.commit()

    out = _release_destination(client, eu)
    assert _progress(out) == ("not_started", 0, 0)
    assert (out["started_at"], out["completed_at"]) == (None, None)
    assert _release(client)["can_complete"] is False

    response = _complete(client, csrf)
    assert response.status_code == 409, response.text
    assert _error(response) == {
        "code": "not_ready",
        "message": "Every destination must be done first.",
    }


def test_release_without_destinations_is_not_ready(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin, status="in_progress")
    db_session.commit()

    assert _release(client)["can_complete"] is False
    response = _complete(client, csrf)
    assert response.status_code == 409
    assert _error(response)["code"] == "not_ready"


def test_failed_step_blocks_complete_and_no_auto_complete(
    client: TestClient, db_session: Session
) -> None:
    csrf, _, eu = _setup(client, db_session)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    au = _rd(client, db_session, csrf, australia)
    eu_step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    au_step = _ad_hoc(client, db_session, csrf, "Flush cache", au)
    _status(client, csrf, eu_step, "not_started", "done")
    _status(client, csrf, au_step, "not_started", "failed", "Timed out")

    release = _release(client)
    assert release["can_complete"] is False
    assert _progress(_release_destination(client, eu)) == ("completed", 1, 1)
    assert _progress(_release_destination(client, au)) == ("failed_attention", 0, 1)
    response = _complete(client, csrf)
    assert response.status_code == 409
    assert _error(response)["code"] == "not_ready"

    resolved = _status(client, csrf, au_step, "failed", "done")

    assert resolved["release"]["status"] == "in_progress"
    release = _release(client)
    assert (release["status"], release["can_complete"]) == ("in_progress", True)
    assert release["completed_at"] is None
    assert _audits(db_session, audit_actions.RELEASE_COMPLETED) == []
    assert _complete(client, csrf).status_code == 200


# --- mark complete -------------------------------------------------------------------------


def _ready(client: TestClient, db: Session) -> tuple[str, User, str]:
    """An in-progress release whose only destination is done."""
    csrf, admin, eu = _setup(client, db)
    step = _ad_hoc(client, db, csrf, "Flush cache", eu)
    _status(client, csrf, step, "not_started", "done")
    return csrf, admin, step


def test_complete_sets_completed_at_by_and_locks(client: TestClient, db_session: Session) -> None:
    csrf, admin, step = _ready(client, db_session)
    before = _release(client)

    response = _complete(client, csrf, before["row_version"])

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "completed"
    assert body["row_version"] == before["row_version"] + 1
    assert body["completed_at"] is not None
    assert body["completed_by"] == {"id": str(admin.id), "display_name": "Root"}
    [event] = _audits(db_session, audit_actions.RELEASE_COMPLETED)
    assert event.changes == {"status": {"from": "in_progress", "to": "completed"}}
    assert event.actor_user_id == admin.id
    assert _release(client)["completed_at"] == body["completed_at"]

    late = client.post(
        f"{BASE}/runbook/steps/{step}/status",
        json={"from": "done", "to": "in_progress"},
        headers=csrf_headers(csrf),
    )
    assert late.status_code == 409
    assert _error(late)["code"] == "release_read_only"


@pytest.mark.parametrize("status", ["planning", "ready", "cancelled", "completed"])
def test_complete_requires_in_progress(
    client: TestClient, db_session: Session, status: str
) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin, status=status)
    db_session.commit()

    response = _complete(client, csrf)

    assert response.status_code == 409, response.text
    assert _error(response) == {
        "code": "invalid_transition",
        "message": "Only a release in progress can be marked complete.",
    }


def test_complete_stale_row_version_409(client: TestClient, db_session: Session) -> None:
    csrf, _, _ = _ready(client, db_session)
    row_version = _release(client)["row_version"]

    response = _complete(client, csrf, row_version - 1)

    assert response.status_code == 409, response.text
    assert _error(response) == {"code": "stale_row_version", "message": STALE_RELEASE}
    assert _release(client)["status"] == "in_progress"


def test_complete_role_matrix(client: TestClient, db_session: Session) -> None:
    _ready(client, db_session)
    make_user(db_session, username="carol", role=Role.CONTRIBUTOR)
    make_user(db_session, username="reed", role=Role.READER)
    make_user(db_session, username="rita", role=Role.RELEASE_ADMIN)
    db_session.commit()

    for name in ("carol", "reed"):
        client.cookies.clear()
        token = login(client, name)
        denied = _complete(client, token)
        assert denied.status_code == 403, name
        assert _error(denied)["code"] == "forbidden"

    client.cookies.clear()
    rita = login(client, "rita")
    assert _complete(client, rita).status_code == 200


# --- reopen --------------------------------------------------------------------------------


def test_reopen_goes_to_in_progress_when_any_step_started(
    client: TestClient, db_session: Session
) -> None:
    csrf, _, _ = _ready(client, db_session)
    assert _complete(client, csrf).status_code == 200

    response = _transition(client, csrf, "reopen")

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "in_progress"
    assert (body["completed_at"], body["completed_by"]) == (None, None)
    [event] = _audits(db_session, audit_actions.RELEASE_REOPENED)
    assert event.changes is not None
    assert event.changes["status"] == {"from": "completed", "to": "in_progress"}


def test_reopen_failure_history_alone_counts_as_started(
    client: TestClient, db_session: Session
) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    _status(client, csrf, step, "not_started", "failed", "Timed out")
    _status(client, csrf, step, "failed", "in_progress")
    _status(client, csrf, step, "in_progress", "not_started")
    assert _transition(client, csrf, "cancel").status_code == 200

    response = _transition(client, csrf, "reopen")

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "in_progress"


def test_reopen_goes_to_planning_when_none_started(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    assert _transition(client, csrf, "cancel").status_code == 200

    response = _transition(client, csrf, "reopen")

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "planning"
    assert (body["completed_at"], body["completed_by"]) == (None, None)


def test_reopen_cancelled_release_with_started_steps_is_in_progress(
    client: TestClient, db_session: Session
) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    _status(client, csrf, step, "not_started", "in_progress")
    assert _transition(client, csrf, "cancel").status_code == 200

    response = _transition(client, csrf, "reopen")

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "in_progress"


# --- read models ---------------------------------------------------------------------------


def test_releases_list_shows_destination_progress_in_name_order(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin, eu = _setup(client, db_session)
    _make_release(db_session, admin, version="empty")
    united_states = make_destination(db_session, "united states", "US", 3)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    us = _rd(client, db_session, csrf, united_states)
    au = _rd(client, db_session, csrf, australia)
    with while_planning(db_session, VERSION):
        client.patch(
            f"{BASE}/destinations/{au}",
            json={"planned_on": "2027-01-05"},
            headers=csrf_headers(csrf),
        )
    eu_step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    us_step = _ad_hoc(client, db_session, csrf, "Flush cache", us)
    _status(client, csrf, eu_step, "not_started", "done")
    _status(client, csrf, us_step, "not_started", "failed", "Timed out")

    response = client.get(RELEASES)

    assert response.status_code == 200, response.text
    by_version = {r["version"]: r for r in response.json()}
    assert by_version["empty"]["destinations"] == []
    assert by_version[VERSION]["destinations"] == [
        {
            "code": "AU",
            "status": "not_started",
            "done_count": 0,
            "total_count": 0,
            "planned_on": "2027-01-05",
        },
        {
            "code": "EU",
            "status": "in_progress",
            "done_count": 1,
            "total_count": 2,
            "planned_on": None,
        },
        {
            "code": "US",
            "status": "failed_attention",
            "done_count": 0,
            "total_count": 1,
            "planned_on": None,
        },
    ]


def test_release_detail_can_complete_flag(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    release = _release(client)
    assert release["can_complete"] is False
    assert (release["completed_at"], release["completed_by"]) == (None, None)

    _status(client, csrf, step, "not_started", "done")

    release = _release(client)
    assert release["can_complete"] is True
    assert release["status"] == "in_progress"
