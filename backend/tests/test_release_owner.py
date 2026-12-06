"""The required release owner: eligibility, create/update, read models, candidates, migration."""

import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from catalogue_helpers import csrf_headers
from factories import login, make_user
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.domain.releases import OWNER_MESSAGE
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.release import Release
from release_manager.models.user import User

RELEASES = "/api/v1/releases"
CANDIDATES = f"{RELEASES}/owner-candidates"
BACKEND_DIR = Path(__file__).resolve().parent.parent


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def _error(response: Any) -> dict[str, Any]:
    error: dict[str, Any] = response.json()["error"]
    return error


def _admin(client: TestClient, db: Session, name: str = "root") -> tuple[str, User]:
    user = make_user(db, username=name, role=Role.ADMIN)
    return login(client, name), user


def _post(client: TestClient, csrf: str, body: dict[str, Any]) -> Any:
    return client.post(RELEASES, json=body, headers=csrf_headers(csrf))


def _create(client: TestClient, csrf: str, owner: User, version: str = "1.0.0") -> dict[str, Any]:
    response = _post(client, csrf, {"version": version, "owner_id": str(owner.id)})
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def _patch(client: TestClient, csrf: str, release: dict[str, Any], **fields: Any) -> Any:
    return client.patch(
        f"{RELEASES}/{release['version']}",
        json={"row_version": release["row_version"], **fields},
        headers=csrf_headers(csrf),
    )


def _person(user: User) -> dict[str, str]:
    return {"id": str(user.id), "display_name": user.display_name}


def test_create_requires_owner(client: TestClient, db_session: Session) -> None:
    csrf, _ = _admin(client, db_session)
    response = _post(client, csrf, {"version": "1.0.0"})
    assert response.status_code == 422, response.text
    assert "owner_id" in {f["field"] for f in _error(response)["fields"]}
    assert db_session.scalars(select(Release)).all() == []


def test_create_sets_owner_and_audits_it(client: TestClient, db_session: Session) -> None:
    csrf, actor = _admin(client, db_session)
    owner = make_user(db_session, username="olga", role=Role.RELEASE_ADMIN, display_name="Olga O")
    created = _create(client, csrf, owner)
    assert created["owner"] == _person(owner)
    assert created["created_by"] == _person(actor)
    events = _audits(db_session, audit_actions.RELEASE_CREATED)
    assert [e.changes for e in events] == [
        {"version": "1.0.0", "git_branch": "", "owner": "Olga O"}
    ]


@pytest.mark.parametrize(
    ("role", "is_active", "known"),
    [
        (Role.CONTRIBUTOR, True, True),
        (Role.READER, True, True),
        (Role.ADMIN, False, True),
        (Role.RELEASE_ADMIN, False, True),
        (Role.ADMIN, True, False),
    ],
    ids=["contributor", "reader", "inactive-admin", "inactive-release-admin", "unknown"],
)
def test_owner_must_be_eligible_on_create_and_update(
    client: TestClient, db_session: Session, role: Role, is_active: bool, known: bool
) -> None:
    csrf, actor = _admin(client, db_session)
    candidate = make_user(db_session, username="cand", role=role, is_active=is_active)
    owner_id = str(candidate.id) if known else str(uuid.uuid4())
    expected = {"field": "owner_id", "message": OWNER_MESSAGE}

    created = _post(client, csrf, {"version": "1.0.0", "owner_id": owner_id})
    assert created.status_code == 422, created.text
    assert _error(created)["fields"] == [expected]
    assert _error(created)["message"] == OWNER_MESSAGE
    db_session.expire_all()
    assert db_session.scalars(select(Release)).all() == []
    assert _audits(db_session, audit_actions.RELEASE_CREATED) == []

    release = _create(client, csrf, actor, "2.0.0")
    updated = _patch(client, csrf, release, owner_id=owner_id, git_branch="main")
    assert updated.status_code == 422, updated.text
    assert _error(updated)["fields"] == [expected]
    after = client.get(f"{RELEASES}/2.0.0").json()
    assert after["owner"] == _person(actor)
    assert (after["git_branch"], after["row_version"]) == ("", 1)
    assert _audits(db_session, audit_actions.RELEASE_UPDATED) == []


def test_update_rejects_null_owner(client: TestClient, db_session: Session) -> None:
    csrf, actor = _admin(client, db_session)
    release = _create(client, csrf, actor)
    response = _patch(client, csrf, release, owner_id=None)
    assert response.status_code == 422
    assert "owner_id" in {f["field"] for f in _error(response)["fields"]}


def test_update_changes_owner_and_audits_diff(client: TestClient, db_session: Session) -> None:
    csrf, actor = _admin(client, db_session)
    other = make_user(db_session, username="olga", role=Role.RELEASE_ADMIN, display_name="Olga O")
    release = _create(client, csrf, actor)

    response = _patch(client, csrf, release, owner_id=str(other.id))

    assert response.status_code == 200, response.text
    assert response.json()["owner"] == _person(other)
    assert response.json()["row_version"] == 2
    events = _audits(db_session, audit_actions.RELEASE_UPDATED)
    assert [e.changes for e in events] == [{"owner": {"from": "Root", "to": "Olga O"}}]


def test_owner_noop_update_no_audit(client: TestClient, db_session: Session) -> None:
    csrf, actor = _admin(client, db_session)
    release = _create(client, csrf, actor)
    response = _patch(client, csrf, release, owner_id=str(actor.id))
    assert response.status_code == 200, response.text
    assert response.json()["row_version"] == 1
    assert _audits(db_session, audit_actions.RELEASE_UPDATED) == []


def test_owner_kept_when_later_ineligible(client: TestClient, db_session: Session) -> None:
    csrf, _ = _admin(client, db_session)
    owner = make_user(db_session, username="olga", role=Role.RELEASE_ADMIN, display_name="Olga O")
    release = _create(client, csrf, owner)
    owner.role = Role.CONTRIBUTOR
    db_session.flush()

    assert client.get(f"{RELEASES}/1.0.0").json()["owner"] == _person(owner)
    assert client.get(RELEASES).json()[0]["owner"] == _person(owner)
    response = _patch(client, csrf, release, git_branch="release/1.0")
    assert response.status_code == 200, response.text
    assert response.json()["owner"] == _person(owner)
    assert response.json()["git_branch"] == "release/1.0"


@pytest.mark.parametrize("status", ["completed", "cancelled"])
def test_read_only_release_rejects_owner_change(
    client: TestClient, db_session: Session, status: str
) -> None:
    csrf, actor = _admin(client, db_session)
    other = make_user(db_session, username="olga", role=Role.RELEASE_ADMIN)
    release = _create(client, csrf, actor)
    row = db_session.scalars(select(Release).where(Release.version == "1.0.0")).one()
    row.status = status
    db_session.flush()

    response = _patch(client, csrf, release, owner_id=str(other.id))

    assert response.status_code == 409
    assert _error(response)["code"] == "release_read_only"
    assert client.get(f"{RELEASES}/1.0.0").json()["owner"] == _person(actor)


def test_list_and_detail_include_owner(client: TestClient, db_session: Session) -> None:
    csrf, actor = _admin(client, db_session)
    other = make_user(db_session, username="olga", role=Role.RELEASE_ADMIN, display_name="Olga O")
    _create(client, csrf, actor, "1.0.0")
    _create(client, csrf, other, "2.0.0")

    listed = client.get(RELEASES).json()
    assert [(r["version"], r["owner"]) for r in listed] == [
        ("2.0.0", _person(other)),
        ("1.0.0", _person(actor)),
    ]
    assert client.get(f"{RELEASES}/2.0.0").json()["owner"] == _person(other)


def test_owner_candidates_lists_eligible_in_name_order(
    client: TestClient, db_session: Session
) -> None:
    _, root = _admin(client, db_session)
    zed = make_user(db_session, username="zed", role=Role.RELEASE_ADMIN, display_name="zed")
    amy = make_user(db_session, username="amy", role=Role.ADMIN, display_name="Amy")
    # Same display name: the id breaks the tie.
    twins = sorted(
        (
            make_user(db_session, username=f"twin{i}", role=Role.RELEASE_ADMIN, display_name="Max")
            for i in range(2)
        ),
        key=lambda u: str(u.id),
    )
    make_user(db_session, username="carl", role=Role.CONTRIBUTOR)
    make_user(db_session, username="rita", role=Role.READER)
    make_user(db_session, username="gone", role=Role.ADMIN, is_active=False)

    response = client.get(CANDIDATES)

    assert response.status_code == 200, response.text
    assert response.json() == [_person(u) for u in (amy, *twins, root, zed)]


@pytest.mark.parametrize(
    ("role", "status"),
    [
        (Role.ADMIN, 200),
        (Role.RELEASE_ADMIN, 200),
        (Role.CONTRIBUTOR, 403),
        (Role.READER, 403),
    ],
)
def test_owner_candidates_role_matrix(
    client: TestClient, db_session: Session, role: Role, status: int
) -> None:
    make_user(db_session, username="who", role=role)
    login(client, "who")
    assert client.get(CANDIDATES).status_code == status


def test_owner_candidates_unauthenticated(client: TestClient) -> None:
    assert client.get(CANDIDATES).status_code == 401


# --- migration 0010 ---------------------------------------------------------------------------


@pytest.fixture
def scratch_db_url(settings: Settings) -> Iterator[str]:
    """A throwaway database, so stepping migrations back never disturbs the shared test schema."""
    base = make_url(settings.database_url)
    name = f"{base.database}_owner_migration"
    admin = create_engine(base, isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}"'))
            conn.execute(text(f'CREATE DATABASE "{name}"'))
        yield base.set(database=name).render_as_string(hide_password=False)
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
    finally:
        admin.dispose()


def test_migration_backfills_owner_from_created_by(scratch_db_url: str) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", scratch_db_url.replace("%", "%%"))
    command.upgrade(cfg, "0009")
    engine = create_engine(scratch_db_url)
    try:
        user_id, release_id = uuid.uuid4(), uuid.uuid4()
        with engine.begin() as conn:
            conn.execute(
                text(
                    'INSERT INTO "user" (id, username, display_name, role, password_hash) '
                    "VALUES (:id, 'maker', 'Maker', 'contributor', 'x')"
                ),
                {"id": user_id},
            )
            conn.execute(
                text(
                    "INSERT INTO release (id, version, status, created_by) "
                    "VALUES (:id, '0.1.0', 'planning', :by)"
                ),
                {"id": release_id, "by": user_id},
            )

        command.upgrade(cfg, "0010")

        with engine.connect() as conn:
            owner = conn.execute(
                text("SELECT owner_id FROM release WHERE id = :id"), {"id": release_id}
            ).scalar_one()
        assert owner == user_id
        inspector = inspect(engine)
        column = next(c for c in inspector.get_columns("release") if c["name"] == "owner_id")
        assert column["nullable"] is False
        fks = {fk["name"]: fk for fk in inspector.get_foreign_keys("release")}
        assert fks["fk_release_owner_id_user"]["referred_table"] == "user"
        assert fks["fk_release_owner_id_user"]["options"].get("ondelete") == "RESTRICT"
        assert "ix_release_owner_id" in {ix["name"] for ix in inspector.get_indexes("release")}

        command.downgrade(cfg, "0009")
        assert "owner_id" not in {c["name"] for c in inspect(engine).get_columns("release")}
    finally:
        engine.dispose()
