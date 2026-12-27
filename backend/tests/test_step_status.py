"""Step status changes and notes (Slice 5, Task 2)."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_destination, while_planning
from factories import login, make_user
from release_manager.domain import audit_actions
from release_manager.domain.releases import REASON_MESSAGE
from release_manager.domain.roles import Role
from release_manager.domain.runbooks import STALE_STEP_MESSAGE
from release_manager.domain.step_status import REASON_NOT_ALLOWED_MESSAGE, STALE_STATUS_MESSAGE
from release_manager.models.audit import AuditEvent
from release_manager.models.destination import Destination
from release_manager.models.release import Release
from release_manager.models.template_step import TemplateStep
from release_manager.models.user import User

RELEASES = "/api/v1/releases"
VERSION = "2524"
BASE = f"{RELEASES}/{VERSION}"


# --- helpers -------------------------------------------------------------------------------


def _admin(client: TestClient, db: Session) -> tuple[str, User]:
    csrf = admin_login(client, db)
    admin = db.scalars(select(User).where(User.username == "root")).one()
    return csrf, admin


def _make_release(db: Session, creator: User, status: str = "ready") -> Release:
    release = Release(
        version=VERSION, branch=VERSION, status=status, created_by=creator.id, owner_id=creator.id
    )
    db.add(release)
    db.flush()
    return release


def _rd(client: TestClient, db: Session, csrf: str, destination: Destination) -> str:
    with while_planning(db, VERSION):
        response = client.post(
            f"{BASE}/destinations",
            json={"destination_id": str(destination.id)},
            headers=csrf_headers(csrf),
        )
    assert response.status_code == 201, response.text
    rd_id: str = response.json()["id"]
    return rd_id


def _ad_hoc(client: TestClient, db: Session, csrf: str, title: str, rd: str) -> dict[str, Any]:
    with while_planning(db, VERSION):
        response = client.post(
            f"{BASE}/runbook/steps",
            json={"title": title, "destination_ids": [rd]},
            headers=csrf_headers(csrf),
        )
    assert response.status_code == 201, response.text
    [step] = response.json()
    assert isinstance(step, dict)
    return step


def _status(
    client: TestClient, csrf: str, step_id: str, frm: str, to: str, reason: str | None = None
) -> Any:
    body: dict[str, Any] = {"from": frm, "to": to}
    if reason is not None:
        body["reason"] = reason
    return client.post(
        f"{BASE}/runbook/steps/{step_id}/status", json=body, headers=csrf_headers(csrf)
    )


def _ok(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _notes(client: TestClient, csrf: str, step_id: str, notes_md: str, row_version: int) -> Any:
    return client.patch(
        f"{BASE}/runbook/steps/{step_id}/notes",
        json={"notes_md": notes_md, "row_version": row_version},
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


def _setup(client: TestClient, db: Session, status: str = "ready") -> tuple[str, User, str]:
    """Admin signed in, a release marked ready with one destination (Europe)."""
    csrf, admin = _admin(client, db)
    _make_release(db, admin, status)
    europe = make_destination(db, "Europe", "EU", 1)
    db.commit()
    return csrf, admin, _rd(client, db, csrf, europe)


def _runbook_step(client: TestClient, step_id: str) -> dict[str, Any]:
    response = client.get(f"{BASE}/runbook")
    assert response.status_code == 200, response.text
    for book in response.json()["destinations"]:
        for steps in book["phases"].values():
            for step in steps:
                if step["id"] == step_id:
                    assert isinstance(step, dict)
                    return step
    raise AssertionError(f"step {step_id} not in runbook")


def _person(user: User) -> dict[str, str]:
    return {"id": str(user.id), "display_name": user.display_name}


# --- stamping ------------------------------------------------------------------------------


def test_done_from_not_started_stamps_start_and_completion_together(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    assert step["status"] == "not_started"
    assert step["started"] is None
    assert step["has_started"] is False

    body = _ok(_status(client, csrf, step["id"], "not_started", "done"))

    out = body["step"]
    assert out["status"] == "done"
    assert out["status_reason"] is None
    assert out["started"] is not None
    assert out["started"] == out["completed"]
    assert out["started"]["by"] == _person(admin)
    assert out["last_failed"] is None
    assert out["has_started"] is True


def test_start_then_done_keeps_start(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)

    started = _ok(_status(client, csrf, step["id"], "not_started", "in_progress"))["step"]
    done = _ok(_status(client, csrf, step["id"], "in_progress", "done"))["step"]

    assert started["status"] == "in_progress"
    assert started["completed"] is None
    assert done["started"] == started["started"]
    assert done["completed"]["at"] > done["started"]["at"]


@pytest.mark.parametrize("to", ["skipped", "failed"])
@pytest.mark.parametrize("reason", [None, "", "   ", "x" * 501])
def test_skip_and_fail_require_reason(
    client: TestClient, db_session: Session, to: str, reason: str | None
) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)

    response = _status(client, csrf, step["id"], "not_started", to, reason)

    assert response.status_code == 422, response.text
    error = _error(response)
    assert error["code"] == "validation_error"
    assert error["fields"] == [{"field": "reason", "message": REASON_MESSAGE}]
    assert _runbook_step(client, step["id"])["status"] == "not_started"
    assert _audits(db_session, audit_actions.RELEASE_STEP_STATUS_CHANGED) == []


def test_skip_reason_is_trimmed_and_recorded(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)

    out = _ok(_status(client, csrf, step["id"], "not_started", "skipped", "  Not needed "))["step"]

    assert out["status"] == "skipped"
    assert out["status_reason"] == "Not needed"
    assert out["completed"] is not None
    [event] = _audits(db_session, audit_actions.RELEASE_STEP_STATUS_CHANGED)
    assert event.changes == {
        "step": "Flush cache",
        "destination": "Europe",
        "status": {"from": "not_started", "to": "skipped"},
        "reason": "Not needed",
    }


def test_reason_refused_for_done(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)

    response = _status(client, csrf, step["id"], "not_started", "done", "Because")

    assert response.status_code == 422, response.text
    assert _error(response)["fields"] == [
        {"field": "reason", "message": "Only a skip or a failure takes a reason."}
    ]
    assert REASON_NOT_ALLOWED_MESSAGE == "Only a skip or a failure takes a reason."
    # An empty or blank reason means "none" and is fine.
    out = _ok(_status(client, csrf, step["id"], "not_started", "done", "  "))["step"]
    assert out["status_reason"] is None
    [event] = _audits(db_session, audit_actions.RELEASE_STEP_STATUS_CHANGED)
    assert "reason" not in (event.changes or {})


def test_fail_records_history_and_resolve_keeps_it(client: TestClient, db_session: Session) -> None:
    csrf, admin, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)

    failed = _ok(_status(client, csrf, step["id"], "not_started", "failed", "Timed out"))["step"]
    assert failed["status"] == "failed"
    assert failed["status_reason"] == "Timed out"
    assert failed["last_failure_reason"] == "Timed out"
    assert failed["last_failed"]["by"] == _person(admin)
    assert failed["started"]["at"] == failed["last_failed"]["at"]
    assert failed["completed"] is None

    retry = _ok(_status(client, csrf, step["id"], "failed", "in_progress"))["step"]
    done = _ok(_status(client, csrf, step["id"], "in_progress", "done"))["step"]

    for out in (retry, done):
        assert out["status_reason"] is None
        assert out["last_failed"] == failed["last_failed"]
        assert out["last_failure_reason"] == "Timed out"
        assert out["started"] == failed["started"]
    assert done["status"] == "done"
    assert done["completed"] is not None


def test_undo_to_not_started_clears_stamps_keeps_failure(
    client: TestClient, db_session: Session
) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    failed = _ok(_status(client, csrf, step["id"], "not_started", "failed", "Timed out"))["step"]
    _ok(_status(client, csrf, step["id"], "failed", "in_progress"))

    undone = _ok(_status(client, csrf, step["id"], "in_progress", "not_started"))["step"]

    assert undone["status"] == "not_started"
    assert undone["status_reason"] is None
    assert undone["started"] is None
    assert undone["completed"] is None
    assert undone["last_failed"] == failed["last_failed"]
    assert undone["last_failure_reason"] == "Timed out"
    assert undone["has_started"] is True


def test_invalid_transition_409(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    _ok(_status(client, csrf, step["id"], "not_started", "skipped", "Not needed"))

    response = _status(client, csrf, step["id"], "skipped", "done")

    assert response.status_code == 409, response.text
    assert _error(response) == {
        "code": "invalid_transition",
        "message": "This step can't go from skipped to done.",
    }
    same = _status(client, csrf, step["id"], "skipped", "skipped", "Again")
    assert same.status_code == 409
    assert _error(same)["code"] == "invalid_transition"


def test_double_done_is_stale_and_audits_once(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)

    first = _status(client, csrf, step["id"], "not_started", "done")
    second = _status(client, csrf, step["id"], "not_started", "done")

    assert first.status_code == 200, first.text
    assert second.status_code == 409, second.text
    assert _error(second) == {"code": "stale_row_version", "message": STALE_STATUS_MESSAGE}
    assert len(_audits(db_session, audit_actions.RELEASE_STEP_STATUS_CHANGED)) == 1


def test_unknown_step_404(client: TestClient, db_session: Session) -> None:
    csrf, _, _ = _setup(client, db_session)

    response = _status(client, csrf, "00000000-0000-0000-0000-000000000000", "not_started", "done")

    assert response.status_code == 404


# --- versions and release start ------------------------------------------------------------


def test_status_does_not_bump_step_row_version(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    assert step["row_version"] == 1

    out = _ok(_status(client, csrf, step["id"], "not_started", "in_progress"))["step"]
    assert out["row_version"] == 1

    saved = _notes(client, csrf, step["id"], "Cache flushed on node 2", 1)
    assert saved.status_code == 200, saved.text
    assert saved.json()["row_version"] == 2
    assert saved.json()["status"] == "in_progress"


def test_first_tick_starts_release_and_bumps_row_version_once(
    client: TestClient, db_session: Session
) -> None:
    csrf, _, eu = _setup(client, db_session)
    first = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    second = _ad_hoc(client, db_session, csrf, "Warm cache", eu)
    db_session.expire_all()
    release = db_session.scalars(select(Release).where(Release.version == VERSION)).one()
    row_version = release.row_version

    body = _ok(_status(client, csrf, first["id"], "not_started", "in_progress"))

    assert body["release"] == {"status": "in_progress", "row_version": row_version + 1}
    [started] = _audits(db_session, audit_actions.RELEASE_STARTED)
    assert started.changes == {"status": {"from": "ready", "to": "in_progress"}}
    assert started.release_id == release.id

    _ok(_status(client, csrf, second["id"], "not_started", "done"))
    _ok(_status(client, csrf, first["id"], "in_progress", "not_started"))
    assert len(_audits(db_session, audit_actions.RELEASE_STARTED)) == 1
    db_session.expire_all()
    release = db_session.scalars(select(Release).where(Release.version == VERSION)).one()
    # No automatic move backwards.
    assert (release.status, release.row_version) == ("in_progress", row_version + 1)


@pytest.mark.parametrize("status", ["cancelled", "completed"])
def test_status_on_read_only_release_409(
    client: TestClient, db_session: Session, status: str
) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    release = db_session.scalars(select(Release).where(Release.version == VERSION)).one()
    release.status = status
    db_session.commit()

    tick = _status(client, csrf, step["id"], "not_started", "done")
    notes = _notes(client, csrf, step["id"], "Too late", 1)

    for response in (tick, notes):
        assert response.status_code == 409, response.text
        assert _error(response)["code"] == "release_read_only"
    assert _audits(db_session, audit_actions.RELEASE_STEP_STATUS_CHANGED) == []


@pytest.mark.parametrize(
    ("to", "reason"),
    [("in_progress", None), ("done", None), ("skipped", "Not needed"), ("failed", "Timed out")],
)
def test_status_refused_in_planning(
    client: TestClient, db_session: Session, to: str, reason: str | None
) -> None:
    csrf, _, eu = _setup(client, db_session, "planning")
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)

    response = _status(client, csrf, step["id"], "not_started", to, reason)

    assert response.status_code == 409, response.text
    assert _error(response) == {
        "code": "release_in_planning",
        "message": "Steps can be recorded once this release is marked ready.",
    }
    after = _runbook_step(client, step["id"])
    assert after["status"] == "not_started"
    assert (after["started"], after["completed"], after["last_failed"]) == (None, None, None)
    db_session.expire_all()
    release = db_session.scalars(select(Release).where(Release.version == VERSION)).one()
    assert release.status == "planning"
    assert _audits(db_session, audit_actions.RELEASE_STEP_STATUS_CHANGED) == []
    assert _audits(db_session, audit_actions.RELEASE_STARTED) == []


# --- permissions ---------------------------------------------------------------------------


def test_status_role_matrix(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    make_user(db_session, username="rita", role=Role.RELEASE_ADMIN)
    make_user(db_session, username="carol", role=Role.CONTRIBUTOR)
    make_user(db_session, username="reed", role=Role.READER)
    db_session.commit()
    steps = {
        name: _ad_hoc(client, db_session, csrf, f"Step {name}", eu)
        for name in ("root", "rita", "carol")
    }
    reader_target = _ad_hoc(client, db_session, csrf, "Step reed", eu)

    for name, step in steps.items():
        client.cookies.clear()
        token = login(client, name)
        out = _ok(_status(client, token, step["id"], "not_started", "done"))["step"]
        assert out["completed"]["by"]["display_name"] == name.title()

    client.cookies.clear()
    reader = login(client, "reed")
    tick = _status(client, reader, reader_target["id"], "not_started", "done")
    notes = _notes(client, reader, reader_target["id"], "Nope", 1)
    for response in (tick, notes):
        assert response.status_code == 403, response.text
        assert _error(response)["code"] == "forbidden"


# --- notes ---------------------------------------------------------------------------------


def test_contributor_edits_notes_on_any_step(client: TestClient, db_session: Session) -> None:
    # In planning: the runbook is being prepared, so notes work before steps can be recorded.
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin, status="planning")
    db_session.add(TemplateStep(phase="pre_deployment", position=1, title="Backup"))
    europe = make_destination(db_session, "Europe", "EU", 1)
    make_user(db_session, username="carol", role=Role.CONTRIBUTOR)
    db_session.commit()
    eu = _rd(client, db_session, csrf, europe)
    admins_step = _ad_hoc(client, db_session, csrf, "Admin's", eu)
    template_step = next(
        s
        for book in client.get(f"{BASE}/runbook").json()["destinations"]
        for s in book["phases"]["pre_deployment"]
    )

    client.cookies.clear()
    carol = login(client, "carol")
    for step in (admins_step, template_step):
        response = _notes(client, carol, step["id"], f"Checked {step['title']}", 1)
        assert response.status_code == 200, response.text
        assert response.json()["notes_md"] == f"Checked {step['title']}"
        assert response.json()["row_version"] == 2

    events = _audits(db_session, audit_actions.RELEASE_STEP_UPDATED)
    assert [e.changes for e in events] == [
        {
            "notes_md": {"from": "", "to": "Checked Admin's"},
            "step": "Admin's",
            "destination": "Europe",
        },
        {
            "notes_md": {"from": "", "to": "Checked Backup"},
            "step": "Backup",
            "destination": "Europe",
        },
    ]
    # The Slice 4 PATCH keeps its own rule: Contributors still can't retitle others' steps.
    denied = client.patch(
        f"{BASE}/runbook/steps/{admins_step['id']}",
        json={"row_version": 2, "title": "Hijacked"},
        headers=csrf_headers(carol),
    )
    assert denied.status_code == 403


def test_notes_record_who_last_edited_them(client: TestClient, db_session: Session) -> None:
    csrf, admin, eu = _setup(client, db_session, "planning")
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    assert step["notes_updated"] is None

    saved = _notes(client, csrf, step["id"], "Cache flushed on node 2", 1)

    assert saved.status_code == 200, saved.text
    stamp = saved.json()["notes_updated"]
    assert stamp["by"] == _person(admin)
    assert stamp["at"]
    assert _runbook_step(client, step["id"])["notes_updated"] == stamp

    # A retitle leaves the notes' stamp alone; clearing the notes clears it.
    retitled = client.patch(
        f"{BASE}/runbook/steps/{step['id']}",
        json={"title": "Flush caches", "row_version": 2},
        headers=csrf_headers(csrf),
    )
    assert retitled.status_code == 200, retitled.text
    assert retitled.json()["notes_updated"] == stamp
    cleared = _notes(client, csrf, step["id"], "", 3)
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["notes_updated"] is None


def test_notes_stamp_through_step_patch_and_add(client: TestClient, db_session: Session) -> None:
    csrf, admin, eu = _setup(client, db_session, "planning")
    # Notes given when the step is added carry the adder's stamp.
    added = client.post(
        f"{BASE}/runbook/steps",
        json={"title": "Flush cache", "notes_md": "Pre-noted", "destination_ids": [eu]},
        headers=csrf_headers(csrf),
    )
    assert added.status_code == 201, added.text
    [step] = added.json()
    assert step["notes_updated"]["by"] == _person(admin)

    # Whitespace is no notes: the step PATCH clears the stamp with them.
    cleared = client.patch(
        f"{BASE}/runbook/steps/{step['id']}",
        json={"notes_md": "   ", "row_version": 1},
        headers=csrf_headers(csrf),
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["notes_updated"] is None


def test_notes_stale_409(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    assert _notes(client, csrf, step["id"], "First", 1).status_code == 200

    response = _notes(client, csrf, step["id"], "Second", 1)

    assert response.status_code == 409, response.text
    assert _error(response) == {"code": "stale_row_version", "message": STALE_STEP_MESSAGE}


def test_notes_noop_no_audit(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    before = len(_audits(db_session, audit_actions.RELEASE_STEP_UPDATED))

    response = _notes(client, csrf, step["id"], "", 1)

    assert response.status_code == 200, response.text
    assert response.json()["row_version"] == 1
    assert len(_audits(db_session, audit_actions.RELEASE_STEP_UPDATED)) == before


def test_notes_markdown_rule(client: TestClient, db_session: Session) -> None:
    csrf, _, eu = _setup(client, db_session)
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)

    response = _notes(client, csrf, step["id"], "x" * 20_001, 1)

    assert response.status_code == 422, response.text
    assert [f["field"] for f in _error(response)["fields"]] == ["notes_md"]


# --- read models ---------------------------------------------------------------------------


def test_status_response_carries_progress_and_release(
    client: TestClient, db_session: Session
) -> None:
    csrf, _, eu = _setup(client, db_session)
    first = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    second = _ad_hoc(client, db_session, csrf, "Warm cache", eu)

    body = _ok(_status(client, csrf, first["id"], "not_started", "done"))

    assert set(body) == {"step", "destination", "release"}
    progress = body["destination"]
    assert progress["id"] == eu
    assert (progress["status"], progress["done_count"], progress["total_count"]) == (
        "in_progress",
        1,
        2,
    )
    assert progress["started_at"] == body["step"]["started"]["at"]
    assert progress["completed_at"] is None
    assert set(body["release"]) == {"status", "row_version"}

    failed = _ok(_status(client, csrf, second["id"], "not_started", "failed", "Boom"))
    assert failed["destination"]["status"] == "failed_attention"
    assert failed["destination"]["done_count"] == 1

    finished = _ok(_status(client, csrf, second["id"], "failed", "skipped", "Not needed"))
    progress = finished["destination"]
    assert (progress["status"], progress["done_count"], progress["total_count"]) == (
        "completed",
        2,
        2,
    )
    assert progress["completed_at"] == finished["step"]["completed"]["at"]
    assert finished["release"]["status"] == "in_progress"


def test_runbook_read_shows_people_to_reader(client: TestClient, db_session: Session) -> None:
    csrf, admin, eu = _setup(client, db_session)
    make_user(db_session, username="reed", role=Role.READER)
    db_session.commit()
    step = _ad_hoc(client, db_session, csrf, "Flush cache", eu)
    _ok(_status(client, csrf, step["id"], "not_started", "failed", "Timed out"))

    client.cookies.clear()
    login(client, "reed")
    seen = _runbook_step(client, step["id"])

    assert seen["status"] == "failed"
    assert seen["status_reason"] == "Timed out"
    assert seen["started"]["by"] == _person(admin)
    assert seen["last_failed"]["by"] == _person(admin)
    assert seen["last_failure_reason"] == "Timed out"
    assert seen["completed"] is None
    assert seen["has_started"] is True
