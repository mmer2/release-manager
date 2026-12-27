"""Release emails as the release routes send them."""

from dataclasses import dataclass
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import (
    admin_login,
    csrf_headers,
    make_component,
    make_destination,
    while_planning,
)
from factories import login, make_user, signed_in_user_id
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.services import email as email_service
from release_manager.services import release_emails, system_settings
from release_manager.services.email import EmailMessage, EmailSendError
from release_manager.services.secret_box import seal

RELEASES = "/api/v1/releases"
BASE = f"{RELEASES}/2931"


class FakeSender:
    def __init__(self) -> None:
        self.sent: list[EmailMessage] = []
        self.error: Exception | None = None

    def send(self, message: EmailMessage) -> None:
        if self.error is not None:
            raise self.error
        self.sent.append(message)

    @property
    def subjects(self) -> list[str]:
        return [m.subject for m in self.sent]


@dataclass
class App:
    client: TestClient
    db: Session
    outbox: FakeSender
    csrf: str

    def post(self, path: str, **body: Any) -> Any:
        return self.client.post(path, json=body, headers=csrf_headers(self.csrf))

    def move(self, name: str, **body: Any) -> Any:
        """A move from the release's current row_version; asserts that it worked."""
        version = self.client.get(BASE).json()["row_version"]
        response = self.post(f"{BASE}/{name}", row_version=version, **body)
        assert response.status_code == 200, response.text
        return response

    def create(self, **body: Any) -> Any:
        owner = signed_in_user_id(self.client)
        response = self.post(RELEASES, version="2931", owner_id=owner, **body)
        assert response.status_code == 201, response.text
        return response.json()

    def events(self) -> list[dict[str, Any]]:
        action = audit_actions.RELEASE_EMAIL_SENT
        rows = self.db.scalars(
            select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id)
        )
        return [dict(e.changes or {}) for e in rows]


@pytest.fixture
def app(
    client: TestClient, db_session: Session, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> App:
    outbox = FakeSender()
    monkeypatch.setattr(email_service, "sender_for", lambda eff, **_: outbox)
    monkeypatch.setattr(release_emails.time, "sleep", lambda _: None)
    row = system_settings.load(db_session)
    row.app_url = "https://releases.example.com"
    row.email_provider = "resend"
    row.email_from = "Releases <releases@example.com>"
    row.resend_api_key_ciphertext = seal(
        "re_example", settings.secret_key.get_secret_value(), purpose="resend-api-key"
    )
    row.release_emails = ["support@example.com"]
    db_session.commit()
    return App(client, db_session, outbox, admin_login(client, db_session))


def test_each_move_emails_the_list(app: App) -> None:
    app.create()
    app.move("ready")
    app.move("planning")
    app.move("ready")
    app.move("cancel", reason="No longer needed")

    assert app.outbox.subjects == [
        "Release 2931 has been created",
        "Release 2931 is ready",
        "Release 2931 is back in planning",
        "Release 2931 is ready again",
        "Release 2931 has been cancelled",
    ]
    assert {m.to for m in app.outbox.sent} == {"support@example.com"}
    assert "Reason: No longer needed" in app.outbox.sent[-1].text
    assert [e["email"] for e in app.events()] == [
        "created",
        "ready",
        "planning",
        "ready_again",
        "cancelled",
    ]
    assert all(e["sent"] == e["total"] == 1 for e in app.events())


def test_creating_with_parts_sends_one_email(app: App) -> None:
    destination = make_destination(app.db)
    component = make_component(app.db)
    app.db.commit()

    app.create(
        destinations=[{"destination_id": str(destination.id), "planned_on": "2027-01-12"}],
        components=[{"component_id": str(component.id), "all_destinations": True}],
    )

    assert app.outbox.subjects == ["Release 2931 has been created"]


def test_each_email_says_what_was_true_then(app: App, monkeypatch: pytest.MonkeyPatch) -> None:
    destination = make_destination(app.db)
    app.db.commit()
    app.create(destinations=[{"destination_id": str(destination.id), "planned_on": "2027-01-12"}])
    held: list[Any] = []
    real = release_emails.deliver
    monkeypatch.setattr(release_emails, "deliver", lambda *args: held.append(args))
    app.move("ready")
    rd = app.client.get(f"{BASE}/runbook").json()["destinations"][0]["id"]
    with while_planning(app.db, "2931"):
        app.client.patch(
            f"{BASE}/destinations/{rd}",
            json={"planned_on": "2027-02-01"},
            headers=csrf_headers(app.csrf),
        ).raise_for_status()

    real(*held[0])

    assert "Europe (EU): 12 Jan 2027" in app.outbox.sent[-1].text


def test_other_moves_send_nothing(app: App) -> None:
    app.create()
    app.move("cancel", reason="No longer needed")
    app.outbox.sent.clear()

    app.move("reopen", reason="Needed after all")
    body = {
        "row_version": app.client.get(BASE).json()["row_version"],
        "summary_md": "notes",
    }
    app.client.patch(BASE, json=body, headers=csrf_headers(app.csrf)).raise_for_status()

    assert app.outbox.sent == []


def test_refused_move_sends_nothing(app: App) -> None:
    app.create()
    app.outbox.sent.clear()

    assert app.post(f"{BASE}/ready", row_version=99).status_code == 409

    assert app.outbox.sent == []
    assert len(app.events()) == 1  # the creation's


def test_failed_email_leaves_the_move(app: App) -> None:
    app.outbox.error = EmailSendError("Resend 422: Invalid to")
    app.create()

    assert app.move("ready").json()["status"] == "ready"

    assert app.client.get(BASE).json()["status"] == "ready"
    assert [(e["sent"], e["total"]) for e in app.events()] == [(0, 1), (0, 1)]


def test_empty_list_sends_and_records_nothing(app: App) -> None:
    system_settings.load(app.db).release_emails = []
    app.db.commit()

    app.create()
    app.move("ready")

    assert app.outbox.sent == []
    assert app.events() == []


def test_history_never_shows_a_full_address(app: App) -> None:
    app.outbox.error = EmailSendError("Resend 422: Invalid to")
    app.create()
    make_user(app.db, username="pat.lee", role=Role.CONTRIBUTOR)
    app.db.commit()
    login(app.client, "pat.lee")

    history = app.client.get(f"{BASE}/history")

    assert history.status_code == 200
    assert "s***@example.com" in history.text
    assert "support@example.com" not in history.text
