import traceback
import uuid

import pytest
from sqlalchemy import Engine, inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session

from release_manager.config import Settings
from release_manager.db import get_engine
from release_manager.domain.roles import Role
from release_manager.models import AuditEvent, Release, ReleasePullRequest, User


def _make_user(username: str) -> User:
    return User(
        username=username,
        display_name=username.title(),
        role=Role.READER,
        password_hash="x",
    )


def _insert_audit(db: Session) -> int:
    event = AuditEvent(action="user.create", entity_type="user", entity_id=str(uuid.uuid4()))
    db.add(event)
    db.flush()
    return event.id


def test_audit_event_update_rejected(db_session: Session) -> None:
    event_id = _insert_audit(db_session)
    with pytest.raises(DBAPIError, match="append-only"):
        with db_session.begin_nested():
            db_session.execute(
                text("UPDATE audit_event SET action = 'x' WHERE id = :id"), {"id": event_id}
            )


def test_audit_event_delete_rejected(db_session: Session) -> None:
    event_id = _insert_audit(db_session)
    with pytest.raises(DBAPIError, match="append-only"):
        with db_session.begin_nested():
            db_session.execute(text("DELETE FROM audit_event WHERE id = :id"), {"id": event_id})


def test_username_unique(db_session: Session) -> None:
    db_session.add(_make_user("bob"))
    db_session.flush()
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(_make_user("bob"))
            db_session.flush()


def test_audit_event_truncate_rejected(db_session: Session) -> None:
    with pytest.raises(DBAPIError, match="append-only"):
        with db_session.begin_nested():
            db_session.execute(text("TRUNCATE audit_event"))


def test_username_must_be_lower_case_in_the_database(db_session: Session) -> None:
    with pytest.raises(IntegrityError, match="ck_user_username_lower"):
        with db_session.begin_nested():
            db_session.add(_make_user("MixedCase"))
            db_session.flush()


def test_orm_metadata_matches_migrations(migrated_engine: Engine) -> None:
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext

    from release_manager.models import Base

    with migrated_engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
    assert diff == []


def test_github_settings_single_row(db_session: Session) -> None:
    rows = db_session.execute(text("SELECT id, recheck_minutes FROM github_settings")).all()
    assert [tuple(r) for r in rows] == [(1, 2)]
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.execute(text("INSERT INTO github_settings (id) VALUES (2)"))
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.execute(text("UPDATE github_settings SET recheck_minutes = 61"))
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.execute(text("UPDATE github_settings SET recheck_minutes = 0"))


def test_system_settings_single_row(db_session: Session) -> None:
    rows = db_session.execute(
        text(
            "SELECT id, row_version, app_url, email_provider, email_from,"
            " resend_api_key_ciphertext, ses_access_key_id, ses_secret_access_key_ciphertext,"
            " ses_region, updated_by, updated_at FROM system_settings"
        )
    ).all()
    assert [tuple(r) for r in rows] == [(1, 1) + (None,) * 9]
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.execute(text("INSERT INTO system_settings (id) VALUES (2)"))


def test_system_settings_provider_values(db_session: Session) -> None:
    for provider in ("off", "resend", "ses"):
        with db_session.begin_nested():
            db_session.execute(
                text("UPDATE system_settings SET email_provider = :p"), {"p": provider}
            )
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.execute(text("UPDATE system_settings SET email_provider = 'smtp'"))


def test_pull_request_status_values(db_session: Session) -> None:
    user = _make_user("sam.okafor")
    db_session.add(user)
    db_session.flush()
    release = Release(
        version="9001", branch="9001", status="planning", created_by=user.id, owner_id=user.id
    )
    db_session.add(release)
    db_session.flush()

    def pr(number: int, status: str | None) -> ReleasePullRequest:
        return ReleasePullRequest(
            release_id=release.id,
            owner="example-org",
            repo="core",
            number=number,
            ref_key=f"example-org/core#{number}",
            url=f"https://github.com/example-org/core/pull/{number}",
            added_by=user.id,
            status=status,
        )

    fresh = pr(1, None)
    db_session.add(fresh)
    db_session.flush()
    assert fresh.status is None and fresh.status_checked_at is None and fresh.merged_at is None
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.add(pr(2, "draft"))
        db_session.flush()


@pytest.mark.parametrize(
    ("table", "column"),
    [
        ("runbook_step", "release_component_id"),
        ("release_component_destination", "release_destination_id"),
        ("release_destination", "destination_id"),
    ],
)
def test_runbook_foreign_keys_are_indexed(migrated_engine: Engine, table: str, column: str) -> None:
    """Foreign keys no other index leads with; cascades and RESTRICT checks look rows up by them."""
    leading = [ix["column_names"][0] for ix in inspect(migrated_engine).get_indexes(table)]
    assert column in leading


def test_engines_hide_bound_parameters(settings: Settings) -> None:
    """A DBAPI error must not carry [parameters: ...] (password hashes) into logs."""
    engine = get_engine(settings)
    try:
        assert engine.hide_parameters is True
        secret_hash = "$argon2id$v=19$m=1,t=1,p=1$SECRETHASHVALUE"  # noqa: S105
        too_long = User(
            username="x" * 100, display_name="d", role=Role.READER, password_hash=secret_hash
        )
        with pytest.raises(DBAPIError) as caught, Session(engine) as session:
            session.add(too_long)
            session.flush()
        rendered = str(caught.value) + "".join(traceback.format_exception(caught.value))
        assert "SECRETHASHVALUE" not in rendered
        assert "[parameters:" not in rendered
    finally:
        engine.dispose()
