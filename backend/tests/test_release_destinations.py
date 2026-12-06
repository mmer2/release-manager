"""Release destinations, runbook generation and component destination scope (Slice 4, Task 2)."""

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_component, make_destination
from factories import login, make_user, signed_in_user_id
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.release import Release, ReleaseComponent
from release_manager.models.runbook import (
    ReleaseComponentDestination,
    ReleaseDestination,
    RunbookStep,
)
from release_manager.models.template_step import TemplateStep
from release_manager.models.user import User
from release_manager.services import release_components

RELEASES = "/api/v1/releases"
VERSION = "2523"


# --- helpers -------------------------------------------------------------------------------


def _admin(client: TestClient, db: Session) -> tuple[str, User]:
    csrf = admin_login(client, db)
    admin = db.scalars(select(User).where(User.username == "root")).one()
    return csrf, admin


def _make_release(
    db: Session, creator: User, version: str = VERSION, status: str = "planning"
) -> Release:
    release = Release(version=version, status=status, created_by=creator.id, owner_id=creator.id)
    db.add(release)
    db.flush()
    return release


def _template(db: Session, phase: str, position: int, title: str, **kw: Any) -> TemplateStep:
    step = TemplateStep(phase=phase, position=position, title=title, **kw)
    db.add(step)
    db.flush()
    return step


def _add_destination(
    client: TestClient, csrf: str, destination_id: Any, planned_on: str | None = None
) -> Any:
    body: dict[str, Any] = {"destination_id": str(destination_id)}
    if planned_on is not None:
        body["planned_on"] = planned_on
    return client.post(f"{RELEASES}/{VERSION}/destinations", json=body, headers=csrf_headers(csrf))


def _rd_id(client: TestClient, csrf: str, destination: Destination) -> str:
    response = _add_destination(client, csrf, destination.id)
    assert response.status_code == 201, response.text
    rd_id: str = response.json()["id"]
    return rd_id


def _add_component(
    client: TestClient, csrf: str, component: Component, destination_ids: list[str] | None = None
) -> Any:
    """`destination_ids=None` sends no scope (all destinations); a list limits the entry to it."""
    body: dict[str, Any] = {"component_id": str(component.id)}
    if destination_ids is not None:
        body.update(all_destinations=False, destination_ids=destination_ids)
    return client.post(f"{RELEASES}/{VERSION}/components", json=body, headers=csrf_headers(csrf))


def _entry_id(
    client: TestClient, csrf: str, component: Component, destination_ids: list[str] | None = None
) -> str:
    response = _add_component(client, csrf, component, destination_ids)
    assert response.status_code == 201, response.text
    entry_id: str = response.json()["id"]
    return entry_id


def _set_scope(
    client: TestClient, csrf: str, entry_id: str, destination_ids: list[str] | None
) -> Any:
    """`None` means all destinations; a list (even empty) limits the entry to exactly those."""
    body: dict[str, Any] = (
        {"all_destinations": True}
        if destination_ids is None
        else {"all_destinations": False, "destination_ids": destination_ids}
    )
    return client.put(
        f"{RELEASES}/{VERSION}/components/{entry_id}/destinations",
        json=body,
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
    # Positions stay gap-free 1..n within each destination and phase.
    assert [s.position for s in steps] == list(range(1, len(steps) + 1))
    return steps


def _titles(db: Session, rd_id: Any, phase: str) -> list[str]:
    return [s.title for s in _steps(db, rd_id, phase)]


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def _error(response: Any) -> dict[str, Any]:
    error: dict[str, Any] = response.json()["error"]
    return error


# --- generation ----------------------------------------------------------------------------


def test_add_destination_generates_pre_deploy_post(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    release = _make_release(db_session, admin)
    _template(db_session, "pre_deployment", 1, "Backup", instructions_md="Run it", notes_md="n")
    _template(db_session, "pre_deployment", 2, "Freeze")
    _template(db_session, "post_deployment", 1, "Smoke")
    beta = make_component(db_session, "beta")
    alpha = make_component(db_session, "Alpha")
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    beta_entry = _entry_id(client, csrf, beta)
    alpha_entry = _entry_id(client, csrf, alpha)

    response = _add_destination(client, csrf, europe.id, "2026-12-10")

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["destination"] == {
        "id": str(europe.id),
        "name": "Europe",
        "code": "EU",
        "is_active": True,
    }
    assert body["planned_on"] == "2026-12-10"
    rd_id = body["id"]
    pre = _steps(db_session, rd_id, "pre_deployment")
    assert [s.title for s in pre] == ["Backup", "Freeze"]
    assert {s.source for s in pre} == {"template"}
    assert (pre[0].instructions_md, pre[0].notes_md) == ("Run it", "n")
    assert all(s.release_component_id is None for s in pre)
    deploy = _steps(db_session, rd_id, "deployment")
    assert [s.title for s in deploy] == ["Deploy Alpha", "Deploy beta"]
    assert {s.source for s in deploy} == {"component"}
    assert [str(s.release_component_id) for s in deploy] == [alpha_entry, beta_entry]
    assert all(s.instructions_md == "" and s.notes_md == "" for s in deploy)
    assert _titles(db_session, rd_id, "post_deployment") == ["Smoke"]

    audit = _audits(db_session, audit_actions.RELEASE_DESTINATION_ADDED)
    assert len(audit) == 1
    assert audit[0].changes == {"destination": "Europe", "steps": 5}
    assert audit[0].release_id == release.id
    assert audit[0].entity_type == "release"
    detail = client.get(f"{RELEASES}/{VERSION}").json()
    assert detail["destinations"] == [body]
    assert detail["row_version"] == 1  # destination writes don't bump the optimistic version


def test_release_destinations_listed_by_name(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    europe = make_destination(db_session, "europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    _rd_id(client, csrf, europe)
    _rd_id(client, csrf, australia)

    detail = client.get(f"{RELEASES}/{VERSION}").json()

    assert [d["destination"]["code"] for d in detail["destinations"]] == ["AU", "EU"]


def test_template_copy_substitutes_version_and_is_independent(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    template = _template(
        db_session,
        "pre_deployment",
        1,
        "Tag release {{release.version}}",
        instructions_md="Run `tag {{release.version}}` then {{ release.version }}",
        notes_md="v{{release.version}} {{release.version}}",
    )
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()

    rd_id = _rd_id(client, csrf, europe)

    [step] = _steps(db_session, rd_id, "pre_deployment")
    assert step.title == "Tag release 2523"
    assert step.instructions_md == "Run `tag 2523` then {{ release.version }}"
    assert step.notes_md == "v2523 2523"

    template.title = "Changed later"
    template.instructions_md = "Different"
    db_session.commit()

    [after] = _steps(db_session, rd_id, "pre_deployment")
    assert (after.title, after.instructions_md) == (
        "Tag release 2523",
        "Run `tag 2523` then {{ release.version }}",
    )


def test_destination_added_later_gets_all_destination_components_only(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    everywhere = make_component(db_session, "Everywhere")
    limited = make_component(db_session, "Limited")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    _entry_id(client, csrf, everywhere)
    _entry_id(client, csrf, limited, [eu])

    au = _rd_id(client, csrf, australia)

    assert _titles(db_session, au, "deployment") == ["Deploy Everywhere"]
    assert _titles(db_session, eu, "deployment") == ["Deploy Everywhere", "Deploy Limited"]
    [audit] = [
        a
        for a in _audits(db_session, audit_actions.RELEASE_DESTINATION_ADDED)
        if a.changes["destination"] == "Australia"
    ]
    assert audit.changes == {"destination": "Australia", "steps": 1}


# --- component scope -----------------------------------------------------------------------


def test_component_added_with_scope_creates_steps_only_there(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    first = make_component(db_session, "First")
    scoped = make_component(db_session, "Scoped")
    ignored = make_component(db_session, "Ignored ids")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    america = make_destination(db_session, "America", "US", 3)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    au = _rd_id(client, csrf, australia)
    us = _rd_id(client, csrf, america)
    _entry_id(client, csrf, first)

    response = _add_component(client, csrf, scoped, [eu, au, eu])

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["all_destinations"] is False
    assert body["destinations"] == [
        {"id": au, "name": "Australia", "code": "AU"},
        {"id": eu, "name": "Europe", "code": "EU"},
    ]
    assert _titles(db_session, eu, "deployment") == ["Deploy First", "Deploy Scoped"]
    assert _titles(db_session, au, "deployment") == ["Deploy First", "Deploy Scoped"]
    assert _titles(db_session, us, "deployment") == ["Deploy First"]
    scoped_step = _steps(db_session, eu, "deployment")[1]
    assert str(scoped_step.release_component_id) == body["id"]
    assert scoped_step.added_by == admin.id

    # all_destinations wins: the ids alongside it are ignored.
    unscoped = client.post(
        f"{RELEASES}/{VERSION}/components",
        json={"component_id": str(ignored.id), "all_destinations": True, "destination_ids": [eu]},
        headers=csrf_headers(csrf),
    ).json()
    assert unscoped["all_destinations"] is True
    assert unscoped["destinations"] == []
    for rd in (eu, au, us):
        assert _titles(db_session, rd, "deployment")[-1] == "Deploy Ignored ids"

    detail = client.get(f"{RELEASES}/{VERSION}").json()
    by_name = {c["component"]["name"]: c for c in detail["components"]}
    assert by_name["First"]["all_destinations"] is True
    assert by_name["Scoped"]["destinations"] == body["destinations"]
    # Deploy steps are not audited separately: one component event each, nothing else.
    assert len(_audits(db_session, audit_actions.RELEASE_COMPONENT_ADDED)) == 3


def test_component_scope_change_adds_and_removes_steps(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin = _admin(client, db_session)
    release = _make_release(db_session, admin)
    alpha = make_component(db_session, "Alpha")
    middle = make_component(db_session, "Middle")
    zulu = make_component(db_session, "Zulu")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    au = _rd_id(client, csrf, australia)
    _entry_id(client, csrf, alpha)
    entry = _entry_id(client, csrf, middle)
    _entry_id(client, csrf, zulu)

    narrowed = _set_scope(client, csrf, entry, [eu])

    assert narrowed.status_code == 200, narrowed.text
    assert narrowed.json()["all_destinations"] is False
    assert narrowed.json()["destinations"] == [{"id": eu, "name": "Europe", "code": "EU"}]
    assert _titles(db_session, au, "deployment") == ["Deploy Alpha", "Deploy Zulu"]
    assert _titles(db_session, eu, "deployment") == ["Deploy Alpha", "Deploy Middle", "Deploy Zulu"]

    widened = _set_scope(client, csrf, entry, None)

    assert widened.status_code == 200, widened.text
    assert widened.json()["all_destinations"] is True
    assert widened.json()["destinations"] == []
    assert _titles(db_session, au, "deployment") == ["Deploy Alpha", "Deploy Zulu", "Deploy Middle"]
    assert _titles(db_session, eu, "deployment") == ["Deploy Alpha", "Deploy Middle", "Deploy Zulu"]

    swapped = _set_scope(client, csrf, entry, [au])
    assert swapped.status_code == 200
    assert _titles(db_session, eu, "deployment") == ["Deploy Alpha", "Deploy Zulu"]
    assert _titles(db_session, au, "deployment") == ["Deploy Alpha", "Deploy Zulu", "Deploy Middle"]

    # Same scope again: nothing to record.
    assert _set_scope(client, csrf, entry, [au]).status_code == 200

    audits = _audits(db_session, audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED)
    assert [a.changes for a in audits] == [
        {"component": "Middle", "destinations": {"from": "All", "to": ["Europe"]}},
        {"component": "Middle", "destinations": {"from": ["Europe"], "to": "All"}},
        {"component": "Middle", "destinations": {"from": "All", "to": ["Australia"]}},
    ]
    assert all(a.release_id == release.id for a in audits)
    db_session.expire_all()
    assert release.row_version == 1


def test_scope_change_matches_steps_by_entry_not_title(
    client: TestClient, db_session: Session
) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    au = _rd_id(client, csrf, australia)
    entry = _entry_id(client, csrf, api)
    [au_step] = _steps(db_session, au, "deployment")
    au_step.title = "Roll out the API carefully"
    # An ad hoc step that merely shares the generated title must survive.
    db_session.add(
        RunbookStep(
            release_destination_id=uuid.UUID(au),
            phase="deployment",
            position=2,
            title="Deploy API",
            source="ad_hoc",
            added_by=admin.id,
        )
    )
    db_session.commit()

    assert _set_scope(client, csrf, entry, [eu]).status_code == 200

    assert _titles(db_session, au, "deployment") == ["Deploy API"]
    assert _steps(db_session, au, "deployment")[0].source == "ad_hoc"
    assert _titles(db_session, eu, "deployment") == ["Deploy API"]  # not duplicated


def test_component_remove_removes_its_steps(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    a = make_component(db_session, "A")
    b = make_component(db_session, "B")
    c = make_component(db_session, "C")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    au = _rd_id(client, csrf, australia)
    _entry_id(client, csrf, a)
    b_entry = _entry_id(client, csrf, b, [eu, au])
    _entry_id(client, csrf, c)

    response = client.delete(
        f"{RELEASES}/{VERSION}/components/{b_entry}", headers=csrf_headers(csrf)
    )

    assert response.status_code == 204
    assert _titles(db_session, eu, "deployment") == ["Deploy A", "Deploy C"]
    assert _titles(db_session, au, "deployment") == ["Deploy A", "Deploy C"]
    assert (
        db_session.scalars(
            select(RunbookStep).where(RunbookStep.release_component_id == uuid.UUID(b_entry))
        ).all()
        == []
    )
    assert (
        db_session.scalars(
            select(ReleaseComponentDestination).where(
                ReleaseComponentDestination.release_component_id == uuid.UUID(b_entry)
            )
        ).all()
        == []
    )


# --- validation ----------------------------------------------------------------------------


@pytest.mark.parametrize("kind", ["inactive", "unknown"])
def test_inactive_or_unknown_destination_422(
    client: TestClient, db_session: Session, kind: str
) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    archived = make_destination(db_session, "Old", "OLD", 1, is_active=False)
    db_session.commit()
    destination_id = archived.id if kind == "inactive" else uuid.uuid4()

    response = _add_destination(client, csrf, destination_id)

    assert response.status_code == 422
    assert _error(response)["fields"] == [
        {"field": "destination_id", "message": "Choose an active destination."}
    ]
    assert _audits(db_session, audit_actions.RELEASE_DESTINATION_ADDED) == []
    assert db_session.scalars(select(ReleaseDestination)).all() == []


def test_duplicate_destination_409(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    _template(db_session, "pre_deployment", 1, "Backup")
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    rd = _rd_id(client, csrf, europe)

    response = _add_destination(client, csrf, europe.id)

    assert response.status_code == 409
    assert _error(response)["code"] == "destination_already_added"
    assert _error(response)["message"] == "Europe is already in this release."
    assert _titles(db_session, rd, "pre_deployment") == ["Backup"]
    assert len(_audits(db_session, audit_actions.RELEASE_DESTINATION_ADDED)) == 1


def test_scope_ids_must_be_release_destinations(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    other = _make_release(db_session, admin, version="other")
    api = make_component(db_session, "API")
    web = make_component(db_session, "Web")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.flush()
    foreign = ReleaseDestination(
        release_id=other.id, destination_id=australia.id, added_by=admin.id
    )
    db_session.add(foreign)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    entry = _entry_id(client, csrf, web)
    expected = [{"field": "destination_ids", "message": "Choose destinations in this release."}]

    # A catalogue destination id is not a release destination id.
    for bad in ([str(foreign.id)], [eu, str(uuid.uuid4())], [str(europe.id)]):
        added = _add_component(client, csrf, api, bad)
        assert added.status_code == 422, added.text
        assert _error(added)["fields"] == expected
        scoped = _set_scope(client, csrf, entry, bad)
        assert scoped.status_code == 422, scoped.text
        assert _error(scoped)["fields"] == expected

    db_session.expire_all()
    assert (
        db_session.scalars(
            select(ReleaseComponent).where(ReleaseComponent.component_id == api.id)
        ).all()
        == []
    )
    assert _audits(db_session, audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED) == []


def test_set_scope_unknown_or_foreign_entry_404(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    other = _make_release(db_session, admin, version="other")
    api = make_component(db_session, "API")
    foreign = ReleaseComponent(release_id=other.id, component_id=api.id, added_by=admin.id)
    db_session.add(foreign)
    db_session.commit()

    for entry_id in (str(uuid.uuid4()), str(foreign.id)):
        assert _set_scope(client, csrf, entry_id, None).status_code == 404


# --- planned date and removal --------------------------------------------------------------


def test_planned_on_set_and_clear(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    release = _make_release(db_session, admin)
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    rd = _rd_id(client, csrf, europe)
    url = f"{RELEASES}/{VERSION}/destinations/{rd}"

    set_response = client.patch(url, json={"planned_on": "2026-12-10"}, headers=csrf_headers(csrf))
    assert set_response.status_code == 200, set_response.text
    assert set_response.json()["planned_on"] == "2026-12-10"
    assert set_response.json()["id"] == rd

    cleared = client.patch(url, json={"planned_on": None}, headers=csrf_headers(csrf))
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["planned_on"] is None

    # Clearing an already-empty date is a no-op: no audit.
    assert (
        client.patch(url, json={"planned_on": None}, headers=csrf_headers(csrf)).status_code == 200
    )
    # planned_on is required: omitting it is not "clear".
    assert client.patch(url, json={}, headers=csrf_headers(csrf)).status_code == 422
    bad = client.patch(url, json={"planned_on": "not-a-date"}, headers=csrf_headers(csrf))
    assert bad.status_code == 422

    audits = _audits(db_session, audit_actions.RELEASE_DESTINATION_PLANNED)
    assert [a.changes for a in audits] == [
        {"destination": "Europe", "planned_on": {"from": None, "to": "2026-12-10"}},
        {"destination": "Europe", "planned_on": {"from": "2026-12-10", "to": None}},
    ]
    assert all(a.release_id == release.id for a in audits)
    db_session.expire_all()
    assert release.row_version == 1
    assert client.get(f"{RELEASES}/{VERSION}").json()["destinations"][0]["planned_on"] is None


def test_remove_destination_removes_runbook(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    release = _make_release(db_session, admin)
    other = _make_release(db_session, admin, version="other")
    _template(db_session, "pre_deployment", 1, "Backup")
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.flush()
    foreign = ReleaseDestination(release_id=other.id, destination_id=europe.id, added_by=admin.id)
    db_session.add(foreign)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    au = _rd_id(client, csrf, australia)
    limited = _entry_id(client, csrf, api, [au])

    response = client.delete(f"{RELEASES}/{VERSION}/destinations/{au}", headers=csrf_headers(csrf))

    assert response.status_code == 204
    db_session.expire_all()
    assert (
        db_session.scalars(
            select(RunbookStep).where(RunbookStep.release_destination_id == uuid.UUID(au))
        ).all()
        == []
    )
    assert db_session.scalars(select(ReleaseComponentDestination)).all() == []
    assert _titles(db_session, eu, "pre_deployment") == ["Backup"]
    detail = client.get(f"{RELEASES}/{VERSION}").json()
    assert [d["id"] for d in detail["destinations"]] == [eu]
    [audit] = _audits(db_session, audit_actions.RELEASE_DESTINATION_REMOVED)
    assert audit.changes == {"destination": "Australia"}
    assert audit.release_id == release.id
    # Losing its last destination never widens a limited entry to All (coordinator ruling).
    [entry_out] = [c for c in detail["components"] if c["id"] == limited]
    assert (entry_out["all_destinations"], entry_out["destinations"]) == (False, [])
    america = make_destination(db_session, "America", "US", 3)
    db_session.commit()
    us = _rd_id(client, csrf, america)
    assert _titles(db_session, us, "deployment") == []

    for rd_id in (au, str(uuid.uuid4()), str(foreign.id)):
        url = f"{RELEASES}/{VERSION}/destinations/{rd_id}"
        assert client.delete(url, headers=csrf_headers(csrf)).status_code == 404
        patched = client.patch(url, json={"planned_on": None}, headers=csrf_headers(csrf))
        assert patched.status_code == 404


def test_destination_writes_on_unknown_release_404(client: TestClient, db_session: Session) -> None:
    csrf, _ = _admin(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()

    assert _add_destination(client, csrf, europe.id).status_code == 404


@pytest.mark.parametrize("status", ["cancelled", "completed"])
def test_read_only_release_rejects_destination_writes(
    client: TestClient, db_session: Session, status: str
) -> None:
    csrf, admin = _admin(client, db_session)
    release = _make_release(db_session, admin, status=status)
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    api = make_component(db_session, "API")
    db_session.flush()
    rd = ReleaseDestination(release_id=release.id, destination_id=europe.id, added_by=admin.id)
    entry = ReleaseComponent(release_id=release.id, component_id=api.id, added_by=admin.id)
    db_session.add_all([rd, entry])
    db_session.commit()
    base = f"{RELEASES}/{VERSION}"
    headers = csrf_headers(csrf)

    responses = [
        _add_destination(client, csrf, australia.id),
        client.patch(f"{base}/destinations/{rd.id}", json={"planned_on": None}, headers=headers),
        client.delete(f"{base}/destinations/{rd.id}", headers=headers),
        _set_scope(client, csrf, str(entry.id), [str(rd.id)]),
    ]

    for response in responses:
        assert response.status_code == 409, response.text
        assert _error(response)["code"] == "release_read_only"
    db_session.expire_all()
    assert len(db_session.scalars(select(ReleaseDestination)).all()) == 1


# --- permissions ---------------------------------------------------------------------------


def test_contributor_scope_only_on_own_entry(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    mine = make_component(db_session, "Mine")
    theirs = make_component(db_session, "Theirs")
    europe = make_destination(db_session, "Europe", "EU", 1)
    make_user(db_session, username="carol", role=Role.CONTRIBUTOR)
    make_user(db_session, username="rita", role=Role.RELEASE_ADMIN)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    theirs_entry = _entry_id(client, csrf, theirs)
    client.cookies.clear()
    carol = login(client, "carol")
    mine_entry = _entry_id(client, carol, mine)

    assert _set_scope(client, carol, mine_entry, [eu]).status_code == 200
    denied = _set_scope(client, carol, theirs_entry, [eu])
    assert denied.status_code == 403
    assert _error(denied)["code"] == "forbidden"
    assert _error(denied)["message"] == "You can only change components you added."

    client.cookies.clear()
    rita = login(client, "rita")
    assert _set_scope(client, rita, mine_entry, None).status_code == 200
    assert _set_scope(client, rita, theirs_entry, [eu]).status_code == 200


def test_destination_role_matrix(client: TestClient, db_session: Session) -> None:
    _, admin = _admin(client, db_session)
    client.cookies.clear()
    _make_release(db_session, admin)
    allowed = {Role.RELEASE_ADMIN, Role.ADMIN}
    for index, role in enumerate((Role.READER, Role.CONTRIBUTOR, Role.RELEASE_ADMIN, Role.ADMIN)):
        make_user(db_session, username=f"u_{role.value}", role=role)
        add_target = make_destination(db_session, f"Add {index}", f"A{index}", 1)
        existing = make_destination(db_session, f"Existing {index}", f"E{index}", 1)
        db_session.flush()
        release = db_session.scalars(select(Release).where(Release.version == VERSION)).one()
        planned = ReleaseDestination(
            release_id=release.id, destination_id=existing.id, added_by=admin.id
        )
        db_session.add(planned)
        db_session.commit()
        csrf = login(client, f"u_{role.value}")
        base = f"{RELEASES}/{VERSION}/destinations"
        headers = csrf_headers(csrf)

        assert client.get(f"{RELEASES}/{VERSION}").status_code == 200
        added = client.post(base, json={"destination_id": str(add_target.id)}, headers=headers)
        patched = client.patch(
            f"{base}/{planned.id}", json={"planned_on": "2027-01-02"}, headers=headers
        )
        removed = client.delete(f"{base}/{planned.id}", headers=headers)

        ok = role in allowed
        assert added.status_code == (201 if ok else 403), (role, added.text)
        assert patched.status_code == (200 if ok else 403), (role, patched.text)
        assert removed.status_code == (204 if ok else 403), (role, removed.text)
        client.cookies.clear()


# --- one-step create (Task 8a) --------------------------------------------------------------


def _create(client: TestClient, csrf: str, version: str = "3.0.0", **extra: Any) -> Any:
    body = {"version": version, "owner_id": signed_in_user_id(client), **extra}
    return client.post(RELEASES, json=body, headers=csrf_headers(csrf))


def _release_audit_actions(db: Session, version: str) -> list[tuple[str, dict[str, Any]]]:
    db.expire_all()
    release = db.scalars(select(Release).where(Release.version == version)).one()
    rows = db.scalars(
        select(AuditEvent).where(AuditEvent.release_id == release.id).order_by(AuditEvent.id)
    )
    return [(a.action, a.changes) for a in rows]


def _nothing_persisted(db: Session, version: str = "3.0.0") -> None:
    db.expire_all()
    assert db.scalars(select(Release).where(Release.version == version)).all() == []
    assert db.scalars(select(ReleaseDestination)).all() == []
    assert db.scalars(select(ReleaseComponent)).all() == []
    assert db.scalars(select(RunbookStep)).all() == []
    assert db.scalars(select(AuditEvent).where(AuditEvent.action.like("release.%"))).all() == []


def test_create_with_destinations_and_components_builds_runbooks(
    client: TestClient, db_session: Session
) -> None:
    csrf, _ = _admin(client, db_session)
    _template(db_session, "pre_deployment", 1, "Backup {{release.version}}")
    _template(db_session, "post_deployment", 1, "Smoke")
    zeta = make_component(db_session, "Zeta")
    alpha = make_component(db_session, "alpha")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()

    response = _create(
        client,
        csrf,
        destination_ids=[str(europe.id), str(australia.id)],
        components=[{"component_id": str(zeta.id)}, {"component_id": str(alpha.id)}],
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert [d["destination"]["name"] for d in body["destinations"]] == ["Australia", "Europe"]
    assert [c["component"]["name"] for c in body["components"]] == ["alpha", "Zeta"]
    assert all(c["all_destinations"] for c in body["components"])
    for rd in body["destinations"]:
        assert _titles(db_session, rd["id"], "pre_deployment") == ["Backup 3.0.0"]
        assert _titles(db_session, rd["id"], "deployment") == ["Deploy alpha", "Deploy Zeta"]
        assert _titles(db_session, rd["id"], "post_deployment") == ["Smoke"]
    assert _release_audit_actions(db_session, "3.0.0") == [
        (audit_actions.RELEASE_CREATED, {"version": "3.0.0", "git_branch": "", "owner": "Root"}),
        (audit_actions.RELEASE_DESTINATION_ADDED, {"destination": "Australia", "steps": 2}),
        (audit_actions.RELEASE_DESTINATION_ADDED, {"destination": "Europe", "steps": 2}),
        (audit_actions.RELEASE_COMPONENT_ADDED, {"component": "alpha"}),
        (audit_actions.RELEASE_COMPONENT_ADDED, {"component": "Zeta"}),
    ]
    # Plain create still works: both lists are optional.
    plain = _create(client, csrf, "3.0.1")
    assert plain.status_code == 201, plain.text
    assert (plain.json()["destinations"], plain.json()["components"]) == ([], [])


def test_create_component_limited_to_some_destinations(
    client: TestClient, db_session: Session
) -> None:
    csrf, _ = _admin(client, db_session)
    api = make_component(db_session, "API")
    web = make_component(db_session, "Web")
    nowhere = make_component(db_session, "Nowhere")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()

    response = _create(
        client,
        csrf,
        destination_ids=[str(europe.id), str(australia.id)],
        components=[
            # Catalogue destination ids at create: the release destinations don't exist yet.
            {
                "component_id": str(api.id),
                "all_destinations": False,
                "destination_ids": [str(europe.id)],
            },
            {"component_id": str(web.id), "all_destinations": True},
            {"component_id": str(nowhere.id), "all_destinations": False, "destination_ids": []},
        ],
    )

    assert response.status_code == 201, response.text
    body = response.json()
    rd_by_name = {d["destination"]["name"]: d["id"] for d in body["destinations"]}
    by_name = {c["component"]["name"]: c for c in body["components"]}
    assert by_name["API"]["all_destinations"] is False
    assert by_name["API"]["destinations"] == [
        {"id": rd_by_name["Europe"], "name": "Europe", "code": "EU"}
    ]
    assert (by_name["Nowhere"]["all_destinations"], by_name["Nowhere"]["destinations"]) == (
        False,
        [],
    )
    assert by_name["Web"]["all_destinations"] is True
    assert _titles(db_session, rd_by_name["Europe"], "deployment") == ["Deploy API", "Deploy Web"]
    assert _titles(db_session, rd_by_name["Australia"], "deployment") == ["Deploy Web"]
    assert not any(
        a == audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED
        for a, _ in _release_audit_actions(db_session, "3.0.0")
    )


def test_create_is_atomic_on_bad_component(
    client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    csrf, _ = _admin(client, db_session)
    api = make_component(db_session, "API")
    archived = make_component(db_session, "Old", is_active=False)
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    payload: dict[str, Any] = {
        "destination_ids": [str(europe.id)],
        "components": [{"component_id": str(api.id)}, {"component_id": str(archived.id)}],
    }

    response = _create(client, csrf, **payload)

    assert response.status_code == 422, response.text
    assert _error(response)["fields"] == [
        {"field": "components.1.component_id", "message": "Choose an active component."}
    ]
    _nothing_persisted(db_session)
    assert client.get(f"{RELEASES}/3.0.0").status_code == 404

    # A failure part-way through the writes rolls back the release and its destinations too.
    def boom(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("component add failed")

    monkeypatch.setattr(release_components, "add", boom)
    quiet = TestClient(client.app, raise_server_exceptions=False)
    quiet.cookies.update(client.cookies)
    payload["components"] = [{"component_id": str(api.id)}]
    payload["owner_id"] = signed_in_user_id(client)
    failed = quiet.post(RELEASES, json={"version": "3.0.0", **payload}, headers=csrf_headers(csrf))
    assert failed.status_code == 500
    _nothing_persisted(db_session)


@pytest.mark.parametrize(
    "case",
    [
        "inactive_destination",
        "unknown_destination",
        "duplicate_destination",
        "unknown_component",
        "archived_component",
        "duplicate_component",
        "scope_outside_release",
        "malformed_component_id",
    ],
)
def test_create_validation_paths(client: TestClient, db_session: Session, case: str) -> None:
    csrf, _ = _admin(client, db_session)
    api = make_component(db_session, "API")
    web = make_component(db_session, "Web")
    old_component = make_component(db_session, "Old", is_active=False)
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    old_destination = make_destination(db_session, "Gone", "GO", 3, is_active=False)
    db_session.commit()
    eu, au = str(europe.id), str(australia.id)
    active_dests = "Choose active destinations."
    active_component = "Choose an active component."
    cases: dict[str, tuple[dict[str, Any], dict[str, str]]] = {
        "inactive_destination": (
            {"destination_ids": [eu, str(old_destination.id)]},
            {"field": "destination_ids", "message": active_dests},
        ),
        "unknown_destination": (
            {"destination_ids": [str(uuid.uuid4())]},
            {"field": "destination_ids", "message": active_dests},
        ),
        "duplicate_destination": (
            {"destination_ids": [eu, eu]},
            {"field": "destination_ids", "message": active_dests},
        ),
        "unknown_component": (
            {"components": [{"component_id": str(uuid.uuid4())}]},
            {"field": "components.0.component_id", "message": active_component},
        ),
        "archived_component": (
            {
                "components": [
                    {"component_id": str(api.id)},
                    {"component_id": str(old_component.id)},
                ]
            },
            {"field": "components.1.component_id", "message": active_component},
        ),
        "duplicate_component": (
            {
                "components": [
                    {"component_id": str(api.id)},
                    {"component_id": str(web.id)},
                    {"component_id": str(api.id), "all_destinations": False},
                ]
            },
            {"field": "components.2.component_id", "message": "Each component can be added once."},
        ),
        "scope_outside_release": (
            {
                "destination_ids": [eu],
                "components": [
                    {
                        "component_id": str(api.id),
                        "all_destinations": False,
                        "destination_ids": [au],
                    }
                ],
            },
            {
                "field": "components.0.destination_ids",
                "message": "Choose destinations in this release.",
            },
        ),
        "malformed_component_id": (
            {"components": [{"component_id": "not-a-uuid"}]},
            {"field": "components.0.component_id", "message": ""},
        ),
    }
    payload, expected = cases[case]

    response = _create(client, csrf, **payload)

    assert response.status_code == 422, response.text
    error = _error(response)
    assert error["code"] == "validation_error"
    if expected["message"]:
        assert error["fields"] == [expected]
    else:
        # Pydantic's own wording; only the nested path format matters here.
        assert [f["field"] for f in error["fields"]] == [expected["field"]]
    _nothing_persisted(db_session)


# --- explicit scope (Task 8a) ---------------------------------------------------------------


def test_scope_update_requires_all_destinations(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    au = _rd_id(client, csrf, australia)
    entry = _entry_id(client, csrf, api, [eu])

    # Widening must never be silent: without the flag, ids alone (or nothing) is a 422.
    for body in ({"destination_ids": [eu, au]}, {}):
        response = client.put(
            f"{RELEASES}/{VERSION}/components/{entry}/destinations",
            json=body,
            headers=csrf_headers(csrf),
        )
        assert response.status_code == 422, response.text
        assert [f["field"] for f in _error(response)["fields"]] == ["all_destinations"]

    detail = client.get(f"{RELEASES}/{VERSION}").json()
    [entry_out] = [c for c in detail["components"] if c["id"] == entry]
    assert entry_out["all_destinations"] is False
    assert [d["id"] for d in entry_out["destinations"]] == [eu]
    assert _titles(db_session, au, "deployment") == []
    assert _audits(db_session, audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED) == []


def test_scope_all_flag_and_empty_means_nowhere(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    america = make_destination(db_session, "America", "US", 3)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    au = _rd_id(client, csrf, australia)

    added = _add_component(client, csrf, api, [])

    assert added.status_code == 201, added.text
    assert (added.json()["all_destinations"], added.json()["destinations"]) == (False, [])
    assert _titles(db_session, eu, "deployment") == []
    assert _titles(db_session, au, "deployment") == []
    entry = added.json()["id"]

    everywhere = _set_scope(client, csrf, entry, None)
    assert everywhere.status_code == 200, everywhere.text
    assert everywhere.json()["all_destinations"] is True
    assert _titles(db_session, eu, "deployment") == ["Deploy API"]
    assert _titles(db_session, au, "deployment") == ["Deploy API"]

    nowhere = _set_scope(client, csrf, entry, [])
    assert nowhere.status_code == 200, nowhere.text
    assert (nowhere.json()["all_destinations"], nowhere.json()["destinations"]) == (False, [])
    assert _titles(db_session, eu, "deployment") == []
    assert _titles(db_session, au, "deployment") == []
    # Going nowhere is not All: a destination added later gets no Deploy step either.
    us = _rd_id(client, csrf, america)
    assert _titles(db_session, us, "deployment") == []

    audits = _audits(db_session, audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED)
    assert [a.changes for a in audits] == [
        {"component": "API", "destinations": {"from": [], "to": "All"}},
        {"component": "API", "destinations": {"from": "All", "to": []}},
    ]


def _delete_step(client: TestClient, csrf: str, step: RunbookStep) -> Any:
    return client.delete(
        f"{RELEASES}/{VERSION}/runbook/steps/{step.id}?row_version={step.row_version}",
        headers=csrf_headers(csrf),
    )


def test_removing_deploy_step_narrows_all_entry(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    release = _make_release(db_session, admin)
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    america = make_destination(db_session, "America", "US", 3)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    au = _rd_id(client, csrf, australia)
    us = _rd_id(client, csrf, america)
    entry = _entry_id(client, csrf, api)
    [au_deploy] = _steps(db_session, au, "deployment")

    response = _delete_step(client, csrf, au_deploy)

    assert response.status_code == 204, response.text
    detail = client.get(f"{RELEASES}/{VERSION}").json()
    [entry_out] = [c for c in detail["components"] if c["id"] == entry]
    assert entry_out["all_destinations"] is False
    assert [d["id"] for d in entry_out["destinations"]] == [us, eu]
    assert _titles(db_session, au, "deployment") == []
    assert _titles(db_session, eu, "deployment") == ["Deploy API"]
    assert _titles(db_session, us, "deployment") == ["Deploy API"]
    db_session.expire_all()
    events = list(
        db_session.scalars(
            select(AuditEvent)
            .where(
                AuditEvent.release_id == release.id,
                AuditEvent.action.in_(
                    [
                        audit_actions.RELEASE_STEP_REMOVED,
                        audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED,
                    ]
                ),
            )
            .order_by(AuditEvent.id)
        )
    )
    assert [(a.action, a.changes) for a in events] == [
        (
            audit_actions.RELEASE_STEP_REMOVED,
            {"step": "Deploy API", "destination": "Australia"},
        ),
        (
            audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED,
            {"component": "API", "destinations": {"from": "All", "to": ["America", "Europe"]}},
        ),
    ]
    # No longer All: a destination added later doesn't bring the Deploy step back.
    asia = make_destination(db_session, "Asia", "AS", 4)
    db_session.commit()
    assert _titles(db_session, _rd_id(client, csrf, asia), "deployment") == []


def test_removing_deploy_step_from_limited_entry(client: TestClient, db_session: Session) -> None:
    csrf, admin = _admin(client, db_session)
    _make_release(db_session, admin)
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()
    eu = _rd_id(client, csrf, europe)
    au = _rd_id(client, csrf, australia)
    entry = _entry_id(client, csrf, api, [eu, au])
    # An ad hoc step removal never touches component scope.
    db_session.add(
        RunbookStep(
            release_destination_id=uuid.UUID(eu),
            phase="deployment",
            position=2,
            title="Flush cache",
            source="ad_hoc",
            added_by=admin.id,
        )
    )
    db_session.commit()
    [_, ad_hoc] = _steps(db_session, eu, "deployment")
    assert _delete_step(client, csrf, ad_hoc).status_code == 204
    assert _audits(db_session, audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED) == []

    [eu_deploy] = _steps(db_session, eu, "deployment")
    assert _delete_step(client, csrf, eu_deploy).status_code == 204
    [au_deploy] = _steps(db_session, au, "deployment")
    assert _delete_step(client, csrf, au_deploy).status_code == 204

    detail = client.get(f"{RELEASES}/{VERSION}").json()
    [entry_out] = [c for c in detail["components"] if c["id"] == entry]
    assert (entry_out["all_destinations"], entry_out["destinations"]) == (False, [])
    audits = _audits(db_session, audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED)
    assert [a.changes for a in audits] == [
        {
            "component": "API",
            "destinations": {"from": ["Australia", "Europe"], "to": ["Australia"]},
        },
        {"component": "API", "destinations": {"from": ["Australia"], "to": []}},
    ]
