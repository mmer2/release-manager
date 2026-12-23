import io
import json
import logging
import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import Engine, create_engine, delete, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from conftest import TEST_DATABASE_URL
from release_manager import cli
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.user import User

STRONG = "correct-horse-battery"
PREFIX = "cli-test-"


CLI_SCHEMA = "cli_test"


@pytest.fixture(scope="session")
def cli_database_url(migrated_engine: Engine) -> Iterator[str]:
    """A throwaway schema for the CLI tests.

    The CLI commits for real and audit_event is append-only, so running against the shared
    test schema would leave audit rows that break other tests' global counts.
    """
    with migrated_engine.begin() as conn:
        conn.execute(text(f"DROP SCHEMA IF EXISTS {CLI_SCHEMA} CASCADE"))
        conn.execute(text(f"CREATE SCHEMA {CLI_SCHEMA}"))
    sep = "&" if "?" in TEST_DATABASE_URL else "?"
    url = f"{TEST_DATABASE_URL}{sep}options=-csearch_path%3D{CLI_SCHEMA}"
    previous = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = url
    try:
        assert cli.main(["migrate"]) == 0
    finally:
        if previous is None:
            del os.environ["DATABASE_URL"]
        else:
            os.environ["DATABASE_URL"] = previous
    yield url
    with migrated_engine.begin() as conn:
        conn.execute(text(f"DROP SCHEMA IF EXISTS {CLI_SCHEMA} CASCADE"))


@pytest.fixture
def cli_env(cli_database_url: str, monkeypatch: pytest.MonkeyPatch) -> Iterator[Engine]:
    monkeypatch.setenv("DATABASE_URL", cli_database_url)
    monkeypatch.delenv("SECRET_KEY", raising=False)
    engine = create_engine(cli_database_url)

    def purge() -> None:
        with Session(engine) as s:
            s.execute(delete(User))
            s.commit()

    purge()
    yield engine
    purge()
    engine.dispose()


def _run(monkeypatch: pytest.MonkeyPatch, args: list[str], stdin: str = "") -> int:
    monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    return cli.main(args)


def _create_args(username: str, *extra: str) -> list[str]:
    return [
        "create-admin",
        "--username",
        username,
        "--display-name",
        "  CLI Admin ",
        "--password-stdin",
        *extra,
    ]


def test_create_admin_from_stdin(
    cli_env: Engine, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    code = _run(monkeypatch, _create_args(f"{PREFIX}One".upper()), STRONG + "\r\n")
    assert code == 0
    assert capsys.readouterr().out.strip() == f"Created Administrator '{PREFIX}one'."
    with Session(cli_env) as s:
        user = s.scalars(select(User).where(User.username == f"{PREFIX}one")).one()
        assert user.role == Role.ADMIN
        assert user.must_change_password is False
        assert user.display_name == "CLI Admin"
        events = list(
            s.scalars(
                select(AuditEvent).where(
                    AuditEvent.action == "user.created",
                    AuditEvent.entity_id == str(user.id),
                )
            )
        )
    assert len(events) == 1
    assert events[0].actor_user_id is None
    assert events[0].changes is not None
    assert events[0].changes["source"] == "cli"
    assert "password" not in json.dumps(events[0].changes)


def test_create_admin_refuses_second_admin(
    cli_env: Engine, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    assert _run(monkeypatch, _create_args(f"{PREFIX}a"), STRONG) == 0
    capsys.readouterr()
    assert _run(monkeypatch, _create_args(f"{PREFIX}b"), STRONG) == 1
    err = capsys.readouterr().err
    assert "An active Administrator already exists. Use --force to create another." in err
    assert _run(monkeypatch, _create_args(f"{PREFIX}b", "--force"), STRONG) == 0


def test_create_admin_existing_username(
    cli_env: Engine, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    assert _run(monkeypatch, _create_args(f"{PREFIX}dup"), STRONG) == 0
    capsys.readouterr()
    assert _run(monkeypatch, _create_args(f"{PREFIX}dup", "--force"), STRONG) == 1
    assert f"User '{PREFIX}dup' already exists." in capsys.readouterr().err


def test_create_admin_rejects_weak_password(
    cli_env: Engine, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    assert _run(monkeypatch, _create_args(f"{PREFIX}weak"), "short") == 1
    assert "Use at least 12 characters." in capsys.readouterr().err
    with Session(cli_env) as s:
        assert s.scalar(select(User.id).where(User.username == f"{PREFIX}weak")) is None


@pytest.mark.parametrize("username", ["ab", "bad name!", "x" * 65])
def test_create_admin_rejects_bad_username(
    cli_env: Engine,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    username: str,
) -> None:
    assert _run(monkeypatch, _create_args(username), STRONG) == 1
    assert "username" in capsys.readouterr().err.lower()


def test_create_admin_rejects_blank_display_name(
    cli_env: Engine, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    args = [
        "create-admin",
        "--username",
        f"{PREFIX}dn",
        "--display-name",
        "   ",
        "--password-stdin",
    ]
    assert _run(monkeypatch, args, STRONG) == 1
    assert "display name" in capsys.readouterr().err.lower()


def test_create_admin_interactive_mismatch(
    cli_env: Engine, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    answers = iter([STRONG, STRONG + "x"])
    monkeypatch.setattr("getpass.getpass", lambda prompt="": next(answers))
    args = ["create-admin", "--username", f"{PREFIX}mm", "--display-name", "X"]
    assert cli.main(args) == 1
    assert "Passwords do not match." in capsys.readouterr().err


def test_create_admin_needs_only_database_url(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert _run(monkeypatch, _create_args(f"{PREFIX}nourl"), STRONG) == 1
    assert "DATABASE_URL is not set." in capsys.readouterr().err


def test_migrate_needs_database_url(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert cli.main(["migrate"]) == 1
    assert "DATABASE_URL is not set." in capsys.readouterr().err


def test_migrate_runs_without_secret_key(
    migrated_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    monkeypatch.delenv("SECRET_KEY", raising=False)
    assert cli.main(["migrate"]) == 0  # already at head: proves no SECRET_KEY is read


def test_export_openapi_deterministic(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    for var in ("DATABASE_URL", "SECRET_KEY"):
        monkeypatch.delenv(var, raising=False)
    first, second = tmp_path / "a.json", tmp_path / "b.json"
    assert cli.main(["export-openapi", "--output", str(first)]) == 0
    assert cli.main(["export-openapi", "--output", str(second)]) == 0
    assert first.read_bytes() == second.read_bytes()
    text = first.read_text(encoding="utf-8")
    assert text.endswith("}\n")
    assert "/api/v1/users" in json.loads(text)["paths"]


def test_serve_configures_json_logging_for_uvicorn(
    settings: object, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    monkeypatch.setenv("SECRET_KEY", "test-secret-key-0123456789-abcdefghij")
    cli.get_settings.cache_clear()
    captured: dict[str, object] = {}
    monkeypatch.setattr(cli.uvicorn, "run", lambda app, **kw: captured.update(kw))
    assert cli.main(["serve"]) == 0
    assert captured["log_config"] is None
    assert captured["proxy_headers"] is True
    assert captured["forwarded_allow_ips"] == "127.0.0.1"
    assert captured["server_header"] is False
    for name in ("uvicorn.error", "uvicorn.access"):
        lg = logging.getLogger(name)
        assert lg.propagate and not lg.handlers
    cli.get_settings.cache_clear()


def test_short_secret_key_reports_field_not_value(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    monkeypatch.setenv("SECRET_KEY", "short-but-secret")
    cli.get_settings.cache_clear()
    try:
        assert cli.main(["serve"]) == 1
    finally:
        cli.get_settings.cache_clear()
    captured = capsys.readouterr()
    assert "Configuration error" in captured.err
    assert "SECRET_KEY" in captured.err
    assert "short-but-secret" not in captured.err + captured.out
    assert "Traceback" not in captured.err


def test_database_error_is_reported_without_parameters(
    cli_env: Engine, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def boom(*_: object, **__: object) -> None:
        raise IntegrityError(
            "INSERT INTO user ...", {"password_hash": "SECRETHASH"}, Exception("x")
        )

    monkeypatch.setattr(cli.audit, "record", boom)
    assert _run(monkeypatch, _create_args(f"{PREFIX}race"), STRONG) == 1
    err = capsys.readouterr().err
    assert err.strip() == "Database error: IntegrityError"
    assert "SECRETHASH" not in err
