import itertools
import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers
from factories import login, make_user, signed_in_user_id
from release_manager.domain import audit_actions
from release_manager.domain.releases import PULL_REQUEST_URL_MESSAGE
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.release import (
    Release,
    ReleasePullRequest,
    ReleaseRepoScan,
)
from release_manager.services import releases as release_service

RELEASES = "/api/v1/releases"
GITHUB = "https://github.com/example-org"


def _audits(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def _all_audits(db: Session) -> int:
    db.expire_all()
    return len(list(db.scalars(select(AuditEvent))))


def _create(client: TestClient, csrf: str, version: str = "1.0.0", **extra: Any) -> dict[str, Any]:
    payload = {"version": version, "owner_id": signed_in_user_id(client), **extra}
    response = client.post(RELEASES, json=payload, headers=csrf_headers(csrf))
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def _cancel(
    client: TestClient, csrf: str, release: dict[str, Any], reason: str = "Scrapped"
) -> Any:
    return client.post(
        f"{RELEASES}/{release['version']}/cancel",
        json={"row_version": release["row_version"], "reason": reason},
        headers=csrf_headers(csrf),
    )


def _error(response: Any) -> dict[str, Any]:
    error: dict[str, Any] = response.json()["error"]
    return error


def test_create_list_and_get(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    created = _create(client, csrf, "  1.0.0 ", summary_md="# Hi")
    assert created["version"] == "1.0.0"
    assert created["status"] == "planning"
    assert "git_branch" not in created
    assert created["summary_md"] == "# Hi"
    assert created["pull_requests"] == []
    assert created["components"] == []
    assert created["status_reason"] is None
    assert created["row_version"] == 1
    assert created["created_by"]["display_name"] == "Root"
    _create(client, csrf, "2.0.0")

    listed = client.get(RELEASES)
    assert listed.status_code == 200
    assert [r["version"] for r in listed.json()] == ["2.0.0", "1.0.0"]
    assert listed.json()[1]["component_count"] == 0
    assert set(listed.json()[0]) == {
        "version",
        "branch",
        "status",
        "owner",
        "component_count",
        "unmerged_pr_count",
        "created_at",
        "updated_at",
        "completed_at",
        "destinations",
    }
    assert listed.json()[0]["destinations"] == []
    assert client.get(f"{RELEASES}/1.0.0").json() == created
    missing = client.get(f"{RELEASES}/9.9.9")
    assert missing.status_code == 404
    assert _error(missing)["message"] == "Release not found."
    events = _audits(db_session, audit_actions.RELEASE_CREATED)
    assert len(events) == 2
    assert events[0].changes == {"version": "1.0.0", "owner": "Root"}
    assert events[0].entity_type == "release"
    assert events[0].release_id is not None
    assert events[0].entity_id == str(events[0].release_id)


@pytest.mark.parametrize(
    ("body", "field", "message"),
    [
        (
            {"version": "has space"},
            "version",
            "Use 1–32 letters, numbers, dots, dashes or underscores.",
        ),
        ({"version": "  "}, "version", "Use 1–32 letters, numbers, dots, dashes or underscores."),
        (
            {"version": "1.0", "summary_md": "x" * 20_001},
            "summary_md",
            "Use at most 20,000 characters.",
        ),
    ],
)
def test_create_validation(
    client: TestClient, db_session: Session, body: dict[str, Any], field: str, message: str
) -> None:
    csrf = admin_login(client, db_session)
    response = client.post(RELEASES, json=body, headers=csrf_headers(csrf))
    assert response.status_code == 422
    assert {"field": field, "message": message} in _error(response)["fields"]


def test_create_duplicate_version_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    first = _create(client, csrf, "1.0.0")
    again = client.post(
        RELEASES,
        json={"version": "1.0.0", "owner_id": signed_in_user_id(client)},
        headers=csrf_headers(csrf),
    )
    assert again.status_code == 409
    assert _error(again) == {"code": "version_taken", "message": "Release 1.0.0 already exists."}
    # Case-sensitive: a different case is a different version.
    _create(client, csrf, "1.0.0-RC")
    _create(client, csrf, "1.0.0-rc")
    # A cancelled release keeps its version reserved.
    assert _cancel(client, csrf, first).status_code == 200
    reused = client.post(
        RELEASES,
        json={"version": "1.0.0", "owner_id": signed_in_user_id(client)},
        headers=csrf_headers(csrf),
    )
    assert reused.status_code == 409
    assert _error(reused)["code"] == "version_taken"


def test_create_refuses_git_branch(client: TestClient, db_session: Session) -> None:
    # The field is gone: a client still sending it is told so rather than silently ignored.
    csrf = admin_login(client, db_session)
    body = {"version": "1.0", "owner_id": signed_in_user_id(client), "git_branch": "main"}
    response = client.post(RELEASES, json=body, headers=csrf_headers(csrf))
    assert response.status_code == 422
    assert "git_branch" in {f["field"] for f in _error(response)["fields"]}


def test_update_audits_diff_and_bumps_version(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    release = _create(client, csrf, summary_md="old")
    response = client.patch(
        f"{RELEASES}/1.0.0",
        json={"row_version": 1, "summary_md": "notes"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["row_version"] == 2
    assert body["summary_md"] == "notes"
    assert body["updated_at"] >= release["updated_at"]
    events = _audits(db_session, audit_actions.RELEASE_UPDATED)
    assert len(events) == 1
    assert events[0].changes == {
        "summary_md": {"from": "old", "to": "notes"},
    }
    assert events[0].release_id is not None


def test_update_rejects_null_and_unknown(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf)
    for payload in (
        {"row_version": 1, "summary_md": None},
        {"row_version": 1, "version": "2"},
        {"row_version": 1, "git_branch": "main"},
    ):
        response = client.patch(f"{RELEASES}/1.0.0", json=payload, headers=csrf_headers(csrf))
        assert response.status_code == 422


def test_noop_update_writes_nothing(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, summary_md="main")
    before = _all_audits(db_session)
    response = client.patch(
        f"{RELEASES}/1.0.0",
        json={"row_version": 1, "summary_md": "main"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 200
    assert response.json()["row_version"] == 1
    assert _all_audits(db_session) == before


def test_stale_row_version_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    release = _create(client, csrf)
    client.patch(
        f"{RELEASES}/1.0.0",
        json={"row_version": 1, "summary_md": "x"},
        headers=csrf_headers(csrf),
    )
    stale = {"row_version": release["row_version"]}
    for path, payload in (
        ("", {"summary_md": "y"}),
        ("/cancel", {"reason": "r"}),
        ("/reopen", {"reason": "r"}),
    ):
        method = "PATCH" if path == "" else "POST"
        response = client.request(
            method, f"{RELEASES}/1.0.0{path}", json={**stale, **payload}, headers=csrf_headers(csrf)
        )
        assert response.status_code == 409, (path, response.text)
        assert _error(response) == {
            "code": "stale_row_version",
            "message": "This release was changed by someone else. Reload and try again.",
        }


def test_cancel_requires_reason_and_sets_status_reason(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    release = _create(client, csrf)
    for reason in ("", "   ", "x" * 501):
        bad = _cancel(client, csrf, release, reason)
        assert bad.status_code == 422
        assert {"field": "reason", "message": "Give a reason (up to 500 characters)."} in _error(
            bad
        )["fields"]
    cancelled = _cancel(client, csrf, release, "  Not needed  ")
    assert cancelled.status_code == 200, cancelled.text
    body = cancelled.json()
    assert body["status"] == "cancelled"
    assert body["status_reason"] == "Not needed"
    assert body["row_version"] == 2
    events = _audits(db_session, audit_actions.RELEASE_CANCELLED)
    assert [e.changes for e in events] == [{"reason": "Not needed"}]
    assert events[0].release_id is not None


def test_cancelled_release_is_read_only(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    release = _create(client, csrf)
    pr = client.post(
        f"{RELEASES}/1.0.0/pull-requests",
        json={"url": f"{GITHUB}/core/pull/1"},
        headers=csrf_headers(csrf),
    ).json()
    release = client.get(f"{RELEASES}/1.0.0").json()
    cancelled = _cancel(client, csrf, release).json()
    expected = {
        "code": "release_read_only",
        "message": "This release is cancelled, so it can't be changed.",
    }
    writes = [
        ("PATCH", "", {"row_version": cancelled["row_version"], "summary_md": "x"}),
        ("POST", "/pull-requests", {"url": f"{GITHUB}/core/pull/2"}),
        ("PATCH", f"/pull-requests/{pr['id']}", {"url": f"{GITHUB}/core/pull/3"}),
        ("DELETE", f"/pull-requests/{pr['id']}", None),
    ]
    for method, path, payload in writes:
        response = client.request(
            method, f"{RELEASES}/1.0.0{path}", json=payload, headers=csrf_headers(csrf)
        )
        assert response.status_code == 409, (method, path, response.text)
        assert _error(response) == expected
    again = _cancel(client, csrf, cancelled)
    assert again.status_code == 409
    assert _error(again) == {
        "code": "invalid_transition",
        "message": "Only a release that isn't completed or cancelled can be cancelled.",
    }


def test_reopen_admin_only_sets_planning(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    release = _create(client, csrf)
    cancelled = _cancel(client, csrf, release).json()
    reopened = client.post(
        f"{RELEASES}/1.0.0/reopen",
        json={"row_version": cancelled["row_version"], "reason": "  Back on "},
        headers=csrf_headers(csrf),
    )
    assert reopened.status_code == 200, reopened.text
    body = reopened.json()
    assert body["status"] == "planning"
    assert body["status_reason"] == "Back on"
    assert body["row_version"] == 3
    events = _audits(db_session, audit_actions.RELEASE_REOPENED)
    assert [e.changes for e in events] == [
        {"reason": "Back on", "status": {"from": "cancelled", "to": "planning"}}
    ]
    # It's writable again.
    assert (
        client.patch(
            f"{RELEASES}/1.0.0",
            json={"row_version": 3, "summary_md": "b"},
            headers=csrf_headers(csrf),
        ).status_code
        == 200
    )


def test_reopen_from_planning_409(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    release = _create(client, csrf)
    response = client.post(
        f"{RELEASES}/1.0.0/reopen",
        json={"row_version": release["row_version"], "reason": "why"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 409
    assert _error(response) == {
        "code": "invalid_transition",
        "message": "Only a completed or cancelled release can be reopened.",
    }


def _add_pr(client: TestClient, csrf: str, url: str, version: str = "1.0.0") -> Any:
    return client.post(
        f"{RELEASES}/{version}/pull-requests", json={"url": url}, headers=csrf_headers(csrf)
    )


def test_pull_requests_add_update_remove_and_order(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf)
    first = _add_pr(client, csrf, f" {GITHUB}/core/pull/11057/files ")
    assert first.status_code == 201, first.text
    core_id = first.json()["id"]
    assert first.json() == {
        "id": core_id,
        "owner": "example-org",
        "repo": "core",
        "number": 11057,
        "url": f"{GITHUB}/core/pull/11057",
        # Unchecked until the release is viewed with a GitHub token set.
        "status": None,
        "merged_at": None,
        "source": "manual",
    }
    second = _add_pr(client, csrf, f"{GITHUB}/secrets/pull/217")
    assert second.status_code == 201
    secrets_id = second.json()["id"]
    detail = client.get(f"{RELEASES}/1.0.0").json()
    assert [(p["repo"], p["number"]) for p in detail["pull_requests"]] == [
        ("core", 11057),
        ("secrets", 217),
    ]
    assert detail["row_version"] == 3
    added = _audits(db_session, audit_actions.RELEASE_PULL_REQUEST_ADDED)
    assert added[0].changes == {
        "pull_request": "example-org/core#11057",
        "url": f"{GITHUB}/core/pull/11057",
    }
    assert added[0].release_id is not None

    updated = client.patch(
        f"{RELEASES}/1.0.0/pull-requests/{secrets_id}",
        json={"url": f"{GITHUB}/secrets/pull/218"},
        headers=csrf_headers(csrf),
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["number"] == 218
    assert _audits(db_session, audit_actions.RELEASE_PULL_REQUEST_UPDATED)[0].changes == {
        "pull_request": {"from": "example-org/secrets#217", "to": "example-org/secrets#218"}
    }
    assert client.get(f"{RELEASES}/1.0.0").json()["row_version"] == 4

    # Another view of the same PR is a no-op: nothing written, nothing bumped.
    before = _all_audits(db_session)
    noop = client.patch(
        f"{RELEASES}/1.0.0/pull-requests/{secrets_id}",
        json={"url": f"{GITHUB}/secrets/pull/218/commits"},
        headers=csrf_headers(csrf),
    )
    assert noop.status_code == 200
    assert _all_audits(db_session) == before
    assert client.get(f"{RELEASES}/1.0.0").json()["row_version"] == 4

    removed = client.delete(f"{RELEASES}/1.0.0/pull-requests/{core_id}", headers=csrf_headers(csrf))
    assert removed.status_code == 204
    detail = client.get(f"{RELEASES}/1.0.0").json()
    assert [p["number"] for p in detail["pull_requests"]] == [218]
    assert detail["row_version"] == 5
    assert _audits(db_session, audit_actions.RELEASE_PULL_REQUEST_REMOVED)[0].changes == {
        "pull_request": "example-org/core#11057"
    }

    for method in ("PATCH", "DELETE"):
        missing = client.request(
            method,
            f"{RELEASES}/1.0.0/pull-requests/{uuid.uuid4()}",
            json={"url": f"{GITHUB}/x/pull/1"} if method == "PATCH" else None,
            headers=csrf_headers(csrf),
        )
        assert missing.status_code == 404
    # A PR of another release is not reachable through this one.
    _create(client, csrf, "2.0.0")
    other = client.delete(
        f"{RELEASES}/2.0.0/pull-requests/{secrets_id}", headers=csrf_headers(csrf)
    )
    assert other.status_code == 404
    assert _add_pr(client, csrf, f"{GITHUB}/a/pull/1", version="9.9.9").status_code == 404


DUPLICATE = {
    "code": "pull_request_duplicate",
    "message": "This PR is already on the release.",
    "fields": [{"field": "url", "message": "This PR is already on the release."}],
}


def test_pull_request_duplicates_refused(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf)
    assert _add_pr(client, csrf, f"{GITHUB}/core/pull/7").status_code == 201
    again = _add_pr(client, csrf, "https://github.com/Example-Org/CORE/pull/7")
    assert again.status_code == 422
    assert _error(again) == DUPLICATE

    eight = _add_pr(client, csrf, f"{GITHUB}/core/pull/8").json()
    clash = client.patch(
        f"{RELEASES}/1.0.0/pull-requests/{eight['id']}",
        json={"url": f"{GITHUB}/core/pull/7"},
        headers=csrf_headers(csrf),
    )
    assert clash.status_code == 422
    assert _error(clash) == DUPLICATE
    numbers = [p["number"] for p in client.get(f"{RELEASES}/1.0.0").json()["pull_requests"]]
    assert numbers == [7, 8]

    _create(client, csrf, "2.0.0")
    assert _add_pr(client, csrf, f"{GITHUB}/core/pull/7", version="2.0.0").status_code == 201


def test_pull_request_duplicate_race_maps_to_duplicate(
    client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf)
    assert _add_pr(client, csrf, f"{GITHUB}/core/pull/7").status_code == 201
    # As if a concurrent request inserted the same PR after this one's check ran.
    monkeypatch.setattr(release_service, "_pull_request_taken", lambda *args, **kwargs: False)
    again = _add_pr(client, csrf, f"{GITHUB}/core/pull/7")
    assert again.status_code == 422
    assert _error(again) == DUPLICATE
    assert len(client.get(f"{RELEASES}/1.0.0").json()["pull_requests"]) == 1


@pytest.mark.parametrize(
    "url", ["https://jira.example.com/x", "https://github.com/o/r/tree/2523", ""]
)
def test_pull_request_url_rules(client: TestClient, db_session: Session, url: str) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf)
    response = _add_pr(client, csrf, url)
    assert response.status_code == 422
    assert {"field": "url", "message": PULL_REQUEST_URL_MESSAGE} in _error(response)["fields"]


def test_max_20_pull_requests(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf)
    for i in range(1, 21):
        assert _add_pr(client, csrf, f"{GITHUB}/core/pull/{i}").status_code == 201
    over = _add_pr(client, csrf, f"{GITHUB}/core/pull/21")
    assert over.status_code == 422
    assert _error(over)["code"] == "too_many_pull_requests"
    assert _error(over)["message"] == "A release can have at most 20 PRs."
    numbers = [p["number"] for p in client.get(f"{RELEASES}/1.0.0").json()["pull_requests"]]
    assert numbers == list(range(1, 21))


def test_list_status_filter(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "1.0.0")
    two = _create(client, csrf, "2.0.0")
    _cancel(client, csrf, two)
    cancelled = client.get(RELEASES, params={"status": "cancelled"})
    assert [r["version"] for r in cancelled.json()] == ["2.0.0"]
    planning = client.get(RELEASES, params={"status": "planning"})
    assert [r["version"] for r in planning.json()] == ["1.0.0"]
    assert client.get(RELEASES, params={"status": "bogus"}).status_code == 422


_counter = itertools.count(1)


def _seed(db: Session, status: str = "planning") -> tuple[Release, ReleasePullRequest]:
    """A release row (and one PR) inserted directly, with a version unique within the run."""
    creator = make_user(db, username=f"seed{next(_counter)}", role=Role.READER)
    version = f"s{next(_counter)}"
    release = Release(
        version=version, branch=version, status=status, created_by=creator.id, owner_id=creator.id
    )
    db.add(release)
    db.flush()
    pr = ReleasePullRequest(
        release_id=release.id,
        owner="example-org",
        repo="seeded",
        number=1,
        ref_key="example-org/seeded#1",
        url=f"{GITHUB}/seeded/pull/1",
        added_by=creator.id,
    )
    db.add(pr)
    db.flush()
    return release, pr


def test_release_role_matrix(client: TestClient, db_session: Session) -> None:
    # (id, method, path template, payload, seed status, status per role). {v}/{l} are the
    # seeded release's version and PR id; create ignores them and sends a unique version.
    denied = 403
    cases: list[tuple[str, str, str, dict[str, Any] | None, str, dict[Role, int]]] = [
        ("create", "POST", RELEASES, {}, "planning", {Role.RELEASE_ADMIN: 201, Role.ADMIN: 201}),
        (
            "update",
            "PATCH",
            "{v}",
            {"summary_md": "b"},
            "planning",
            {Role.RELEASE_ADMIN: 200, Role.ADMIN: 200},
        ),
        (
            "cancel",
            "POST",
            "{v}/cancel",
            {"reason": "r"},
            "planning",
            {Role.RELEASE_ADMIN: 200, Role.ADMIN: 200},
        ),
        (
            "add-pull-request",
            "POST",
            "{v}/pull-requests",
            {"url": f"{GITHUB}/n/pull/1"},
            "planning",
            {Role.RELEASE_ADMIN: 201, Role.ADMIN: 201},
        ),
        (
            "update-pull-request",
            "PATCH",
            "{v}/pull-requests/{l}",
            {"url": f"{GITHUB}/n/pull/2"},
            "planning",
            {Role.RELEASE_ADMIN: 200, Role.ADMIN: 200},
        ),
        (
            "remove-pull-request",
            "DELETE",
            "{v}/pull-requests/{l}",
            None,
            "planning",
            {Role.RELEASE_ADMIN: 204, Role.ADMIN: 204},
        ),
        ("reopen", "POST", "{v}/reopen", {"reason": "r"}, "cancelled", {Role.ADMIN: 200}),
        (
            "mark-ready",
            "POST",
            "{v}/ready",
            {},
            "planning",
            {Role.RELEASE_ADMIN: 200, Role.ADMIN: 200},
        ),
        (
            "back-to-planning",
            "POST",
            "{v}/planning",
            {},
            "ready",
            {Role.RELEASE_ADMIN: 200, Role.ADMIN: 200},
        ),
    ]
    for role in (Role.READER, Role.CONTRIBUTOR, Role.RELEASE_ADMIN, Role.ADMIN):
        make_user(db_session, username=f"u_{role.value}", role=role)
        csrf = login(client, f"u_{role.value}")
        assert client.get(RELEASES).status_code == 200
        for name, method, path, payload, status, expected in cases:
            release, pr = _seed(db_session, status)
            url = (
                path
                if path == RELEASES
                else f"{RELEASES}/" + path.format(v=release.version, l=pr.id)
            )
            body: dict[str, Any] | None = None if payload is None else dict(payload)
            if name == "create":
                assert body is not None
                body["version"] = f"c{next(_counter)}"
                body["owner_id"] = signed_in_user_id(client)
            elif name in {"update", "cancel", "reopen", "mark-ready", "back-to-planning"}:
                assert body is not None
                body["row_version"] = release.row_version
            response = client.request(method, url, json=body, headers=csrf_headers(csrf))
            want = expected.get(role, denied)
            assert response.status_code == want, (role, name, response.text)
        client.cookies.clear()


@pytest.mark.parametrize("status", ["cancelled", "completed"])
def test_read_only_statuses_reject_writes_and_transitions(
    client: TestClient, db_session: Session, status: str
) -> None:
    csrf = admin_login(client, db_session)
    release, pr = _seed(db_session, status)
    base = f"{RELEASES}/{release.version}"
    expected = {
        "code": "release_read_only",
        "message": f"This release is {status}, so it can't be changed.",
    }
    for method, path, payload in (
        ("PATCH", "", {"row_version": 1, "summary_md": "x"}),
        ("POST", "/pull-requests", {"url": f"{GITHUB}/core/pull/2"}),
        ("PATCH", f"/pull-requests/{pr.id}", {"url": f"{GITHUB}/core/pull/3"}),
        ("DELETE", f"/pull-requests/{pr.id}", None),
    ):
        response = client.request(method, base + path, json=payload, headers=csrf_headers(csrf))
        assert response.status_code == 409, (method, path, response.text)
        assert _error(response) == expected
    cancel = client.post(
        f"{base}/cancel", json={"row_version": 1, "reason": "r"}, headers=csrf_headers(csrf)
    )
    assert cancel.status_code == 409
    assert _error(cancel)["code"] == "invalid_transition"
    reopen = client.post(
        f"{base}/reopen", json={"row_version": 1, "reason": "again"}, headers=csrf_headers(csrf)
    )
    assert reopen.status_code == 200, reopen.text
    assert reopen.json()["status"] == "planning"
    assert _audits(db_session, audit_actions.RELEASE_REOPENED)[0].changes == {
        "reason": "again",
        "status": {"from": status, "to": "planning"},
    }


def test_releases_list_newest_first_within_one_transaction(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    versions = [f"v{i}" for i in range(15)]
    for version in versions:
        _create(client, csrf, version)
    assert [r["version"] for r in client.get(RELEASES).json()] == versions[::-1]


def test_create_race_maps_to_version_taken(
    client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "1.0.0")
    # Blind the pre-check so the unique constraint is what rejects the insert.
    monkeypatch.setattr(release_service, "_version_exists", lambda db, version: False)
    response = client.post(
        RELEASES,
        json={"version": "1.0.0", "owner_id": signed_in_user_id(client)},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 409
    assert _error(response) == {"code": "version_taken", "message": "Release 1.0.0 already exists."}
    # The session is still usable afterwards.
    assert client.get(f"{RELEASES}/1.0.0").status_code == 200
    assert _create(client, csrf, "2.0.0")["version"] == "2.0.0"


def test_new_release_branch_is_version(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    created = _create(client, csrf, "2701")
    assert created["branch"] == "2701"
    listed = client.get(RELEASES).json()
    assert [(r["version"], r["branch"]) for r in listed] == [("2701", "2701")]


def test_create_with_branch(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    created = _create(client, csrf, "2701", branch=" release/2701-hotfix ")
    assert created["branch"] == "release/2701-hotfix"
    [event] = _audits(db_session, audit_actions.RELEASE_CREATED)
    assert event.changes is not None
    assert event.changes["branch"] == "release/2701-hotfix"


def test_create_with_null_branch_uses_version(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    assert _create(client, csrf, "2701", branch=None)["branch"] == "2701"


def test_create_branch_same_as_version_is_not_audited(
    client: TestClient, db_session: Session
) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "2701", branch="2701")
    [event] = _audits(db_session, audit_actions.RELEASE_CREATED)
    assert event.changes is not None
    assert "branch" not in event.changes


def test_create_branch_invalid(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    body = {"version": "2701", "owner_id": signed_in_user_id(client), "branch": "bad..name"}
    response = client.post(RELEASES, json=body, headers=csrf_headers(csrf))
    assert response.status_code == 422
    assert _error(response)["fields"] == [
        {"field": "branch", "message": "Enter a Git branch name, like 2701."}
    ]
    assert client.get(f"{RELEASES}/2701").status_code == 404


def _patch_branch(
    client: TestClient, csrf: str, version: str, branch: str, row_version: int
) -> Any:
    return client.patch(
        f"{RELEASES}/{version}",
        json={"branch": branch, "row_version": row_version},
        headers=csrf_headers(csrf),
    )


def test_update_branch(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "2701")
    response = _patch_branch(client, csrf, "2701", "release/2701", 1)
    assert response.status_code == 200, response.text
    assert response.json()["branch"] == "release/2701"
    assert response.json()["row_version"] == 2
    events = _audits(db_session, audit_actions.RELEASE_UPDATED)
    assert len(events) == 1
    assert events[0].changes == {"branch": {"from": "2701", "to": "release/2701"}}


def test_update_same_branch_writes_nothing(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "2701")
    before = _all_audits(db_session)
    response = _patch_branch(client, csrf, "2701", "2701", 1)
    assert response.status_code == 200
    assert response.json()["row_version"] == 1
    assert _all_audits(db_session) == before


def test_update_branch_drops_detected_prs_only(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    release, manual = _seed(db_session)
    detected = ReleasePullRequest(
        release_id=release.id,
        owner="example-org",
        repo="example-repo",
        number=12,
        ref_key="example-org/example-repo#12",
        url=f"{GITHUB}/example-repo/pull/12",
        source="detected",
        added_by=None,
    )
    scan = ReleaseRepoScan(
        release_id=release.id,
        repo_key="example-org/example-repo",
        owner="example-org",
        repo="example-repo",
        scanned_at=release.created_at,
        result="ok",
        branch=release.branch,
    )
    db_session.add_all([detected, scan])
    db_session.commit()
    response = _patch_branch(client, csrf, release.version, "release/x", 1)
    assert response.status_code == 200, response.text
    db_session.expire_all()
    remaining = db_session.scalars(
        select(ReleasePullRequest.id).where(ReleasePullRequest.release_id == release.id)
    ).all()
    assert remaining == [manual.id]
    assert (
        db_session.get(ReleaseRepoScan, (release.id, "example-org/example-repo")).scanned_at is None
    )  # type: ignore[union-attr]
    events = _audits(db_session, audit_actions.RELEASE_UPDATED)
    assert len(events) == 1
    assert events[0].changes["detected_pull_requests_removed"] == ["example-org/example-repo#12"]
    assert events[0].changes["branch"] == {"from": release.version, "to": "release/x"}


def test_update_branch_invalid(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "2701")
    response = _patch_branch(client, csrf, "2701", "bad..name", 1)
    assert response.status_code == 422
    error = _error(response)
    assert error["code"] == "validation_error"
    assert error["fields"][0] == {
        "field": "branch",
        "message": "Enter a Git branch name, like 2701.",
    }


def test_update_branch_read_only(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    release, _ = _seed(db_session, "completed")
    response = _patch_branch(client, csrf, release.version, "other", 1)
    assert response.status_code == 409
    assert _error(response)["code"] == "release_read_only"


def test_update_branch_stale(client: TestClient, db_session: Session) -> None:
    csrf = admin_login(client, db_session)
    _create(client, csrf, "2701")
    response = _patch_branch(client, csrf, "2701", "other", 7)
    assert response.status_code == 409
    assert _error(response)["code"] == "stale_row_version"
