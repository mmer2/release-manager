import argparse
import getpass
import json
import sys
from collections.abc import Sequence
from pathlib import Path

import uvicorn
from alembic import command
from alembic.config import Config
from pydantic import SecretStr, ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from release_manager.app import create_app
from release_manager.config import Settings, get_settings, load_database_url
from release_manager.domain import audit_actions
from release_manager.domain.identity import (
    InvalidIdentity,
    normalize_display_name,
    normalize_username,
)
from release_manager.domain.roles import Role
from release_manager.errors import DomainError
from release_manager.logging_setup import configure_logging
from release_manager.models.user import User
from release_manager.services import audit, passwords

BACKEND_DIR = Path(__file__).resolve().parents[2]


class CliError(Exception):
    """A user-facing failure: message to stderr, exit code 1."""


def _validate_username(raw: str) -> str:
    try:
        return normalize_username(raw)
    except InvalidIdentity as exc:
        raise CliError(f"Invalid username. {exc}") from exc


def _validate_display_name(raw: str) -> str:
    try:
        return normalize_display_name(raw)
    except InvalidIdentity as exc:
        raise CliError(f"Invalid display name. {exc}") from exc


def _read_password(from_stdin: bool) -> str:
    if from_stdin:
        line = sys.stdin.readline()
        # Strip only the line terminator; spaces may be part of the password.
        return line.removesuffix("\n").removesuffix("\r")
    first = getpass.getpass("Password: ")
    if first != getpass.getpass("Confirm password: "):
        raise CliError("Passwords do not match.")
    return first


def _create_admin(args: argparse.Namespace) -> int:
    username = _validate_username(args.username)
    display_name = _validate_display_name(args.display_name)
    password = _read_password(args.password_stdin)
    try:
        passwords.validate_new_password(password, username=username)
    except DomainError as exc:
        raise CliError(exc.message) from exc

    # hide_parameters: DBAPI errors would otherwise echo the password hash being inserted.
    engine = create_engine(load_database_url(), hide_parameters=True)
    try:
        with Session(engine) as db:
            if db.scalar(select(User.id).where(User.username == username)) is not None:
                raise CliError(f"User '{username}' already exists.")
            has_admin = db.scalar(
                select(User.id).where(User.role == Role.ADMIN, User.is_active.is_(True)).limit(1)
            )
            if has_admin is not None and not args.force:
                raise CliError(
                    "An active Administrator already exists. Use --force to create another."
                )
            user = User(
                username=username,
                display_name=display_name,
                role=Role.ADMIN,
                password_hash=passwords.hash_password(password),
                must_change_password=False,
                is_active=True,
            )
            db.add(user)
            db.flush()
            audit.record(
                db,
                actor_id=None,
                action=audit_actions.USER_CREATED,
                entity_type="user",
                entity_id=str(user.id),
                changes={
                    "username": username,
                    "display_name": display_name,
                    "role": Role.ADMIN,
                    "source": "cli",
                },
            )
            db.commit()
    finally:
        engine.dispose()
    print(f"Created Administrator '{username}'.")
    return 0


def _migrate(_: argparse.Namespace) -> int:
    url = load_database_url()
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.upgrade(cfg, "head")
    return 0


def _export_openapi(args: argparse.Namespace) -> int:
    # Placeholder settings: the app never connects while being built, and CI has no secrets.
    settings = Settings(
        database_url="postgresql+psycopg://placeholder:placeholder@localhost/placeholder",
        secret_key=SecretStr("openapi-export-placeholder-secret-key"),
    )
    schema = create_app(settings).openapi()
    Path(args.output).write_text(
        json.dumps(schema, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return 0


def _serve(_: argparse.Namespace) -> int:
    settings = get_settings()
    configure_logging(settings.log_level)
    # log_config=None leaves uvicorn's loggers handler-less so they propagate to our JSON root.
    uvicorn.run(
        create_app(settings),
        host="0.0.0.0",  # noqa: S104 (container entrypoint; exposure is set by the platform)
        port=8000,
        proxy_headers=True,
        forwarded_allow_ips=settings.forwarded_allow_ips,
        log_config=None,
        # Don't advertise the server software (`server: uvicorn`) to anyone probing the app.
        server_header=False,
    )
    return 0


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="release-manager")
    sub = parser.add_subparsers(dest="command", required=True)

    create = sub.add_parser("create-admin", help="Create an Administrator account.")
    create.add_argument("--username", required=True)
    create.add_argument("--display-name", required=True)
    create.add_argument(
        "--password-stdin", action="store_true", help="Read the password from one line of stdin."
    )
    create.add_argument(
        "--force", action="store_true", help="Create one even if an active Administrator exists."
    )
    create.set_defaults(handler=_create_admin)

    migrate = sub.add_parser("migrate", help="Apply database migrations (alembic upgrade head).")
    migrate.set_defaults(handler=_migrate)

    export = sub.add_parser("export-openapi", help="Write the OpenAPI schema as JSON.")
    export.add_argument("--output", required=True)
    export.set_defaults(handler=_export_openapi)

    serve = sub.add_parser("serve", help="Run the API server.")
    serve.set_defaults(handler=_serve)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    try:
        code: int = args.handler(args)
    except (CliError, RuntimeError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except ValidationError as exc:
        # Field names only: the offending values may be secrets (SECRET_KEY).
        fields = sorted({".".join(str(p) for p in e["loc"]).upper() for e in exc.errors()})
        print(f"Configuration error: invalid or missing {', '.join(fields)}.", file=sys.stderr)
        return 1
    except SQLAlchemyError as exc:
        # Never str(exc): statements and parameters can include password hashes.
        print(f"Database error: {type(exc).__name__}", file=sys.stderr)
        return 1
    return code
