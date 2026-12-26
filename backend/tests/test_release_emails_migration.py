"""Migration 0021: a list of addresses for release emails."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url

from release_manager.config import Settings

BACKEND_DIR = Path(__file__).resolve().parent.parent


@pytest.fixture
def scratch_db_url(settings: Settings) -> Iterator[str]:
    """A throwaway database, so stepping migrations back never disturbs the shared test schema."""
    base = make_url(settings.database_url)
    name = f"{base.database}_release_emails_migration"
    admin = create_engine(base, isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}"'))
            conn.execute(text(f'CREATE DATABASE "{name}"'))
        yield base.set(database=name).render_as_string(hide_password=False)
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
    finally:
        admin.dispose()


def _config(url: str) -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    return cfg


def test_migration_0021_both_ways(scratch_db_url: str) -> None:
    cfg = _config(scratch_db_url)
    command.upgrade(cfg, "0020")
    engine = create_engine(scratch_db_url)
    try:
        with engine.begin() as conn:
            conn.execute(
                text("UPDATE system_settings SET app_url = 'https://releases.example.com'")
            )

        command.upgrade(cfg, "0021")
        with engine.connect() as conn:
            row = conn.execute(text("SELECT app_url, release_emails FROM system_settings")).one()
        assert tuple(row) == ("https://releases.example.com", [])

        command.downgrade(cfg, "0020")
        columns = {c["name"] for c in inspect(engine).get_columns("system_settings")}
        assert "release_emails" not in columns
        with engine.connect() as conn:
            url = conn.execute(text("SELECT app_url FROM system_settings")).scalar_one()
        assert url == "https://releases.example.com"
    finally:
        engine.dispose()
