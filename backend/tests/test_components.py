import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import (
    CATALOGUE_WRITE_CASES,
    WriteCase,
    admin_login,
    csrf_headers,
    make_component,
)
from factories import login, make_user
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent

COMPONENTS = "/api/v1/components"


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def _post(client: TestClient, csrf: str, name: str, description: str | None = None) -> Any:
    body: dict[str, Any] = {"name": name, "deployment_method": "bamboo"}
    if description is not None:
        body["description"] = description
    return client.post(COMPONENTS, json=body, headers=csrf_headers(csrf))


def test_create_and_list_components(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    created = client.post(
        COMPONENTS,
        json={"name": "  banana  ", "description": "d", "deployment_method": "bamboo"},
        headers=csrf_headers(csrf),
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["name"] == "banana"
    assert body["deployment_method"] == "bamboo"
    assert body["row_version"] == 1
    assert body["is_active"] is True
    assert _post(client, csrf, "Apple").status_code == 201
    assert _post(client, csrf, "cherry").status_code == 201

    listed = client.get(COMPONENTS)
    assert listed.status_code == 200
    assert [c["name"] for c in listed.json()] == ["Apple", "banana", "cherry"]
    events = _audits(db_session, audit_actions.COMPONENT_CREATED)
    assert len(events) == 3
    assert events[0].entity_type == "component"
    assert events[0].changes == {
        "name": "banana",
        "description": "d",
        "deployment_method": "bamboo",
        "team": "",
        "github_repo": "",
        "deployment_order": None,
    }


def test_create_component_duplicate_name_case_insensitive(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    make_component(db_session, "API V1", is_active=False)
    db_session.commit()
    response = _post(client, csrf, "api v1")
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "component_name_taken"
    assert error["message"] == "A component with that name already exists."


def test_update_component_audits_diff(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API V1")
    db_session.commit()
    response = client.patch(
        f"{COMPONENTS}/{component.id}",
        json={"row_version": 1, "name": "API v1 (public)"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert response.json()["row_version"] == 2
    (event,) = _audits(db_session, audit_actions.COMPONENT_UPDATED)
    assert event.entity_id == str(component.id)
    assert event.changes == {"name": {"from": "API V1", "to": "API v1 (public)"}}


def test_rename_to_existing_name_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    make_component(db_session, "Web")
    other = make_component(db_session, "API")
    db_session.commit()
    response = client.patch(
        f"{COMPONENTS}/{other.id}",
        json={"row_version": 1, "name": "WEB"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "component_name_taken"


def test_noop_update_writes_nothing(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API", "desc")
    db_session.commit()
    response = client.patch(
        f"{COMPONENTS}/{component.id}",
        json={"row_version": 1, "name": "API", "description": "desc", "is_active": True},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200
    assert response.json()["row_version"] == 1
    assert _audits(db_session, audit_actions.COMPONENT_UPDATED) == []


def test_stale_row_version_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API")
    db_session.commit()
    response = client.patch(
        f"{COMPONENTS}/{component.id}",
        json={"row_version": 7, "name": "Other"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "stale_row_version"
    assert error["message"] == "This was changed by someone else. Reload and try again."


def test_unknown_component_404(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = client.patch(
        f"{COMPONENTS}/{uuid.uuid4()}",
        json={"row_version": 1, "name": "x"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_archive_and_restore_component(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API")
    db_session.commit()
    url = f"{COMPONENTS}/{component.id}"
    archived = client.patch(
        url, json={"row_version": 1, "is_active": False}, headers=csrf_headers(csrf)
    )
    assert archived.status_code == 200
    assert archived.json()["is_active"] is False
    assert [c["is_active"] for c in client.get(COMPONENTS).json()] == [False]
    restored = client.patch(
        url, json={"row_version": 2, "is_active": True}, headers=csrf_headers(csrf)
    )
    assert restored.json()["is_active"] is True
    assert restored.json()["row_version"] == 3
    assert [c["is_active"] for c in client.get(COMPONENTS).json()] == [True]


@pytest.mark.parametrize(
    ("body", "field", "message"),
    [
        ({"name": "   "}, "name", "Use 1–100 characters."),
        ({"name": "x" * 101}, "name", "Use 1–100 characters."),
        ({"name": "ok", "description": "y" * 501}, "description", "Use at most 500 characters."),
    ],
)
def test_name_and_description_validation(
    client: TestClient, db_session: Session, body: dict[str, str], field: str, message: str
) -> None:
    csrf = admin_login(client, db_session)
    response = client.post(
        COMPONENTS, json={"deployment_method": "bamboo", **body}, headers=csrf_headers(csrf)
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert error["fields"][0] == {"field": field, "message": message}


@pytest.mark.parametrize("field", ["name", "description", "is_active", "deployment_method", "team"])
def test_patch_explicit_null_rejected(client: TestClient, db_session: Session, field: str) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API")
    db_session.commit()
    response = client.patch(
        f"{COMPONENTS}/{component.id}",
        json={"row_version": 1, field: None},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 422
    assert response.json()["error"]["fields"][0]["field"] == field


def test_create_component_requires_deployment_method(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    for body in ({"name": "API"}, {"name": "API", "deployment_method": "jenkins"}):
        response = client.post(COMPONENTS, json=body, headers=csrf_headers(csrf))
        assert response.status_code == 422, response.text
        error = response.json()["error"]
        assert error["code"] == "validation_error"
        assert error["fields"][0]["field"] == "deployment_method"
    assert client.get(COMPONENTS).json() == []


def test_create_component_with_deployment_method(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = client.post(
        COMPONENTS,
        json={"name": "API", "deployment_method": "azure_devops_pipeline"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 201, response.text
    assert response.json()["deployment_method"] == "azure_devops_pipeline"
    (event,) = _audits(db_session, audit_actions.COMPONENT_CREATED)
    assert event.changes["deployment_method"] == "azure_devops_pipeline"


def test_update_deployment_method_audits_diff(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API", deployment_method="bamboo")
    db_session.commit()
    response = client.patch(
        f"{COMPONENTS}/{component.id}",
        json={"row_version": 1, "deployment_method": "azure_devops_pipeline"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert response.json()["deployment_method"] == "azure_devops_pipeline"
    assert response.json()["row_version"] == 2
    (event,) = _audits(db_session, audit_actions.COMPONENT_UPDATED)
    assert event.changes == {"deployment_method": {"from": "bamboo", "to": "azure_devops_pipeline"}}


def test_existing_component_without_method_lists_as_null(
    client: TestClient, db_session: Session
) -> None:
    admin_login(client, db_session)
    make_component(db_session, "Legacy", deployment_method=None)
    db_session.commit()
    assert [c["deployment_method"] for c in client.get(COMPONENTS).json()] == [None]


def _create_with_team(client: TestClient, csrf: str, name: str, team: str) -> Any:
    return client.post(
        COMPONENTS,
        json={"name": name, "deployment_method": "bamboo", "team": team},
        headers=csrf_headers(csrf),
    )


def _patch_team(client: TestClient, csrf: str, component_id: Any, team: str) -> Any:
    return client.patch(
        f"{COMPONENTS}/{component_id}",
        json={"row_version": 1, "team": team},
        headers=csrf_headers(csrf),
    )


def test_create_component_with_team(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = _create_with_team(client, csrf, "API", " Payments ")
    assert response.status_code == 201, response.text
    assert response.json()["team"] == "Payments"
    (event,) = _audits(db_session, audit_actions.COMPONENT_CREATED)
    assert event.changes["team"] == "Payments"


def test_create_component_team_defaults_empty(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = _post(client, csrf, "API")
    assert response.status_code == 201, response.text
    assert response.json()["team"] == ""


def test_team_reuses_existing_spelling_case_insensitively(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    make_component(db_session, "Web", team="Payments")
    db_session.commit()
    response = _create_with_team(client, csrf, "API", "payments")
    assert response.status_code == 201, response.text
    assert response.json()["team"] == "Payments"


def test_team_reuses_archived_component_spelling(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    make_component(db_session, "Web", team="Payments", is_active=False)
    db_session.commit()
    response = _create_with_team(client, csrf, "API", "PAYMENTS")
    assert response.json()["team"] == "Payments"


def test_recasing_own_team_keeps_new_spelling(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API", team="payments")
    db_session.commit()
    response = _patch_team(client, csrf, component.id, "Payments")
    assert response.status_code == 200, response.text
    assert response.json()["team"] == "Payments"
    (event,) = _audits(db_session, audit_actions.COMPONENT_UPDATED)
    assert event.changes == {"team": {"from": "payments", "to": "Payments"}}


def test_team_spelling_is_deterministic_when_variants_exist(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    make_component(db_session, "Beta", team="PAYMENTS")
    make_component(db_session, "Alpha", team="Payments")
    db_session.commit()
    response = _create_with_team(client, csrf, "Gamma", "payments")
    assert response.json()["team"] == "Payments"


def test_clear_team_with_empty_string(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    cleared = make_component(db_session, "API", team="Payments")
    blanked = make_component(db_session, "Web", team="Payments")
    db_session.commit()
    assert _patch_team(client, csrf, cleared.id, "").json()["team"] == ""
    assert _patch_team(client, csrf, blanked.id, "   ").json()["team"] == ""


def test_team_too_long_422(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = _create_with_team(client, csrf, "API", "x" * 61)
    assert response.status_code == 422
    assert response.json()["error"]["fields"][0] == {
        "field": "team",
        "message": "Use at most 60 characters.",
    }


CATALOGUE_WRITE_CASES.extend(
    [
        WriteCase(
            id="create-component",
            method="POST",
            path=lambda db: COMPONENTS,
            payload=lambda db: {"name": "Denied", "deployment_method": "bamboo"},
        ),
        WriteCase(
            id="update-component",
            method="PATCH",
            path=lambda db: f"{COMPONENTS}/{make_component(db, 'Existing').id}",
            payload=lambda db: {"row_version": 1, "name": "Renamed"},
        ),
    ]
)


@pytest.mark.parametrize("role", [Role.RELEASE_ADMIN, Role.CONTRIBUTOR, Role.READER])
@pytest.mark.parametrize("case", CATALOGUE_WRITE_CASES, ids=lambda c: c.id)
def test_catalogue_writes_are_admin_only(
    client: TestClient, db_session: Session, role: Role, case: WriteCase
) -> None:
    make_user(db_session, username="someone", role=role)
    csrf = login(client, "someone")
    path = case.path(db_session)
    payload = case.payload(db_session)
    db_session.commit()
    response = client.request(case.method, path, json=payload, headers=csrf_headers(csrf))
    assert response.status_code == 403, response.text
    assert response.json()["error"]["code"] == "forbidden"
    assert client.get(COMPONENTS).status_code == 200


REPO = "example-org/example-repo"


def test_create_component_with_github_repo(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = client.post(
        COMPONENTS,
        json={
            "name": "API",
            "deployment_method": "bamboo",
            "github_repo": f"https://github.com/{REPO}.git",
        },
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 201, response.text
    assert response.json()["github_repo"] == REPO
    (event,) = _audits(db_session, audit_actions.COMPONENT_CREATED)
    assert event.changes["github_repo"] == REPO


def test_update_component_github_repo_audits_change(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API")
    db_session.commit()
    response = client.patch(
        f"{COMPONENTS}/{component.id}",
        json={"row_version": 1, "github_repo": REPO},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert response.json()["github_repo"] == REPO
    (event,) = _audits(db_session, audit_actions.COMPONENT_UPDATED)
    assert event.changes == {"github_repo": {"from": "", "to": REPO}}


def test_update_component_same_repo_is_no_op(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API", github_repo=REPO)
    db_session.commit()
    response = client.patch(
        f"{COMPONENTS}/{component.id}",
        json={"row_version": 1, "github_repo": f"https://github.com/{REPO}"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert response.json()["row_version"] == 1
    assert _audits(db_session, audit_actions.COMPONENT_UPDATED) == []


def test_component_github_repo_invalid(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = client.post(
        COMPONENTS,
        json={"name": "API", "deployment_method": "bamboo", "github_repo": "not a repo"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 422
    error = response.json()["error"]
    # "github_repo_invalid" is the pydantic error type; the envelope code stays validation_error.
    assert error["code"] == "validation_error"
    assert error["fields"][0] == {
        "field": "github_repo",
        "message": "Enter a GitHub repository, like example-org/example-repo.",
    }


def _post_order(client: TestClient, csrf: str, name: str, order: Any) -> Any:
    return client.post(
        COMPONENTS,
        json={"name": name, "deployment_method": "bamboo", "deployment_order": order},
        headers=csrf_headers(csrf),
    )


def _patch(client: TestClient, csrf: str, component_id: Any, **body: Any) -> Any:
    return client.patch(
        f"{COMPONENTS}/{component_id}",
        json={"row_version": 1, **body},
        headers=csrf_headers(csrf),
    )


def test_create_component_with_deployment_order(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = _post_order(client, csrf, "API", 3)
    assert response.status_code == 201, response.text
    assert response.json()["deployment_order"] == 3
    assert [c["deployment_order"] for c in client.get(COMPONENTS).json()] == [3]
    (event,) = _audits(db_session, audit_actions.COMPONENT_CREATED)
    assert event.changes["deployment_order"] == 3


def test_create_component_deployment_order_defaults_to_none(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    assert _post(client, csrf, "API").json()["deployment_order"] is None
    explicit = _post_order(client, csrf, "Web", None)
    assert explicit.status_code == 201, explicit.text
    assert explicit.json()["deployment_order"] is None


@pytest.mark.parametrize(("before", "after"), [(2, 3), (2, None), (None, 1), (1, 999)])
def test_update_deployment_order_audits_change(
    client: TestClient, db_session: Session, before: int | None, after: int | None
) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API", deployment_order=before)
    db_session.commit()
    response = _patch(client, csrf, component.id, deployment_order=after)
    assert response.status_code == 200, response.text
    assert response.json()["deployment_order"] == after
    assert response.json()["row_version"] == 2
    (event,) = _audits(db_session, audit_actions.COMPONENT_UPDATED)
    assert event.changes == {"deployment_order": {"from": before, "to": after}}


def test_update_other_field_keeps_deployment_order(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API", deployment_order=2)
    db_session.commit()
    response = _patch(client, csrf, component.id, description="Public API")
    assert response.status_code == 200, response.text
    assert response.json()["deployment_order"] == 2
    (event,) = _audits(db_session, audit_actions.COMPONENT_UPDATED)
    assert event.changes == {"description": {"from": "", "to": "Public API"}}


@pytest.mark.parametrize("order", [2, None])
def test_same_deployment_order_is_no_op(
    client: TestClient, db_session: Session, order: int | None
) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API", deployment_order=order)
    db_session.commit()
    response = _patch(client, csrf, component.id, deployment_order=order)
    assert response.status_code == 200, response.text
    assert response.json()["row_version"] == 1
    assert _audits(db_session, audit_actions.COMPONENT_UPDATED) == []


def test_components_may_share_a_deployment_order(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    assert _post_order(client, csrf, "API", 2).status_code == 201
    assert _post_order(client, csrf, "Web", 2).status_code == 201


@pytest.mark.parametrize("value", [0, -1, 1000, 1.5, "3", True])
def test_deployment_order_out_of_range_422(
    client: TestClient, db_session: Session, value: Any
) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API")
    db_session.commit()
    for response in (
        _post_order(client, csrf, "Web", value),
        _patch(client, csrf, component.id, deployment_order=value),
    ):
        assert response.status_code == 422, response.text
        assert response.json()["error"]["fields"] == [
            {
                "field": "deployment_order",
                "message": "Enter a whole number from 1 to 999, or leave it empty.",
            }
        ]
