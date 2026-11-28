import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_destination
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent

DESTINATIONS = "/api/v1/destinations"


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def _create(client: TestClient, csrf: str, name: str, code: str) -> dict[str, Any]:
    response = client.post(
        DESTINATIONS, json={"name": name, "code": code}, headers=csrf_headers(csrf)
    )
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def _codes(client: TestClient) -> list[str]:
    return [d["code"] for d in client.get(DESTINATIONS).json()]


def test_destinations_are_listed_alphabetically(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    for name, code in (("United States", "US"), ("europe", "EU"), ("Australia", "AU")):
        body = _create(client, csrf, name, code)
        # Ordering was dropped from the product, so the API no longer exposes it.
        assert "sort_order" not in body
    assert _codes(client) == ["AU", "EU", "US"]  # case-insensitive by name
    first, *_ = _audits(db_session, audit_actions.DESTINATION_CREATED)
    assert first.entity_type == "destination"


def test_reorder_endpoint_is_gone(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    eu = _create(client, csrf, "Europe", "EU")
    response = client.post(
        f"{DESTINATIONS}/reorder",
        json={"ids": [eu["id"]], "expected_ids": [eu["id"]]},
        headers=csrf_headers(csrf),
    )
    assert response.status_code in (404, 405)


def test_destination_code_is_upper_cased_and_validated(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    assert _create(client, csrf, "Europe", "eu")["code"] == "EU"
    for bad in ("E U", "é"):
        response = client.post(
            DESTINATIONS, json={"name": "X", "code": bad}, headers=csrf_headers(csrf)
        )
        assert response.status_code == 422
        assert response.json()["error"]["fields"][0] == {
            "field": "code",
            "message": "Use 1–16 letters, numbers, dashes or underscores.",
        }


def test_duplicate_destination_name_and_code(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "Europe", "EU")
    by_name = client.post(
        DESTINATIONS, json={"name": "EUROPE", "code": "XX"}, headers=csrf_headers(csrf)
    )
    assert by_name.status_code == 409
    assert by_name.json()["error"]["code"] == "destination_name_taken"
    assert by_name.json()["error"]["message"] == "A destination with that name already exists."
    by_code = client.post(
        DESTINATIONS, json={"name": "Other", "code": "eu"}, headers=csrf_headers(csrf)
    )
    assert by_code.status_code == 409
    assert by_code.json()["error"]["code"] == "destination_code_taken"
    assert by_code.json()["error"]["message"] == "That code is already used by another destination."


def test_update_duplicates_stale_noop_and_audit(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "Europe", "EU")
    au = _create(client, csrf, "Australia", "AU")
    url = f"{DESTINATIONS}/{au['id']}"
    name_clash = client.patch(
        url, json={"row_version": 1, "name": "europe"}, headers=csrf_headers(csrf)
    )
    assert name_clash.json()["error"]["code"] == "destination_name_taken"
    code_clash = client.patch(
        url, json={"row_version": 1, "code": "eu"}, headers=csrf_headers(csrf)
    )
    assert code_clash.json()["error"]["code"] == "destination_code_taken"
    ok = client.patch(url, json={"row_version": 1, "code": "aus"}, headers=csrf_headers(csrf))
    assert ok.status_code == 200
    assert ok.json()["code"] == "AUS"
    assert ok.json()["row_version"] == 2
    (event,) = _audits(db_session, audit_actions.DESTINATION_UPDATED)
    assert event.changes == {"code": {"from": "AU", "to": "AUS"}}
    stale = client.patch(url, json={"row_version": 1, "name": "Z"}, headers=csrf_headers(csrf))
    assert stale.json()["error"]["code"] == "stale_row_version"
    noop = client.patch(url, json={"row_version": 2, "code": "AUS"}, headers=csrf_headers(csrf))
    assert noop.status_code == 200
    assert noop.json()["row_version"] == 2
    assert len(_audits(db_session, audit_actions.DESTINATION_UPDATED)) == 1


def test_unknown_destination_404(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    response = client.patch(
        f"{DESTINATIONS}/{uuid.uuid4()}",
        json={"row_version": 1, "name": "x"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 404


def test_archive_destination_keeps_it_listed(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    eu = _create(client, csrf, "Europe", "EU")
    response = client.patch(
        f"{DESTINATIONS}/{eu['id']}",
        json={"row_version": 1, "is_active": False},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200
    assert [(d["code"], d["is_active"]) for d in client.get(DESTINATIONS).json()] == [("EU", False)]


@pytest.mark.parametrize("field", ["name", "code", "is_active"])
def test_patch_explicit_null_rejected(client: TestClient, db_session: Session, field: str) -> None:
    csrf = admin_login(client, db_session)
    destination = make_destination(db_session)
    db_session.commit()
    response = client.patch(
        f"{DESTINATIONS}/{destination.id}",
        json={"row_version": 1, field: None},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 422
    assert response.json()["error"]["fields"][0]["field"] == field
