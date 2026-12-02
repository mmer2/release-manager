import uuid
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_component
from factories import login, make_user
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.errors import Conflict
from release_manager.models.audit import AuditEvent
from release_manager.models.component import Component
from release_manager.models.release import Release, ReleaseComponent
from release_manager.models.user import User
from release_manager.services import release_components as component_service
from release_manager.services import releases as release_service

RELEASES = "/api/v1/releases"


def _make_release(db: Session, creator: User, version: str = "1.0.0", **kw: Any) -> Release:
    release = Release(version=version, status="planning", created_by=creator.id, **kw)
    db.add(release)
    db.flush()
    return release


def _add(client: TestClient, csrf: str, version: str, component_id: Any) -> Any:
    return client.post(
        f"{RELEASES}/{version}/components",
        json={"component_id": str(component_id)},
        headers=csrf_headers(csrf),
    )


def _remove(client: TestClient, csrf: str, version: str, entry_id: Any) -> Any:
    return client.delete(f"{RELEASES}/{version}/components/{entry_id}", headers=csrf_headers(csrf))


def _error(response: Any) -> dict[str, Any]:
    error: dict[str, Any] = response.json()["error"]
    return error


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def test_add_lists_entry_with_component_and_adder(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    admin = db_session.scalars(select(User)).one()
    release = _make_release(db_session, admin)
    component = make_component(db_session, "API", deployment_method="bamboo")
    db_session.commit()

    response = _add(client, csrf, "1.0.0", component.id)

    assert response.status_code == 201, response.text
    body = response.json()
    assert set(body) == {"id", "component", "added_by", "added_at"}
    assert body["component"] == {
        "id": str(component.id),
        "name": "API",
        "deployment_method": "bamboo",
        "is_active": True,
    }
    assert body["added_by"] == {"id": str(admin.id), "display_name": "Root"}
    detail = client.get(f"{RELEASES}/1.0.0").json()
    assert [c["id"] for c in detail["components"]] == [body["id"]]
    assert detail["row_version"] == 1  # component writes don't bump the optimistic version
    audit = _audits(db_session, audit_actions.RELEASE_COMPONENT_ADDED)
    assert len(audit) == 1
    assert audit[0].changes == {"component": "API"}
    assert audit[0].release_id == release.id
    assert audit[0].entity_type == "release"
    assert audit[0].entity_id == str(release.id)


def test_add_bumps_updated_at_but_not_row_version(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    admin = db_session.scalars(select(User)).one()
    release = _make_release(db_session, admin)
    component = make_component(db_session, "API")
    db_session.commit()
    before = release.updated_at

    assert _add(client, csrf, "1.0.0", component.id).status_code == 201

    db_session.expire_all()
    assert release.updated_at > before
    assert release.row_version == 1


@pytest.mark.parametrize("kind", ["archived", "unknown"])
def test_add_archived_or_unknown_component_422(
    client: TestClient, db_session: Session, kind: str
) -> None:
    csrf = admin_login(client, db_session)
    admin = db_session.scalars(select(User)).one()
    _make_release(db_session, admin)
    archived = make_component(db_session, "Old", is_active=False)
    db_session.commit()
    component_id = archived.id if kind == "archived" else uuid.uuid4()

    response = _add(client, csrf, "1.0.0", component_id)

    assert response.status_code == 422
    error = _error(response)
    assert error["fields"] == [{"field": "component_id", "message": "Choose an active component."}]
    assert _audits(db_session, audit_actions.RELEASE_COMPONENT_ADDED) == []


def test_add_to_unknown_release_404(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    component = make_component(db_session, "API")
    db_session.commit()
    response = _add(client, csrf, "9.9.9", component.id)
    assert response.status_code == 404
    assert _error(response)["message"] == "Release not found."


def test_add_twice_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    admin = db_session.scalars(select(User)).one()
    _make_release(db_session, admin)
    component = make_component(db_session, "API")
    db_session.commit()
    assert _add(client, csrf, "1.0.0", component.id).status_code == 201

    response = _add(client, csrf, "1.0.0", component.id)

    assert response.status_code == 409
    assert _error(response) == {
        "code": "component_already_added",
        "message": "API is already in this release.",
    }
    assert len(_audits(db_session, audit_actions.RELEASE_COMPONENT_ADDED)) == 1
    # The failed insert's savepoint must leave the session usable.
    assert client.get(f"{RELEASES}/1.0.0").status_code == 200


def test_contributor_removes_only_own_entries(client: TestClient, db_session: Session) -> None:
    admin = make_user(db_session, username="root", role=Role.ADMIN)
    make_user(db_session, username="carol", role=Role.CONTRIBUTOR)
    make_user(db_session, username="dave", role=Role.CONTRIBUTOR)
    release = _make_release(db_session, admin)
    api = make_component(db_session, "API")
    web = make_component(db_session, "Web")
    db_session.commit()

    csrf_carol = login(client, "carol")
    mine = _add(client, csrf_carol, "1.0.0", api.id).json()["id"]
    client.post("/api/v1/auth/logout", headers=csrf_headers(csrf_carol))
    csrf_dave = login(client, "dave")
    theirs = _add(client, csrf_dave, "1.0.0", web.id).json()["id"]
    client.post("/api/v1/auth/logout", headers=csrf_headers(csrf_dave))

    csrf_carol = login(client, "carol")
    denied = _remove(client, csrf_carol, "1.0.0", theirs)
    assert denied.status_code == 403
    assert _error(denied) == {
        "code": "forbidden",
        "message": "You can only remove components you added.",
    }
    assert _audits(db_session, audit_actions.RELEASE_COMPONENT_REMOVED) == []

    allowed = _remove(client, csrf_carol, "1.0.0", mine)
    assert allowed.status_code == 204
    remaining = client.get(f"{RELEASES}/1.0.0").json()["components"]
    assert [c["id"] for c in remaining] == [theirs]
    audit = _audits(db_session, audit_actions.RELEASE_COMPONENT_REMOVED)
    assert len(audit) == 1
    assert audit[0].changes == {"component": "API"}
    assert audit[0].release_id == release.id


def test_release_admin_removes_any(client: TestClient, db_session: Session) -> None:
    admin = make_user(db_session, username="root", role=Role.ADMIN)
    make_user(db_session, username="rita", role=Role.RELEASE_ADMIN)
    _make_release(db_session, admin)
    api = make_component(db_session, "API")
    db_session.commit()
    csrf_root = login(client, "root")
    entry = _add(client, csrf_root, "1.0.0", api.id).json()["id"]
    client.post("/api/v1/auth/logout", headers=csrf_headers(csrf_root))

    csrf = login(client, "rita")
    assert _remove(client, csrf, "1.0.0", entry).status_code == 204
    assert client.get(f"{RELEASES}/1.0.0").json()["components"] == []


def test_remove_unknown_or_foreign_entry_404(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    admin = db_session.scalars(select(User)).one()
    _make_release(db_session, admin, "1.0.0")
    _make_release(db_session, admin, "2.0.0")
    api = make_component(db_session, "API")
    db_session.commit()
    entry = _add(client, csrf, "2.0.0", api.id).json()["id"]

    for entry_id in (uuid.uuid4(), entry):
        response = _remove(client, csrf, "1.0.0", entry_id)
        assert response.status_code == 404
        assert _error(response)["message"] == "Component entry not found."
    assert len(client.get(f"{RELEASES}/2.0.0").json()["components"]) == 1


def test_reader_cannot_add(client: TestClient, db_session: Session) -> None:
    admin = make_user(db_session, username="root", role=Role.ADMIN)
    make_user(db_session, username="rex", role=Role.READER)
    _make_release(db_session, admin)
    api = make_component(db_session, "API")
    db_session.commit()
    csrf = login(client, "rex")

    response = _add(client, csrf, "1.0.0", api.id)

    assert response.status_code == 403
    assert _error(response)["code"] == "forbidden"


def test_reader_cannot_remove(client: TestClient, db_session: Session) -> None:
    admin = make_user(db_session, username="root", role=Role.ADMIN)
    make_user(db_session, username="rex", role=Role.READER)
    release = _make_release(db_session, admin)
    api = make_component(db_session, "API")
    entry = ReleaseComponent(release_id=release.id, component_id=api.id, added_by=admin.id)
    db_session.add(entry)
    db_session.commit()
    csrf = login(client, "rex")

    assert _remove(client, csrf, "1.0.0", entry.id).status_code == 403


def test_cancelled_release_rejects_component_writes(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    admin = db_session.scalars(select(User)).one()
    release = _make_release(db_session, admin)
    api = make_component(db_session, "API")
    web = make_component(db_session, "Web")
    entry = ReleaseComponent(release_id=release.id, component_id=api.id, added_by=admin.id)
    db_session.add(entry)
    release.status = "cancelled"
    db_session.commit()

    added = _add(client, csrf, "1.0.0", web.id)
    removed = _remove(client, csrf, "1.0.0", entry.id)

    for response in (added, removed):
        assert response.status_code == 409
        assert _error(response) == {
            "code": "release_read_only",
            "message": "This release is cancelled, so it can't be changed.",
        }


def test_entries_sorted_by_component_name(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    admin = db_session.scalars(select(User)).one()
    _make_release(db_session, admin)
    names = ["zeta", "Alpha", "beta"]
    components = [make_component(db_session, n) for n in names]
    db_session.commit()
    for component in components:
        assert _add(client, csrf, "1.0.0", component.id).status_code == 201

    listed = client.get(f"{RELEASES}/1.0.0").json()["components"]

    assert [c["component"]["name"] for c in listed] == ["Alpha", "beta", "zeta"]


def test_added_at_orders_by_insertion(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    admin = db_session.scalars(select(User)).one()
    _make_release(db_session, admin)
    first = make_component(db_session, "A")
    second = make_component(db_session, "B")
    db_session.commit()
    one = _add(client, csrf, "1.0.0", first.id).json()
    two = _add(client, csrf, "1.0.0", second.id).json()
    assert one["added_at"] < two["added_at"]


def test_component_add_and_cancel_serialise(migrated_engine: Engine) -> None:
    """An add must wait for an in-flight cancel, then see the release is read-only."""
    suffix = uuid.uuid4().hex[:8]
    with Session(migrated_engine) as setup:
        user = make_user(setup, username=f"cc{suffix}", role=Role.ADMIN)
        component = Component(name=f"cc-{suffix}", description="", deployment_method="bamboo")
        setup.add(component)
        release = Release(version=f"cc-{suffix}", status="planning", created_by=user.id)
        setup.add(release)
        setup.commit()
        user_id, component_id, release_id = user.id, component.id, release.id
        version = release.version

    canceller = Session(migrated_engine)
    try:
        locked = release_service.lock_release(canceller, version)
        locked.status = "cancelled"  # uncommitted: B must block on the row lock
        canceller.flush()

        def adder() -> None:
            with Session(migrated_engine) as session:
                actor = session.get(User, user_id)
                assert actor is not None
                component_service.add(session, actor, version, component_id)
                session.commit()

        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(adder)
            with pytest.raises(FutureTimeout):
                future.result(timeout=1)  # still waiting for the cancel to commit
            canceller.commit()
            with pytest.raises(Conflict) as raised:
                future.result(timeout=10)
        assert raised.value.code == "release_read_only"

        with Session(migrated_engine) as check:
            assert (
                check.scalars(
                    select(ReleaseComponent).where(ReleaseComponent.release_id == release_id)
                ).first()
                is None
            )
    finally:
        canceller.rollback()
        canceller.close()
        with Session(migrated_engine) as cleanup:
            cleanup.execute(delete(Release).where(Release.id == release_id))
            cleanup.execute(delete(Component).where(Component.id == component_id))
            cleanup.execute(delete(User).where(User.id == user_id))
            cleanup.commit()
