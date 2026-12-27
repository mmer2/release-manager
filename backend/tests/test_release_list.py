"""What the releases list carries for Home: completion dates and unmerged PR counts."""

from datetime import UTC, datetime
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers
from release_manager.config import Settings
from release_manager.models.release import Release, ReleasePullRequest
from release_manager.models.user import User
from release_manager.services import github, github_settings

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


def _prs(db: Session, release: Release, *statuses: str | None) -> None:
    for number, status in enumerate(statuses, start=1):
        db.add(
            ReleasePullRequest(
                release_id=release.id,
                url=f"https://github.com/example/api/pull/{number}",
                owner="example",
                repo="api",
                number=number,
                ref_key=f"example/api#{number}",
                status=status,
                added_by=release.created_by,
            )
        )
    db.flush()


def _listed(client: TestClient) -> dict[str, dict[str, Any]]:
    response = client.get(RELEASES)
    assert response.status_code == 200, response.text
    return {r["version"]: r for r in response.json()}


def _set_token(db: Session, settings: Settings, *, failed: bool = False) -> None:
    row = github_settings.load(db)
    row.token_ciphertext = github.encrypt_token(
        "example-token", settings.secret_key.get_secret_value()
    )
    row.token_failed_at = DONE_AT if failed else None
    db.flush()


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


def test_list_counts_unmerged_prs(
    client: TestClient, db_session: Session, settings: Settings
) -> None:
    admin_login(client, db_session)
    _set_token(db_session, settings)
    _prs(db_session, _release(db_session, "3001"), "open", "closed", "merged", "unknown", None)
    _prs(db_session, _release(db_session, "3002"), "merged")
    _release(db_session, "3003")

    listed = _listed(client)
    assert {v: r["unmerged_pr_count"] for v, r in listed.items()} == {
        "3001": 2,
        "3002": 0,
        "3003": 0,
    }


def test_unmerged_count_is_zero_without_a_token(client: TestClient, db_session: Session) -> None:
    admin_login(client, db_session)
    _prs(db_session, _release(db_session, "3001"), "open", "closed")

    assert _listed(client)["3001"]["unmerged_pr_count"] == 0


def test_unmerged_count_keeps_the_last_known_while_checks_are_stalled(
    client: TestClient, db_session: Session, settings: Settings
) -> None:
    admin_login(client, db_session)
    _set_token(db_session, settings, failed=True)
    _prs(db_session, _release(db_session, "3001"), "open", "closed")

    assert _listed(client)["3001"]["unmerged_pr_count"] == 2


def test_list_query_count_does_not_grow(
    client: TestClient, db_session: Session, settings: Settings
) -> None:
    admin_login(client, db_session)
    _set_token(db_session, settings)
    statements: list[str] = []
    engine = db_session.get_bind()

    def spy(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        statements.append(statement)

    def count() -> int:
        db_session.expire_all()
        statements.clear()
        event.listen(engine, "before_cursor_execute", spy)
        try:
            _listed(client)
        finally:
            event.remove(engine, "before_cursor_execute", spy)
        return len(statements)

    _prs(db_session, _release(db_session, "3001"), "open")
    one = count()
    for version in ("3002", "3003", "3004", "3005"):
        _prs(db_session, _release(db_session, version), "open")
    assert count() == one
