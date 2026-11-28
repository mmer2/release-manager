from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from release_manager.app import create_app
from release_manager.config import Settings

HTML = {"Accept": "text/html,application/xhtml+xml"}


@pytest.fixture
def static_dir(tmp_path: Path) -> Path:
    root = tmp_path / "static"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text("<!doctype html><title>spa</title>", encoding="utf-8")
    (root / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    (root / "favicon.svg").write_text("<svg/>", encoding="utf-8")
    # A sibling of the static root that must never be reachable through it.
    (tmp_path / "secret.txt").write_text("top secret", encoding="utf-8")
    return root


def make_client(static_dir: Path | None) -> TestClient:
    settings = Settings(
        database_url="postgresql+psycopg://x:x@localhost:1/x",
        secret_key=SecretStr("k" * 32),
        secure_cookies=False,
        static_dir=static_dir,
    )
    return TestClient(create_app(settings))


def test_spa_fallback_and_api_404(static_dir: Path) -> None:
    client = make_client(static_dir)
    page = client.get("/admin/users", headers=HTML)
    assert page.status_code == 200
    assert page.headers["content-type"].startswith("text/html")
    assert "<title>spa</title>" in page.text
    assert "Content-Security-Policy" in page.headers
    assert "X-Request-ID" in page.headers

    api = client.get("/api/v1/nope", headers=HTML)
    assert api.status_code == 404
    assert api.json()["error"]["code"] == "not_found"


def test_root_serves_index(static_dir: Path) -> None:
    r = make_client(static_dir).get("/", headers=HTML)
    assert r.status_code == 200
    assert "<title>spa</title>" in r.text


def test_static_asset_served(static_dir: Path) -> None:
    client = make_client(static_dir)
    r = client.get("/assets/app.js")
    assert r.status_code == 200
    assert r.text == "console.log(1)"
    assert client.get("/favicon.svg").status_code == 200
    assert client.get("/assets/missing.js", headers=HTML).status_code == 404


def test_no_static_dir_no_spa() -> None:
    r = make_client(None).get("/admin/users", headers=HTML)
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_fallback_requires_html_accept(static_dir: Path) -> None:
    r = make_client(static_dir).get("/admin/users", headers={"Accept": "application/json"})
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_health_endpoints_never_fall_back(static_dir: Path) -> None:
    client = make_client(static_dir)
    assert client.get("/healthz", headers=HTML).json() == {"status": "ok"}
    assert client.get("/api", headers=HTML).status_code == 404
    assert client.get("/api/", headers=HTML).status_code == 404
    for path in ("/healthz/", "/healthz/extra", "/readyz/x"):
        r = client.get(path, headers=HTML)
        assert r.status_code == 404
        assert r.json()["error"]["code"] == "not_found"


def test_null_byte_path_is_404(static_dir: Path) -> None:
    r = make_client(static_dir).get("/%00", headers=HTML)
    assert r.status_code == 404
    r = make_client(static_dir).get("/assets/%00", headers=HTML)
    assert r.status_code == 404


def test_fallback_is_get_only(static_dir: Path) -> None:
    r = make_client(static_dir).post("/admin/users", json={})
    assert r.status_code in (404, 405)
    assert r.json()["error"]["code"] in ("not_found", "method_not_allowed")


@pytest.mark.parametrize(
    "path",
    [
        "/../secret.txt",
        "/%2e%2e/secret.txt",
        "/assets/../../secret.txt",
        "/assets/%2e%2e/%2e%2e/secret.txt",
    ],
)
def test_no_path_traversal(static_dir: Path, path: str) -> None:
    r = make_client(static_dir).get(path, headers={"Accept": "*/*"})
    assert r.status_code == 404
    assert "top secret" not in r.text


def test_index_is_never_cached_but_assets_are_immutable(static_dir: Path) -> None:
    client = make_client(static_dir)
    assert client.get("/", headers=HTML).headers["cache-control"] == "no-cache"
    assert client.get("/admin/users", headers=HTML).headers["cache-control"] == "no-cache"
    assert client.get("/index.html").headers["cache-control"] == "no-cache"
    asset = client.get("/assets/app.js")
    assert asset.headers["cache-control"] == "public, max-age=31536000, immutable"


def test_unknown_api_mutations_get_json_404_not_405(static_dir: Path) -> None:
    client = make_client(static_dir)
    for method in ("post", "patch", "put", "delete"):
        r = getattr(client, method)("/api/v1/nope")
        assert r.status_code == 404, method
        assert r.json()["error"]["code"] == "not_found"
