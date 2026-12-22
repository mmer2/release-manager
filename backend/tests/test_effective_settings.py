"""Which app URL and email provider apply: the page's values first, the environment second."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy.orm import Session

from factories import make_user
from release_manager.config import Settings
from release_manager.services import email as email_service
from release_manager.services import system_settings
from release_manager.services.email import EmailMessage, EmailSendError, LogSender, ResendSender
from release_manager.services.secret_box import seal
from release_manager.services.ses import SesSender

ENV = {
    "app_url": "https://env.example.com",
    "resend_api_key": SecretStr("re_example"),
    "email_from": "Release Manager <releases@example.com>",
}
SES_SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY"  # noqa: S105 (AWS's published example)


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


def test_env_only_matches_today(db_session: Session, settings: Settings) -> None:
    env = settings.model_copy(update=ENV)
    eff = system_settings.effective(db_session, env)
    assert eff.provider == "resend"
    assert (eff.app_url_source, eff.provider_source, eff.email_from_source) == (
        "environment",
        "environment",
        "environment",
    )
    assert eff.resend_api_key_source == "environment"
    assert eff.configured is True
    assert eff.link_base == "https://env.example.com"
    assert isinstance(email_service.sender_for(eff, secure_cookies=True), ResendSender)
    assert "re_example" not in repr(eff)


def test_page_values_win(db_session: Session, settings: Settings) -> None:
    row = system_settings.load(db_session)
    row.app_url = "https://page.example.com"
    row.email_from = "Page <page@example.com>"
    db_session.flush()
    eff = system_settings.effective(db_session, settings.model_copy(update=ENV))
    assert (eff.app_url, eff.app_url_source) == ("https://page.example.com", "page")
    assert (eff.email_from, eff.email_from_source) == ("Page <page@example.com>", "page")


def test_page_provider_takes_no_env_values(db_session: Session, settings: Settings) -> None:
    _save_ses(db_session, settings, secret=None)
    eff = system_settings.effective(db_session, settings.model_copy(update=ENV))
    assert (eff.provider, eff.provider_source) == ("ses", "page")
    assert eff.resend_api_key is None
    assert eff.configured is False
    assert isinstance(email_service.sender_for(eff, secure_cookies=True), LogSender)


def test_page_provider_from_is_page_only(db_session: Session, settings: Settings) -> None:
    row = system_settings.load(db_session)
    row.email_provider = "resend"
    row.resend_api_key_ciphertext = seal("re_page", _key(settings), purpose="resend-api-key")
    db_session.flush()
    eff = system_settings.effective(db_session, settings.model_copy(update=ENV))
    assert (eff.email_from, eff.email_from_source) == (None, "unset")
    assert eff.configured is False


def test_ses_configured(db_session: Session, settings: Settings) -> None:
    _save_ses(db_session, settings)
    eff = system_settings.effective(db_session, settings)
    assert eff.configured is True
    sender = email_service.sender_for(eff, secure_cookies=True)
    assert isinstance(sender, SesSender)
    assert "eu-west-1" in repr(sender)
    assert SES_SECRET not in repr(eff)


def test_off_on_the_page_beats_env(db_session: Session, settings: Settings) -> None:
    system_settings.load(db_session).email_provider = "off"
    db_session.flush()
    eff = system_settings.effective(db_session, settings.model_copy(update=ENV))
    assert (eff.provider, eff.configured) == ("off", False)


def test_unreadable_key_counts_as_unset(db_session: Session, settings: Settings) -> None:
    row = system_settings.load(db_session)
    row.app_url = "https://page.example.com"
    row.email_provider = "resend"
    row.email_from = "Releases <releases@example.com>"
    row.resend_api_key_ciphertext = seal(
        "re_example", "another-secret-key-0123456789-abcdefgh", purpose="resend-api-key"
    )
    db_session.flush()
    eff = system_settings.effective(db_session, settings)
    assert eff.resend_api_key_readable is False
    assert eff.resend_api_key is None
    assert eff.configured is False
    assert isinstance(email_service.sender_for(eff, secure_cookies=False), LogSender)


def test_unset_everywhere_links_to_dev_server(db_session: Session, settings: Settings) -> None:
    eff = system_settings.effective(db_session, settings)
    assert (eff.app_url, eff.app_url_source) == (None, "unset")
    assert eff.link_base == "http://localhost:5173"
    assert (eff.provider, eff.provider_source) == ("off", "environment")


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
