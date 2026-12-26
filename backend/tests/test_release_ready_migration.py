"""Migration 0020: releases may be `ready`."""

import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError

from release_manager.config import Settings

BACKEND_DIR = Path(__file__).resolve().parent.parent


@pytest.fixture
def scratch_db_url(settings: Settings) -> Iterator[str]:
    """A throwaway database, so stepping migrations back never disturbs the shared test schema."""
    base = make_url(settings.database_url)
    name = f"{base.database}_release_ready_migration"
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


def _seed(engine: Engine, statuses: list[str]) -> None:
    """One release per status, its version the status itself."""
    user_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                'INSERT INTO "user" (id, username, display_name, role, password_hash) '
                "VALUES (:id, 'sam.okafor', 'Sam Okafor', 'admin', 'x')"
            ),
            {"id": user_id},
        )
        for status in statuses:
            conn.execute(
                text(
                    "INSERT INTO release (id, version, branch, status, created_by, owner_id) "
                    "VALUES (:id, :status, :status, :status, :by, :by)"
                ),
                {"id": uuid.uuid4(), "status": status, "by": user_id},
            )


def _set_status(engine: Engine, version: str, status: str) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE release SET status = :status WHERE version = :version"),
            {"status": status, "version": version},
        )


def _statuses(engine: Engine) -> dict[str, str]:
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT version, status FROM release")).all()
    return {row.version: row.status for row in rows}


def test_migration_0020_allows_ready(scratch_db_url: str) -> None:
    cfg = _config(scratch_db_url)
    command.upgrade(cfg, "0019")
    engine = create_engine(scratch_db_url)
    try:
        _seed(engine, ["planning"])
        with pytest.raises(IntegrityError, match="ck_release_status"):
            _set_status(engine, "planning", "ready")

        command.upgrade(cfg, "0020")

        assert _statuses(engine) == {"planning": "planning"}
        _set_status(engine, "planning", "ready")
        assert _statuses(engine) == {"planning": "ready"}
        with pytest.raises(IntegrityError, match="ck_release_status"):
            _set_status(engine, "planning", "nonsense")
    finally:
        engine.dispose()


def test_migration_0020_downgrade_moves_ready_to_planning(scratch_db_url: str) -> None:
    cfg = _config(scratch_db_url)
    command.upgrade(cfg, "0020")
    engine = create_engine(scratch_db_url)
    try:
        others = ["planning", "in_progress", "completed", "cancelled"]
        _seed(engine, [*others, "ready"])

        command.downgrade(cfg, "0019")

        assert _statuses(engine) == {**{s: s for s in others}, "ready": "planning"}
        with pytest.raises(IntegrityError, match="ck_release_status"):
            _set_status(engine, "ready", "ready")
    finally:
        engine.dispose()
