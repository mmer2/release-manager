import logging
from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

from release_manager.errors import Conflict, ValidationFailed
from release_manager.logging_setup import request_id_var
from release_manager.middleware import CSP


class _Body(BaseModel):
    name: str
    nested: dict[str, int] | None = None


@pytest.fixture
def probe_app(client: TestClient) -> FastAPI:
    app = client.app
    assert isinstance(app, FastAPI)

    def conflict() -> None:
        raise Conflict("Already there.", code="already_there")

    def fields() -> None:
        raise ValidationFailed(fields=[{"field": "x", "message": "bad"}])

    def boom() -> None:
        raise RuntimeError("secret-internal-detail")

    def echo(body: _Body) -> dict[str, str]:
        return {"name": body.name}

    app.add_api_route("/api/v1/_probe/conflict", conflict)
    app.add_api_route("/api/v1/_probe/fields", fields)
    app.add_api_route("/api/v1/_probe/boom", boom)
    app.add_api_route("/api/v1/_probe/echo", echo, methods=["POST"])
    return app


@pytest.fixture
def quiet(probe_app: FastAPI) -> Iterator[TestClient]:
    with TestClient(probe_app, raise_server_exceptions=False) as c:
        yield c


def test_domain_error_body(quiet: TestClient) -> None:
    response = quiet.get("/api/v1/_probe/conflict")
    assert response.status_code == 409
    assert response.json() == {"error": {"code": "already_there", "message": "Already there."}}


def test_domain_validation_error_includes_fields(quiet: TestClient) -> None:
    response = quiet.get("/api/v1/_probe/fields")
    assert response.status_code == 422
    assert response.json()["error"] == {
        "code": "validation_error",
        "message": "Validation failed.",
        "fields": [{"field": "x", "message": "bad"}],
    }


def test_request_validation_error_maps_field_paths(quiet: TestClient) -> None:
    response = quiet.post("/api/v1/_probe/echo", json={"nested": {"a": "nope"}})
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    # The leading "body" segment is dropped; nested keys are dot-joined.
    assert {f["field"] for f in error["fields"]} == {"name", "nested.a"}
    assert all(f["message"] for f in error["fields"])


def test_unhandled_error_is_500_with_headers_and_logged_request_id(
    quiet: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    seen: list[str] = []

    class _Capture(logging.Filter):
        def filter(self, record: logging.LogRecord) -> bool:
            # The real formatter reads request_id_var at emit time; capture the same value.
            if record.exc_info:
                seen.append(request_id_var.get())
            return True

    capture = _Capture()
    caplog.handler.addFilter(capture)
    try:
        with caplog.at_level(logging.ERROR):
            response = quiet.get("/api/v1/_probe/boom", headers={"X-Request-ID": "req-abc-123"})
    finally:
        caplog.handler.removeFilter(capture)

    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": "Internal server error."}
    }
    assert "secret-internal-detail" not in response.text
    assert response.headers["X-Request-ID"] == "req-abc-123"
    assert response.headers["Content-Security-Policy"] == CSP
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    records = [r for r in caplog.records if r.exc_info and r.levelno >= logging.ERROR]
    assert records, "exception was not logged"
    assert records[0].exc_info is not None
    assert isinstance(records[0].exc_info[1], RuntimeError)
    assert seen == ["req-abc-123"]
