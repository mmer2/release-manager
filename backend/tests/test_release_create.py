"""One-step release create: destinations with planned dates, components, all-or-nothing."""

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_component, make_destination
from factories import signed_in_user_id
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.release import Release, ReleaseComponent
from release_manager.models.runbook import ReleaseDestination, RunbookStep
from release_manager.models.template_step import TemplateStep
from release_manager.services import release_components

RELEASES = "/api/v1/releases"
ACTIVE_DESTINATION = "Choose an active destination."


# --- helpers -------------------------------------------------------------------------------


def _create(client: TestClient, csrf: str, version: str = "3.0.0", **extra: Any) -> Any:
    body = {"version": version, "owner_id": signed_in_user_id(client), **extra}
    return client.post(RELEASES, json=body, headers=csrf_headers(csrf))


def _dest(destination_id: Any, planned_on: str | None = None) -> dict[str, Any]:
    row: dict[str, Any] = {"destination_id": str(destination_id)}
    if planned_on is not None:
        row["planned_on"] = planned_on
    return row


def _error(response: Any) -> dict[str, Any]:
    error: dict[str, Any] = response.json()["error"]
    return error


def _template(db: Session, phase: str, position: int, title: str) -> None:
    db.add(TemplateStep(phase=phase, position=position, title=title))
    db.flush()


def _titles(db: Session, rd_id: Any, phase: str) -> list[str]:
    db.expire_all()
    return list(
        db.scalars(
            select(RunbookStep.title)
            .where(
                RunbookStep.release_destination_id == uuid.UUID(str(rd_id)),
                RunbookStep.phase == phase,
            )
            .order_by(RunbookStep.position, RunbookStep.id)
        )
    )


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


def _planned(body: dict[str, Any]) -> dict[str, Any]:
    return {d["destination"]["name"]: d["planned_on"] for d in body["destinations"]}


# --- planned dates -------------------------------------------------------------------------


def test_create_sets_planned_dates_per_destination(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()

    response = _create(
        client,
        csrf,
        destinations=[_dest(europe.id, "2026-12-20"), _dest(australia.id, "2026-12-18")],
    )

    assert response.status_code == 201, response.text
    assert _planned(response.json()) == {"Australia": "2026-12-18", "Europe": "2026-12-20"}
    assert _planned(client.get(f"{RELEASES}/3.0.0").json()) == _planned(response.json())


def test_destination_without_date_is_null(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()

    response = _create(
        client,
        csrf,
        destinations=[_dest(europe.id, "2026-12-20"), {**_dest(australia.id), "planned_on": None}],
    )

    assert response.status_code == 201, response.text
    assert _planned(response.json()) == {"Australia": None, "Europe": "2026-12-20"}


def test_past_planned_date_accepted(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()

    response = _create(client, csrf, destinations=[_dest(europe.id, "2001-01-02")])

    assert response.status_code == 201, response.text
    assert _planned(response.json()) == {"Europe": "2001-01-02"}


def test_destination_added_audit_records_planned_on(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    asia = make_destination(db_session, "Asia", "AS", 3)
    db_session.commit()

    created = _create(
        client, csrf, destinations=[_dest(europe.id, "2026-12-20"), _dest(australia.id)]
    )
    assert created.status_code == 201, created.text
    later = client.post(
        f"{RELEASES}/3.0.0/destinations",
        json={"destination_id": str(asia.id), "planned_on": "2026-12-22"},
        headers=csrf_headers(csrf),
    )
    assert later.status_code == 201, later.text

    added = [
        changes
        for action, changes in _release_audit_actions(db_session, "3.0.0")
        if action == audit_actions.RELEASE_DESTINATION_ADDED
    ]
    assert added == [
        {"destination": "Australia", "steps": 0, "planned_on": None},
        {"destination": "Europe", "steps": 0, "planned_on": "2026-12-20"},
        {"destination": "Asia", "steps": 0, "planned_on": "2026-12-22"},
    ]


# --- validation ----------------------------------------------------------------------------


def test_duplicate_destination_errors_on_second_occurrence(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()

    response = _create(
        client,
        csrf,
        destinations=[_dest(europe.id), _dest(australia.id), _dest(europe.id, "2026-12-20")],
    )

    assert response.status_code == 422, response.text
    assert _error(response)["fields"] == [
        {"field": "destinations.2.destination_id", "message": "Europe is already in this release."}
    ]
    _nothing_persisted(db_session)


def test_duplicate_destination_adjacent_rows(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()

    response = _create(client, csrf, destinations=[_dest(europe.id), _dest(europe.id)])

    assert response.status_code == 422, response.text
    assert _error(response)["fields"] == [
        {"field": "destinations.1.destination_id", "message": "Europe is already in this release."}
    ]


@pytest.mark.parametrize("kind", ["inactive", "unknown"])
def test_inactive_destination_error_path(
    client: TestClient, db_session: Session, kind: str
) -> None:
    csrf = admin_login(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    gone = make_destination(db_session, "Gone", "GO", 2, is_active=False)
    db_session.commit()
    bad = gone.id if kind == "inactive" else uuid.uuid4()

    response = _create(client, csrf, destinations=[_dest(europe.id), _dest(bad, "2026-12-20")])

    assert response.status_code == 422, response.text
    assert _error(response)["fields"] == [
        {"field": "destinations.1.destination_id", "message": ACTIVE_DESTINATION}
    ]
    _nothing_persisted(db_session)


def test_component_destination_outside_request_422(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    api = make_component(db_session, "API")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()

    response = _create(
        client,
        csrf,
        destinations=[_dest(europe.id)],
        components=[
            {
                "component_id": str(api.id),
                "all_destinations": False,
                "destination_ids": [str(australia.id)],
            }
        ],
    )

    assert response.status_code == 422, response.text
    assert _error(response)["fields"] == [
        {"field": "components.0.destination_ids", "message": "Choose destinations in this release."}
    ]
    _nothing_persisted(db_session)


def test_destination_ids_field_rejected(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()

    response = _create(client, csrf, destination_ids=[str(europe.id)])

    assert response.status_code == 422, response.text
    assert [f["field"] for f in _error(response)["fields"]] == ["destination_ids"]
    _nothing_persisted(db_session)


@pytest.mark.parametrize("bad", ["2026-13-01", "next tuesday", "2026-02-30"])
def test_create_is_atomic_on_bad_destination_date(
    client: TestClient, db_session: Session, bad: str
) -> None:
    csrf = admin_login(client, db_session)
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()

    response = _create(
        client, csrf, destinations=[_dest(europe.id, "2026-12-20"), _dest(australia.id, bad)]
    )

    assert response.status_code == 422, response.text
    assert [f["field"] for f in _error(response)["fields"]] == ["destinations.1.planned_on"]
    _nothing_persisted(db_session)


# --- moved from test_release_destinations (one-step create, Slice 4) -------------------------


def test_create_with_destinations_and_components_builds_runbooks(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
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
        destinations=[_dest(europe.id), _dest(australia.id)],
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
        (
            audit_actions.RELEASE_DESTINATION_ADDED,
            {"destination": "Australia", "steps": 2, "planned_on": None},
        ),
        (
            audit_actions.RELEASE_DESTINATION_ADDED,
            {"destination": "Europe", "steps": 2, "planned_on": None},
        ),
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
    csrf = admin_login(client, db_session)
    api = make_component(db_session, "API")
    web = make_component(db_session, "Web")
    nowhere = make_component(db_session, "Nowhere")
    europe = make_destination(db_session, "Europe", "EU", 1)
    australia = make_destination(db_session, "Australia", "AU", 2)
    db_session.commit()

    response = _create(
        client,
        csrf,
        destinations=[_dest(europe.id), _dest(australia.id)],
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
    csrf = admin_login(client, db_session)
    api = make_component(db_session, "API")
    archived = make_component(db_session, "Old", is_active=False)
    europe = make_destination(db_session, "Europe", "EU", 1)
    db_session.commit()
    payload: dict[str, Any] = {
        "destinations": [_dest(europe.id)],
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
        "unknown_component",
        "archived_component",
        "duplicate_component",
        "malformed_component_id",
        "malformed_destination_id",
    ],
)
def test_create_validation_paths(client: TestClient, db_session: Session, case: str) -> None:
    csrf = admin_login(client, db_session)
    api = make_component(db_session, "API")
    web = make_component(db_session, "Web")
    old_component = make_component(db_session, "Old", is_active=False)
    db_session.commit()
    active_component = "Choose an active component."
    cases: dict[str, tuple[dict[str, Any], dict[str, str]]] = {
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
        "malformed_component_id": (
            {"components": [{"component_id": "not-a-uuid"}]},
            {"field": "components.0.component_id", "message": ""},
        ),
        "malformed_destination_id": (
            {"destinations": [{"destination_id": "not-a-uuid"}]},
            {"field": "destinations.0.destination_id", "message": ""},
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
