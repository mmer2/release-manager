"""Migration 0015: GitHub PR links become PRs, other links stay put, and the Git branch goes."""

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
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
    name = f"{base.database}_pull_request_migration"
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


def _at(minute: int) -> datetime:
    return datetime(2026, 12, 1, 9, minute, tzinfo=UTC)


def test_migration_copies_github_pr_links_and_drops_branch(scratch_db_url: str) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", scratch_db_url.replace("%", "%%"))
    command.upgrade(cfg, "0014")
    engine = create_engine(scratch_db_url)
    try:
        user_id, release_id = uuid.uuid4(), uuid.uuid4()
        links = [
            ("https://github.com/example-org/core/pull/7/files", 1),
            ("https://github.com/Example-Org/Core/pull/7", 2),  # the same PR again
            ("https://github.com/example-org/core/tree/2523", 3),  # a branch, not a PR
            ("https://jira.example.com/x", 4),
            ("https://github.com/example-org/secrets/pull/217", 5),
        ]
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
                    "INSERT INTO release (id, version, status, git_branch, created_by, owner_id) "
                    "VALUES (:id, '2523', 'planning', 'release/2523', :by, :by)"
                ),
                {"id": release_id, "by": user_id},
            )
            for url, minute in links:
                conn.execute(
                    text(
                        "INSERT INTO release_link (id, release_id, label, url, created_at) "
                        "VALUES (:id, :release, 'PR', :url, :at)"
                    ),
                    {"id": uuid.uuid4(), "release": release_id, "url": url, "at": _at(minute)},
                )

        command.upgrade(cfg, "0015")

        with engine.connect() as conn:
            rows = conn.execute(
                text(
                    "SELECT release_id, owner, repo, number, ref_key, url, added_by, created_at "
                    "FROM release_pull_request ORDER BY created_at"
                )
            ).all()
            link_count = conn.execute(text("SELECT count(*) FROM release_link")).scalar_one()
        assert [tuple(r) for r in rows] == [
            (
                release_id,
                "example-org",
                "core",
                7,
                "example-org/core#7",
                "https://github.com/example-org/core/pull/7",
                user_id,
                _at(1),
            ),
            (
                release_id,
                "example-org",
                "secrets",
                217,
                "example-org/secrets#217",
                "https://github.com/example-org/secrets/pull/217",
                user_id,
                _at(5),
            ),
        ]
        assert link_count == 5

        def branch() -> str:
            with engine.connect() as conn:
                return conn.execute(
                    text("SELECT git_branch FROM release WHERE id = :id"), {"id": release_id}
                ).scalar_one()

        # Expand, then contract: the app instance still serving during a deploy reads
        # git_branch, so this revision keeps the column (and its values); a later one drops it.
        assert branch() == "release/2523"

        command.downgrade(cfg, "0014")
        inspector = inspect(engine)
        assert "release_pull_request" not in inspector.get_table_names()
        assert branch() == "release/2523"
    finally:
        engine.dispose()


def test_migration_0017_drops_branch(scratch_db_url: str) -> None:
    """Contract step: shipped only once no deployed app reads release.git_branch."""
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", scratch_db_url.replace("%", "%%"))
    command.upgrade(cfg, "0017")
    engine = create_engine(scratch_db_url)
    try:

        def columns() -> set[str]:
            return {c["name"] for c in inspect(engine).get_columns("release")}

        assert "git_branch" not in columns()
        # Down again restores the column, empty: the old values aren't recoverable.
        command.downgrade(cfg, "0016")
        assert "git_branch" in columns()
    finally:
        engine.dispose()
