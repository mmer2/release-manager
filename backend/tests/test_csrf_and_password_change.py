from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from factories import DEFAULT_PASSWORD, login, make_user
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent

LOGOUT = "/api/v1/auth/logout"
CHANGE = "/api/v1/auth/change-password"
NEW_PASSWORD = "a-brand-new-passphrase"  # noqa: S105 (test fixture value)


def test_mutation_without_csrf_403(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    login(client, "alice")
    r = client.post(LOGOUT)
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "csrf_failed"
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
    assert NEW_PASSWORD not in str(rows[0].__dict__)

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
    r = client.post(
        CHANGE,
        json={"current_password": DEFAULT_PASSWORD, "new_password": "short"},
        headers={"X-CSRF-Token": csrf},
    )
    assert r.status_code == 422
    error = r.json()["error"]
    assert error["code"] == "weak_password"
    assert error["fields"][0]["field"] == "new_password"


def test_change_password_same_as_current_rejected(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client, "alice")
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
