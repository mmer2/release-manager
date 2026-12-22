import logging
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.orm import Session

from factories import login as do_login
from factories import make_user
from release_manager.api.deps import get_settings_dep
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.services import email as email_service
from release_manager.services.email import EmailMessage, EmailSendError

SETTINGS = "/api/v1/system-settings"
TEST_EMAIL = "/api/v1/system-settings/test-email"


class FakeSender:
    def __init__(self) -> None:
        self.sent: list[EmailMessage] = []
        self.error: EmailSendError | None = None

    def send(self, message: EmailMessage) -> None:
        if self.error is not None:
            raise self.error
        self.sent.append(message)


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeSender]:
    fake = FakeSender()
    monkeypatch.setattr(email_service, "sender_for", lambda eff, **_: fake)
    yield fake


def _admin(client: TestClient, db: Session, *, email: str | None = "sam@example.com") -> str:
    user = make_user(db, username="sam.okafor", role=Role.ADMIN)
    user.email = email
    db.flush()
    return do_login(client, "sam.okafor")


def test_admin_reads_settings(client: TestClient, db_session: Session, settings: Settings) -> None:
    configured = settings.model_copy(
        update={
            "app_url": "https://r.example.com",
            "resend_api_key": SecretStr("re_secret"),
            "email_from": "RM <rm@example.com>",
        }
    )
    client.app.dependency_overrides[get_settings_dep] = lambda: configured  # type: ignore[attr-defined]
    _admin(client, db_session)
    response = client.get(SETTINGS)
    assert response.status_code == 200
    body = response.json()
    assert body.pop("github")["token_set"] is False  # covered by test_github_settings
    assert body == {
        "app_url": "https://r.example.com",
        "email_configured": True,
        "email_from": "RM <rm@example.com>",
        "test_recipient": "sam@example.com",
    }
    assert "re_secret" not in response.text


def test_unconfigured_settings(client: TestClient, db_session: Session) -> None:
    _admin(client, db_session, email=None)
    body = client.get(SETTINGS).json()
    body.pop("github")  # covered by test_github_settings
    assert body == {
        "app_url": None,
        "email_configured": False,
        "email_from": None,
        "test_recipient": None,
    }


@pytest.mark.parametrize("role", [Role.RELEASE_ADMIN, Role.CONTRIBUTOR, Role.READER])
def test_non_admin_forbidden(client: TestClient, db_session: Session, role: Role) -> None:
    make_user(db_session, username="lee", role=role)
    csrf = do_login(client, "lee")
    assert client.get(SETTINGS).status_code == 403
    assert client.post(TEST_EMAIL, headers={"X-CSRF-Token": csrf}).status_code == 403


def test_test_email_sends_to_self_and_audits(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    csrf = _admin(client, db_session)
    response = client.post(TEST_EMAIL, headers={"X-CSRF-Token": csrf})
    assert response.status_code == 204
    (message,) = outbox.sent
    assert message.to == "sam@example.com"
    assert message.subject == "Release Manager test email"
    (event,) = db_session.scalars(
        select(AuditEvent).where(AuditEvent.action == audit_actions.EMAIL_TEST_SENT)
    ).all()
    assert event.changes == {"to": "sam@example.com"}


def test_test_email_without_address_422(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    csrf = _admin(client, db_session, email=None)
    response = client.post(TEST_EMAIL, headers={"X-CSRF-Token": csrf})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "no_email"
    assert response.json()["error"]["message"] == "Add an email to your account first."
    assert outbox.sent == []


def test_test_email_failure_502(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    csrf = _admin(client, db_session)
    outbox.error = EmailSendError("Resend 403: domain not verified")
    response = client.post(TEST_EMAIL, headers={"X-CSRF-Token": csrf})
    assert response.status_code == 502
    error = response.json()["error"]
    assert error["code"] == "email_failed"
    assert "domain not verified" in error["message"]


def test_unconfigured_test_email_uses_log_sender(
    client: TestClient, db_session: Session, caplog: pytest.LogCaptureFixture
) -> None:
    csrf = _admin(client, db_session)
    with caplog.at_level(logging.INFO):
        response = client.post(TEST_EMAIL, headers={"X-CSRF-Token": csrf})
    assert response.status_code == 204
    assert "s***@example.com" in caplog.text
    assert "sam@example.com" not in caplog.text
