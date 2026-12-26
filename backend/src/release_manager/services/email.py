"""Outgoing email: Resend or AWS SES when configured, otherwise the app log (dev and tests)."""

import json
import logging
import re
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import TYPE_CHECKING, Protocol

if TYPE_CHECKING:
    from release_manager.services.system_settings import EffectiveSettings

logger = logging.getLogger(__name__)

RESEND_ENDPOINT = "https://api.resend.com/emails"
_TIMEOUT_SECONDS = 10


@dataclass(frozen=True)
class EmailMessage:
    to: str
    subject: str
    text: str
    html: str


class EmailSendError(Exception):
    """The email was not accepted for delivery. The message never contains the API key.

    rate_limited: the provider asked for fewer requests, so a later try may work.
    unanswered: the provider couldn't be reached or is failing, whoever the email is for.
    """

    def __init__(
        self, message: str, *, rate_limited: bool = False, unanswered: bool = False
    ) -> None:
        super().__init__(message)
        self.rate_limited = rate_limited
        self.unanswered = unanswered

    @classmethod
    def from_status(cls, message: str, status: int) -> "EmailSendError":
        return cls(message, rate_limited=status == 429, unanswered=status >= 500)


class EmailSender(Protocol):
    def send(self, message: EmailMessage) -> None: ...


KEY_UNUSABLE = "The saved key can't be used. Enter it again."
_ADDRESS_IN_TEXT = re.compile(r"[^\s@<>\"'(),;:]+@[^\s@<>\"'(),;:]+")


def mask_addresses(text: str) -> str:
    """A provider's message with every address in it masked, as logs and pages need."""
    return _ADDRESS_IN_TEXT.sub(lambda m: mask_email(m.group(0)), text)


def mask_email(email: str) -> str:
    """Mask an address for logs that must not name the person: s***@example.com."""
    local, at, domain = email.partition("@")
    if not at or not local:
        return "***"
    return f"{local[0]}***@{domain}"


class ResendSender:
    def __init__(self, api_key: str, sender: str, endpoint: str = RESEND_ENDPOINT) -> None:
        self._api_key = api_key
        self._sender = sender
        self._endpoint = endpoint

    def __repr__(self) -> str:
        return f"ResendSender(sender={self._sender!r})"

    def send(self, message: EmailMessage) -> None:
        body = json.dumps(
            {
                "from": self._sender,
                "to": [message.to],
                "subject": message.subject,
                "text": message.text,
                "html": message.html,
            }
        ).encode()
        request = urllib.request.Request(  # noqa: S310 (fixed https endpoint, or a test server)
            self._endpoint,
            data=body,
            method="POST",
            headers={
                "Authorization": f"Bearer {self._api_key}",
                "Content-Type": "application/json",
                "User-Agent": "release-manager",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=_TIMEOUT_SECONDS):  # noqa: S310
                pass
        except urllib.error.HTTPError as exc:
            # The error carries the open response; left to GC it holds the connection.
            with exc:
                detail = _resend_message(exc)
            raise EmailSendError.from_status(f"Resend {exc.code}: {detail}", exc.code) from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise EmailSendError(
                f"Resend unreachable: {exc.__class__.__name__}", unanswered=True
            ) from None
        except ValueError:
            # http.client refuses a header with a line break and quotes it, key included.
            raise EmailSendError(KEY_UNUSABLE) from None
        logger.info("email sent to=%s subject=%r", mask_email(message.to), message.subject)


def _resend_message(exc: urllib.error.HTTPError) -> str:
    try:
        payload = json.loads(exc.read() or b"{}")
    except (ValueError, OSError):
        return exc.reason or "error"
    message = payload.get("message") if isinstance(payload, dict) else None
    return mask_addresses(str(message or exc.reason or "error"))


class LogSender:
    """Stands in for Resend when email is not configured, so links can be followed locally.

    The body carries live reset links, so it is logged only for local development.
    """

    def __init__(self, *, include_body: bool) -> None:
        self.include_body = include_body

    def send(self, message: EmailMessage) -> None:
        to, subject = mask_email(message.to), message.subject
        if self.include_body:
            logger.info(
                "email not configured; would send to=%s subject=%r\n%s", to, subject, message.text
            )
        else:
            logger.warning("email not configured; dropped email to=%s subject=%r", to, subject)


def sender_for(eff: "EffectiveSettings", *, secure_cookies: bool) -> EmailSender:
    """The sender for the settings in force; the log when email isn't fully configured."""
    if eff.configured and eff.email_from is not None:
        if eff.provider == "resend" and eff.resend_api_key is not None:
            return ResendSender(eff.resend_api_key, eff.email_from)
        if (
            eff.provider == "ses"
            and eff.ses_access_key_id
            and eff.ses_secret_access_key
            and eff.ses_region
        ):
            # Imported here: ses builds on this module's message and error types.
            from release_manager.services.ses import SesSender

            return SesSender(
                eff.ses_access_key_id, eff.ses_secret_access_key, eff.ses_region, eff.email_from
            )
    # Secure cookies mean a real deployment, whose logs must never hold a reset link.
    return LogSender(include_body=not secure_cookies)
