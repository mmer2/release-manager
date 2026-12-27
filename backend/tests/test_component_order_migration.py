"""Migration 0022: an optional deployment order on components, and the copy a release keeps."""

import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import IntegrityError

from release_manager.config import Settings

BACKEND_DIR = Path(__file__).resolve().parent.parent


@pytest.fixture
def scratch_db_url(settings: Settings) -> Iterator[str]:
    """A throwaway database, so stepping migrations back never disturbs the shared test schema."""
    base = make_url(settings.database_url)
    name = f"{base.database}_component_order_migration"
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


def _add_component(engine: Engine, name: str, order: int | None) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("INSERT INTO component (id, name, deployment_order) VALUES (:id, :name, :order)"),
            {"id": uuid.uuid4(), "name": name, "order": order},
        )


def test_migration_0022_both_ways(scratch_db_url: str) -> None:
    cfg = _config(scratch_db_url)
    command.upgrade(cfg, "0021")
    engine = create_engine(scratch_db_url)
    try:
        user_id = uuid.uuid4()
        with engine.begin() as conn:
            conn.execute(
                text(
                    'INSERT INTO "user" (id, username, display_name, role, password_hash) '
                    "VALUES (:id, 'sam.okafor', 'Sam Okafor', 'admin', 'x')"
                ),
                {"id": user_id},
            )
            conn.execute(
                text("INSERT INTO component (id, name) VALUES (:id, 'API')"), {"id": uuid.uuid4()}
            )
            conn.execute(
                text(
                    "INSERT INTO release (id, version, branch, status, created_by, owner_id) "
                    "VALUES (:id, '2523', '2523', 'planning', :by, :by)"
                ),
                {"id": uuid.uuid4(), "by": user_id},
            )

        command.upgrade(cfg, "0022")
        with engine.connect() as conn:
            assert conn.execute(text("SELECT deployment_order FROM component")).scalar_one() is None
            assert conn.execute(text("SELECT deployment_order FROM release")).scalar_one() == {}
        _add_component(engine, "First", 1)
        _add_component(engine, "Last", 999)
        for order in (0, 1000):
            with pytest.raises(IntegrityError):
                _add_component(engine, f"Bad {order}", order)

        command.downgrade(cfg, "0021")
        for table in ("component", "release"):
            assert "deployment_order" not in {c["name"] for c in inspect(engine).get_columns(table)}
        with engine.connect() as conn:
            assert conn.execute(text("SELECT count(*) FROM component")).scalar_one() == 3
            assert conn.execute(text("SELECT count(*) FROM release")).scalar_one() == 1
    finally:
        engine.dispose()
