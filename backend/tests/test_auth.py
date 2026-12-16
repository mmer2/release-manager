from datetime import UTC, datetime, timedelta

import pytest
import time_machine
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from factories import DEFAULT_PASSWORD, make_user
from factories import login as do_login
from release_manager.domain import audit_actions
from release_manager.domain.roles import Permission, Role
from release_manager.models.audit import AuditEvent
from release_manager.models.user import User
from release_manager.services import passwords
from release_manager.services.rate_limit import SlidingWindowLimiter

GENERIC = "Invalid username or password."
LOGIN = "/api/v1/auth/login"
BAD = "wrong-wrong-wrong"


def _audit_count(db: Session, action: str) -> int:
    return db.execute(
        select(func.count()).select_from(AuditEvent).where(AuditEvent.action == action)
    ).scalar_one()


def test_login_success_sets_cookie_and_audits(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    response = client.post(LOGIN, json={"username": "alice", "password": DEFAULT_PASSWORD})
    assert response.status_code == 200
    cookie = response.headers["set-cookie"].lower()
    assert "rm_session=" in cookie
    assert "httponly" in cookie
    assert "samesite=lax" in cookie
    assert "secure" not in cookie
    assert "path=/" in cookie
    assert f"max-age={7 * 24 * 3600}" in cookie
    assert _audit_count(db_session, audit_actions.AUTH_LOGIN_SUCCEEDED) == 1


def test_login_is_case_insensitive(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    response = client.post(LOGIN, json={"username": "ALICE", "password": DEFAULT_PASSWORD})
    assert response.status_code == 200


def test_login_wrong_password_generic_message(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    wrong = client.post(LOGIN, json={"username": "alice", "password": BAD})
    unknown = client.post(LOGIN, json={"username": "ghost", "password": BAD})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert wrong.json()["error"] == {"code": "invalid_credentials", "message": GENERIC}


def test_overlong_password_is_generic_failure(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    response = client.post(LOGIN, json={"username": "alice", "password": "x" * 129})
    assert response.status_code == 401
    assert response.json()["error"]["message"] == GENERIC


def test_lockout_after_five_failures(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    start = datetime.now(UTC)
    with time_machine.travel(start, tick=False) as traveller:
        for _ in range(5):
            r = client.post(LOGIN, json={"username": "alice", "password": BAD})
            assert r.status_code == 401
        good = client.post(LOGIN, json={"username": "alice", "password": DEFAULT_PASSWORD})
        assert good.status_code == 401
        assert good.json()["error"]["message"] == GENERIC
        assert _audit_count(db_session, audit_actions.AUTH_LOCKED_OUT) == 1
        locked = db_session.execute(select(User)).scalar_one()
        assert locked.failed_login_count == 5
        assert locked.locked_until == start + timedelta(minutes=15)
        traveller.move_to(start + timedelta(minutes=15, seconds=1))
        ok = client.post(LOGIN, json={"username": "alice", "password": DEFAULT_PASSWORD})
        assert ok.status_code == 200
    user = db_session.execute(select(User)).scalar_one()
    assert user.failed_login_count == 0
    assert user.locked_until is None


def test_failed_login_audit_persists(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    r = client.post(LOGIN, json={"username": "ghost", "password": "nope-nope-nope"})
    assert r.status_code == 401
    # The 401 path rolled the session back; only committed rows are visible.
    row = db_session.execute(
        select(AuditEvent).where(AuditEvent.action == audit_actions.AUTH_LOGIN_FAILED)
    ).scalar_one()
    assert row.changes == {"username": "ghost"}


def test_locked_path_runs_dummy_verification(
    client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_user(db_session)
    for _ in range(5):
        client.post(LOGIN, json={"username": "alice", "password": BAD})
    calls: list[tuple[str, str]] = []
    real = passwords.verify_password

    def spy(plain: str, hashed: str) -> bool:
        calls.append((plain, hashed))
        return real(plain, hashed)

    monkeypatch.setattr(passwords, "verify_password", spy)
    r = client.post(LOGIN, json={"username": "alice", "password": DEFAULT_PASSWORD})
    assert r.status_code == 401
    assert calls == [(DEFAULT_PASSWORD, passwords.DUMMY_HASH)]


def test_login_rotates_incoming_session(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    do_login(client, "alice")
    first = client.cookies.get("rm_session")
    assert first
    do_login(client, "alice")
    second = client.cookies.get("rm_session")
    assert second and second != first
    assert client.get("/api/v1/auth/me").status_code == 200
    client.cookies.clear()
    client.cookies.set("rm_session", first)
    assert client.get("/api/v1/auth/me").status_code == 401


def test_limiter_drops_idle_keys() -> None:
    limiter = SlidingWindowLimiter(max_hits=2, window=timedelta(minutes=5))
    start = datetime.now(UTC)
    with time_machine.travel(start, tick=False) as traveller:
        assert limiter.hit("a")
        traveller.move_to(start + timedelta(minutes=5, seconds=1))
        assert limiter.hit("b")
        assert "a" not in limiter._hits


def test_locked_audit_reason(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    for _ in range(6):
        client.post(LOGIN, json={"username": "alice", "password": BAD})
    reasons = (
        db_session.execute(
            select(AuditEvent.changes).where(AuditEvent.action == audit_actions.AUTH_LOGIN_FAILED)
        )
        .scalars()
        .all()
    )
    assert {"reason": "locked"} in reasons


def test_rate_limit_per_ip(client: TestClient) -> None:
    for _ in range(20):
        r = client.post(LOGIN, json={"username": "ghost", "password": BAD})
        assert r.status_code == 401
    r = client.post(LOGIN, json={"username": "ghost", "password": BAD})
    assert r.status_code == 429
    assert r.json()["error"]["code"] == "rate_limited"


def test_me_requires_session(client: TestClient) -> None:
    r = client.get("/api/v1/auth/me")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthenticated"


def test_me_returns_permissions_and_csrf(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = do_login(client, "alice")
    r = client.get("/api/v1/auth/me")
    assert r.status_code == 200
    body = r.json()
    assert body["username"] == "alice"
    assert body["role"] == "admin"
    assert body["permissions"] == sorted(p.value for p in Permission)
    assert len(body["permissions"]) == 11  # every Permission, manage_system included
    assert len(body["csrf_token"]) == 64
    int(body["csrf_token"], 16)
    assert body["csrf_token"] == csrf
    assert body["must_change_password"] is False


def test_me_allowed_while_password_change_pending(client: TestClient, db_session: Session) -> None:
    make_user(db_session, role=Role.READER, must_change_password=True)
    do_login(client, "alice")
    r = client.get("/api/v1/auth/me")
    assert r.status_code == 200
    assert r.json()["must_change_password"] is True


def test_session_idle_expiry(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    start = datetime.now(UTC)
    with time_machine.travel(start, tick=False) as traveller:
        do_login(client, "alice")
        traveller.move_to(start + timedelta(hours=11, minutes=59))
        assert client.get("/api/v1/auth/me").status_code == 200
        traveller.move_to(start + timedelta(hours=23, minutes=59))
        assert client.get("/api/v1/auth/me").status_code == 401


def test_session_idle_expiry_exact_boundary(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    start = datetime.now(UTC)
    with time_machine.travel(start, tick=False) as traveller:
        do_login(client, "alice")
        traveller.move_to(start + timedelta(hours=12))
        assert client.get("/api/v1/auth/me").status_code == 401


def test_session_absolute_expiry(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    start = datetime.now(UTC)
    with time_machine.travel(start, tick=False) as traveller:
        do_login(client, "alice")
        for step in range(1, 28):
            traveller.move_to(start + timedelta(hours=6 * step))
            assert client.get("/api/v1/auth/me").status_code == 200
        traveller.move_to(start + timedelta(days=7))
        assert client.get("/api/v1/auth/me").status_code == 401


def test_background_refresh_does_not_extend_idle(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    start = datetime.now(UTC)
    with time_machine.travel(start, tick=False) as traveller:
        do_login(client, "alice")
        traveller.move_to(start + timedelta(hours=6))
        r = client.get("/api/v1/auth/me", headers={"X-Background-Refresh": "1"})
        assert r.status_code == 200
        traveller.move_to(start + timedelta(hours=12, minutes=1))
        assert client.get("/api/v1/auth/me").status_code == 401


def test_logout_revokes(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = do_login(client, "alice")
    old_cookie = client.cookies.get("rm_session")
    assert old_cookie
    r = client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": csrf})
    assert r.status_code == 204
    assert "rm_session=" in r.headers["set-cookie"].lower()
    client.cookies.set("rm_session", old_cookie)
    assert client.get("/api/v1/auth/me").status_code == 401
    assert _audit_count(db_session, audit_actions.AUTH_LOGOUT) == 1


def test_inactive_user_cannot_login(client: TestClient, db_session: Session) -> None:
    make_user(db_session, is_active=False)
    r = client.post(LOGIN, json={"username": "alice", "password": DEFAULT_PASSWORD})
    assert r.status_code == 401
    assert r.json()["error"]["message"] == GENERIC
