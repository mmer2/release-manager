from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from factories import login, make_user
from release_manager.domain.roles import Role
from release_manager.models.release import Release
from release_manager.models.user import User
from release_manager.services import audit

RELEASES = "/api/v1/releases"


def _release(db: Session, version: str) -> Release:
    creator = db.scalars(select(User).where(User.username == "root")).one_or_none() or make_user(
        db, username="root"
    )
    release = Release(
        version=version,
        branch=version,
        status="planning",
        created_by=creator.id,
        owner_id=creator.id,
    )
    db.add(release)
    db.flush()
    return release


def _event(db: Session, release: Release, action: str, **changes: Any) -> int:
    return audit.record(
        db,
        actor_id=None,
        action=action,
        entity_type="release",
        entity_id=str(release.id),
        release_id=release.id,
        changes=changes or None,
    ).id


def test_history_lists_only_this_release_newest_first(
    client: TestClient, db_session: Session
) -> None:
    one = _release(db_session, "1.0.0")
    two = _release(db_session, "2.0.0")
    a = _event(db_session, one, "release.created", version="1.0.0")
    _event(db_session, two, "release.created", version="2.0.0")
    b = _event(db_session, one, "release.updated")
    audit.record(db_session, actor_id=None, action="user.created", entity_type="user")
    login(client, "root")

    response = client.get(f"{RELEASES}/1.0.0/history")

    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert [i["id"] for i in items] == [b, a]
    assert {i["release_id"] for i in items} == {str(one.id)}
    assert {i["entity_label"] for i in items} == {"1.0.0"}


@pytest.mark.parametrize("role", [Role.READER, Role.CONTRIBUTOR, Role.RELEASE_ADMIN])
def test_history_visible_to_reader(client: TestClient, db_session: Session, role: Role) -> None:
    release = _release(db_session, "1.0.0")
    _event(db_session, release, "release.created")
    make_user(db_session, username="rita", role=role)
    login(client, "rita")
    response = client.get(f"{RELEASES}/1.0.0/history")
    assert response.status_code == 200
    assert len(response.json()["items"]) == 1


def test_history_unknown_version_404(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="root")
    login(client, "root")
    response = client.get(f"{RELEASES}/9.9.9/history")
    assert response.status_code == 404
    assert response.json()["error"]["message"] == "Release not found."


def test_history_unauthenticated_rejected(client: TestClient) -> None:
    assert client.get(f"{RELEASES}/1.0.0/history").status_code == 401


def test_history_paginates(client: TestClient, db_session: Session) -> None:
    release = _release(db_session, "1.0.0")
    ids = [_event(db_session, release, "release.updated") for _ in range(3)]
    login(client, "root")
    first = client.get(f"{RELEASES}/1.0.0/history", params={"limit": 2}).json()
    assert [i["id"] for i in first["items"]] == [ids[2], ids[1]]
    assert first["next_cursor"] == str(ids[1])
    second = client.get(
        f"{RELEASES}/1.0.0/history", params={"limit": 2, "cursor": first["next_cursor"]}
    ).json()
    assert [i["id"] for i in second["items"]] == [ids[0]]
    assert second["next_cursor"] is None


def test_audit_log_carries_release_label_and_stays_admin_only(
    client: TestClient, db_session: Session
) -> None:
    release = _release(db_session, "1.0.0")
    _event(db_session, release, "release.created")
    make_user(db_session, username="rita", role=Role.RELEASE_ADMIN)
    login(client, "root")
    items = client.get("/api/v1/audit-events", params={"action": "release."}).json()["items"]
    assert [i["entity_label"] for i in items] == ["1.0.0"]
    login(client, "rita")
    assert client.get("/api/v1/audit-events").status_code == 403


def test_history_never_includes_usernames(client: TestClient, db_session: Session) -> None:
    release = _release(db_session, "1.0.0")
    actor = make_user(db_session, username="ann", display_name="Ann A", role=Role.READER)
    audit.record(
        db_session,
        actor_id=actor.id,
        action="release.updated",
        entity_type="release",
        entity_id=str(release.id),
        release_id=release.id,
    )
    login(client, "ann")
    items = client.get(f"{RELEASES}/1.0.0/history").json()["items"]
    assert items[0]["actor"] == {"id": str(actor.id), "display_name": "Ann A"}
    assert "username" not in (items[0]["subject"] or {})
    assert "username" not in str(items)
