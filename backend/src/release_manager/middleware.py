import logging
import re
import uuid

from starlette.datastructures import Headers, MutableHeaders
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from release_manager.logging_setup import client_ip_var, request_id_var

logger = logging.getLogger(__name__)

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9-]{1,64}$")

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
)


_PROBE_PATHS = frozenset({"/healthz", "/readyz"})


class ProbeExemptTrustedHostMiddleware:
    """TrustedHostMiddleware, except the health probes.

    Container platforms and load balancers probe by IP, so these two endpoints (which expose
    nothing sensitive) must answer whatever Host header arrives. Every other path is checked.
    """

    def __init__(self, app: ASGIApp, allowed_hosts: list[str]) -> None:
        self.app = app
        self.checked = TrustedHostMiddleware(app, allowed_hosts=allowed_hosts)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["path"] in _PROBE_PATHS:
            await self.app(scope, receive, send)
            return
        await self.checked(scope, receive, send)


class RequestIdMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        incoming = Headers(scope=scope).get("x-request-id", "")
        request_id = incoming if _REQUEST_ID_RE.fullmatch(incoming) else uuid.uuid4().hex
        token = request_id_var.set(request_id)
        client = scope.get("client")
        ip_token = client_ip_var.set(client[0] if client else None)

        async def send_with_id(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["X-Request-ID"] = request_id
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        finally:
            client_ip_var.reset(ip_token)
            request_id_var.reset(token)


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp, *, hsts: bool) -> None:
        self.app = app
        self.hsts = hsts

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["Content-Security-Policy"] = CSP
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "same-origin"
                if self.hsts:
                    headers["Strict-Transport-Security"] = "max-age=31536000"
            await send(message)

        await self.app(scope, receive, send_with_headers)


class UnhandledErrorMiddleware:
    """Turn an unhandled exception into the standard 500 body.

    Starlette's own catch-all runs outside our middleware, so its 500 would lack the request id
    and security headers and log with request_id="-". Sitting inside RequestId and SecurityHeaders
    means the response passes through both and the log line carries the real id. The exception
    text is logged but never sent to the client.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = False

        async def tracking_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, receive, tracking_send)
        except Exception:
            logger.exception("unhandled error")
            if started:
                # Headers are already on the wire; a second response is impossible.
                raise
            response = JSONResponse(
                {"error": {"code": "internal_error", "message": "Internal server error."}},
                status_code=500,
            )
            await response(scope, receive, send)


_BODY_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


class JsonContentTypeMiddleware:
    """Reject non-JSON request bodies on mutating API calls.

    Together with SameSite=Lax this closes cross-site form posts (which can only send
    form/text content types without a CORS preflight) before they reach any handler.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] == "http"
            and scope["method"] in _BODY_METHODS
            and scope["path"].startswith("/api/")
        ):
            headers = Headers(scope=scope)
            content_length = headers.get("content-length", "")
            has_body = (content_length.isdigit() and int(content_length) > 0) or (
                "transfer-encoding" in headers
            )
            media_type = headers.get("content-type", "").split(";", 1)[0].strip().lower()
            if has_body and media_type != "application/json":
                response = JSONResponse(
                    {
                        "error": {
                            "code": "unsupported_media_type",
                            "message": "Send the request body as JSON.",
                        }
                    },
                    status_code=415,
                )
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)
