import uuid
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers
from factories import login, make_user
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.template_step import TemplateStep
from release_manager.services import runbook_template as template_service

BASE = "/api/v1/runbook-template"
STEPS = f"{BASE}/steps"
ORDER = f"{BASE}/order"
PRE = "pre_deployment"
POST = "post_deployment"
STALE = "This was changed by someone else. Reload and try again."


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def _create(client: TestClient, csrf: str, title: str, phase: str = PRE, **extra: Any) -> Any:
    return client.post(
        STEPS, json={"phase": phase, "title": title, **extra}, headers=csrf_headers(csrf)
    )


def _titles(client: TestClient, phase: str | None = None) -> list[str]:
    rows = client.get(STEPS).json()
    return [r["title"] for r in rows if phase is None or r["phase"] == phase]


def _ids(client: TestClient, phase: str) -> list[str]:
    return [r["id"] for r in client.get(STEPS).json() if r["phase"] == phase]


def _positions(db: Session, phase: str) -> list[int]:
    db.expire_all()
    return sorted(db.scalars(select(TemplateStep.position).where(TemplateStep.phase == phase)))


def _seed(client: TestClient, csrf: str, phase: str, *titles: str) -> dict[str, str]:
    return {t: _create(client, csrf, t, phase).json()["id"] for t in titles}


def test_create_appends_and_lists_in_order(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = _create(client, csrf, "  First  ", instructions_md="do it")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["title"] == "First"
    assert body["instructions_md"] == "do it"
    assert body["notes_md"] == ""
    assert body["row_version"] == 1
    assert "position" not in body
    event = _audits(db_session, audit_actions.TEMPLATE_STEP_CREATED)[0]
    _create(client, csrf, "Second")
    assert _titles(client) == ["First", "Second"]
    assert _positions(db_session, PRE) == [1, 2]
    assert event.entity_type == "template_step"
    assert event.entity_id == body["id"]
    assert event.changes == {"title": "First", "phase": PRE}


def test_create_after_step_inserts(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B", "C")
    response = _create(client, csrf, "X", after_step_id=ids["A"])
    assert response.status_code == 201, response.text
    assert _titles(client) == ["A", "X", "B", "C"]
    assert _positions(db_session, PRE) == [1, 2, 3, 4]


def test_create_after_unknown_step_422(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = _create(client, csrf, "X", after_step_id=str(uuid.uuid4()))
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert error["fields"] == [
        {"field": "after_step_id", "message": "That step no longer exists. Reload and try again."}
    ]
    assert _titles(client) == []


def test_create_after_step_in_other_phase_422(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, POST, "P")
    response = _create(client, csrf, "X", PRE, after_step_id=ids["P"])
    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {"field": "after_step_id", "message": "Choose a step in the same phase."}
    ]


def test_list_groups_pre_deployment_first(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "Post 1", POST)
    _create(client, csrf, "Pre 1", PRE)
    _create(client, csrf, "Post 2", POST)
    _create(client, csrf, "Pre 2", PRE)
    assert _titles(client) == ["Pre 1", "Pre 2", "Post 1", "Post 2"]


def test_phase_change_moves_to_end_and_closes_gap(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B", "C")
    _seed(client, csrf, POST, "P1")
    response = client.patch(
        f"{STEPS}/{ids['A']}",
        json={"row_version": 1, "phase": POST},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert response.json()["phase"] == POST
    assert _titles(client, PRE) == ["B", "C"]
    assert _titles(client, POST) == ["P1", "A"]
    assert _positions(db_session, PRE) == [1, 2]
    assert _positions(db_session, POST) == [1, 2]


def test_reorder_only_touches_its_phase(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B")
    _seed(client, csrf, POST, "P1", "P2")
    before = _ids(client, POST)
    response = client.post(
        ORDER,
        json={
            "phase": PRE,
            "ids": [ids["B"], ids["A"]],
            "expected_ids": [ids["A"], ids["B"]],
        },
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert _titles(client) == ["B", "A", "P1", "P2"]
    assert _ids(client, POST) == before
    versions = {r["title"]: r["row_version"] for r in client.get(STEPS).json()}
    assert versions["P1"] == versions["P2"] == 1


def test_update_audits_diff_and_bumps_version(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    step = _create(client, csrf, "Old").json()
    response = client.patch(
        f"{STEPS}/{step['id']}",
        json={"row_version": 1, "title": "New", "notes_md": "n"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert response.json()["row_version"] == 2
    (event,) = _audits(db_session, audit_actions.TEMPLATE_STEP_UPDATED)
    assert event.entity_type == "template_step"
    assert event.entity_id == step["id"]
    assert event.changes == {
        "title": {"from": "Old", "to": "New"},
        "notes_md": {"from": "", "to": "n"},
    }


def test_noop_update_writes_nothing(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    step = _create(client, csrf, "Same").json()
    response = client.patch(
        f"{STEPS}/{step['id']}",
        json={"row_version": 1, "title": "Same", "phase": PRE},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200
    assert response.json()["row_version"] == 1
    assert _audits(db_session, audit_actions.TEMPLATE_STEP_UPDATED) == []


def test_update_explicit_null_422(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    step = _create(client, csrf, "S").json()
    response = client.patch(
        f"{STEPS}/{step['id']}",
        json={"row_version": 1, "title": None},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 422


def test_stale_row_version_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    step = _create(client, csrf, "S").json()
    patch = client.patch(
        f"{STEPS}/{step['id']}",
        json={"row_version": 5, "title": "T"},
        headers=csrf_headers(csrf),
    )
    delete = client.delete(f"{STEPS}/{step['id']}?row_version=5", headers=csrf_headers(csrf))
    for response in (patch, delete):
        assert response.status_code == 409, response.text
        error = response.json()["error"]
        assert error["code"] == "stale_row_version"
        assert error["message"] == STALE
    assert _titles(client) == ["S"]


def test_unknown_step_404(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    missing = f"{STEPS}/{uuid.uuid4()}"
    patch = client.patch(missing, json={"row_version": 1, "title": "x"}, headers=csrf_headers(csrf))
    assert patch.status_code == 404
    assert client.delete(f"{missing}?row_version=1", headers=csrf_headers(csrf)).status_code == 404


def test_delete_closes_gap_and_audits(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B", "C")
    _seed(client, csrf, POST, "P1")
    response = client.delete(f"{STEPS}/{ids['B']}?row_version=1", headers=csrf_headers(csrf))
    assert response.status_code == 204
    assert _titles(client) == ["A", "C", "P1"]
    assert _positions(db_session, PRE) == [1, 2]
    assert _positions(db_session, POST) == [1]
    (event,) = _audits(db_session, audit_actions.TEMPLATE_STEP_REMOVED)
    assert event.entity_type == "template_step"
    assert event.entity_id == ids["B"]
    assert event.changes == {"title": "B"}


@pytest.mark.parametrize("field", ["title", "instructions_md", "notes_md"])
def test_unknown_placeholder_rejected(client: TestClient, db_session: Session, field: str) -> None:
    csrf = admin_login(client, db_session)
    body: dict[str, Any] = {"phase": PRE, "title": "ok", field: "Use {{foo.bar}} here"}
    response = client.post(STEPS, json=body, headers=csrf_headers(csrf))
    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {"field": field, "message": "Unknown placeholder {{foo.bar}}. Use {{release.version}}."}
    ]


def test_destination_placeholder_rejected(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    step = _create(client, csrf, "S").json()
    response = client.patch(
        f"{STEPS}/{step['id']}",
        json={"row_version": 1, "instructions_md": "to {{destination.code}}"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {
            "field": "instructions_md",
            "message": "{{destination.code}} can't be used here: "
            "global template steps run once per release.",
        }
    ]


def test_release_version_placeholder_allowed(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    assert _create(client, csrf, "Tag {{release.version}}").status_code == 201


def test_text_length_rules(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    blank = _create(client, csrf, "   ")
    assert blank.json()["error"]["fields"] == [
        {"field": "title", "message": "Use 1–200 characters."}
    ]
    long = _create(client, csrf, "t", instructions_md="x" * 20_001)
    assert long.json()["error"]["fields"] == [
        {"field": "instructions_md", "message": "Use at most 20,000 characters."}
    ]


def test_reorder(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B", "C")
    _seed(client, csrf, POST, "P1", "P2")
    response = client.post(
        ORDER,
        json={
            "phase": PRE,
            "ids": [ids["C"], ids["A"], ids["B"]],
            "expected_ids": [ids["A"], ids["B"], ids["C"]],
        },
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    # The whole template, in list order: callers cache this as the list.
    assert [r["title"] for r in response.json()] == ["C", "A", "B", "P1", "P2"]
    assert {r["row_version"] for r in response.json()} == {1}
    assert _titles(client) == ["C", "A", "B", "P1", "P2"]
    (event,) = _audits(db_session, audit_actions.TEMPLATE_REORDERED)
    assert event.entity_type == "template_step"
    assert event.entity_id is None
    assert event.changes == {
        "phase": PRE,
        "order": {"from": ["A", "B", "C"], "to": ["C", "A", "B"]},
    }


def test_reorder_is_housekeeping_for_row_version(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B")
    stamps = {s.id: s.updated_at for s in db_session.scalars(select(TemplateStep)).all()}
    response = client.post(
        ORDER,
        json={
            "phase": PRE,
            "ids": [ids["B"], ids["A"]],
            "expected_ids": [ids["A"], ids["B"]],
        },
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert _titles(client) == ["B", "A"]
    # Position is not part of a step's content: a drag must not make a concurrent text edit 409.
    for row in client.get(STEPS).json():
        assert row["row_version"] == 1
    db_session.expire_all()
    for step in db_session.scalars(select(TemplateStep)).all():
        assert step.updated_at == stamps[step.id]


def test_reorder_stale_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B")
    response = client.post(
        ORDER,
        json={
            "phase": PRE,
            "ids": [ids["A"], ids["B"]],
            "expected_ids": [ids["B"], ids["A"]],
        },
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "stale_row_version"
    assert error["message"] == STALE


def test_reorder_after_concurrent_delete_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B", "C")
    rendered = [ids["A"], ids["B"], ids["C"]]
    client.delete(f"{STEPS}/{ids['B']}?row_version=1", headers=csrf_headers(csrf))
    response = client.post(
        ORDER,
        json={"phase": PRE, "ids": rendered[::-1], "expected_ids": rendered},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "stale_row_version"


def test_reorder_invalid_order_422(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B")
    other = _seed(client, csrf, POST, "P")
    current = [ids["A"], ids["B"]]
    for bad in (
        [ids["A"]],
        [ids["A"], ids["A"]],
        [ids["A"], ids["B"], str(uuid.uuid4())],
        [ids["A"], other["P"]],
    ):
        response = client.post(
            ORDER,
            json={"phase": PRE, "ids": bad, "expected_ids": current},
            headers=csrf_headers(csrf),
        )
        assert response.status_code == 422, response.text
        error = response.json()["error"]
        assert error["code"] == "invalid_order"
        assert error["message"] == "The order must list every step exactly once."
    assert _titles(client) == ["A", "B", "P"]


def test_reorder_bounds_lists(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    many = [str(uuid.uuid4()) for _ in range(501)]
    for body in (
        {"phase": PRE, "ids": many, "expected_ids": []},
        {"phase": PRE, "ids": [], "expected_ids": many},
        {"phase": PRE, "ids": []},
    ):
        assert client.post(ORDER, json=body, headers=csrf_headers(csrf)).status_code == 422


def test_reorder_unchanged_writes_no_audit(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed(client, csrf, PRE, "A", "B")
    current = [ids["A"], ids["B"]]
    response = client.post(
        ORDER,
        json={"phase": PRE, "ids": current, "expected_ids": current},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200
    assert _audits(db_session, audit_actions.TEMPLATE_REORDERED) == []


def test_reads_allowed_for_reader(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="rdr", role=Role.READER)
    login(client, "rdr")
    assert client.get(STEPS).status_code == 200


def _write_cases(db: Session) -> list[tuple[str, str, dict[str, Any]]]:
    step = TemplateStep(phase=PRE, position=1, title="Existing")
    db.add(step)
    db.flush()
    return [
        ("POST", STEPS, {"phase": PRE, "title": "New"}),
        ("PATCH", f"{STEPS}/{step.id}", {"row_version": 1, "title": "Renamed"}),
        ("DELETE", f"{STEPS}/{step.id}?row_version=1", {}),
        ("POST", ORDER, {"phase": PRE, "ids": [str(step.id)], "expected_ids": [str(step.id)]}),
    ]


@pytest.mark.parametrize("index", range(4))
@pytest.mark.parametrize("role", [Role.RELEASE_ADMIN, Role.CONTRIBUTOR, Role.READER])
def test_template_writes_need_manage_template(
    client: TestClient, db_session: Session, role: Role, index: int
) -> None:
    make_user(db_session, username="someone", role=role)
    csrf = login(client, "someone")
    method, path, payload = _write_cases(db_session)[index]
    db_session.commit()
    response = client.request(method, path, json=payload or None, headers=csrf_headers(csrf))
    assert response.status_code == 403, response.text
    assert response.json()["error"]["code"] == "forbidden"


@pytest.mark.parametrize("index", range(4))
@pytest.mark.parametrize("role", [Role.ADMIN])
def test_template_writes_allowed_for_administrators(
    client: TestClient, db_session: Session, role: Role, index: int
) -> None:
    make_user(db_session, username="someone", role=role)
    csrf = login(client, "someone")
    method, path, payload = _write_cases(db_session)[index]
    db_session.commit()
    response = client.request(method, path, json=payload or None, headers=csrf_headers(csrf))
    assert response.status_code in (200, 201, 204), response.text


def test_concurrent_writers_serialise(migrated_engine: Engine) -> None:
    """A second writer must wait for the first to commit, then see its row (distinct positions)."""

    def add_step(session: Session, title: str) -> None:
        rows = template_service._lock_all(session)
        position = len([r for r in rows if r.phase == PRE]) + 1
        session.add(TemplateStep(phase=PRE, position=position, title=title))
        session.flush()

    first = Session(migrated_engine)
    try:
        add_step(first, "concurrent-a")  # holds the lock, uncommitted

        def second_writer() -> None:
            with Session(migrated_engine) as second:
                add_step(second, "concurrent-b")
                second.commit()

        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(second_writer)
            with pytest.raises(FutureTimeout):
                future.result(timeout=1)  # still blocked on the first writer's lock
            first.commit()
            future.result(timeout=10)

        with Session(migrated_engine) as check:
            positions = sorted(
                check.scalars(
                    select(TemplateStep.position).where(
                        TemplateStep.title.in_(["concurrent-a", "concurrent-b"])
                    )
                )
            )
        assert positions == [1, 2]
    finally:
        first.rollback()
        first.close()
        with Session(migrated_engine) as cleanup:
            cleanup.execute(
                delete(TemplateStep).where(TemplateStep.title.in_(["concurrent-a", "concurrent-b"]))
            )
            cleanup.commit()
