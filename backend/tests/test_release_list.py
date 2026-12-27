"""What the releases list carries for Home: completion dates."""

from datetime import UTC, datetime
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers
from release_manager.models.release import Release
from release_manager.models.user import User

RELEASES = "/api/v1/releases"
DONE_AT = datetime(2026, 12, 1, 9, 30, tzinfo=UTC)


def _release(db: Session, version: str, **values: Any) -> Release:
    admin = db.scalars(select(User).where(User.username == "root")).one()
    values = {"status": "planning", **values}
    release = Release(
        version=version, branch=version, created_by=admin.id, owner_id=admin.id, **values
    )
    db.add(release)
    db.flush()
    return release


def _listed(client: TestClient) -> dict[str, dict[str, Any]]:
    response = client.get(RELEASES)
    assert response.status_code == 200, response.text
    return {r["version"]: r for r in response.json()}


def test_list_carries_completed_at(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    done = _release(db_session, "3001", status="completed", completed_at=DONE_AT)
    done.completed_by = done.created_by
    db_session.flush()
    _release(db_session, "3002")

    listed = _listed(client)
    assert datetime.fromisoformat(listed["3001"]["completed_at"]) == DONE_AT
    assert listed["3002"]["completed_at"] is None

    reopened = client.post(
        f"{RELEASES}/3001/reopen",
        json={"row_version": done.row_version, "reason": "A step was missed"},
        headers=csrf_headers(csrf),
    )
    assert reopened.status_code == 200, reopened.text
    assert _listed(client)["3001"]["completed_at"] is None
