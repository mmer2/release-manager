import json
import logging
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from httpx import Response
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
from release_manager.services import system_settings
from release_manager.services.email import EmailMessage, EmailSendError
from release_manager.services.ses import SesSender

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


ENV_EMAIL = {
    "app_url": "https://r.example.com",
    "resend_api_key": SecretStr("re_secret"),
    "email_from": "RM <rm@example.com>",
}
APP_URL = "/api/v1/system-settings/app-url"
EMAIL = "/api/v1/system-settings/email"
SES_SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY"  # noqa: S105 (AWS's published example)
FROM = "Release Manager <releases@example.com>"


def _use(client: TestClient, settings: Settings) -> None:
    client.app.dependency_overrides[get_settings_dep] = lambda: settings  # type: ignore[attr-defined]


def _row_version(client: TestClient) -> int:
    return int(client.get(SETTINGS).json()["row_version"])


def _events(db: Session, action: str) -> list[AuditEvent]:
    return list(db.scalars(select(AuditEvent).where(AuditEvent.action == action)).all())


def _put_email(client: TestClient, csrf: str, **body: object) -> Response:
    payload = {
        "email_from": None,
        "resend_api_key": None,
        "ses_access_key_id": None,
        "ses_secret_access_key": None,
        "ses_region": None,
        "row_version": _row_version(client),
        **body,
    }
    return client.put(EMAIL, json=payload, headers={"X-CSRF-Token": csrf})


def _resend(client: TestClient, csrf: str) -> Response:
    return _put_email(client, csrf, provider="resend", email_from=FROM, resend_api_key="re_example")


def _ses(client: TestClient, csrf: str) -> Response:
    return _put_email(
        client,
        csrf,
        provider="ses",
        email_from=FROM,
        ses_access_key_id="AKIDEXAMPLE",
        ses_secret_access_key=SES_SECRET,
        ses_region="eu-west-1",
    )


def test_admin_reads_settings(client: TestClient, db_session: Session, settings: Settings) -> None:
    _use(client, settings.model_copy(update=ENV_EMAIL))
    _admin(client, db_session)
    response = client.get(SETTINGS)
    assert response.status_code == 200
    body = response.json()
    assert body.pop("github")["token_set"] is False  # covered by test_github_settings
    email = body.pop("email")
    assert body == {
        "app_url": {"value": "https://r.example.com", "source": "environment"},
        "row_version": 1,
        "test_recipient": "sam@example.com",
    }
    assert email.pop("regions")[:2] == ["us-east-1", "us-east-2"]
    assert email == {
        "provider": "resend",
        "provider_source": "environment",
        "email_from": {"value": "RM <rm@example.com>", "source": "environment"},
        "resend_api_key": {"set": True, "readable": True, "source": "environment"},
        "ses_access_key_id": None,
        "ses_secret_access_key": {"set": False, "readable": True, "source": "unset"},
        "ses_region": None,
        "configured": True,
    }
    assert "re_secret" not in response.text


def test_unconfigured_settings(client: TestClient, db_session: Session) -> None:
    _admin(client, db_session, email=None)
    body = client.get(SETTINGS).json()
    assert body["app_url"] == {"value": None, "source": "unset"}
    assert body["email"]["provider"] == "off"
    assert body["email"]["configured"] is False
    assert body["test_recipient"] is None


def test_app_url_saved_cleared_and_audited(
    client: TestClient, db_session: Session, settings: Settings
) -> None:
    _use(client, settings.model_copy(update=ENV_EMAIL))
    csrf = _admin(client, db_session)
    headers = {"X-CSRF-Token": csrf}
    saved = client.patch(
        APP_URL,
        json={"app_url": "https://releases.example.com/", "row_version": 1},
        headers=headers,
    )
    assert saved.status_code == 200
    assert saved.json()["app_url"] == {"value": "https://releases.example.com", "source": "page"}
    assert saved.json()["row_version"] == 2
    (event,) = _events(db_session, audit_actions.SYSTEM_APP_URL_UPDATED)
    assert event.changes == {"app_url": {"from": None, "to": "https://releases.example.com"}}
    again = client.patch(
        APP_URL,
        json={"app_url": "https://releases.example.com", "row_version": 2},
        headers=headers,
    )
    assert again.json()["row_version"] == 2
    assert len(_events(db_session, audit_actions.SYSTEM_APP_URL_UPDATED)) == 1
    cleared = client.patch(APP_URL, json={"app_url": None, "row_version": 2}, headers=headers)
    assert cleared.json()["app_url"] == {"value": "https://r.example.com", "source": "environment"}
    assert len(_events(db_session, audit_actions.SYSTEM_APP_URL_UPDATED)) == 2


def test_app_url_https_in_production(
    client: TestClient, db_session: Session, settings: Settings
) -> None:
    csrf = _admin(client, db_session)
    # After signing in: a secure session cookie isn't sent back over the test client's http.
    _use(client, settings.model_copy(update={"secure_cookies": True}))
    response = client.patch(
        APP_URL,
        json={"app_url": "http://releases.example.com", "row_version": 1},
        headers={"X-CSRF-Token": csrf},
    )
    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {"field": "app_url", "message": "Enter an address starting with https://."}
    ]


def test_email_resend_saved(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    response = _resend(client, csrf)
    assert response.status_code == 200, response.text
    email = response.json()["email"]
    assert (email["provider"], email["provider_source"]) == ("resend", "page")
    assert email["resend_api_key"] == {"set": True, "readable": True, "source": "page"}
    assert email["email_from"] == {"value": FROM, "source": "page"}
    assert "re_example" not in response.text
    (event,) = _events(db_session, audit_actions.EMAIL_SETTINGS_UPDATED)
    assert event.changes == {
        "provider": {"from": None, "to": "resend"},
        "email_from": {"from": None, "to": FROM},
        "resend_api_key": "set",
    }


def test_email_from_only_keeps_key(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    _resend(client, csrf)
    response = _put_email(client, csrf, provider="resend", email_from="RM <rm@example.com>")
    assert response.status_code == 200, response.text
    assert response.json()["email"]["resend_api_key"]["set"] is True
    events = _events(db_session, audit_actions.EMAIL_SETTINGS_UPDATED)
    assert events[-1].changes == {"email_from": {"from": FROM, "to": "RM <rm@example.com>"}}


def test_email_no_change_records_nothing(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    _resend(client, csrf)
    version = _row_version(client)
    response = _put_email(client, csrf, provider="resend", email_from=FROM)
    assert response.json()["row_version"] == version
    assert len(_events(db_session, audit_actions.EMAIL_SETTINGS_UPDATED)) == 1


def test_switch_to_ses_clears_resend(
    client: TestClient, db_session: Session, settings: Settings
) -> None:
    _use(client, settings.model_copy(update={"app_url": "https://r.example.com"}))
    csrf = _admin(client, db_session)
    _resend(client, csrf)
    response = _ses(client, csrf)
    assert response.status_code == 200, response.text
    email = response.json()["email"]
    assert email["ses_access_key_id"] == "…MPLE"
    assert email["resend_api_key"] == {"set": False, "readable": True, "source": "unset"}
    assert email["configured"] is True
    row = system_settings.load(db_session)
    assert row.resend_api_key_ciphertext is None
    changes = _events(db_session, audit_actions.EMAIL_SETTINGS_UPDATED)[-1].changes
    assert changes["resend_api_key"] == "cleared"
    assert changes["ses_secret_access_key"] == "set"
    assert changes["ses_access_key_id"] == {"from": None, "to": "…MPLE"}
    assert changes["ses_region"] == {"from": None, "to": "eu-west-1"}
    assert SES_SECRET not in json.dumps(changes)
    assert "AKIDEXAMPLE" not in json.dumps(changes)


def test_environment_clears_everything(
    client: TestClient, db_session: Session, settings: Settings
) -> None:
    _use(client, settings.model_copy(update=ENV_EMAIL))
    csrf = _admin(client, db_session)
    _ses(client, csrf)
    response = _put_email(client, csrf, provider="environment")
    assert response.status_code == 200, response.text
    email = response.json()["email"]
    assert (email["provider"], email["provider_source"]) == ("resend", "environment")
    assert email["email_from"]["source"] == "environment"
    row = system_settings.load(db_session)
    assert (row.email_provider, row.email_from, row.ses_access_key_id, row.ses_region) == (
        None,
        None,
        None,
        None,
    )
    assert row.ses_secret_access_key_ciphertext is None


def test_off_clears_credentials_keeps_from(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    _ses(client, csrf)
    response = _put_email(client, csrf, provider="off")
    assert response.status_code == 200, response.text
    row = system_settings.load(db_session)
    assert (row.email_provider, row.email_from) == ("off", FROM)
    assert (row.ses_access_key_id, row.ses_secret_access_key_ciphertext) == (None, None)


@pytest.mark.parametrize(
    ("body", "field", "message"),
    [
        ({"provider": "resend", "email_from": FROM}, "resend_api_key", "Enter the API key."),
        (
            {"provider": "resend", "resend_api_key": "re_example"},
            "email_from",
            "Enter the sender address.",
        ),
        (
            {"provider": "resend", "email_from": "not an address", "resend_api_key": "re_x"},
            "email_from",
            "Enter an address like Release Manager <releases@example.com>.",
        ),
        (
            {
                "provider": "ses",
                "email_from": FROM,
                "ses_access_key_id": "AKIDEXAMPLE",
                "ses_secret_access_key": SES_SECRET,
                "ses_region": "mars-1",
            },
            "ses_region",
            "Choose a region.",
        ),
        (
            {
                "provider": "ses",
                "email_from": FROM,
                "ses_secret_access_key": SES_SECRET,
                "ses_region": "eu-west-1",
            },
            "ses_access_key_id",
            "Enter the access key ID.",
        ),
    ],
)
def test_email_field_errors(
    client: TestClient, db_session: Session, body: dict[str, str], field: str, message: str
) -> None:
    csrf = _admin(client, db_session)
    response = _put_email(client, csrf, **body)
    assert response.status_code == 422
    assert {"field": field, "message": message} in response.json()["error"]["fields"]
    assert _events(db_session, audit_actions.EMAIL_SETTINGS_UPDATED) == []


def test_changed_access_key_needs_secret(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    _ses(client, csrf)
    response = _put_email(
        client,
        csrf,
        provider="ses",
        email_from=FROM,
        ses_access_key_id="AKIDOTHEREXAMPLE",
        ses_region="eu-west-1",
    )
    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {"field": "ses_secret_access_key", "message": "Enter the secret access key."}
    ]


def test_stale_writes_refused(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    headers = {"X-CSRF-Token": csrf}
    _resend(client, csrf)  # row_version 1 -> 2
    stale_url = client.patch(
        APP_URL, json={"app_url": "https://x.example.com", "row_version": 1}, headers=headers
    )
    stale_email = _put_email(client, csrf, provider="off", row_version=1)
    for response in (stale_url, stale_email):
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "stale_row_version"
    assert system_settings.load(db_session).email_provider == "resend"


def test_unreadable_secret_reported(
    client: TestClient, db_session: Session, settings: Settings
) -> None:
    csrf = _admin(client, db_session)
    _resend(client, csrf)
    _use(client, settings.model_copy(update={"secret_key": SecretStr("another-key-" + "x" * 30)}))
    response = client.get(SETTINGS)
    assert response.status_code == 200
    email = response.json()["email"]
    assert email["resend_api_key"] == {"set": True, "readable": False, "source": "page"}
    assert email["configured"] is False


def test_test_email_via_ses_failure_names_no_secret(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    csrf = _admin(client, db_session)
    client.patch(
        APP_URL,
        json={"app_url": "http://releases.example.com", "row_version": 1},
        headers={"X-CSRF-Token": csrf},
    )
    _ses(client, csrf)

    def refuse(self: SesSender, message: EmailMessage) -> None:
        raise EmailSendError("AWS didn't accept the access key or secret.")

    monkeypatch.setattr(SesSender, "send", refuse)
    with caplog.at_level(logging.DEBUG):
        response = client.post(TEST_EMAIL, headers={"X-CSRF-Token": csrf})
    assert response.status_code == 502
    assert "AWS didn't accept the access key or secret." in response.json()["error"]["message"]
    for text in (response.text, caplog.text):
        assert SES_SECRET not in text


@pytest.mark.parametrize("role", [Role.RELEASE_ADMIN, Role.CONTRIBUTOR, Role.READER])
def test_non_admin_forbidden(client: TestClient, db_session: Session, role: Role) -> None:
    make_user(db_session, username="lee", role=role)
    csrf = do_login(client, "lee")
    headers = {"X-CSRF-Token": csrf}
    assert client.get(SETTINGS).status_code == 403
    assert client.post(TEST_EMAIL, headers=headers).status_code == 403
    patch = client.patch(APP_URL, json={"app_url": None, "row_version": 1}, headers=headers)
    assert patch.status_code == 403
    put = client.put(EMAIL, json={"provider": "off", "row_version": 1}, headers=headers)
    assert put.status_code == 403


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
