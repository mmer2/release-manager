import json
import logging
import threading
from collections.abc import Iterator
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pytest

from release_manager.services.email import EmailMessage, EmailSendError
from release_manager.services.ses import SES_REGIONS, SesSender, sigv4_headers

ACCESS_KEY_ID = "AKIDEXAMPLE"
SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY"  # noqa: S105 (AWS's published example)
MESSAGE = EmailMessage(to="sam@example.com", subject="Hello", text="Hi Sam", html="<p>Hi Sam</p>")


def test_sigv4_matches_aws_get_vanilla() -> None:
    """AWS's SigV4 test suite, case get-vanilla."""
    headers = sigv4_headers(
        method="GET",
        url="https://example.amazonaws.com/",
        body=b"",
        region="us-east-1",
        service="service",
        access_key_id=ACCESS_KEY_ID,
        secret_access_key=SECRET,
        now=datetime(2015, 8, 30, 12, 36, tzinfo=UTC),
        include_content_sha256=False,
    )
    assert headers["Authorization"] == (
        "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, "
        "SignedHeaders=host;x-amz-date, "
        "Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31"
    )
    assert headers["X-Amz-Date"] == "20150830T123600Z"


class _Recorder:
    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.status = 200
        self.reply: dict[str, Any] = {"MessageId": "example"}


@pytest.fixture
def fake_ses() -> Iterator[tuple[str, _Recorder]]:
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
        yield f"http://127.0.0.1:{server.server_address[1]}", recorder
    finally:
        server.shutdown()
        server.server_close()


def _sender(endpoint: str) -> SesSender:
    return SesSender(
        ACCESS_KEY_ID, SECRET, "eu-west-1", "Release Manager <releases@example.com>", endpoint
    )


def test_ses_sends_signed_request(fake_ses: tuple[str, _Recorder]) -> None:
    url, recorder = fake_ses
    _sender(url).send(MESSAGE)
    (request,) = recorder.requests
    assert request["path"] == "/v2/email/outbound-emails"
    assert request["body"] == {
        "FromEmailAddress": "Release Manager <releases@example.com>",
        "Destination": {"ToAddresses": ["sam@example.com"]},
        "Content": {
            "Simple": {
                "Subject": {"Data": "Hello"},
                "Body": {"Text": {"Data": "Hi Sam"}, "Html": {"Data": "<p>Hi Sam</p>"}},
            }
        },
    }
    auth = request["headers"]["Authorization"]
    assert auth.startswith("AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/")
    assert "/eu-west-1/ses/aws4_request" in auth


@pytest.mark.parametrize(
    ("status", "message", "expected"),
    [
        (
            403,
            "The security token included in the request is invalid.",
            "AWS didn't accept the access key or secret.",
        ),
        (
            400,
            "Email address is not verified. The following identities failed the check in "
            "region EU-WEST-1: sam@example.com",
            "AWS SES answered 400: Email address is not verified",
        ),
    ],
)
def test_ses_errors_name_no_secret(
    fake_ses: tuple[str, _Recorder],
    caplog: pytest.LogCaptureFixture,
    status: int,
    message: str,
    expected: str,
) -> None:
    url, recorder = fake_ses
    recorder.status, recorder.reply = status, {"message": message}
    caplog.set_level(logging.DEBUG)
    sender = _sender(url)
    with pytest.raises(EmailSendError) as raised:
        sender.send(MESSAGE)
    assert str(raised.value).startswith(expected)
    for text in (str(raised.value), repr(sender), caplog.text):
        assert SECRET not in text


def test_ses_unreachable() -> None:
    # Nothing listens on port 9 locally: the connection is refused.
    with pytest.raises(EmailSendError):
        _sender("http://127.0.0.1:9").send(MESSAGE)


def test_regions_are_aws_names() -> None:
    assert "eu-west-1" in SES_REGIONS
    assert len(set(SES_REGIONS)) == len(SES_REGIONS)


def test_ses_error_masks_addresses(
    fake_ses: tuple[str, _Recorder], caplog: pytest.LogCaptureFixture
) -> None:
    """AWS names unverified identities in full; logs and the page get them masked."""
    url, recorder = fake_ses
    recorder.status = 400
    recorder.reply = {
        "message": "Email address is not verified. The following identities failed the check"
        " in region EU-WEST-1: sam.okafor@example.com"
    }
    with pytest.raises(EmailSendError) as raised:
        _sender(url).send(MESSAGE)
    assert "sam.okafor@example.com" not in str(raised.value)
    assert "s***@example.com" in str(raised.value)


def test_ses_secret_with_a_line_break_never_reaches_an_error() -> None:
    sender = SesSender(
        "AKID\nEXAMPLE", SECRET, "eu-west-1", "RM <rm@example.com>", "http://127.0.0.1:9"
    )
    with pytest.raises(EmailSendError) as raised:
        sender.send(MESSAGE)
    assert "AKID" not in str(raised.value)


@pytest.mark.parametrize(
    ("status", "rate_limited", "unanswered"),
    [(429, True, False), (500, False, True), (503, False, True), (422, False, False)],
)
def test_ses_errors_say_why(
    fake_ses: tuple[str, _Recorder], status: int, rate_limited: bool, unanswered: bool
) -> None:
    url, recorder = fake_ses
    recorder.status, recorder.reply = status, {"message": "Example"}
    with pytest.raises(EmailSendError) as caught:
        _sender(url).send(MESSAGE)
    assert (caught.value.rate_limited, caught.value.unanswered) == (rate_limited, unanswered)


def test_ses_no_connection_is_unanswered() -> None:
    url = "http://127.0.0.1:1"
    with pytest.raises(EmailSendError) as caught:
        _sender(url).send(MESSAGE)
    assert (caught.value.rate_limited, caught.value.unanswered) == (False, True)
