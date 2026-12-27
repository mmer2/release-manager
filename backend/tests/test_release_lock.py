"""Once a release is ready its plan is settled: changing it means going back to planning."""

from dataclasses import dataclass
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_component, make_destination
from factories import signed_in_user_id
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.release import Release

VERSION = "2525"
BASE = f"/api/v1/releases/{VERSION}"
RUN = "https://dev.azure.com/example/shop/_build/results?buildId=1"
MESSAGES = {
    "ready": "This release is ready. Move it back to planning to change it.",
    "in_progress": "This release is in progress. Move it back to planning to change it.",
}
locked = pytest.mark.parametrize("status", ["ready", "in_progress"])


@dataclass(frozen=True)
class Plan:
    """A release with one of everything, and what a write needs to name each part."""

    csrf: str
    rd: str
    entry: str
    pr: str
    ad_hoc: str
    deploy: str
    spare_component: str
    spare_destination: str


def _call(client: TestClient, csrf: str, method: str, path: str, body: Any = None) -> Any:
    return client.request(method, f"{BASE}{path}", json=body, headers=csrf_headers(csrf))


def _plan(client: TestClient, db: Session, status: str) -> Plan:
    csrf = admin_login(client, db)
    europe = make_destination(db, "Europe", "EU", 1)
    spare_destination = make_destination(db, "Australia", "AU", 2)
    shop = make_component(db, "Shop", deployment_method="azure_devops_pipeline")
    spare_component = make_component(db, "Search")
    db.commit()
    created = client.post(
        "/api/v1/releases",
        json={
            "version": VERSION,
            "owner_id": signed_in_user_id(client),
            "destinations": [{"destination_id": str(europe.id)}],
            "components": [{"component_id": str(shop.id), "all_destinations": True}],
        },
        headers=csrf_headers(csrf),
    )
    assert created.status_code == 201, created.text
    rd = created.json()["destinations"][0]["id"]
    pr = _call(
        client, csrf, "POST", "/pull-requests", {"url": "https://github.com/example/shop/pull/1"}
    )
    assert pr.status_code == 201, pr.text
    step = _call(
        client, csrf, "POST", "/runbook/steps", {"title": "Flush cache", "destination_ids": [rd]}
    )
    assert step.status_code == 201, step.text
    [runbook] = client.get(f"{BASE}/runbook").json()["destinations"]
    [deploy] = [s for s in runbook["phases"]["deployment"] if s["source"] == "component"]
    db.expire_all()
    release = db.scalars(select(Release).where(Release.version == VERSION)).one()
    release.status = status
    db.commit()
    return Plan(
        csrf=csrf,
        rd=rd,
        entry=created.json()["components"][0]["id"],
        pr=pr.json()["id"],
        ad_hoc=step.json()[0]["id"],
        deploy=deploy["id"],
        spare_component=str(spare_component.id),
        spare_destination=str(spare_destination.id),
    )


def _events(db: Session) -> int:
    return db.scalar(select(func.count(AuditEvent.id))) or 0


def _step(client: TestClient, step_id: str) -> dict[str, Any]:
    [runbook] = client.get(f"{BASE}/runbook").json()["destinations"]
    [step] = [s for s in runbook["phases"]["deployment"] if s["id"] == step_id]
    assert isinstance(step, dict)
    return step


def _assert_locked(response: Any, status: str) -> None:
    assert response.status_code == 409, response.text
    assert response.json()["error"] == {"code": "release_locked", "message": MESSAGES[status]}


# (method, path, body), each filled in from the plan.
WRITES: dict[str, Any] = {
    "edit-release": lambda p: ("PATCH", "", {"row_version": 1, "summary_md": "Late"}),
    "stale-edit": lambda p: ("PATCH", "", {"row_version": 99, "summary_md": "Late"}),
    "add-pr": lambda p: (
        "POST",
        "/pull-requests",
        {"url": "https://github.com/example/shop/pull/2"},
    ),
    "edit-pr": lambda p: (
        "PATCH",
        f"/pull-requests/{p.pr}",
        {"url": "https://github.com/example/shop/pull/3"},
    ),
    "remove-pr": lambda p: ("DELETE", f"/pull-requests/{p.pr}", None),
    "add-destination": lambda p: (
        "POST",
        "/destinations",
        {"destination_id": p.spare_destination},
    ),
    "plan-date": lambda p: ("PATCH", f"/destinations/{p.rd}", {"planned_on": "2027-01-14"}),
    "remove-destination": lambda p: ("DELETE", f"/destinations/{p.rd}", None),
    "add-component": lambda p: (
        "POST",
        "/components",
        {"component_id": p.spare_component, "all_destinations": True},
    ),
    "component-scope": lambda p: (
        "PUT",
        f"/components/{p.entry}/destinations",
        {"all_destinations": False, "destination_ids": [p.rd]},
    ),
    "remove-component": lambda p: ("DELETE", f"/components/{p.entry}", None),
    "remove-step": lambda p: ("DELETE", f"/runbook/steps/{p.ad_hoc}?row_version=1", None),
    "reorder": lambda p: (
        "POST",
        "/runbook/order",
        {
            "release_destination_id": p.rd,
            "phase": "deployment",
            "ids": [p.ad_hoc, p.deploy],
            "expected_ids": [p.deploy, p.ad_hoc],
        },
    ),
}


@locked
@pytest.mark.parametrize("write", WRITES)
def test_plan_write_refused(
    client: TestClient, db_session: Session, status: str, write: str
) -> None:
    plan = _plan(client, db_session, status)
    before = _events(db_session)

    response = _call(client, plan.csrf, *WRITES[write](plan))

    _assert_locked(response, status)
    assert _events(db_session) == before


@pytest.mark.parametrize("write", [w for w in WRITES if w != "stale-edit"])
def test_plan_write_allowed_in_planning(
    client: TestClient, db_session: Session, write: str
) -> None:
    """The same requests work in Planning, so a refusal above is the lock and nothing else."""
    plan = _plan(client, db_session, "planning")
    method, path, body = WRITES[write](plan)
    if write == "edit-release":
        body["row_version"] = client.get(BASE).json()["row_version"]

    response = _call(client, plan.csrf, method, path, body)

    assert response.status_code < 300, response.text


def test_step_add_and_edit_refused_when_ready(client: TestClient, db_session: Session) -> None:
    plan = _plan(client, db_session, "ready")
    before = _events(db_session)

    added = _call(client, plan.csrf, "POST", "/runbook/steps", {"title": "Warm cache"})
    linked = _call(
        client,
        plan.csrf,
        "PATCH",
        f"/runbook/steps/{plan.deploy}",
        {"row_version": 1, "pipeline_url": RUN},
    )

    _assert_locked(added, "ready")
    _assert_locked(linked, "ready")
    assert _events(db_session) == before


def test_in_progress_allows_ad_hoc_step(client: TestClient, db_session: Session) -> None:
    plan = _plan(client, db_session, "in_progress")
    before = _events(db_session)

    response = _call(client, plan.csrf, "POST", "/runbook/steps", {"title": "Warm cache"})

    assert response.status_code == 201, response.text
    assert _events(db_session) == before + 1
    last = db_session.scalars(select(AuditEvent).order_by(AuditEvent.id.desc())).first()
    assert last is not None and last.action == audit_actions.RELEASE_STEP_ADDED


def test_in_progress_allows_pipeline_url(client: TestClient, db_session: Session) -> None:
    plan = _plan(client, db_session, "in_progress")
    path = f"/runbook/steps/{plan.deploy}"
    title = _step(client, plan.deploy)["title"]

    # A client may send the text back unchanged beside the link.
    first = _call(
        client, plan.csrf, "PATCH", path, {"row_version": 1, "title": title, "pipeline_url": RUN}
    )
    cleared = _call(client, plan.csrf, "PATCH", path, {"row_version": 2, "pipeline_url": ""})

    assert first.status_code == 200, first.text
    assert first.json()["pipeline_url"] == RUN
    assert cleared.status_code == 200, cleared.text


@pytest.mark.parametrize("field", ["title", "instructions_md", "notes_md"])
def test_in_progress_refuses_step_text(client: TestClient, db_session: Session, field: str) -> None:
    plan = _plan(client, db_session, "in_progress")
    before = _events(db_session)

    response = _call(
        client,
        plan.csrf,
        "PATCH",
        f"/runbook/steps/{plan.deploy}",
        {"row_version": 1, field: "Changed", "pipeline_url": RUN},
    )

    _assert_locked(response, "in_progress")
    assert _step(client, plan.deploy)["pipeline_url"] == ""
    assert _events(db_session) == before


@locked
def test_notes_and_cancel_allowed(client: TestClient, db_session: Session, status: str) -> None:
    plan = _plan(client, db_session, status)

    notes = _call(
        client,
        plan.csrf,
        "PATCH",
        f"/runbook/steps/{plan.ad_hoc}/notes",
        {"row_version": 1, "notes_md": "Ask Sam first"},
    )
    row_version = client.get(BASE).json()["row_version"]
    cancelled = _call(
        client, plan.csrf, "POST", "/cancel", {"row_version": row_version, "reason": "Pulled"}
    )

    assert notes.status_code == 200, notes.text
    assert cancelled.status_code == 200, cancelled.text
