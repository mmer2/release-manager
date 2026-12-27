"""Recent activity on Home: what happened to releases lately, for everyone signed in."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers
from factories import login, make_user
from release_manager.domain.roles import Role
from release_manager.models.release import Release
from release_manager.models.user import User
from release_manager.services import audit

ACTIVITY = "/api/v1/release-activity"
RELEASES = "/api/v1/releases"


def _release(db: Session, owner: User, version: str) -> Release:
    release = Release(
        version=version,
        branch=version,
        status="planning",
        created_by=owner.id,
        owner_id=owner.id,
    )
    db.add(release)
    db.flush()
    return release


def _event(db: Session, release: Release, action: str, actor: User | None = None) -> int:
    return audit.record(
        db,
        actor_id=actor.id if actor else None,
        action=action,
        entity_type="release",
        entity_id=str(release.id),
        release_id=release.id,
        changes={"reason": "Not for the list"},
    ).id


def _items(client: TestClient) -> list[dict[str, Any]]:
    response = client.get(ACTIVITY)
    assert response.status_code == 200, response.text
    return list(response.json())


def test_lists_what_happened_to_every_release_newest_first(
    client: TestClient, db_session: Session
) -> None:
    root = make_user(db_session, username="root", display_name="Sam Okafor")
    one, two = _release(db_session, root, "3001"), _release(db_session, root, "3002")
    actions = ["created", "marked_ready", "returned_to_planning", "started"]
    actions += ["completed", "reopened", "cancelled"]
    ids = [
        _event(db_session, release, f"release.{action}", root)
        for action, release in zip(actions, [one, two] * 4, strict=False)
    ]
    login(client, "root")

    items = _items(client)
    assert [i["id"] for i in items] == ids[::-1]
    assert [i["action"] for i in items] == [f"release.{a}" for a in actions[::-1]]
    assert items[0]["version"] == "3001"
    assert items[1]["version"] == "3002"
    assert items[0]["actor"] == {"id": str(root.id), "display_name": "Sam Okafor"}


def test_leaves_smaller_changes_and_other_events_out(
    client: TestClient, db_session: Session
) -> None:
    root = make_user(db_session, username="root")
    release = _release(db_session, root, "3001")
    kept = _event(db_session, release, "release.created")
    for action in ("release.updated", "release.step_status_changed", "release.email_sent"):
        _event(db_session, release, action)
    audit.record(db_session, actor_id=None, action="user.created", entity_type="user")
    login(client, "root")

    items = _items(client)
    assert [i["id"] for i in items] == [kept]
    assert items[0]["actor"] is None


def test_keeps_to_the_latest_ten(client: TestClient, db_session: Session) -> None:
    root = make_user(db_session, username="root")
    release = _release(db_session, root, "3001")
    ids = [_event(db_session, release, "release.reopened") for _ in range(12)]
    login(client, "root")

    assert [i["id"] for i in _items(client)] == ids[:1:-1]


@pytest.mark.parametrize("role", [Role.READER, Role.CONTRIBUTOR, Role.RELEASE_ADMIN])
def test_any_signed_in_person_sees_names_only(
    client: TestClient, db_session: Session, role: Role
) -> None:
    root = make_user(db_session, username="root", display_name="Sam Okafor")
    _event(db_session, _release(db_session, root, "3001"), "release.cancelled", root)
    make_user(db_session, username="rita", role=role)
    login(client, "rita")

    (item,) = _items(client)
    assert set(item) == {"id", "occurred_at", "actor", "action", "version"}
    assert set(item["actor"]) == {"id", "display_name"}


def test_signed_out_is_refused(client: TestClient) -> None:
    assert client.get(ACTIVITY).status_code == 401


def test_the_real_actions_reach_it(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    owner_id = client.get("/api/v1/auth/me").json()["id"]
    created = client.post(
        RELEASES, json={"version": "3001", "owner_id": owner_id}, headers=csrf_headers(csrf)
    )
    assert created.status_code == 201, created.text
    ready = client.post(
        f"{RELEASES}/3001/ready",
        json={"row_version": created.json()["row_version"]},
        headers=csrf_headers(csrf),
    )
    assert ready.status_code == 200, ready.text

    assert [i["action"] for i in _items(client)] == ["release.marked_ready", "release.created"]
