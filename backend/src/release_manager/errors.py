from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class DomainError(Exception):
    code: str = "error"
    status: int = 400
    message: str = "Request failed."

    def __init__(self, message: str | None = None, *, code: str | None = None) -> None:
        self.message = message or self.message
        if code is not None:
            self.code = code
        super().__init__(self.message)


class NotFound(DomainError):
    code = "not_found"
    status = 404
    message = "Not found."


class PermissionDenied(DomainError):
    code = "forbidden"
    status = 403
    message = "You do not have permission to do that."


class Conflict(DomainError):
    code = "conflict"
    status = 409
    message = "The request conflicts with the current state."


class ValidationFailed(DomainError):
    code = "validation_error"
    status = 422
    message = "Validation failed."

    def __init__(
        self,
        message: str | None = None,
        *,
        fields: list[dict[str, str]] | None = None,
        code: str | None = None,
    ) -> None:
        super().__init__(message, code=code)
        self.fields = fields or []


class AuthenticationRequired(DomainError):
    code = "unauthenticated"
    status = 401
    message = "Authentication required."


class AuthenticationFailed(DomainError):
    code = "invalid_credentials"
    status = 401
    message = "Invalid username or password."


class InvalidResetLink(DomainError):
    # One message for unknown, used, expired and deactivated: none of them may be told apart.
    code = "reset_link_invalid"
    status = 400
    message = "This reset link has expired or already been used."


class EmailFailed(DomainError):
    code = "email_failed"
    status = 502
    message = "The email could not be sent."


class GitHubFailed(DomainError):
    code = "github_unavailable"
    status = 502
    message = "GitHub couldn't be reached. Try again."


class UnsupportedMediaType(DomainError):
    code = "unsupported_media_type"
    status = 415
    message = "Content-Type must be application/json."


class TooManyRequests(DomainError):
    code = "too_many_requests"
    status = 429
    message = "Too many requests."


_HTTP_CODES = {
    400: "bad_request",
    401: "unauthenticated",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    415: "unsupported_media_type",
    422: "validation_error",
    429: "too_many_requests",
}


def _body(code: str, message: str, fields: list[dict[str, str]] | None = None) -> dict[str, Any]:
    error: dict[str, Any] = {"code": code, "message": message}
    if fields:
        error["fields"] = fields
    return {"error": error}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(DomainError)
    async def domain_error(_: Request, exc: DomainError) -> JSONResponse:
        fields = exc.fields if isinstance(exc, ValidationFailed) else None
        return JSONResponse(_body(exc.code, exc.message, fields), status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        fields = [
            {
                "field": ".".join(str(p) for p in err["loc"] if p != "body"),
                "message": str(err["msg"]),
            }
            for err in exc.errors()
        ]
        return JSONResponse(
            _body("validation_error", "Validation failed.", fields), status_code=422
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _HTTP_CODES.get(exc.status_code, "error")
        message = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return JSONResponse(_body(code, message), status_code=exc.status_code, headers=exc.headers)
