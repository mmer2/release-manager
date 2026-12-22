"""Runbook steps API: read, ad hoc add, edit, remove and reorder (Slice 4, Task 3)."""

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_component, make_destination
from factories import login, make_user
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.release import Release, ReleaseComponent
from release_manager.models.runbook import ReleaseDestination, RunbookStep
from release_manager.models.template_step import TemplateStep
from release_manager.models.user import User

RELEASES = "/api/v1/releases"
VERSION = "2523"
BASE = f"{RELEASES}/{VERSION}"
STEP_KEYS = {
    "id",
    "phase",
    "title",
    "instructions_md",
    "notes_md",
    "pipeline_url",
    "source",
    "component",
    "added_by",
    "row_version",
    "status",
    "status_reason",
    "started",
    "completed",
    "last_failed",
    "last_failure_reason",
    "notes_updated",
    "has_started",
}
FORBIDDEN_STEP = "You can only change steps you added."
RUN = "https://dev.azure.com/example/project/_build/results?buildId=42"
NOT_AZURE = "Only Deploy steps for Azure DevOps components take a pipeline URL."
URL_MESSAGE = "Enter a link starting with http:// or https://."


# --- helpers -------------------------------------------------------------------------------


def _admin(client: TestClient, db: Session) -> tuple[str, User]:
    csrf = admin_login(client, db)
    admin = db.scalars(select(User).where(User.username == "root")).one()
    return csrf, admin


def _make_release(
    db: Session, creator: User, version: str = VERSION, status: str = "planning"
) -> Release:
    release = Release(
        version=version, branch=version, status=status, created_by=creator.id, owner_id=creator.id
    )
    db.add(release)
    db.flush()
    return release


def _rd(client: TestClient, csrf: str, destination: Destination) -> str:
    response = client.post(
        f"{BASE}/destinations",
        json={"destination_id": str(destination.id)},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 201, response.text
    rd_id: str = response.json()["id"]
    return rd_id


def _entry(client: TestClient, csrf: str, component: Component) -> str:
    response = client.post(
        f"{BASE}/components",
        json={"component_id": str(component.id)},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 201, response.text
    entry_id: str = response.json()["id"]
    return entry_id


def _add_step(
    client: TestClient, csrf: str, title: str, destination_ids: list[str] | None = None, **kw: Any
) -> Any:
    body: dict[str, Any] = {"title": title, **kw}
    if destination_ids is not None:
        body["destination_ids"] = destination_ids
    return client.post(f"{BASE}/runbook/steps", json=body, headers=csrf_headers(csrf))


def _ad_hoc(client: TestClient, csrf: str, title: str, rd: str) -> dict[str, Any]:
    response = _add_step(client, csrf, title, [rd])
    assert response.status_code == 201, response.text
    [step] = response.json()
    assert isinstance(step, dict)
    return step


def _patch(client: TestClient, csrf: str, step_id: str, **body: Any) -> Any:
    return client.patch(f"{BASE}/runbook/steps/{step_id}", json=body, headers=csrf_headers(csrf))


def _delete(client: TestClient, csrf: str, step_id: str, row_version: int) -> Any:
    return client.delete(
        f"{BASE}/runbook/steps/{step_id}?row_version={row_version}", headers=csrf_headers(csrf)
    )


def _order(
    client: TestClient, csrf: str, rd: str, phase: str, ids: list[str], expected: list[str]
) -> Any:
    return client.post(
        f"{BASE}/runbook/order",
        json={"release_destination_id": rd, "phase": phase, "ids": ids, "expected_ids": expected},
        headers=csrf_headers(csrf),
    )


def _steps(db: Session, rd_id: Any, phase: str) -> list[RunbookStep]:
    db.expire_all()
    steps = list(
        db.scalars(
            select(RunbookStep)
            .where(
                RunbookStep.release_destination_id == uuid.UUID(str(rd_id)),
                RunbookStep.phase == phase,
            )
            .order_by(RunbookStep.position, RunbookStep.id)
        )
    )
    assert [s.position for s in steps] == list(range(1, len(steps) + 1))
    return steps


def _titles(db: Session, rd_id: Any, phase: str) -> list[str]:
    return [s.title for s in _steps(db, rd_id, phase)]


def _ids(db: Session, rd_id: Any, phase: str) -> list[str]:
    return [str(s.id) for s in _steps(db, rd_id, phase)]


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def _error(response: Any) -> dict[str, Any]:
    error: dict[str, Any] = response.json()["error"]
    return error


def _step_out(client: TestClient, step_id: str) -> dict[str, Any]:
    for destination in _runbook(client)["destinations"]:
        for steps in destination["phases"].values():
            for step in steps:
                if step["id"] == step_id:
                    found: dict[str, Any] = step
                    return found
    raise AssertionError(f"step {step_id} not in the runbook")


def _runbook(client: TestClient) -> dict[str, Any]:
    response = client.get(f"{BASE}/runbook")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


# --- read ----------------------------------------------------------------------------------


def test_runbook_lists_destinations_and_phases_in_order(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    db_session.add_all(
        [
            TemplateStep(phase="pre_deployment", position=1, title="Backup", notes_md="n"),
            TemplateStep(phase="post_deployment", position=1, title="Smoke {{release.version}}"),
        ]
    )
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "australia", "AU", 2)
    db_session.commit()
    assert _runbook(client) == {"destinations": []}
    eu = _rd(client, csrf, europe)
    au = _rd(client, csrf, australia)
    _entry(client, csrf, api)
    ad_hoc = _ad_hoc(client, csrf, "Flush cache", eu)

    body = _runbook(client)

    assert [d["id"] for d in body["destinations"]] == [au, eu]
    europe_book = body["destinations"][1]
    assert europe_book["destination"] == {
        "id": str(europe.id),
        "name": "Europe",
        "code": "EU",
        "is_active": True,
    }
    assert europe_book["planned_on"] is None
    phases = europe_book["phases"]
    assert list(phases) == ["pre_deployment", "deployment", "post_deployment"]
    assert [s["title"] for s in phases["pre_deployment"]] == ["Backup"]
    assert [s["title"] for s in phases["deployment"]] == ["Deploy API", "Flush cache"]
    assert [s["title"] for s in phases["post_deployment"]] == ["Smoke 2523"]
    backup, deploy = phases["pre_deployment"][0], phases["deployment"][0]
    assert set(backup) == STEP_KEYS
    assert backup["source"] == "template"
    assert backup["notes_md"] == "n"
    assert backup["component"] is None
    assert backup["added_by"] == {"id": str(admin.id), "display_name": "Root"}
    assert backup["row_version"] == 1
    assert deploy["source"] == "component"
    assert deploy["component"] == {"id": str(api.id), "name": "API", "deployment_method": "bamboo"}
    assert phases["deployment"][1] == ad_hoc
    assert client.get(f"{RELEASES}/nope/runbook").status_code == 404


def test_reader_can_view_runbook(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    europe = make_destination(db_session, "Europe", "EU", 1)
    make_user(db_session, username="reed", role=Role.READER)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    client.cookies.clear()
    reader = login(client, "reed")

    assert [d["id"] for d in _runbook(client)["destinations"]] == [eu]
    assert _add_step(client, reader, "Nope").status_code == 403


# --- ad hoc add ----------------------------------------------------------------------------


def test_ad_hoc_step_goes_to_deployment_in_chosen_destinations(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin = _admin(client, db_session)
    release = _make_release(db_session, admin)
    other = _make_release(db_session, admin, version="other")
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    america = make_destination(db_session, "America", "US", 3)
    db_session.flush()
    foreign = ReleaseDestination(release_id=other.id, destination_id=europe.id, added_by=admin.id)
    db_session.add(foreign)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    au = _rd(client, csrf, australia)
    us = _rd(client, csrf, america)
    _entry(client, csrf, api)

    response = _add_step(
        client, csrf, "  Flush cache ", [eu, au, eu], instructions_md="Run it", notes_md="n"
    )

    assert response.status_code == 201, response.text
    created = response.json()
    assert len(created) == 2
    for step in created:
        assert set(step) == STEP_KEYS
        assert (step["phase"], step["source"], step["title"]) == (
            "deployment",
            "ad_hoc",
            "Flush cache",
        )
        assert (step["instructions_md"], step["notes_md"]) == ("Run it", "n")
        assert step["component"] is None
        assert step["added_by"]["id"] == str(admin.id)
    assert _titles(db_session, eu, "deployment") == ["Deploy API", "Flush cache"]
    assert _titles(db_session, au, "deployment") == ["Deploy API", "Flush cache"]
    assert _titles(db_session, us, "deployment") == ["Deploy API"]
    # Independent copies: one per destination.
    assert len({s["id"] for s in created}) == 2
    [audit] = _audits(db_session, audit_actions.RELEASE_STEP_ADDED)
    assert audit.changes == {"step": "Flush cache", "destinations": ["Australia", "Europe"]}
    assert audit.release_id == release.id
    assert audit.entity_type == "release"

    everywhere = _add_step(client, csrf, "Notify")
    assert everywhere.status_code == 201
    assert len(everywhere.json()) == 3
    for rd in (eu, au, us):
        assert _titles(db_session, rd, "deployment")[-1] == "Notify"
    assert _add_step(client, csrf, "Empty list", []).json()[0]["title"] == "Empty list"

    expected = [{"field": "destination_ids", "message": "Choose destinations in this release."}]
    for bad in ([str(foreign.id)], [str(uuid.uuid4())], [str(europe.id)]):
        rejected = _add_step(client, csrf, "Bad", bad)
        assert rejected.status_code == 422, rejected.text
        assert _error(rejected)["fields"] == expected
    assert _add_step(client, csrf, "   ").status_code == 422
    assert _add_step(client, csrf, "x" * 201).status_code == 422
    assert _add_step(client, csrf, "ok", instructions_md="x" * 20_001).status_code == 422
    # Placeholders are ordinary text in release steps.
    assert _add_step(client, csrf, "Check {{bogus}}").status_code == 201


def test_ad_hoc_with_no_destinations_409(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    db_session.commit()

    response = _add_step(client, csrf, "Lonely")

    assert response.status_code == 409
    assert _error(response)["code"] == "no_destinations"
    assert _error(response)["message"] == "Add a destination first."
    assert _audits(db_session, audit_actions.RELEASE_STEP_ADDED) == []


# --- edit and remove -----------------------------------------------------------------------


def test_update_step_diff_stale_and_noop(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    release = _make_release(db_session, admin)
    other = _make_release(db_session, admin, version="other")
    db_session.add(TemplateStep(phase="pre_deployment", position=1, title="Backup"))
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.flush()
    foreign_rd = ReleaseDestination(
        release_id=other.id, destination_id=europe.id, added_by=admin.id
    )
    db_session.add(foreign_rd)
    db_session.flush()
    foreign_step = RunbookStep(
        release_destination_id=foreign_rd.id,
        phase="deployment",
        position=1,
        title="Theirs",
        source="ad_hoc",
        added_by=admin.id,
    )
    db_session.add(foreign_step)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    [backup] = _ids(db_session, eu, "pre_deployment")

    response = _patch(
        client, csrf, backup, row_version=1, title=" Backup everything ", notes_md="Careful"
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["title"], body["notes_md"], body["row_version"]) == (
        "Backup everything",
        "Careful",
        2,
    )
    [audit] = _audits(db_session, audit_actions.RELEASE_STEP_UPDATED)
    assert audit.changes == {
        "title": {"from": "Backup", "to": "Backup everything"},
        "notes_md": {"from": "", "to": "Careful"},
        "step": "Backup everything",
        "destination": "Europe",
    }
    assert audit.release_id == release.id

    stale = _patch(client, csrf, backup, row_version=1, title="Again")
    assert stale.status_code == 409
    assert _error(stale)["code"] == "stale_row_version"
    assert _error(stale)["message"] == (
        "This step was changed by someone else. Reload and try again."
    )

    noop = _patch(client, csrf, backup, row_version=2, title="Backup everything")
    assert noop.status_code == 200
    assert noop.json()["row_version"] == 2
    assert len(_audits(db_session, audit_actions.RELEASE_STEP_UPDATED)) == 1

    assert _patch(client, csrf, backup, row_version=2, title=None).status_code == 422
    assert _patch(client, csrf, backup, row_version=2, title="").status_code == 422
    assert _patch(client, csrf, backup, row_version=2, phase="deployment").status_code == 422
    assert _patch(client, csrf, str(uuid.uuid4()), row_version=1, title="x").status_code == 404
    assert _patch(client, csrf, str(foreign_step.id), row_version=1, title="x").status_code == 404
    db_session.expire_all()
    assert release.row_version == 1


def test_remove_step_closes_gap(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    _ad_hoc(client, csrf, "A", eu)
    b = _ad_hoc(client, csrf, "B", eu)
    _ad_hoc(client, csrf, "C", eu)

    stale = _delete(client, csrf, b["id"], 7)
    assert stale.status_code == 409
    assert _error(stale)["code"] == "stale_row_version"

    response = _delete(client, csrf, b["id"], 1)

    assert response.status_code == 204
    assert _titles(db_session, eu, "deployment") == ["A", "C"]
    [audit] = _audits(db_session, audit_actions.RELEASE_STEP_REMOVED)
    assert audit.changes == {"step": "B", "destination": "Europe"}
    assert _delete(client, csrf, b["id"], 1).status_code == 404


# --- reorder -------------------------------------------------------------------------------


def test_reorder_within_destination_phase(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    au = _rd(client, csrf, australia)
    a, b, c = (_ad_hoc(client, csrf, t, eu)["id"] for t in "ABC")
    _ad_hoc(client, csrf, "Other", au)

    response = _order(client, csrf, eu, "deployment", [c, a, b], [a, b, c])

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["id"] == eu
    assert [s["title"] for s in body["phases"]["deployment"]] == ["C", "A", "B"]
    assert _titles(db_session, eu, "deployment") == ["C", "A", "B"]
    assert {s.row_version for s in _steps(db_session, eu, "deployment")} == {1}
    assert _titles(db_session, au, "deployment") == ["Other"]
    [audit] = _audits(db_session, audit_actions.RELEASE_STEPS_REORDERED)
    assert audit.changes == {"destination": "Europe", "phase": "deployment"}

    same = _order(client, csrf, eu, "deployment", [c, a, b], [c, a, b])
    assert same.status_code == 200
    assert len(_audits(db_session, audit_actions.RELEASE_STEPS_REORDERED)) == 1


def test_reorder_stale_after_component_add_409(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    api = make_component(db_session, "API")
    web = make_component(db_session, "Web")
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    _entry(client, csrf, api)
    rendered = _ids(db_session, eu, "deployment")
    flush = _ad_hoc(client, csrf, "Flush", eu)["id"]
    _entry(client, csrf, web)  # a concurrent add appends "Deploy Web"
    before = _ids(db_session, eu, "deployment")

    response = _order(client, csrf, eu, "deployment", [flush, *rendered], [*rendered, flush])

    assert response.status_code == 409
    assert _error(response)["code"] == "stale_row_version"
    assert _ids(db_session, eu, "deployment") == before
    assert _audits(db_session, audit_actions.RELEASE_STEPS_REORDERED) == []


def test_reorder_invalid_order_422(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    other = _make_release(db_session, admin, version="other")
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.flush()
    foreign = ReleaseDestination(release_id=other.id, destination_id=europe.id, added_by=admin.id)
    db_session.add(foreign)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    a, b = (_ad_hoc(client, csrf, t, eu)["id"] for t in "AB")

    for ids in ([a, a], [a], [a, b, str(uuid.uuid4())]):
        response = _order(client, csrf, eu, "deployment", ids, [a, b])
        assert response.status_code == 422, response.text
        assert _error(response)["code"] == "invalid_order"
        assert _error(response)["message"] == "The order must list every step exactly once."
    # Steps can't move across phases: the deployment ids are not in pre_deployment.
    cross = _order(client, csrf, eu, "pre_deployment", [a, b], [])
    assert cross.status_code == 422
    assert _order(client, csrf, str(foreign.id), "deployment", [], []).status_code == 404
    assert _order(client, csrf, str(uuid.uuid4()), "deployment", [], []).status_code == 404
    assert _titles(db_session, eu, "deployment") == ["A", "B"]


# --- permissions and read-only -------------------------------------------------------------


def test_contributor_changes_only_own_ad_hoc_steps(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    db_session.add(TemplateStep(phase="pre_deployment", position=1, title="Backup"))
    mine = make_component(db_session, "Mine")
    europe = make_destination(db_session, "Europe", "EU", 1)
    make_user(db_session, username="carol", role=Role.CONTRIBUTOR)
    make_user(db_session, username="rita", role=Role.RELEASE_ADMIN)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    admins_step = _ad_hoc(client, csrf, "Admin's", eu)
    [template_step] = _ids(db_session, eu, "pre_deployment")

    client.cookies.clear()
    carol = login(client, "carol")
    _entry(client, carol, mine)
    [deploy_step] = _ids(db_session, eu, "deployment")[1:]  # Deploy Mine, added_by carol
    assert _steps(db_session, eu, "deployment")[1].title == "Deploy Mine"
    own = _ad_hoc(client, carol, "Carol's", eu)
    spare = _ad_hoc(client, carol, "Carol's spare", eu)

    assert (
        _patch(client, carol, own["id"], row_version=1, title="Carol's edited").status_code == 200
    )
    assert _delete(client, carol, spare["id"], 1).status_code == 204
    for step_id in (admins_step["id"], template_step, deploy_step):
        denied = _patch(client, carol, step_id, row_version=1, title="Hijacked")
        assert denied.status_code == 403, step_id
        assert _error(denied)["code"] == "forbidden"
        assert _error(denied)["message"] == FORBIDDEN_STEP
        removed = _delete(client, carol, step_id, 1)
        assert removed.status_code == 403
        assert _error(removed)["message"] == FORBIDDEN_STEP
    pipeline = _patch(client, carol, deploy_step, row_version=1, pipeline_url=RUN)
    assert pipeline.status_code == 403
    assert _error(pipeline)["message"] == FORBIDDEN_STEP
    current = _ids(db_session, eu, "deployment")
    assert _order(client, carol, eu, "deployment", current, current).status_code == 403

    client.cookies.clear()
    rita = login(client, "rita")
    assert _patch(client, rita, own["id"], row_version=2, title="By Rita").status_code == 200
    assert _patch(client, rita, template_step, row_version=1, title="T").status_code == 200
    assert _patch(client, rita, deploy_step, row_version=1, title="D").status_code == 200
    reordered = list(reversed(current))
    assert _order(client, rita, eu, "deployment", reordered, current).status_code == 200
    assert _delete(client, rita, admins_step["id"], 1).status_code == 204


@pytest.mark.parametrize("status", ["cancelled", "completed"])
def test_read_only_release_rejects_step_writes(
    client: TestClient, db_session: Session, status: str
) -> None:
    csrf, admin = _admin(client, db_session)
    release = _make_release(db_session, admin, status=status)
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.flush()
    rd = ReleaseDestination(release_id=release.id, destination_id=europe.id, added_by=admin.id)
    db_session.add(rd)
    db_session.flush()
    step = RunbookStep(
        release_destination_id=rd.id,
        phase="deployment",
        position=1,
        title="Frozen",
        source="ad_hoc",
        added_by=admin.id,
    )
    db_session.add(step)
    db_session.commit()
    sid, rid = str(step.id), str(rd.id)

    responses = [
        _add_step(client, csrf, "New"),
        _patch(client, csrf, sid, row_version=1, title="Changed"),
        _patch(client, csrf, sid, row_version=1, pipeline_url=""),
        _delete(client, csrf, sid, 1),
        _order(client, csrf, rid, "deployment", [sid], [sid]),
    ]

    for response in responses:
        assert response.status_code == 409, response.text
        assert _error(response)["code"] == "release_read_only"
    assert _titles(db_session, rid, "deployment") == ["Frozen"]
    assert [d["id"] for d in _runbook(client)["destinations"]] == [rid]


def test_step_writes_on_unknown_release_404(client: TestClient, db_session: Session) -> None:
    csrf, _ = _admin(client, db_session)
    db_session.commit()

    assert (
        client.post(
            f"{RELEASES}/nope/runbook/steps", json={"title": "x"}, headers=csrf_headers(csrf)
        ).status_code
        == 404
    )


def test_deploy_step_title_edit_survives_and_entry_link_kept(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    entry = _entry(client, csrf, api)
    [deploy] = _ids(db_session, eu, "deployment")

    assert _patch(client, csrf, deploy, row_version=1, title="Roll out API").status_code == 200

    [step] = _steps(db_session, eu, "deployment")
    assert str(step.release_component_id) == entry
    assert step.source == "component"
    db_session.expire_all()
    assert db_session.get(ReleaseComponent, uuid.UUID(entry)) is not None


# --- Azure DevOps pipeline URL ------------------------------------------------------------


def _azure_release(
    client: TestClient, db_session: Session, *codes: str
) -> tuple[str, dict[str, str]]:
    """A release with an Azure DevOps component in each named destination: (csrf, code → step)."""
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    api = make_component(db_session, "API", deployment_method="azure_devops_pipeline")
    names = {"AU": "Australia", "EU": "Europe"}
    destinations = [
        make_destination(db_session, names[code], code, i) for i, code in enumerate(codes, 1)
    ]
    db_session.commit()
    rds = {code: _rd(client, csrf, d) for code, d in zip(codes, destinations, strict=True)}
    _entry(client, csrf, api)
    return csrf, {code: _ids(db_session, rd, "deployment")[0] for code, rd in rds.items()}


def test_deploy_step_pipeline_url_set_change_clear(client: TestClient, db_session: Session) -> None:
    csrf, steps = _azure_release(client, db_session, "EU")
    deploy = steps["EU"]

    response = _patch(client, csrf, deploy, row_version=1, pipeline_url=RUN)

    assert response.status_code == 200, response.text
    assert (response.json()["pipeline_url"], response.json()["row_version"]) == (RUN, 2)
    out = _step_out(client, deploy)
    assert out["pipeline_url"] == RUN
    assert out["component"]["deployment_method"] == "azure_devops_pipeline"
    [audit] = _audits(db_session, audit_actions.RELEASE_STEP_UPDATED)
    assert audit.changes == {
        "pipeline_url": {"from": "", "to": RUN},
        "step": "Deploy API",
        "destination": "Europe",
    }

    again = _patch(client, csrf, deploy, row_version=2, pipeline_url=RUN)
    assert (again.status_code, again.json()["row_version"]) == (200, 2)
    assert len(_audits(db_session, audit_actions.RELEASE_STEP_UPDATED)) == 1

    changed = _patch(client, csrf, deploy, row_version=2, pipeline_url=RUN + "1")
    assert changed.json()["pipeline_url"] == RUN + "1"
    cleared = _patch(client, csrf, deploy, row_version=3, pipeline_url="")
    assert (cleared.status_code, cleared.json()["pipeline_url"]) == (200, "")


def test_pipeline_url_is_trimmed_and_validated(client: TestClient, db_session: Session) -> None:
    csrf, steps = _azure_release(client, db_session, "EU")
    deploy = steps["EU"]

    trimmed = _patch(client, csrf, deploy, row_version=1, pipeline_url=f"  {RUN}  ")
    assert trimmed.json()["pipeline_url"] == RUN

    invalid = _patch(client, csrf, deploy, row_version=2, pipeline_url="dev.azure.com/x")
    assert invalid.status_code == 422
    assert _error(invalid)["code"] == "validation_error"
    assert _error(invalid)["fields"] == [{"field": "pipeline_url", "message": URL_MESSAGE}]
    assert _patch(client, csrf, deploy, row_version=2, pipeline_url=None).status_code == 422
    assert (
        _patch(client, csrf, deploy, row_version=2, pipeline_url="  ").json()["pipeline_url"] == ""
    )


def test_pipeline_url_refused_off_azure_devops_deploy_steps(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    db_session.add(TemplateStep(phase="pre_deployment", position=1, title="Backup"))
    bamboo = make_component(db_session, "Legacy", deployment_method="bamboo")
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    eu = _rd(client, csrf, europe)
    _entry(client, csrf, bamboo)
    [template_step] = _ids(db_session, eu, "pre_deployment")
    [bamboo_step] = _ids(db_session, eu, "deployment")
    ad_hoc = _ad_hoc(client, csrf, "Check logs", eu)["id"]

    for step_id in (template_step, bamboo_step, ad_hoc):
        refused = _patch(client, csrf, step_id, row_version=1, pipeline_url=RUN)
        assert refused.status_code == 422, step_id
        assert _error(refused)["fields"] == [{"field": "pipeline_url", "message": NOT_AZURE}]
        # Clearing is always allowed, so a URL left behind after a method change can go.
        assert _patch(client, csrf, step_id, row_version=1, pipeline_url="").status_code == 200
    assert _audits(db_session, audit_actions.RELEASE_STEP_UPDATED) == []


def test_pipeline_url_one_per_destination(client: TestClient, db_session: Session) -> None:
    csrf, steps = _azure_release(client, db_session, "AU", "EU")

    assert _patch(client, csrf, steps["EU"], row_version=1, pipeline_url=RUN).status_code == 200

    assert _step_out(client, steps["EU"])["pipeline_url"] == RUN
    assert _step_out(client, steps["AU"])["pipeline_url"] == ""
