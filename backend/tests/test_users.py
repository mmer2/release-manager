import uuid
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from factories import login, make_user
from release_manager.clock import utcnow
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.session import UserSession
from release_manager.models.user import User
from release_manager.services import sessions as session_service

USERS = "/api/v1/users"
TEMP = "temporary-pass-phrase"  # noqa: S105 (test fixture value)


def _h(csrf: str) -> dict[str, str]:
    return {"X-CSRF-Token": csrf}


def _admin(client: TestClient, db: Session, name: str = "root") -> str:
    make_user(db, username=name, role=Role.ADMIN)
    return login(client, name)


def _user(db: Session, name: str) -> User:
    user = db.scalar(select(User).where(User.username == name))
    assert user is not None
    return user


def _create(client: TestClient, csrf: str, username: str = "bob", role: str = "reader") -> Any:
    return client.post(
        USERS,
        json={
            "username": username,
            "display_name": "Bob",
            "role": role,
            "temporary_password": TEMP,
            "email": f"{username}@example.com",
        },
        headers=_h(csrf),
    )


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(db.scalars(select(AuditEvent).where(AuditEvent.action == action)))


def test_create_user_forces_password_change(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    response = _create(client, csrf, "Bob")
    assert response.status_code == 201, response.text
    body = response.json()
    assert list(body) == [
        "id",
        "username",
        "display_name",
        "email",
        "role",
        "is_active",
        "must_change_password",
        "locked_until",
        "created_at",
        "row_version",
    ]
    assert body["username"] == "bob"
    assert body["must_change_password"] is True
    assert body["row_version"] == 1
    (event,) = _audits(db_session, audit_actions.USER_CREATED)
    assert event.changes == {
        "username": "bob",
        "display_name": "Bob",
        "email": "bob@example.com",
        "role": "reader",
    }
    client.cookies.clear()
    login(client, "bob", TEMP)
    assert client.get("/api/v1/auth/me").json()["must_change_password"] is True


def test_create_user_duplicate_username_case_insensitive(
    client: TestClient, db_session: Session
) -> None:
    csrf = _admin(client, db_session)
    assert _create(client, csrf, "bob").status_code == 201
    response = _create(client, csrf, "Bob")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "username_taken"
    assert response.json()["error"]["message"] == "That username is already taken."


def test_create_user_weak_password_and_bad_username(
    client: TestClient, db_session: Session
) -> None:
    csrf = _admin(client, db_session)
    weak = client.post(
        USERS,
        json={
            "username": "carol",
            "display_name": "C",
            "role": "reader",
            "temporary_password": "x",
            "email": "weak@example.com",
        },
        headers=_h(csrf),
    )
    assert weak.status_code == 422
    assert weak.json()["error"]["fields"][0]["field"] == "temporary_password"
    bad = _create(client, csrf, "no spaces!")
    assert bad.status_code == 422
    assert bad.json()["error"]["code"] == "validation_error"


def _targets() -> list[tuple[str, str, dict[str, Any] | None]]:
    uid = str(uuid.uuid4())
    return [
        ("get", USERS, None),
        (
            "post",
            USERS,
            {"username": "zed", "display_name": "Z", "role": "reader", "temporary_password": TEMP},
        ),
        ("patch", f"{USERS}/{uid}", {"row_version": 1, "is_active": False}),
        ("post", f"{USERS}/{uid}/reset-password", {"temporary_password": TEMP}),
    ]


@pytest.mark.parametrize("role", [Role.RELEASE_ADMIN, Role.CONTRIBUTOR, Role.READER])
def test_non_admin_cannot_manage_users(client: TestClient, db_session: Session, role: Role) -> None:
    make_user(db_session, username="mallory", role=role)
    csrf = login(client, "mallory")
    for method, url, body in _targets():
        response = client.request(method, url, json=body, headers=_h(csrf))
        assert response.status_code == 403, (method, url, response.text)
        assert response.json()["error"]["code"] == "forbidden"


def test_list_orders_by_username_and_unknown_id_404(
    client: TestClient, db_session: Session
) -> None:
    csrf = _admin(client, db_session, "mid")
    make_user(db_session, username="zed", role=Role.READER)
    make_user(db_session, username="abe", role=Role.READER)
    names = [u["username"] for u in client.get(USERS).json()]
    assert names == sorted(names)
    missing = client.patch(
        f"{USERS}/{uuid.uuid4()}", json={"row_version": 1, "is_active": False}, headers=_h(csrf)
    )
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "not_found"


def test_update_role_audits_diff(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    target = make_user(db_session, username="rita", role=Role.READER)
    response = client.patch(
        f"{USERS}/{target.id}",
        json={"row_version": 1, "role": "contributor"},
        headers=_h(csrf),
    )
    assert response.status_code == 200, response.text
    assert response.json()["role"] == "contributor"
    assert response.json()["row_version"] == 2
    (event,) = _audits(db_session, audit_actions.USER_UPDATED)
    assert event.changes == {"role": {"from": "reader", "to": "contributor"}}


def test_update_noop_has_no_audit_or_version_bump(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    target = make_user(db_session, username="rita", role=Role.READER)
    target.display_name = "Rita"
    db_session.flush()
    response = client.patch(
        f"{USERS}/{target.id}",
        json={"row_version": 1, "role": "reader", "display_name": " Rita "},
        headers=_h(csrf),
    )
    assert response.status_code == 200
    assert response.json()["row_version"] == 1
    assert _audits(db_session, audit_actions.USER_UPDATED) == []


def test_update_stale_row_version_409(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    target = make_user(db_session, username="rita", role=Role.READER)
    response = client.patch(
        f"{USERS}/{target.id}", json={"row_version": 7, "role": "admin"}, headers=_h(csrf)
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "stale_row_version"
    assert (
        response.json()["error"]["message"]
        == "This user was changed by someone else. Reload and try again."
    )


def test_deactivate_revokes_sessions(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="rita", role=Role.READER)
    login(client, "rita")
    target_cookie = client.cookies["rm_session"]
    client.cookies.clear()
    csrf = _admin(client, db_session)
    target = _user(db_session, "rita")
    response = client.patch(
        f"{USERS}/{target.id}", json={"row_version": 1, "is_active": False}, headers=_h(csrf)
    )
    assert response.status_code == 200
    assert response.json()["is_active"] is False
    client.cookies.clear()
    client.cookies.set("rm_session", target_cookie)
    assert client.get("/api/v1/auth/me").status_code == 401


def test_cannot_remove_last_active_admin(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    me = _user(db_session, "root")
    for payload in ({"role": "reader"}, {"is_active": False}):
        response = client.patch(
            f"{USERS}/{me.id}", json={"row_version": 1, **payload}, headers=_h(csrf)
        )
        assert response.status_code == 409, response.text
        error = response.json()["error"]
        assert error["code"] == "last_admin"
        assert error["message"] == "At least one active Administrator is required."
    make_user(db_session, username="second", role=Role.ADMIN)
    ok = client.patch(
        f"{USERS}/{me.id}", json={"row_version": 1, "role": "reader"}, headers=_h(csrf)
    )
    assert ok.status_code == 200, ok.text


def test_inactive_admin_does_not_count_as_another_admin(
    client: TestClient, db_session: Session
) -> None:
    csrf = _admin(client, db_session)
    make_user(db_session, username="dormant", role=Role.ADMIN, is_active=False)
    me = _user(db_session, "root")
    response = client.patch(
        f"{USERS}/{me.id}", json={"row_version": 1, "role": "reader"}, headers=_h(csrf)
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "last_admin"


def test_reset_password_revokes_and_forces_change(client: TestClient, db_session: Session) -> None:
    target = make_user(db_session, username="rita", role=Role.READER)
    target.failed_login_count = 5
    target.locked_until = utcnow() + timedelta(minutes=10)
    db_session.flush()
    csrf = _admin(client, db_session)
    session_service.create(db_session, target, client.app.state.settings)  # type: ignore[attr-defined]
    response = client.post(
        f"{USERS}/{target.id}/reset-password",
        json={"temporary_password": TEMP},
        headers=_h(csrf),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["must_change_password"] is True
    assert body["locked_until"] is None
    assert body["row_version"] == 2
    db_session.expire_all()
    assert _user(db_session, "rita").failed_login_count == 0
    (event,) = _audits(db_session, audit_actions.USER_PASSWORD_RESET)
    assert event.changes is None
    live = db_session.scalar(
        select(func.count())
        .select_from(UserSession)
        .where(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))
    )
    assert live == 0
    client.cookies.clear()
    login(client, "rita", TEMP)
    assert client.get("/api/v1/auth/me").json()["must_change_password"] is True


def test_role_change_effective_next_request(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="second", role=Role.ADMIN)
    login(client, "second")
    second_cookie = client.cookies["rm_session"]
    client.cookies.clear()
    csrf = _admin(client, db_session)
    target = _user(db_session, "second")
    demote = client.patch(
        f"{USERS}/{target.id}", json={"row_version": 1, "role": "reader"}, headers=_h(csrf)
    )
    assert demote.status_code == 200
    client.cookies.clear()
    client.cookies.set("rm_session", second_cookie)
    response = client.get(USERS)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "forbidden"


@pytest.mark.parametrize("value", ["", "   ", "x" * 101])
def test_display_name_length_validation(
    client: TestClient, db_session: Session, value: str
) -> None:
    csrf = _admin(client, db_session)
    created = client.post(
        USERS,
        json={
            "username": "dan",
            "display_name": value,
            "role": "reader",
            "temporary_password": TEMP,
        },
        headers=_h(csrf),
    )
    assert created.status_code == 422
    assert created.json()["error"]["code"] == "validation_error"
    target = make_user(db_session, username="rita", role=Role.READER)
    patched = client.patch(
        f"{USERS}/{target.id}", json={"row_version": 1, "display_name": value}, headers=_h(csrf)
    )
    assert patched.status_code == 422
    assert patched.json()["error"]["code"] == "validation_error"


def test_combined_demote_and_deactivate_sole_admin_409(
    client: TestClient, db_session: Session
) -> None:
    csrf = _admin(client, db_session)
    me = _user(db_session, "root")
    response = client.patch(
        f"{USERS}/{me.id}",
        json={"row_version": 1, "role": "reader", "is_active": False},
        headers=_h(csrf),
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "last_admin"


def test_reset_password_unknown_id_404(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    response = client.post(
        f"{USERS}/{uuid.uuid4()}/reset-password",
        json={"temporary_password": TEMP},
        headers=_h(csrf),
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_reactivation_does_not_touch_sessions(client: TestClient, db_session: Session) -> None:
    target = make_user(db_session, username="rita", role=Role.READER, is_active=False)
    session_service.create(db_session, target, client.app.state.settings)  # type: ignore[attr-defined]
    revoked_at = utcnow()
    db_session.execute(
        UserSession.__table__.update()
        .where(UserSession.user_id == target.id)
        .values(revoked_at=revoked_at)
    )
    csrf = _admin(client, db_session)
    response = client.patch(
        f"{USERS}/{target.id}", json={"row_version": 1, "is_active": True}, headers=_h(csrf)
    )
    assert response.status_code == 200
    db_session.expire_all()
    rows = db_session.scalars(select(UserSession).where(UserSession.user_id == target.id)).all()
    assert len(rows) == 1
    assert rows[0].revoked_at is not None


@pytest.mark.parametrize("field", ["display_name", "role", "is_active", "email"])
def test_patch_explicit_null_rejected(client: TestClient, db_session: Session, field: str) -> None:
    csrf = _admin(client, db_session)
    target = make_user(db_session, username="rita", role=Role.READER)
    response = client.patch(
        f"{USERS}/{target.id}", json={"row_version": 1, field: None}, headers=_h(csrf)
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert error["fields"][0]["field"] == field


def test_admin_cannot_reset_own_password(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    me = _user(db_session, "root")
    response = client.post(
        f"{USERS}/{me.id}/reset-password", json={"temporary_password": TEMP}, headers=_h(csrf)
    )
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "use_change_password"
    assert error["message"] == "Use Change password to change your own password."


def test_last_admin_advisory_lock_taken_before_row_lock(
    client: TestClient, db_session: Session
) -> None:
    csrf = _admin(client, db_session)
    target = make_user(db_session, username="rita", role=Role.READER)
    statements: list[str] = []
    engine = db_session.get_bind()

    def spy(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", spy)
    try:
        response = client.patch(
            f"{USERS}/{target.id}", json={"row_version": 1, "role": "contributor"}, headers=_h(csrf)
        )
    finally:
        event.remove(engine, "before_cursor_execute", spy)
    assert response.status_code == 200
    lock_idx = next(i for i, s in enumerate(statements) if "pg_advisory_xact_lock" in s)
    row_idx = next(i for i, s in enumerate(statements) if "FOR UPDATE" in s)
    assert lock_idx < row_idx


def test_validation_messages_are_friendly(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    bad_name = client.post(
        USERS,
        json={
            "username": "Bad Name!",
            "display_name": "  ",
            "role": "reader",
            "temporary_password": TEMP,
        },
        headers=_h(csrf),
    )
    assert bad_name.status_code == 422
    fields = {f["field"]: f["message"] for f in bad_name.json()["error"]["fields"]}
    assert fields["username"] == (
        "Use 3–64 lower-case letters, numbers, dots, dashes or underscores."
    )
    assert fields["display_name"] == "Use 1–100 characters."


def test_create_requires_valid_email_and_stores_it_lower_case(
    client: TestClient, db_session: Session
) -> None:
    csrf = _admin(client, db_session)
    base = {"username": "bob", "display_name": "Bob", "role": "reader", "temporary_password": TEMP}
    missing = client.post(USERS, json=base, headers=_h(csrf))
    assert missing.status_code == 422
    assert missing.json()["error"]["fields"][0]["field"] == "email"
    for bad in ["", "bob", "bob@", "@example.com", "bob@example", "bo b@example.com"]:
        response = client.post(USERS, json={**base, "email": bad}, headers=_h(csrf))
        assert response.status_code == 422, bad
        field = response.json()["error"]["fields"][0]
        assert field["field"] == "email"
        assert field["message"] == "Enter an email address like name@example.com."
    ok = client.post(USERS, json={**base, "email": "  Bob.Smith@Example.COM "}, headers=_h(csrf))
    assert ok.status_code == 201, ok.text
    assert ok.json()["email"] == "bob.smith@example.com"
    (event,) = _audits(db_session, audit_actions.USER_CREATED)
    assert event.changes is not None
    assert event.changes["email"] == "bob.smith@example.com"


def test_email_is_unique_case_insensitively(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    assert _create(client, csrf, "bob").status_code == 201
    clash = client.post(
        USERS,
        json={
            "username": "robert",
            "display_name": "Robert",
            "role": "reader",
            "temporary_password": TEMP,
            "email": "BOB@example.com",
        },
        headers=_h(csrf),
    )
    assert clash.status_code == 409
    assert clash.json()["error"]["code"] == "email_taken"
    assert clash.json()["error"]["message"] == "That email address is already used by another user."


def test_existing_user_without_email_lists_as_null_and_can_get_one(
    client: TestClient, db_session: Session
) -> None:
    csrf = _admin(client, db_session)
    target = make_user(db_session, username="rita", role=Role.READER)
    listed = {u["username"]: u for u in client.get(USERS).json()}
    assert listed["rita"]["email"] is None
    response = client.patch(
        f"{USERS}/{target.id}",
        json={"row_version": 1, "email": "Rita@Example.com"},
        headers=_h(csrf),
    )
    assert response.status_code == 200, response.text
    assert response.json()["email"] == "rita@example.com"
    assert response.json()["row_version"] == 2
    (event,) = _audits(db_session, audit_actions.USER_UPDATED)
    assert event.changes == {"email": {"from": None, "to": "rita@example.com"}}


def test_update_email_to_one_already_used_409(client: TestClient, db_session: Session) -> None:
    csrf = _admin(client, db_session)
    assert _create(client, csrf, "bob").status_code == 201
    target = make_user(db_session, username="rita", role=Role.READER)
    response = client.patch(
        f"{USERS}/{target.id}",
        json={"row_version": 1, "email": "bob@example.com"},
        headers=_h(csrf),
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "email_taken"
    assert _audits(db_session, audit_actions.USER_UPDATED) == []
