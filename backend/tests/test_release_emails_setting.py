"""The list of addresses every release email goes to, kept in System settings."""

from collections.abc import Callable, Sequence

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers
from factories import login, make_user
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.services import system_settings

SETTINGS = "/api/v1/system-settings"
URL = f"{SETTINGS}/release-emails"
Put = Callable[..., Response]


@pytest.fixture
def put(client: TestClient, db_session: Session) -> Put:
    headers = csrf_headers(admin_login(client, db_session))

    def send(emails: Sequence[str], row_version: int = 1) -> Response:
        body = {"emails": list(emails), "row_version": row_version}
        return client.put(URL, json=body, headers=headers)

    return send


def _saved(db: Session) -> list[str]:
    return list(system_settings.load(db).release_emails)


def _changes(db: Session) -> list[object]:
    action = audit_actions.RELEASE_EMAILS_UPDATED
    rows = db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    return [e.changes for e in rows]


def test_list_starts_empty(client: TestClient, db_session: Session) -> None:
    admin_login(client, db_session)
    assert client.get(SETTINGS).json()["release_emails"] == []


def test_saves_trimmed_lowercase_unique_sorted(put: Put, db_session: Session) -> None:
    response = put([" Support@Example.com ", "sam@example.com", "SAM@example.com", ""])

    assert response.status_code == 200, response.text
    both = ["sam@example.com", "support@example.com"]
    assert response.json()["release_emails"] == both
    assert response.json()["row_version"] == 2
    assert _changes(db_session) == [{"added": both, "removed": []}]


def test_invisible_characters_from_a_paste_are_dropped(put: Put) -> None:
    response = put(["\ufeffsam@example.com", "support\u200b@example.com", "pat.o'neil@example.com"])

    assert response.json()["release_emails"] == [
        "pat.o'neil@example.com",
        "sam@example.com",
        "support@example.com",
    ]


def test_clearing_the_list(put: Put, db_session: Session) -> None:
    put(["sam@example.com", "support@example.com"])

    assert put([], 2).json()["release_emails"] == []
    assert _changes(db_session)[-1] == {
        "added": [],
        "removed": ["sam@example.com", "support@example.com"],
    }


def test_same_addresses_in_another_order_change_nothing(put: Put, db_session: Session) -> None:
    put(["sam@example.com", "support@example.com"])

    response = put(["support@example.com", "sam@example.com"], 2)

    assert response.status_code == 200
    assert response.json()["row_version"] == 2
    assert len(_changes(db_session)) == 1


@pytest.mark.parametrize(
    "bad",
    [
        "support@",
        "Sam <sam@example.com>",
        "<sam@example.com>",
        "sam@example.com,pat@example.com",
        "mailto:sam@example.com",
        "(sam@example.com)",
        "'sam@example.com'",
        "sam@example.com.",
        "sam\x00@example.com",
        "a" * 250 + "@example.com",
    ],
)
def test_bad_address_is_named(put: Put, db_session: Session, bad: str) -> None:
    response = put(["pat@example.com", bad])

    assert response.status_code == 422
    message = f"“{bad}” isn't an email address."
    assert response.json()["error"]["fields"] == [{"field": "emails", "message": message}]
    assert _saved(db_session) == []


def test_more_than_50_is_refused(put: Put, db_session: Session) -> None:
    addresses = [f"person{n}@example.com" for n in range(51)]

    response = put(addresses)

    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {"field": "emails", "message": "Enter up to 50 addresses."}
    ]
    assert put(addresses[:50]).status_code == 200


def test_stale_row_version(put: Put, db_session: Session) -> None:
    put(["sam@example.com"])

    response = put(["pat@example.com"], 1)

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "stale_row_version"
    assert _saved(db_session) == ["sam@example.com"]


def test_only_administrators(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="pat.lee", role=Role.RELEASE_ADMIN)
    csrf = login(client, "pat.lee")

    body = {"emails": ["sam@example.com"], "row_version": 1}
    assert client.put(URL, json=body, headers=csrf_headers(csrf)).status_code == 403
