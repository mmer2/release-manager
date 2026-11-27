from fastapi.testclient import TestClient
from pydantic import SecretStr

from release_manager.app import create_app
from release_manager.config import Settings
from release_manager.db import get_engine


def test_readyz_ok_with_db(client: TestClient) -> None:
    r = client.get("/readyz")
    assert r.status_code == 200
    assert r.json() == {"status": "ready"}


def test_readyz_503_when_db_unreachable(settings: Settings) -> None:
    bad = Settings(
        database_url="postgresql+psycopg://rm:rm@127.0.0.1:1/x",
        secret_key=SecretStr("k" * 32),
        secure_cookies=False,
    )
    app = create_app(settings)
    app.state.engine = get_engine(bad)
    r = TestClient(app).get("/readyz")
    assert r.status_code == 503
    body = r.json()
    assert body["error"]["code"] == "db_unavailable"
    assert "message" in body["error"]
