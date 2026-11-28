import re

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from release_manager.app import create_app
from release_manager.config import Settings

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
)


def make_client(secure_cookies: bool = True) -> TestClient:
    settings = Settings(
        database_url="postgresql+psycopg://x:x@localhost:1/x",
        secret_key=SecretStr("k" * 32),
        secure_cookies=secure_cookies,
    )
    return TestClient(create_app(settings))


def test_healthz_ok() -> None:
    r = make_client().get("/healthz")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_security_headers_present() -> None:
    r = make_client().get("/healthz")
    assert r.headers["Content-Security-Policy"] == CSP
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["Referrer-Policy"] == "same-origin"
    assert r.headers["Strict-Transport-Security"] == "max-age=31536000"


def test_hsts_absent_when_cookies_not_secure() -> None:
    r = make_client(secure_cookies=False).get("/healthz")
    assert "Strict-Transport-Security" not in r.headers


def test_request_id_echoed_and_generated() -> None:
    client = make_client()
    ok = client.get("/healthz", headers={"X-Request-ID": "abc-123"})
    assert ok.headers["X-Request-ID"] == "abc-123"
    bad = client.get("/healthz", headers={"X-Request-ID": "bad id!"})
    assert re.fullmatch(r"[0-9a-f]{32}", bad.headers["X-Request-ID"])


def test_unknown_api_route_error_body() -> None:
    r = make_client().get("/api/v1/nope")
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"
    assert "message" in r.json()["error"]


def test_untrusted_host_rejected() -> None:
    r = make_client().get("/anything", headers={"Host": "evil.example"})
    assert r.status_code == 400


def test_settings_rejects_short_secret() -> None:
    with pytest.raises(ValidationError):
        Settings(database_url="x", secret_key=SecretStr("short"))


def test_health_probes_ignore_allowed_hosts() -> None:
    client = make_client()
    bad = {"Host": "evil.example"}
    assert client.get("/healthz", headers=bad).status_code == 200
    # /readyz reaches the handler (no engine here), so it must not be a host rejection.
    assert client.get("/readyz", headers=bad).text != "Invalid host header"


def test_other_paths_still_reject_untrusted_host() -> None:
    r = make_client().get("/api/v1/auth/me", headers={"Host": "evil.example"})
    assert r.status_code == 400
