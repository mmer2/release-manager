"""Which app URL and email provider apply: only what is saved on System Settings."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from factories import make_user
from release_manager.config import Settings
from release_manager.services import email as email_service
from release_manager.services import system_settings
from release_manager.services.email import EmailMessage, EmailSendError, LogSender, ResendSender
from release_manager.services.secret_box import seal
from release_manager.services.ses import SesSender

SES_SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY"  # noqa: S105 (AWS's published example)
OTHER_SECRET_KEY = "another-secret-key-0123456789-abcdefgh"


def _key(settings: Settings) -> str:
    return settings.secret_key.get_secret_value()


def _save_ses(db: Session, settings: Settings, *, secret: str | None = SES_SECRET) -> None:
    row = system_settings.load(db)
    row.app_url = "https://page.example.com"
    row.email_provider = "ses"
    row.email_from = "Releases <releases@example.com>"
    row.ses_access_key_id = "AKIDEXAMPLE"
    row.ses_region = "eu-west-1"
    row.ses_secret_access_key_ciphertext = (
        seal(secret, _key(settings), purpose="ses-secret-access-key") if secret else None
    )
    db.flush()


def _save_resend(db: Session, settings: Settings, *, sealed_with: str | None = None) -> None:
    row = system_settings.load(db)
    row.app_url = "https://page.example.com"
    row.email_provider = "resend"
    row.email_from = "Releases <releases@example.com>"
    row.resend_api_key_ciphertext = seal(
        "re_example", sealed_with or _key(settings), purpose="resend-api-key"
    )
    db.flush()


def test_environment_is_never_read(
    db_session: Session, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """APP_URL, EMAIL_FROM and RESEND_API_KEY left on a server change nothing."""
    monkeypatch.setenv("APP_URL", "https://env.example.com")
    monkeypatch.setenv("RESEND_API_KEY", "re_env")
    monkeypatch.setenv("EMAIL_FROM", "Env <env@example.com>")
    from_env = Settings(
        database_url=settings.database_url,
        secret_key=settings.secret_key,
        secure_cookies=True,
        _env_file=None,  # type: ignore[call-arg]
    )
    eff = system_settings.effective(db_session, from_env)
    assert (eff.app_url, eff.provider, eff.email_from) == (None, "off", None)
    assert eff.resend_api_key is None
    assert eff.configured is False


def test_resend_configured(db_session: Session, settings: Settings) -> None:
    _save_resend(db_session, settings)
    eff = system_settings.effective(db_session, settings)
    assert (eff.app_url, eff.provider) == ("https://page.example.com", "resend")
    assert (eff.resend_api_key_set, eff.resend_api_key_readable) == (True, True)
    assert eff.configured is True
    assert eff.link_base == "https://page.example.com"
    assert isinstance(email_service.sender_for(eff, secure_cookies=True), ResendSender)
    assert "re_example" not in repr(eff)


def test_ses_configured(db_session: Session, settings: Settings) -> None:
    _save_ses(db_session, settings)
    eff = system_settings.effective(db_session, settings)
    assert eff.configured is True
    assert (eff.ses_secret_set, eff.ses_secret_readable) == (True, True)
    sender = email_service.sender_for(eff, secure_cookies=True)
    assert isinstance(sender, SesSender)
    assert "eu-west-1" in repr(sender)
    assert SES_SECRET not in repr(eff)


def test_ses_without_secret_not_configured(db_session: Session, settings: Settings) -> None:
    _save_ses(db_session, settings, secret=None)
    eff = system_settings.effective(db_session, settings)
    assert (eff.provider, eff.configured, eff.ses_secret_set) == ("ses", False, False)
    assert isinstance(email_service.sender_for(eff, secure_cookies=True), LogSender)


def test_no_app_url_not_configured(db_session: Session, settings: Settings) -> None:
    _save_resend(db_session, settings)
    system_settings.load(db_session).app_url = None
    db_session.flush()
    assert system_settings.effective(db_session, settings).configured is False


def test_unreadable_key_counts_as_unset(db_session: Session, settings: Settings) -> None:
    _save_resend(db_session, settings, sealed_with=OTHER_SECRET_KEY)
    eff = system_settings.effective(db_session, settings)
    assert (eff.resend_api_key_set, eff.resend_api_key_readable) == (True, False)
    assert eff.resend_api_key is None
    assert eff.configured is False
    assert isinstance(email_service.sender_for(eff, secure_cookies=False), LogSender)


def test_nothing_saved_links_to_dev_server(db_session: Session, settings: Settings) -> None:
    eff = system_settings.effective(db_session, settings)
    assert (eff.app_url, eff.provider) == (None, "off")
    assert eff.link_base == "http://localhost:5173"


@pytest.mark.parametrize(
    ("value", "require_https", "expected"),
    [
        ("https://releases.example.com/", True, "https://releases.example.com"),
        (" http://localhost:5173 ", False, "http://localhost:5173"),
        ("https://releases.example.com/rm/", True, "https://releases.example.com/rm"),
    ],
)
def test_normalise_app_url_accepts(value: str, require_https: bool, expected: str) -> None:
    assert system_settings.normalise_app_url(value, require_https=require_https) == expected


@pytest.mark.parametrize(
    ("value", "require_https", "message"),
    [
        ("http://x.example.com", True, "Enter an address starting with https://."),
        ("ftp://x.example.com", False, "Enter an address starting with http:// or https://."),
        ("https://", True, "Enter an address starting with https://."),
        ("releases.example.com", True, "Enter an address starting with https://."),
        ("https://sam:pw@x.example.com", True, "Enter an address starting with https://."),
        ("https://x.example.com/?a=1", True, "Leave out the ? and # parts."),
        ("https://x.example.com/#top", True, "Leave out the ? and # parts."),
    ],
)
def test_normalise_app_url_refuses(value: str, require_https: bool, message: str) -> None:
    with pytest.raises(ValueError, match=f"^{message.replace('?', '[?]')}$"):
        system_settings.normalise_app_url(value, require_https=require_https)


@pytest.fixture
def ses_outbox(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[EmailMessage]]:
    """SES that records each message, then fails as AWS would."""
    sent: list[EmailMessage] = []

    def send(self: SesSender, message: EmailMessage) -> None:
        sent.append(message)
        raise EmailSendError("AWS didn't accept the access key or secret.")

    monkeypatch.setattr(SesSender, "send", send)
    yield sent


def test_reset_request_answers_alike(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    ses_outbox: list[EmailMessage],
) -> None:
    _save_ses(db_session, settings)
    make_user(db_session, username="sam.okafor").email = "sam@example.com"
    db_session.flush()
    known = client.post("/api/v1/auth/password-reset/request", json={"email": "sam@example.com"})
    unknown = client.post(
        "/api/v1/auth/password-reset/request", json={"email": "nobody@example.com"}
    )
    assert (known.status_code, unknown.status_code) == (202, 202)
    assert known.content == unknown.content
    assert dict(known.headers).keys() == dict(unknown.headers).keys()
    (message,) = ses_outbox
    assert "https://page.example.com/reset-password#token=" in message.text
