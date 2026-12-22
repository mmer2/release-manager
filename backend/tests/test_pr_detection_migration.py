"""Migration 0019: tables and columns for automated PR detection."""

import uuid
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
    name = f"{base.database}_pr_detection_migration"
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


def _seed(engine, user_id: uuid.UUID, release_id: uuid.UUID) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                'INSERT INTO "user" (id, username, display_name, role, password_hash) '
                "VALUES (:id, 'sam.okafor', 'Sam Okafor', 'admin', 'x')"
            ),
            {"id": user_id},
        )
        conn.execute(
            text(
                "INSERT INTO release (id, version, status, created_by, owner_id) "
                "VALUES (:id, '2701', 'planning', :by, :by)"
            ),
            {"id": release_id, "by": user_id},
        )
        conn.execute(
            text(
                "INSERT INTO release_pull_request "
                "(id, release_id, owner, repo, number, ref_key, url, added_by) "
                "VALUES (:id, :release, 'example-org', 'example-repo', 12, "
                "'example-org/example-repo#12', "
                "'https://github.com/example-org/example-repo/pull/12', :by)"
            ),
            {"id": uuid.uuid4(), "release": release_id, "by": user_id},
        )
        conn.execute(
            text("INSERT INTO component (id, name) VALUES (:id, 'Core API')"), {"id": uuid.uuid4()}
        )


def test_migration_0019_backfills_branch_and_marks_prs_manual(scratch_db_url: str) -> None:
    cfg = _config(scratch_db_url)
    command.upgrade(cfg, "0018")
    engine = create_engine(scratch_db_url)
    try:
        user_id, release_id = uuid.uuid4(), uuid.uuid4()
        _seed(engine, user_id, release_id)

        command.upgrade(cfg, "0019")

        with engine.connect() as conn:
            branch = conn.execute(
                text("SELECT branch FROM release WHERE id = :id"), {"id": release_id}
            ).scalar_one()
            source = conn.execute(text("SELECT source FROM release_pull_request")).scalar_one()
            repo = conn.execute(text("SELECT github_repo FROM component")).scalar_one()
            enabled, repos = conn.execute(
                text("SELECT pr_detection_enabled, always_check_repos FROM github_settings")
            ).one()
        assert branch == "2701"
        assert source == "manual"
        assert repo == ""
        assert enabled is False
        assert repos == []
        assert {"release_repo_scan", "release_pull_request_dismissal"} <= set(
            inspect(engine).get_table_names()
        )

        command.downgrade(cfg, "0018")
        tables = set(inspect(engine).get_table_names())
        assert "release_repo_scan" not in tables
        assert "release_pull_request_dismissal" not in tables
        assert "branch" not in {c["name"] for c in inspect(engine).get_columns("release")}
    finally:
        engine.dispose()


def test_migration_0019_fills_branch_for_inserts_that_omit_it(scratch_db_url: str) -> None:
    """The previous app version inserts releases without `branch` while 0019 is already live."""
    cfg = _config(scratch_db_url)
    command.upgrade(cfg, "0018")
    engine = create_engine(scratch_db_url)
    try:
        user_id = uuid.uuid4()
        _seed(engine, user_id, uuid.uuid4())
        command.upgrade(cfg, "0019")
        omitted, given = uuid.uuid4(), uuid.uuid4()
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO release (id, version, status, created_by, owner_id) "
                    "VALUES (:id, '2702', 'planning', :by, :by)"
                ),
                {"id": omitted, "by": user_id},
            )
            conn.execute(
                text(
                    "INSERT INTO release (id, version, status, created_by, owner_id, branch) "
                    "VALUES (:id, '2703', 'planning', :by, :by, 'release/2703-hotfix')"
                ),
                {"id": given, "by": user_id},
            )
        with engine.connect() as conn:
            branches = dict(conn.execute(text("SELECT id, branch FROM release")).all())
        assert branches[omitted] == "2702"
        assert branches[given] == "release/2703-hotfix"

        command.downgrade(cfg, "0018")
        with engine.connect() as conn:
            left = conn.execute(
                text("SELECT count(*) FROM pg_proc WHERE proname = 'release_default_branch'")
            ).scalar_one()
        assert left == 0
    finally:
        engine.dispose()


def test_migration_0019_downgrade_refuses_detected_prs(scratch_db_url: str) -> None:
    cfg = _config(scratch_db_url)
    command.upgrade(cfg, "0018")
    engine = create_engine(scratch_db_url)
    try:
        user_id, release_id = uuid.uuid4(), uuid.uuid4()
        _seed(engine, user_id, release_id)
        command.upgrade(cfg, "0019")
        with engine.begin() as conn:
            conn.execute(
                text("UPDATE release_pull_request SET source = 'detected', added_by = NULL")
            )
        with pytest.raises(RuntimeError, match="detected"):
            command.downgrade(cfg, "0018")
    finally:
        engine.dispose()
