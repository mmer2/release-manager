import uuid
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from factories import login, make_user
from release_manager.clock import utcnow
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.template_step import TemplateStep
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


@pytest.mark.parametrize("role", [Role.RELEASE_ADMIN, Role.CONTRIBUTOR, Role.READER])
def test_only_administrators_can_view_audit(
    client: TestClient, db_session: Session, role: Role
) -> None:
    make_user(db_session, username="rita", role=role)
    login(client, "rita")
    response = client.get(URL)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "forbidden"


def test_unauthenticated_is_rejected(client: TestClient) -> None:
    assert client.get(URL).status_code == 401


def test_pending_change_blocks_other_routes(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="newbie", must_change_password=True)
    login(client, "newbie")
    assert client.get("/api/v1/auth/me").status_code == 200
    blocked = client.get(URL)
    assert blocked.status_code == 403
    assert blocked.json()["error"]["code"] == "password_change_required"


def _user_event(db: Session, action: str, actor: uuid.UUID | None, subject: uuid.UUID) -> int:
    return audit.record(
        db, actor_id=actor, action=action, entity_type="user", entity_id=str(subject)
    ).id


def test_search_matches_actor_or_subject_by_username_or_display_name(
    client: TestClient, db_session: Session
) -> None:
    root = make_user(db_session, username="root")
    andrew = make_user(db_session, username="andrew.trubac", display_name="Andrew Trubac")
    other = make_user(db_session, username="other", role=Role.READER)
    created = _user_event(db_session, "user.created", root.id, andrew.id)  # andrew is the subject
    signed_in = _event(db_session, "auth.login_succeeded", andrew.id)  # andrew is the actor
    _user_event(db_session, "user.updated", root.id, other.id)  # andrew not involved
    login(client, "root")

    def ids(q: str) -> list[int]:
        response = client.get(URL, params={"q": q})
        assert response.status_code == 200, response.text
        return [i["id"] for i in response.json()["items"]]

    assert ids("ANDREW") == [signed_in, created]  # case-insensitive, newest first
    assert ids("trubac") == [signed_in, created]  # display name / username substring
    assert ids("andrew.tru") == [signed_in, created]
    assert created not in ids("other")


def test_search_matches_username_typed_into_failed_sign_in(
    client: TestClient, db_session: Session
) -> None:
    make_user(db_session, username="root")
    failed = audit.record(
        db_session,
        actor_id=None,
        action="auth.login_failed",
        entity_type="user",
        changes={"username": "nobody.here"},
    ).id
    login(client, "root")
    response = client.get(URL, params={"q": "nobody"})
    assert [i["id"] for i in response.json()["items"]] == [failed]


def test_search_treats_like_wildcards_literally(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    make_user(db_session, username="a_b", display_name="Ab")
    make_user(db_session, username="axb", display_name="Axb")
    login(client, "root")
    users = {u["username"]: u["id"] for u in client.get("/api/v1/users").json()}
    _user_event(db_session, "user.updated", None, uuid.UUID(users["a_b"]))
    _user_event(db_session, "user.updated", None, uuid.UUID(users["axb"]))
    items = client.get(URL, params={"q": "a_b"}).json()["items"]
    assert [i["subject"]["username"] for i in items] == ["a_b"]
    assert client.get(URL, params={"q": "%"}).json()["items"] == []


def test_search_length_is_bounded(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    login(client, "root")
    assert client.get(URL, params={"q": "x" * 101}).status_code == 422


def test_events_carry_the_subject_user(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    reader = make_user(db_session, username="jin.park", display_name="Jin Park", role=Role.READER)
    _user_event(db_session, "user.updated", None, reader.id)
    _event(db_session, "system.boot", None)
    login(client, "root")
    items = client.get(URL).json()["items"]
    by_action = {i["action"]: i for i in items}
    assert by_action["user.updated"]["subject"] == {
        "id": str(reader.id),
        "username": "jin.park",
        "display_name": "Jin Park",
    }
    assert by_action["system.boot"]["subject"] is None


def test_events_carry_entity_label(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    component = Component(name="Gateway", description="")
    destination = Destination(name="Production AU", code="AU", sort_order=1)
    db_session.add_all([component, destination])
    db_session.flush()
    audit.record(
        db_session,
        actor_id=None,
        action="component.updated",
        entity_type="component",
        entity_id=str(component.id),
    )
    audit.record(
        db_session,
        actor_id=None,
        action="destination.updated",
        entity_type="destination",
        entity_id=str(destination.id),
    )
    _event(db_session, "system.boot", None)
    login(client, "root")
    by_action = {i["action"]: i for i in client.get(URL).json()["items"]}
    assert by_action["component.updated"]["entity_label"] == "Gateway"
    assert by_action["destination.updated"]["entity_label"] == "Production AU"
    assert by_action["system.boot"]["entity_label"] is None

    # The label is the current name, so a rename shows on older events too.
    component.name = "Edge Gateway"
    db_session.flush()
    items = client.get(URL).json()["items"]
    assert {i["action"]: i for i in items}["component.updated"]["entity_label"] == "Edge Gateway"


def test_template_events_carry_entity_label(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    step = TemplateStep(phase="pre_deployment", position=1, title="Freeze deploys")
    db_session.add(step)
    db_session.flush()
    audit.record(
        db_session,
        actor_id=None,
        action="template_step.updated",
        entity_type="template_step",
        entity_id=str(step.id),
    )
    # Reorders carry no entity id, so there is nothing to label.
    audit.record(
        db_session,
        actor_id=None,
        action="template.reordered",
        entity_type="template_step",
        changes={"phase": "pre_deployment"},
    )
    login(client, "root")
    by_action = {i["action"]: i for i in client.get(URL).json()["items"]}
    assert by_action["template_step.updated"]["entity_label"] == "Freeze deploys"
    assert by_action["template.reordered"]["entity_label"] is None

    # The label is the current title, so a rename shows on older events too.
    step.title = "Freeze all deploys"
    db_session.flush()
    items = client.get(URL).json()["items"]
    label = {i["action"]: i for i in items}["template_step.updated"]["entity_label"]
    assert label == "Freeze all deploys"


def test_action_star_prefix(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    for action in ("template_step.created", "template.reordered", "templates_x", "user.created"):
        _event(db_session, action)
    _event(db_session, "100%done")
    login(client, "root")

    def get(action: str) -> set[str]:
        response = client.get(URL, params={"action": action})
        assert response.status_code == 200
        return {i["action"] for i in response.json()["items"]}

    assert get("template*") == {"template_step.created", "template.reordered", "templates_x"}
    # _ and % stay literal before the star.
    assert get("template_*") == {"template_step.created"}
    assert get("100%*") == {"100%done"}
    assert get("%*") == set()
    # Without a star or trailing dot the match stays exact.
    assert get("template") == set()
