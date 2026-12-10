import hashlib
from datetime import UTC, datetime, timedelta

import pytest
import time_machine
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from factories import make_user
from release_manager.domain import audit_actions
from release_manager.errors import InvalidResetLink, ValidationFailed
from release_manager.models.audit import AuditEvent
from release_manager.models.password_reset import PasswordResetToken
from release_manager.models.session import UserSession
from release_manager.models.user import User
from release_manager.services import password_reset
from release_manager.services.passwords import verify_password

START = datetime(2026, 12, 10, 9, 0, tzinfo=UTC)
NEW_PASSWORD = "a-brand-new-passphrase"  # noqa: S105 (test value)


def _user(db: Session, **kwargs: object) -> User:
    user = make_user(db, username="sam.okafor", **kwargs)  # type: ignore[arg-type]
    user.email = "sam@example.com"
    db.flush()
    return user


def _audits(db: Session, action: str) -> list[AuditEvent]:
    return list(db.scalars(select(AuditEvent).where(AuditEvent.action == action)))


def test_issue_stores_only_a_hash(db_session: Session) -> None:
    user = _user(db_session)
    raw = password_reset.issue(db_session, user)
    row = db_session.scalars(select(PasswordResetToken)).one()
    assert row.token_hash == hashlib.sha256(raw.encode()).digest()
    assert raw.encode() not in row.token_hash
    assert row.user_id == user.id
    assert row.used_at is None


def test_token_works_for_30_minutes(db_session: Session) -> None:
    user = _user(db_session)
    with time_machine.travel(START, tick=False) as traveller:
        raw = password_reset.issue(db_session, user)
        traveller.shift(timedelta(minutes=29))
        assert password_reset.find_usable(db_session, raw) is not None
        traveller.shift(timedelta(minutes=2))
        assert password_reset.find_usable(db_session, raw) is None


def test_new_token_supersedes_old(db_session: Session) -> None:
    user = _user(db_session)
    first = password_reset.issue(db_session, user)
    second = password_reset.issue(db_session, user)
    assert password_reset.find_usable(db_session, first) is None
    assert password_reset.find_usable(db_session, second) is not None


def test_unknown_token_is_not_usable(db_session: Session) -> None:
    _user(db_session)
    assert password_reset.find_usable(db_session, "no-such-token") is None
    assert password_reset.find_usable(db_session, "") is None


def test_confirm_sets_password_and_clears_flags(db_session: Session) -> None:
    user = _user(db_session, must_change_password=True)
    user.failed_login_count = 5
    user.locked_until = datetime.now(UTC) + timedelta(minutes=10)
    for i in range(2):
        db_session.add(
            UserSession(
                token_hash=bytes([i]) * 32,
                user_id=user.id,
                expires_at=datetime.now(UTC) + timedelta(days=1),
            )
        )
    db_session.flush()
    version = user.row_version
    raw = password_reset.issue(db_session, user)

    result = password_reset.confirm(db_session, raw, NEW_PASSWORD)

    assert result.id == user.id
    assert verify_password(NEW_PASSWORD, user.password_hash)
    assert user.must_change_password is False
    assert user.failed_login_count == 0
    assert user.locked_until is None
    assert user.row_version == version + 1
    open_sessions = db_session.scalar(
        select(func.count())
        .select_from(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
    )
    assert open_sessions == 0
    assert password_reset.find_usable(db_session, raw) is None
    (event,) = _audits(db_session, audit_actions.AUTH_PASSWORD_RESET_COMPLETED)
    assert event.actor_user_id == user.id
    assert event.entity_id == str(user.id)


def test_confirm_twice_fails(db_session: Session) -> None:
    raw = password_reset.issue(db_session, _user(db_session))
    password_reset.confirm(db_session, raw, NEW_PASSWORD)
    with pytest.raises(InvalidResetLink) as caught:
        password_reset.confirm(db_session, raw, "another-new-passphrase")
    assert caught.value.code == "reset_link_invalid"
    assert caught.value.status == 400
    assert str(caught.value) == "This reset link has expired or already been used."


def test_confirm_rejects_deactivated_user(db_session: Session) -> None:
    user = _user(db_session)
    before = user.password_hash
    raw = password_reset.issue(db_session, user)
    user.is_active = False
    db_session.flush()
    assert password_reset.find_usable(db_session, raw) is None
    with pytest.raises(InvalidResetLink):
        password_reset.confirm(db_session, raw, NEW_PASSWORD)
    assert user.password_hash == before


def test_confirm_applies_password_rules(db_session: Session) -> None:
    user = _user(db_session)
    raw = password_reset.issue(db_session, user)
    with pytest.raises(ValidationFailed) as caught:
        password_reset.confirm(db_session, raw, "sam.okafor")
    assert caught.value.fields[0]["field"] == "new_password"
    assert password_reset.find_usable(db_session, raw) is not None


def test_issue_audits_request_without_token(db_session: Session) -> None:
    user = _user(db_session)
    raw = password_reset.issue(db_session, user)
    (event,) = _audits(db_session, audit_actions.AUTH_PASSWORD_RESET_REQUESTED)
    assert event.actor_user_id is None
    assert event.entity_type == "user"
    assert event.entity_id == str(user.id)
    assert raw not in str(event.changes)


def test_issue_purges_old_rows(db_session: Session) -> None:
    user = _user(db_session)
    with time_machine.travel(START, tick=False) as traveller:
        old = password_reset.issue(db_session, user)
        password_reset.confirm(db_session, old, NEW_PASSWORD)
        traveller.shift(timedelta(days=2))
        recent = password_reset.issue(db_session, user)
        password_reset.confirm(db_session, recent, "second-new-passphrase")
        traveller.shift(timedelta(days=6, hours=1))
        password_reset.issue(db_session, user)
    hashes = set(db_session.scalars(select(PasswordResetToken.token_hash)))
    assert hashlib.sha256(old.encode()).digest() not in hashes
    assert hashlib.sha256(recent.encode()).digest() in hashes
