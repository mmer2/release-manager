import os
from collections.abc import Iterator
from contextlib import nullcontext
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from release_manager.app import create_app
from release_manager.config import Settings, _DatabaseOnlySettings
from release_manager.db import get_db, get_engine, get_session_factory
from release_manager.services.rate_limit import (
    login_limiter,
    password_change_limiter,
    reset_request_email_limiter,
    reset_request_ip_limiter,
    reset_token_limiter,
)

_LIMITERS = (
    login_limiter,
    password_change_limiter,
    reset_request_email_limiter,
    reset_request_ip_limiter,
    reset_token_limiter,
)

# A developer's root .env (read by Settings for host-run commands) must not leak into tests:
# it would change ALLOWED_HOSTS, SECURE_COOKIES and the database URL they assert on.
Settings.model_config["env_file"] = None
_DatabaseOnlySettings.model_config["env_file"] = None

TEST_DATABASE_URL = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://rm:rm@localhost:5432/release_manager_test"
)
BACKEND_DIR = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="session")
def settings() -> Settings:
    return Settings(
        database_url=TEST_DATABASE_URL,
        secret_key=SecretStr("test-secret-key-0123456789-abcdefghij"),
        secure_cookies=False,
    )


@pytest.fixture(scope="session")
def migrated_engine(settings: Settings) -> Iterator[Engine]:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", settings.database_url.replace("%", "%%"))
    command.upgrade(cfg, "head")
    engine = get_engine(settings)
    yield engine
    engine.dispose()


@pytest.fixture
def db_session(migrated_engine: Engine) -> Iterator[Session]:
    with migrated_engine.connect() as conn:
        outer = conn.begin()
        session = Session(bind=conn, join_transaction_mode="create_savepoint")
        try:
            yield session
        finally:
            session.close()
            outer.rollback()


@pytest.fixture
def client(
    settings: Settings, migrated_engine: Engine, db_session: Session
) -> Iterator[TestClient]:
    app = create_app(settings)

    def override_get_db() -> Iterator[Session]:
        # Mirror production get_db: anything uncommitted is discarded when the handler fails,
        # so tests only see what the handler explicitly committed.
        try:
            yield db_session
        except BaseException:
            db_session.rollback()
            raise

    app.dependency_overrides[get_db] = override_get_db
    # Background tasks share the test transaction, so their writes roll back with it.
    app.dependency_overrides[get_session_factory] = lambda: lambda: nullcontext(db_session)
    app.state.engine = migrated_engine
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def _reset_login_limiter() -> Iterator[None]:
    for limiter in _LIMITERS:
        limiter.reset()
    yield
    for limiter in _LIMITERS:
        limiter.reset()
