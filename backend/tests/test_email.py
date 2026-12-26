import io
import json
import logging
import threading
import urllib.error
import urllib.request
from collections.abc import Iterator
from email.message import Message
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pytest

from release_manager.services.email import (
    EmailMessage,
    EmailSendError,
    LogSender,
    ResendSender,
    _resend_message,
    mask_email,
    sender_for,
)
from release_manager.services.system_settings import EffectiveSettings

MESSAGE = EmailMessage("sam@example.com", "Subj", "T", "<p>H</p>")


class _Recorder:
    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.status = 200
        self.reply: dict[str, Any] = {"id": "e_1"}


@pytest.fixture
def fake_resend() -> Iterator[tuple[str, _Recorder]]:
    recorder = _Recorder()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802 (http.server API)
            length = int(self.headers["Content-Length"])
            recorder.requests.append(
                {
                    "path": self.path,
                    "headers": dict(self.headers),
                    "body": json.loads(self.rfile.read(length)),
                }
            )
            payload = json.dumps(recorder.reply).encode()
            self.send_response(recorder.status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args: Any) -> None:
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}/emails", recorder
    finally:
        server.shutdown()
        server.server_close()


def test_resend_sender_posts_expected_request(fake_resend: tuple[str, _Recorder]) -> None:
    url, recorder = fake_resend
    ResendSender("re_key", "RM <rm@example.com>", endpoint=url).send(MESSAGE)
    (request,) = recorder.requests
    assert request["headers"]["Authorization"] == "Bearer re_key"
    assert request["headers"]["Content-Type"] == "application/json"
    assert request["body"] == {
        "from": "RM <rm@example.com>",
        "to": ["sam@example.com"],
        "subject": "Subj",
        "text": "T",
        "html": "<p>H</p>",
    }


def test_resend_sender_raises_on_error_status(fake_resend: tuple[str, _Recorder]) -> None:
    url, recorder = fake_resend
    recorder.status = 422
    recorder.reply = {"message": "Invalid from"}
    with pytest.raises(EmailSendError) as caught:
        ResendSender("re_key", "RM <rm@example.com>", endpoint=url).send(MESSAGE)
    text = str(caught.value)
    assert "422" in text
    assert "Invalid from" in text
    assert "re_key" not in text


def test_resend_sender_closes_the_error_response(monkeypatch: pytest.MonkeyPatch) -> None:
    # An unclosed HTTPError holds the connection until GC; Python 3.14 then warns.
    body = io.BytesIO(b'{"message": "Invalid from"}')
    # Holding the error keeps refcount cleanup from closing the body behind the sender's back.
    raised: list[urllib.error.HTTPError] = []

    def refuse(*_args: Any, **_kwargs: Any) -> None:
        raised.append(
            urllib.error.HTTPError("https://api.resend.com/emails", 422, "Bad", Message(), body)
        )
        raise raised[0]

    monkeypatch.setattr(urllib.request, "urlopen", refuse)
    with pytest.raises(EmailSendError, match="Invalid from"):
        ResendSender("re_key", "RM <rm@example.com>").send(MESSAGE)
    assert body.closed


def test_resend_sender_raises_on_network_error() -> None:
    sender = ResendSender("re_key", "RM <rm@example.com>", endpoint="http://127.0.0.1:1/emails")
    with pytest.raises(EmailSendError):
        sender.send(MESSAGE)


def test_log_sender_logs_message_for_local_development(caplog: pytest.LogCaptureFixture) -> None:
    message = EmailMessage("sam@example.com", "Subj", "Follow https://x/#token=abc", "<p>H</p>")
    with caplog.at_level(logging.INFO):
        LogSender(include_body=True).send(message)
    assert "s***@example.com" in caplog.text
    assert "sam@example.com" not in caplog.text
    assert "Subj" in caplog.text
    assert "#token=abc" in caplog.text


def test_log_sender_leaves_out_the_body_when_told_to(caplog: pytest.LogCaptureFixture) -> None:
    message = EmailMessage("sam@example.com", "Subj", "Follow https://x/#token=abc", "<p>H</p>")
    with caplog.at_level(logging.INFO):
        LogSender(include_body=False).send(message)
    assert "Subj" in caplog.text
    assert "abc" not in caplog.text
    assert "sam@example.com" not in caplog.text


def _effective(**overrides: Any) -> EffectiveSettings:
    values: dict[str, Any] = {
        "app_url": None,
        "provider": "off",
        "email_from": None,
        "resend_api_key_set": False,
        "resend_api_key_readable": True,
        "ses_access_key_id": None,
        "ses_secret_set": False,
        "ses_secret_readable": True,
        "ses_region": None,
    }
    return EffectiveSettings(**{**values, **overrides})


def test_sender_for_picks_by_configuration() -> None:
    production_fallback = sender_for(_effective(), secure_cookies=True)
    assert isinstance(production_fallback, LogSender)
    # Secure cookies mean a real deployment: reset links must not reach its logs.
    assert production_fallback.include_body is False
    local_sender = sender_for(_effective(), secure_cookies=False)
    assert isinstance(local_sender, LogSender)
    assert local_sender.include_body is True
    configured = _effective(
        app_url="https://r.example.com",
        provider="resend",
        email_from="RM <rm@example.com>",
        resend_api_key="re_x",
        resend_api_key_set=True,
    )
    assert isinstance(sender_for(configured, secure_cookies=True), ResendSender)


@pytest.mark.parametrize(
    ("raw", "masked"),
    [("sam@example.com", "s***@example.com"), ("x@y.z", "x***@y.z"), ("nope", "***")],
)
def test_mask_email(raw: str, masked: str) -> None:
    assert mask_email(raw) == masked


def test_resend_key_with_a_line_break_never_reaches_an_error(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """http.client refuses such a header and quotes it in full; that must not escape."""
    with caplog.at_level(logging.DEBUG), pytest.raises(EmailSendError) as raised:
        ResendSender("re_abc\nsecretpart", "RM <rm@example.com>").send(MESSAGE)
    for text in (str(raised.value), caplog.text):
        assert "secretpart" not in text


def test_resend_error_masks_addresses() -> None:
    exc = urllib.error.HTTPError(
        "https://api.resend.com/emails",
        422,
        "Unprocessable",
        Message(),
        io.BytesIO(b'{"message": "You can only send to sam.okafor@example.com."}'),
    )
    with exc:
        detail = _resend_message(exc)
    assert "sam.okafor@example.com" not in detail
    assert "s***@example.com" in detail


@pytest.mark.parametrize(
    ("status", "rate_limited", "unanswered"),
    [(429, True, False), (500, False, True), (503, False, True), (422, False, False)],
)
def test_resend_errors_say_why(
    fake_resend: tuple[str, _Recorder], status: int, rate_limited: bool, unanswered: bool
) -> None:
    url, recorder = fake_resend
    recorder.status, recorder.reply = status, {"message": "Example"}
    with pytest.raises(EmailSendError) as caught:
        ResendSender("re_key", "RM <rm@example.com>", endpoint=url).send(MESSAGE)
    assert (caught.value.rate_limited, caught.value.unanswered) == (rate_limited, unanswered)


def test_resend_no_connection_is_unanswered() -> None:
    url = "http://127.0.0.1:1"
    with pytest.raises(EmailSendError) as caught:
        ResendSender("re_key", "RM <rm@example.com>", endpoint=url).send(MESSAGE)
    assert (caught.value.rate_limited, caught.value.unanswered) == (False, True)
