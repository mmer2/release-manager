from collections.abc import Iterator
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from factories import DEFAULT_PASSWORD, login, make_user
from release_manager.clock import utcnow
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.session import UserSession
from release_manager.models.user import User
from release_manager.services.rate_limit import password_change_limiter

LOGOUT = "/api/v1/auth/logout"
CHANGE = "/api/v1/auth/change-password"
NEW_PASSWORD = "a-brand-new-passphrase"  # noqa: S105 (test fixture value)
WRONG = "wrong-wrong-wrong"


def _state(db: Session) -> tuple[str, int]:
    db.expire_all()
    user = db.execute(select(User)).scalar_one()
    count = db.execute(select(func.count()).select_from(UserSession)).scalar_one()
    return user.password_hash, count


def _assert_unchanged(db: Session, before: tuple[str, int]) -> None:
    assert _state(db) == before
    live = db.execute(
        select(func.count()).select_from(UserSession).where(UserSession.revoked_at.is_(None))
    ).scalar_one()
    assert live == 1


def _attempt(client: TestClient, csrf: str, current: str) -> int:
    return client.post(
        CHANGE,
        json={"current_password": current, "new_password": NEW_PASSWORD},
        headers={"X-CSRF-Token": csrf},
    ).status_code


def _count(db: Session, action: str) -> int:
    return db.execute(
        select(func.count()).select_from(AuditEvent).where(AuditEvent.action == action)
    ).scalar_one()


def test_mutation_without_csrf_403(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    login(client, "alice")
    before = db_session.execute(select(UserSession.last_seen_at)).scalar_one()
    r = client.post(LOGOUT)
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "csrf_failed"
    db_session.expire_all()
    assert db_session.execute(select(UserSession.last_seen_at)).scalar_one() == before
    assert client.get("/api/v1/auth/me").status_code == 200


def test_mutation_with_wrong_csrf_403(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    login(client, "alice")
    r = client.post(LOGOUT, headers={"X-CSRF-Token": "0" * 64})
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "csrf_failed"


def test_non_json_post_rejected_415(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    r = client.post(LOGOUT, data={"a": "b"}, headers={"X-CSRF-Token": csrf})
    assert r.status_code == 415
    assert r.json()["error"] == {
        "code": "unsupported_media_type",
        "message": "Send the request body as JSON.",
    }
    assert "x-request-id" in r.headers
    assert "content-security-policy" in r.headers


def test_json_with_charset_accepted(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    r = client.post(
        LOGOUT,
        content=b"{}",
        headers={"X-CSRF-Token": csrf, "Content-Type": "application/json; charset=utf-8"},
    )
    assert r.status_code == 204


def test_chunked_body_without_content_length_rejected_415(
    client: TestClient, db_session: Session
) -> None:
    make_user(db_session)
    csrf = login(client, "alice")

    def body() -> Iterator[bytes]:
        yield b"a=b"

    r = client.post(
        LOGOUT,
        content=body(),
        headers={"X-CSRF-Token": csrf, "Content-Type": "application/x-www-form-urlencoded"},
    )
    assert r.status_code == 415


def test_text_plain_json_body_rejected_415(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    r = client.post(
        LOGOUT, content=b"{}", headers={"X-CSRF-Token": csrf, "Content-Type": "text/plain"}
    )
    assert r.status_code == 415


def test_media_type_is_case_insensitive(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    r = client.post(
        LOGOUT, content=b"{}", headers={"X-CSRF-Token": csrf, "Content-Type": "Application/JSON"}
    )
    assert r.status_code == 204


def test_change_password_rotates_session(client: TestClient, db_session: Session) -> None:
    make_user(db_session, must_change_password=True)
    csrf = login(client, "alice")
    old_cookie = client.cookies.get("rm_session")
    r = client.post(
        CHANGE,
        json={"current_password": DEFAULT_PASSWORD, "new_password": NEW_PASSWORD},
        headers={"X-CSRF-Token": csrf},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["must_change_password"] is False
    assert body["csrf_token"] != csrf
    new_cookie = client.cookies.get("rm_session")
    assert new_cookie and new_cookie != old_cookie
    assert client.get("/api/v1/auth/me").status_code == 200

    client.cookies.clear()
    client.cookies.set("rm_session", old_cookie)
    assert client.get("/api/v1/auth/me").status_code == 401

    rows = (
        db_session.execute(
            select(AuditEvent).where(AuditEvent.action == audit_actions.AUTH_PASSWORD_CHANGED)
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1
    assert rows[0].changes is None

    client.cookies.clear()
    login(client, "alice", NEW_PASSWORD)


def test_change_password_wrong_current_401(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    r = client.post(
        CHANGE,
        json={"current_password": "not-the-password!", "new_password": NEW_PASSWORD},
        headers={"X-CSRF-Token": csrf},
    )
    assert r.status_code == 401
    assert r.json()["error"] == {
        "code": "invalid_credentials",
        "message": "Current password is incorrect.",
    }


def test_change_password_weak_rejected_422(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    before = _state(db_session)
    r = client.post(
        CHANGE,
        json={"current_password": DEFAULT_PASSWORD, "new_password": "short"},
        headers={"X-CSRF-Token": csrf},
    )
    assert r.status_code == 422
    error = r.json()["error"]
    assert error["code"] == "weak_password"
    assert error["fields"][0]["field"] == "new_password"
    _assert_unchanged(db_session, before)


def test_change_password_same_as_current_rejected(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    before = _state(db_session)
    r = client.post(
        CHANGE,
        json={"current_password": DEFAULT_PASSWORD, "new_password": DEFAULT_PASSWORD},
        headers={"X-CSRF-Token": csrf},
    )
    assert r.status_code == 422
    error = r.json()["error"]
    assert error["code"] == "weak_password"
    assert error["fields"] == [
        {"field": "new_password", "message": "Choose a password different from your current one."}
    ]
    _assert_unchanged(db_session, before)


def test_wrong_current_password_locks_and_revokes_sessions(
    client: TestClient, db_session: Session
) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    cookie = client.cookies.get("rm_session")
    for _ in range(5):
        assert _attempt(client, csrf, WRONG) == 401
    # Real query after the 401s: rows survived the handler exceptions.
    assert _count(db_session, audit_actions.AUTH_PASSWORD_CHANGE_FAILED) == 5
    assert _count(db_session, audit_actions.AUTH_LOCKED_OUT) == 1
    db_session.expire_all()
    user = db_session.execute(select(User)).scalar_one()
    assert user.failed_login_count == 5
    assert user.locked_until is not None
    client.cookies.clear()
    client.cookies.set("rm_session", cookie)
    assert client.get("/api/v1/auth/me").status_code == 401


def test_locked_user_with_correct_current_password_rejected(
    client: TestClient, db_session: Session
) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    user = db_session.execute(select(User)).scalar_one()
    user.locked_until = utcnow() + timedelta(minutes=10)
    db_session.commit()
    before = _state(db_session)
    r = client.post(
        CHANGE,
        json={"current_password": DEFAULT_PASSWORD, "new_password": NEW_PASSWORD},
        headers={"X-CSRF-Token": csrf},
    )
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_credentials"
    assert _state(db_session)[0] == before[0]


def test_successful_change_resets_failure_counter(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    assert _attempt(client, csrf, WRONG) == 401
    assert _attempt(client, csrf, DEFAULT_PASSWORD) == 200
    db_session.expire_all()
    user = db_session.execute(select(User)).scalar_one()
    assert user.failed_login_count == 0
    assert user.locked_until is None


def test_change_password_rate_limited_429(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
    user = db_session.execute(select(User)).scalar_one()
    for _ in range(20):
        assert password_change_limiter.hit(str(user.id))
    assert _attempt(client, csrf, DEFAULT_PASSWORD) == 429
