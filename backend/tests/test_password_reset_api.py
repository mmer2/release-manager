import logging
import re
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.orm import Session

from factories import DEFAULT_PASSWORD, make_user
from factories import login as do_login
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.user import User
from release_manager.services import email as email_service
from release_manager.services import reset_email
from release_manager.services.email import EmailMessage, EmailSendError

REQUEST = "/api/v1/auth/password-reset/request"
CHECK = "/api/v1/auth/password-reset/check"
CONFIRM = "/api/v1/auth/password-reset/confirm"
NEW_PASSWORD = "a-brand-new-passphrase"  # noqa: S105 (test value)
INVALID = "This reset link has expired or already been used."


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
    monkeypatch.setattr(email_service, "sender_for", lambda settings: fake)
    yield fake


def _sam(db: Session, *, email: str | None = "sam@example.com", active: bool = True) -> User:
    user = make_user(db, username="sam.okafor", is_active=active)
    user.email = email
    db.flush()
    return user


def _token(message: EmailMessage) -> str:
    match = re.search(r"/reset-password#token=([A-Za-z0-9_-]+)", message.text)
    assert match, message.text
    return match.group(1)


def test_request_known_email_sends_link(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    _sam(db_session)
    response = client.post(REQUEST, json={"email": "sam@example.com"})
    assert response.status_code == 202
    assert response.content == b""
    (message,) = outbox.sent
    assert message.to == "sam@example.com"
    assert message.subject == "Reset your Release Manager password"
    assert "sam.okafor" in message.text
    assert "http://localhost:5173/reset-password#token=" in message.text
    assert client.post(CHECK, json={"token": _token(message)}).status_code == 204


def test_request_matches_case_and_spaces(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    _sam(db_session)
    assert client.post(REQUEST, json={"email": "  Sam@Example.COM "}).status_code == 202
    assert len(outbox.sent) == 1


def test_request_unknown_email_is_silent(
    client: TestClient,
    db_session: Session,
    outbox: FakeSender,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _sam(db_session)
    with caplog.at_level(logging.INFO):
        response = client.post(REQUEST, json={"email": "nobody@example.com"})
    assert response.status_code == 202
    assert outbox.sent == []
    requested = db_session.scalars(
        select(AuditEvent).where(AuditEvent.action == audit_actions.AUTH_PASSWORD_RESET_REQUESTED)
    ).all()
    assert requested == []
    assert "n***@example.com" in caplog.text
    assert "nobody@example.com" not in caplog.text


def test_request_ignores_null_email_and_inactive(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    _sam(db_session, email=None)
    inactive = make_user(db_session, username="lee", is_active=False)
    inactive.email = "lee@example.com"
    db_session.flush()
    assert client.post(REQUEST, json={"email": "lee@example.com"}).status_code == 202
    assert outbox.sent == []


def test_request_invalid_email_is_422(client: TestClient, outbox: FakeSender) -> None:
    response = client.post(REQUEST, json={"email": "not-an-email"})
    assert response.status_code == 422
    assert outbox.sent == []


def test_request_rate_limited_still_202(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    _sam(db_session)
    statuses = [
        client.post(REQUEST, json={"email": "sam@example.com"}).status_code for _ in range(6)
    ]
    assert statuses == [202] * 6
    assert len(outbox.sent) == 5


def test_send_failure_is_logged_not_raised(
    client: TestClient,
    db_session: Session,
    outbox: FakeSender,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _sam(db_session)
    outbox.error = EmailSendError("Resend 500: boom")
    with caplog.at_level(logging.INFO):
        response = client.post(REQUEST, json={"email": "sam@example.com"})
    assert response.status_code == 202
    errors = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert errors and "boom" in errors[0].getMessage()
    assert "#token=" not in caplog.text


def test_confirm_success_then_login(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    _sam(db_session)
    do_login(client, "sam.okafor")
    client.post(REQUEST, json={"email": "sam@example.com"})
    token = _token(outbox.sent[0])
    response = client.post(CONFIRM, json={"token": token, "new_password": NEW_PASSWORD})
    assert response.status_code == 204
    assert client.get("/api/v1/auth/me").status_code == 401  # old session revoked
    bad = client.post(
        "/api/v1/auth/login", json={"username": "sam.okafor", "password": DEFAULT_PASSWORD}
    )
    assert bad.status_code == 401
    do_login(client, "sam.okafor", NEW_PASSWORD)


def test_confirm_invalid_token_400(client: TestClient, outbox: FakeSender) -> None:
    response = client.post(CONFIRM, json={"token": "nope", "new_password": NEW_PASSWORD})
    assert response.status_code == 400
    body = response.json()
    assert body["error"]["code"] == "reset_link_invalid"
    assert body["error"]["message"] == INVALID


def test_confirm_password_rules_422(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    _sam(db_session)
    client.post(REQUEST, json={"email": "sam@example.com"})
    response = client.post(CONFIRM, json={"token": _token(outbox.sent[0]), "new_password": "short"})
    assert response.status_code == 422
    assert response.json()["error"]["fields"][0]["field"] == "new_password"


def test_check_does_not_consume(
    client: TestClient, db_session: Session, outbox: FakeSender
) -> None:
    _sam(db_session)
    client.post(REQUEST, json={"email": "sam@example.com"})
    token = _token(outbox.sent[0])
    assert client.post(CHECK, json={"token": token}).status_code == 204
    assert client.post(CHECK, json={"token": token}).status_code == 204
    assert (
        client.post(CONFIRM, json={"token": token, "new_password": NEW_PASSWORD}).status_code == 204
    )
    assert client.post(CHECK, json={"token": token}).status_code == 400


def test_token_endpoints_rate_limited(client: TestClient) -> None:
    statuses = [client.post(CHECK, json={"token": "x"}).status_code for _ in range(21)]
    assert statuses[:20] == [400] * 20
    assert statuses[20] == 429
    assert client.post(CHECK, json={"token": "x"}).json()["error"]["code"] == "rate_limited"


def test_reset_email_content(db_session: Session) -> None:
    user = _sam(db_session)
    settings = Settings(
        database_url="postgresql+psycopg://x:x@localhost/x",
        secret_key=SecretStr("k" * 32),
        app_url="https://r.example.com",
        _env_file=None,
    )  # type: ignore[call-arg]
    message = reset_email.build(user, "raw-token", settings)
    assert message.to == "sam@example.com"
    assert "https://r.example.com/reset-password#token=raw-token" in message.text
    assert "https://r.example.com/reset-password#token=raw-token" in message.html
    for part in (message.text, message.html):
        assert "sam.okafor" in part
        assert "expires in 30 minutes" in part
        assert "your password hasn&#x27;t changed" in part or "your password hasn't changed" in part


def test_check_takes_the_token_in_the_body_not_the_url(client: TestClient) -> None:
    # A query string lands in the access log; a live token must never be written there.
    assert client.get(CHECK, params={"token": "x"}).status_code == 405


def test_request_handler_does_no_database_work() -> None:
    # Known and unknown addresses must take the same time to answer, so the account lookup
    # and token write happen after the response, not in the handler.
    from fastapi.routing import APIRoute

    from release_manager.api import auth
    from release_manager.db import get_db

    route = next(
        r
        for r in auth.router.routes
        if isinstance(r, APIRoute) and r.endpoint is auth.request_password_reset
    )

    def calls(dependant: Any) -> list[object]:
        found: list[object] = []
        for dep in dependant.dependencies:
            found.append(dep.call)
            found.extend(calls(dep))
        return found

    assert get_db not in calls(route.dependant)
