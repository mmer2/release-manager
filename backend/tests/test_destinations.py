import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_destination
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.destination import Destination

DESTINATIONS = "/api/v1/destinations"
REORDER = f"{DESTINATIONS}/reorder"
INVALID_ORDER = "The order must list every destination exactly once."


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


def _current(client: TestClient) -> list[str]:
    return [d["id"] for d in client.get(DESTINATIONS).json()]


def _seed_three(client: TestClient, csrf: str) -> dict[str, str]:
    return {
        code: _create(client, csrf, name, code)["id"]
        for name, code in (("Europe", "EU"), ("Australia", "AU"), ("United States", "US"))
    }


def test_create_destination_appends_to_order(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    orders = [
        _create(client, csrf, name, code)["sort_order"]
        for name, code in (("Europe", "EU"), ("Australia", "AU"), ("United States", "US"))
    ]
    assert orders == [1, 2, 3]
    assert _codes(client) == ["EU", "AU", "US"]
    first, *_ = _audits(db_session, audit_actions.DESTINATION_CREATED)
    assert first.entity_type == "destination"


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


def test_reorder_destinations(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed_three(client, csrf)
    response = client.post(
        REORDER,
        json={"ids": [ids["US"], ids["EU"], ids["AU"]], "expected_ids": _current(client)},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert [d["code"] for d in response.json()] == ["US", "EU", "AU"]
    assert _codes(client) == ["US", "EU", "AU"]
    (event,) = _audits(db_session, audit_actions.DESTINATION_REORDERED)
    assert event.entity_type == "destination"
    assert event.entity_id is None
    assert event.changes == {"order": {"from": ["EU", "AU", "US"], "to": ["US", "EU", "AU"]}}


def test_reorder_bumps_only_moved_rows(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed_three(client, csrf)
    client.post(
        REORDER,
        json={"ids": [ids["EU"], ids["US"], ids["AU"]], "expected_ids": _current(client)},
        headers=csrf_headers(csrf),
    )
    versions = {d["code"]: d["row_version"] for d in client.get(DESTINATIONS).json()}
    assert versions == {"EU": 1, "US": 2, "AU": 2}


def test_reorder_rejects_partial_or_unknown_ids(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed_three(client, csrf)
    bad_bodies = [
        [ids["EU"], ids["AU"]],
        [ids["EU"], ids["AU"], str(uuid.uuid4())],
        [ids["EU"], ids["AU"], ids["US"], ids["US"]],
        [ids["EU"], ids["EU"], ids["AU"]],
    ]
    for body in bad_bodies:
        response = client.post(
            REORDER,
            json={"ids": body, "expected_ids": _current(client)},
            headers=csrf_headers(csrf),
        )
        assert response.status_code == 422, response.text
        error = response.json()["error"]
        assert error["code"] == "invalid_order"
        assert error["message"] == INVALID_ORDER
    assert _codes(client) == ["EU", "AU", "US"]
    assert _audits(db_session, audit_actions.DESTINATION_REORDERED) == []


def test_reorder_unchanged_order_writes_no_audit(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed_three(client, csrf)
    response = client.post(
        REORDER,
        json={"ids": [ids["EU"], ids["AU"], ids["US"]], "expected_ids": _current(client)},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200
    assert [d["code"] for d in response.json()] == ["EU", "AU", "US"]
    assert _audits(db_session, audit_actions.DESTINATION_REORDERED) == []


def test_reorder_with_stale_expected_order_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed_three(client, csrf)
    stale = _current(client)
    # Another admin moves US first, so the order this client rendered is out of date.
    first = client.post(
        REORDER,
        json={"ids": [ids["US"], ids["EU"], ids["AU"]], "expected_ids": stale},
        headers=csrf_headers(csrf),
    )
    assert first.status_code == 200
    versions = {d["code"]: d["row_version"] for d in client.get(DESTINATIONS).json()}
    audits = len(_audits(db_session, audit_actions.DESTINATION_REORDERED))

    response = client.post(
        REORDER,
        json={"ids": [ids["AU"], ids["EU"], ids["US"]], "expected_ids": stale},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 409, response.text
    error = response.json()["error"]
    assert error["code"] == "stale_row_version"
    assert error["message"] == "This was changed by someone else. Reload and try again."
    assert _codes(client) == ["US", "EU", "AU"]
    assert {d["code"]: d["row_version"] for d in client.get(DESTINATIONS).json()} == versions
    assert len(_audits(db_session, audit_actions.DESTINATION_REORDERED)) == audits


def test_reorder_requires_expected_ids_and_bounds_lists(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    ids = _seed_three(client, csrf)
    missing = client.post(REORDER, json={"ids": list(ids.values())}, headers=csrf_headers(csrf))
    assert missing.status_code == 422
    too_many = [str(uuid.uuid4()) for _ in range(501)]
    for body in ({"ids": too_many, "expected_ids": []}, {"ids": [], "expected_ids": too_many}):
        response = client.post(REORDER, json=body, headers=csrf_headers(csrf))
        assert response.status_code == 422


def test_reorder_renumbering_duplicates_writes_no_audit(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    _seed_three(client, csrf)
    # Racing creates can leave duplicate sort_order values; list order then falls back to name.
    for destination in db_session.scalars(select(Destination)):
        destination.sort_order = 1
    db_session.commit()
    current = _current(client)
    assert _codes(client) == ["AU", "EU", "US"]
    response = client.post(
        REORDER, json={"ids": current, "expected_ids": current}, headers=csrf_headers(csrf)
    )
    assert response.status_code == 200, response.text
    assert _audits(db_session, audit_actions.DESTINATION_REORDERED) == []
    db_session.expire_all()
    orders = {d.code: d.sort_order for d in db_session.scalars(select(Destination))}
    assert orders == {"AU": 1, "EU": 2, "US": 3}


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
    # Archived rows still take part in ordering.
    au = _create(client, csrf, "Australia", "AU")
    reordered = client.post(
        REORDER,
        json={"ids": [au["id"], eu["id"]], "expected_ids": _current(client)},
        headers=csrf_headers(csrf),
    )
    assert reordered.status_code == 200
    assert _codes(client) == ["AU", "EU"]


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
