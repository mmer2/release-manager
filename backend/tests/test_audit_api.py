import uuid
from datetime import timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from factories import login, make_user
from release_manager.clock import utcnow
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.services import audit

URL = "/api/v1/audit-events"


def _event(db: Session, action: str, actor: uuid.UUID | None = None, **kw: Any) -> int:
    return audit.record(db, actor_id=actor, action=action, entity_type="thing", **kw).id


def test_list_filters_by_actor_and_action_prefix(client: TestClient, db_session: Session) -> None:
    admin = make_user(db_session, username="root")
    other = make_user(db_session, username="other", role=Role.READER)
    release = uuid.uuid4()
    _event(db_session, "auth.login_succeeded", admin.id)
    _event(db_session, "user.created", admin.id, release_id=release)
    _event(db_session, "user.updated", other.id)
    _event(db_session, "system.boot", None)
    login(client, "root")

    def get(**params: str) -> list[dict[str, Any]]:
        response = client.get(URL, params=params)
        assert response.status_code == 200, response.text
        items: list[dict[str, Any]] = response.json()["items"]
        return items

    prefix = get(action="user.")
    assert {i["action"] for i in prefix} == {"user.created", "user.updated"}
    assert [i["action"] for i in get(action="user.created")] == ["user.created"]
    assert {i["action"] for i in get(actor_id=str(other.id))} == {"user.updated"}
    assert [i["action"] for i in get(release_id=str(release))] == ["user.created"]
    for odd in ("user_created.a", "userXcreated.b", "user%done.c", "userZZdone.d"):
        _event(db_session, odd, None)
    # "_" and "%" in a prefix are literals; unescaped, each query below would match extra rows.
    assert [i["action"] for i in get(action="user_created.")] == ["user_created.a"]
    assert [i["action"] for i in get(action="user%done.")] == ["user%done.c"]

    system = get(action="system.boot")[0]
    assert system["actor"] is None
    created = get(action="user.created")[0]
    assert created["actor"] == {"id": str(admin.id), "username": "root", "display_name": "Root"}
    # Newest first.
    ids = [i["id"] for i in get()]
    assert ids == sorted(ids, reverse=True)


def test_list_filters_by_time_range(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    event_id = _event(db_session, "user.created")
    login(client, "root")
    now = utcnow()
    inside = client.get(
        URL,
        params={
            "action": "user.created",
            "occurred_from": (now - timedelta(minutes=5)).isoformat(),
            "occurred_to": (now + timedelta(minutes=5)).isoformat(),
        },
    )
    assert [i["id"] for i in inside.json()["items"]] == [event_id]
    after = client.get(URL, params={"occurred_from": (now + timedelta(minutes=5)).isoformat()})
    assert after.json()["items"] == []
    before = client.get(URL, params={"occurred_to": (now - timedelta(minutes=5)).isoformat()})
    assert before.json()["items"] == []
    naive = client.get(URL, params={"occurred_from": "2026-01-01T00:00:00"})
    assert naive.status_code == 422
    assert naive.json()["error"]["code"] == "validation_error"


def test_time_bounds_are_inclusive_from_exclusive_to(
    client: TestClient, db_session: Session
) -> None:
    make_user(db_session, username="root")
    event_id = _event(db_session, "edge.case")
    login(client, "root")
    stamp = db_session.get(AuditEvent, event_id).occurred_at  # type: ignore[union-attr]
    base = {"action": "edge.case"}
    at_from = client.get(URL, params={**base, "occurred_from": stamp.isoformat()})
    assert [i["id"] for i in at_from.json()["items"]] == [event_id]
    at_to = client.get(URL, params={**base, "occurred_to": stamp.isoformat()})
    assert at_to.json()["items"] == []


def test_invalid_cursor_is_rejected(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    login(client, "root")
    for bad in ("abc", "0"):
        response = client.get(URL, params={"cursor": bad})
        assert response.status_code == 422, bad
        assert response.json()["error"]["code"] == "validation_error"


def test_pagination_cursor(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    ids = [_event(db_session, "thing.happened") for _ in range(3)]
    login(client, "root")
    first = client.get(URL, params={"action": "thing.happened", "limit": 2}).json()
    assert [i["id"] for i in first["items"]] == [ids[2], ids[1]]
    assert first["next_cursor"] == str(ids[1])
    second = client.get(
        URL, params={"action": "thing.happened", "limit": 2, "cursor": first["next_cursor"]}
    ).json()
    assert [i["id"] for i in second["items"]] == [ids[0]]
    assert second["next_cursor"] is None


def test_limit_out_of_range_is_rejected(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    login(client, "root")
    for bad in ("0", "201", "-1"):
        response = client.get(URL, params={"limit": bad})
        assert response.status_code == 422, bad
        assert response.json()["error"]["code"] == "validation_error"
    assert client.get(URL, params={"limit": "200"}).status_code == 200


def test_reader_can_view_audit(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="rita", role=Role.READER)
    login(client, "rita")
    assert client.get(URL).status_code == 200


def test_unauthenticated_is_rejected(client: TestClient) -> None:
    assert client.get(URL).status_code == 401


def test_pending_change_blocks_other_routes(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="newbie", role=Role.READER, must_change_password=True)
    login(client, "newbie")
    assert client.get("/api/v1/auth/me").status_code == 200
    blocked = client.get(URL)
    assert blocked.status_code == 403
    assert blocked.json()["error"]["code"] == "password_change_required"
