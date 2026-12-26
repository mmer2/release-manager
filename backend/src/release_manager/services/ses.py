"""Sending through AWS SES v2 with access keys, signed with AWS Signature Version 4.

Standard library only. The secret access key never leaves this module except as a signature.
"""

import hashlib
import hmac
import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime

from release_manager.clock import utcnow
from release_manager.services.email import (
    KEY_UNUSABLE,
    EmailMessage,
    EmailSendError,
    mask_addresses,
    mask_email,
)

logger = logging.getLogger(__name__)

_TIMEOUT_SECONDS = 10
_PATH = "/v2/email/outbound-emails"

# Regions where SES sends email (AWS "Amazon SES endpoints"). One place to keep current.
SES_REGIONS: tuple[str, ...] = (
    "us-east-1",
    "us-east-2",
    "us-west-1",
    "us-west-2",
    "ca-central-1",
    "sa-east-1",
    "eu-west-1",
    "eu-west-2",
    "eu-west-3",
    "eu-central-1",
    "eu-central-2",
    "eu-north-1",
    "eu-south-1",
    "ap-south-1",
    "ap-southeast-1",
    "ap-southeast-2",
    "ap-southeast-3",
    "ap-northeast-1",
    "ap-northeast-2",
    "ap-northeast-3",
    "il-central-1",
    "me-south-1",
    "af-south-1",
)


def _hmac(key: bytes, text: str) -> bytes:
    return hmac.new(key, text.encode(), hashlib.sha256).digest()


def sigv4_headers(
    *,
    method: str,
    url: str,
    body: bytes,
    region: str,
    service: str,
    access_key_id: str,
    secret_access_key: str,
    now: datetime,
    include_content_sha256: bool = True,
) -> dict[str, str]:
    """The headers that sign one request (AWS SigV4, single chunk, no query string)."""
    parts = urllib.parse.urlsplit(url)
    stamp = now.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
    day = stamp[:8]
    payload_hash = hashlib.sha256(body).hexdigest()
    signed = {"host": parts.netloc, "x-amz-date": stamp}
    if include_content_sha256:
        signed["x-amz-content-sha256"] = payload_hash
    names = sorted(signed)
    canonical = "\n".join(
        [
            method,
            parts.path or "/",
            parts.query,
            "".join(f"{name}:{signed[name]}\n" for name in names),
            ";".join(names),
            payload_hash,
        ]
    )
    scope = f"{day}/{region}/{service}/aws4_request"
    to_sign = "\n".join(
        ["AWS4-HMAC-SHA256", stamp, scope, hashlib.sha256(canonical.encode()).hexdigest()]
    )
    key = _hmac(f"AWS4{secret_access_key}".encode(), day)
    for part in (region, service, "aws4_request"):
        key = _hmac(key, part)
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    headers = {
        "Authorization": (
            f"AWS4-HMAC-SHA256 Credential={access_key_id}/{scope}, "
            f"SignedHeaders={';'.join(names)}, Signature={signature}"
        ),
        "X-Amz-Date": stamp,
        "Host": parts.netloc,
    }
    if include_content_sha256:
        headers["X-Amz-Content-Sha256"] = payload_hash
    return headers


class SesSender:
    def __init__(
        self,
        access_key_id: str,
        secret_access_key: str,
        region: str,
        sender: str,
        endpoint: str | None = None,
    ) -> None:
        self._access_key_id = access_key_id
        self._secret = secret_access_key
        self._region = region
        self._sender = sender
        self._endpoint = endpoint or f"https://email.{region}.amazonaws.com"

    def __repr__(self) -> str:
        return f"SesSender(region={self._region!r}, sender={self._sender!r})"

    def send(self, message: EmailMessage) -> None:
        body = json.dumps(
            {
                "FromEmailAddress": self._sender,
                "Destination": {"ToAddresses": [message.to]},
                "Content": {
                    "Simple": {
                        "Subject": {"Data": message.subject},
                        "Body": {"Text": {"Data": message.text}, "Html": {"Data": message.html}},
                    }
                },
            }
        ).encode()
        url = self._endpoint + _PATH
        headers = sigv4_headers(
            method="POST",
            url=url,
            body=body,
            region=self._region,
            service="ses",
            access_key_id=self._access_key_id,
            secret_access_key=self._secret,
            now=utcnow(),
        )
        headers |= {"Content-Type": "application/json", "User-Agent": "release-manager"}
        request = urllib.request.Request(  # noqa: S310 (fixed https endpoint, or a test server)
            url, data=body, method="POST", headers=headers
        )
        try:
            with urllib.request.urlopen(request, timeout=_TIMEOUT_SECONDS):  # noqa: S310
                pass
        except urllib.error.HTTPError as exc:
            # The error carries the open response; left to GC it holds the connection.
            with exc:
                detail = _aws_message(exc)
            if exc.code == 403:
                raise EmailSendError("AWS didn't accept the access key or secret.") from None
            raise EmailSendError.from_status(
                f"AWS SES answered {exc.code}: {detail}", exc.code
            ) from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise EmailSendError(
                f"AWS SES unreachable: {exc.__class__.__name__}", unanswered=True
            ) from None
        except ValueError:
            # http.client refuses a header with a line break and quotes it, key included.
            raise EmailSendError(KEY_UNUSABLE) from None
        logger.info("email sent via ses to=%s subject=%r", mask_email(message.to), message.subject)


def _aws_message(exc: urllib.error.HTTPError) -> str:
    try:
        payload = json.loads(exc.read(2048) or b"{}")
    except (ValueError, OSError):
        return exc.reason or "error"
    message = payload.get("message") if isinstance(payload, dict) else None
    # AWS's own words, but outside text: one short line.
    return mask_addresses(" ".join(str(message or exc.reason or "error").split())[:300])
