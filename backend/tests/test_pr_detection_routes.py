from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import time_machine
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers, make_component
from factories import signed_in_user_id
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.domain.releases import MAX_PULL_REQUESTS
from release_manager.models.audit import AuditEvent
from release_manager.models.github_settings import GitHubSettings
from release_manager.models.release import (
    Release,
    ReleaseComponent,
    ReleasePullRequest,
    ReleasePullRequestDismissal,
)
from release_manager.services import github
from release_manager.services.github import FoundPull

RELEASES = "/api/v1/releases"
VERSION = "2701"
REPO = "example-org/example-repo"
TOKEN = "github_pat_example"  # noqa: S105 (placeholder)
START = datetime(2026, 12, 22, 9, 0, tzinfo=UTC)


class FakeGitHub:
    def __init__(self) -> None:
        self.pulls: dict[str, list[FoundPull]] = {}
        self.calls: list[tuple[str, str, str]] = []

    def client_for(self, token: str) -> "FakeGitHub":
        assert token == TOKEN
        return self

    def pulls_for_branch(self, owner: str, repo: str, branch: str) -> list[FoundPull]:
        self.calls.append((owner, repo, branch))
        return self.pulls.get(f"{owner}/{repo}".lower(), [])

    def pull_request(self, owner: str, repo: str, number: int) -> github.PullResult:
        return github.PullResult("open", None)


@pytest.fixture
def fake_github(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeGitHub]:
    fake = FakeGitHub()
    monkeypatch.setattr(github, "client_for", fake.client_for)
    yield fake


@pytest.fixture
def frozen() -> Iterator[time_machine.Traveller]:
    with time_machine.travel(START, tick=False) as traveller:
        yield traveller


def _found(number: int) -> FoundPull:
    return FoundPull(number, f"https://github.com/{REPO}/pull/{number}", "open", None)


def _setup(
    client: TestClient, db: Session, settings: Settings, *, detection: bool = True
) -> tuple[str, ReleaseComponent]:
    """A release on branch 2701 with one component in REPO; detection and the token set."""
    csrf = admin_login(client, db)
    created = client.post(
        RELEASES,
        json={"version": VERSION, "owner_id": signed_in_user_id(client)},
        headers=csrf_headers(csrf),
    )
    assert created.status_code == 201, created.text
    row = db.scalars(select(GitHubSettings)).one()
    row.token_ciphertext = github.encrypt_token(TOKEN, settings.secret_key.get_secret_value())
    row.token_login = "sam-okafor"
    row.pr_detection_enabled = detection
    row.recheck_minutes = 2
    release = db.scalars(select(Release)).one()
    component = make_component(db, "Core", github_repo=REPO)
    link = ReleaseComponent(
        release_id=release.id, component_id=component.id, added_by=release.created_by
    )
    db.add(link)
    db.flush()
    return csrf, link


def _view(client: TestClient) -> dict[str, Any]:
    response = client.get(f"{RELEASES}/{VERSION}")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _events(db: Session, action: str) -> list[AuditEvent]:
    db.expire_all()
    return list(
        db.scalars(select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id))
    )


def _detected_pr(client: TestClient, fake: FakeGitHub, frozen: time_machine.Traveller) -> str:
    fake.pulls[REPO] = [_found(12)]
    _view(client)
    frozen.shift(timedelta(minutes=3))
    pull_requests = _view(client)["pull_requests"]
    assert [(p["number"], p["source"]) for p in pull_requests] == [(12, "detected")]
    return str(pull_requests[0]["id"])


def test_get_release_queues_detection_when_due(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _setup(client, db_session, settings)
    fake_github.pulls[REPO] = [_found(12)]

    # The page answers with what is stored; the look runs after the response is sent.
    assert _view(client)["pull_requests"] == []
    assert fake_github.calls == [("example-org", "example-repo", VERSION)]
    shown = _view(client)["pull_requests"]
    assert [(p["number"], p["source"]) for p in shown] == [(12, "detected")]


def test_get_release_no_task_when_disabled(
    client: TestClient, db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    _setup(client, db_session, settings, detection=False)
    fake_github.pulls[REPO] = [_found(12)]

    body = _view(client)
    assert _view(client)["pull_requests"] == []
    assert fake_github.calls == []
    assert body["pr_detection"]["enabled"] is False


def test_patch_detected_pr_refused(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    csrf, _ = _setup(client, db_session, settings)
    pr_id = _detected_pr(client, fake_github, frozen)

    response = client.patch(
        f"{RELEASES}/{VERSION}/pull-requests/{pr_id}",
        json={"url": "https://github.com/example-org/example-repo/pull/13"},
        headers=csrf_headers(csrf),
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "pull_request_detected"
    assert (
        response.json()["error"]["message"]
        == "This PR was found on GitHub and can't be edited. Remove it instead."
    )
    assert _events(db_session, audit_actions.RELEASE_PULL_REQUEST_UPDATED) == []


def test_remove_detected_pr_dismisses(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    csrf, _ = _setup(client, db_session, settings)
    pr_id = _detected_pr(client, fake_github, frozen)

    response = client.delete(
        f"{RELEASES}/{VERSION}/pull-requests/{pr_id}", headers=csrf_headers(csrf)
    )
    assert response.status_code == 204
    events = _events(db_session, audit_actions.RELEASE_PULL_REQUEST_REMOVED)
    assert [e.changes for e in events] == [
        {"pull_request": "example-org/example-repo#12", "dismissed": True}
    ]

    frozen.shift(timedelta(minutes=3))
    assert _view(client)["pull_requests"] == []
    frozen.shift(timedelta(minutes=3))
    assert _view(client)["pull_requests"] == []
    # Looked again each time it was due, and never added back.
    assert len(fake_github.calls) == 4
    assert len(_events(db_session, audit_actions.RELEASE_PULL_REQUEST_DETECTED)) == 1


def test_remove_manual_pr_leaves_no_dismissal(
    client: TestClient, db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    csrf, _ = _setup(client, db_session, settings)
    added = client.post(
        f"{RELEASES}/{VERSION}/pull-requests",
        json={"url": f"https://github.com/{REPO}/pull/12"},
        headers=csrf_headers(csrf),
    )
    assert added.status_code == 201
    client.delete(
        f"{RELEASES}/{VERSION}/pull-requests/{added.json()['id']}", headers=csrf_headers(csrf)
    )
    assert db_session.scalars(select(ReleasePullRequestDismissal)).all() == []
    events = _events(db_session, audit_actions.RELEASE_PULL_REQUEST_REMOVED)
    assert [e.changes for e in events] == [{"pull_request": "example-org/example-repo#12"}]


def test_dismissal_survives_component_round_trip(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    csrf, link = _setup(client, db_session, settings)
    pr_id = _detected_pr(client, fake_github, frozen)
    client.delete(f"{RELEASES}/{VERSION}/pull-requests/{pr_id}", headers=csrf_headers(csrf))

    release_id, component_id, added_by = link.release_id, link.component_id, link.added_by
    db_session.delete(link)
    db_session.flush()
    frozen.shift(timedelta(minutes=3))
    _view(client)
    db_session.add(
        ReleaseComponent(release_id=release_id, component_id=component_id, added_by=added_by)
    )
    db_session.flush()
    frozen.shift(timedelta(minutes=3))
    _view(client)
    frozen.shift(timedelta(minutes=3))

    assert _view(client)["pull_requests"] == []
    dismissals = db_session.scalars(select(ReleasePullRequestDismissal)).all()
    assert [d.ref_key for d in dismissals] == [f"{REPO}#12"]


def test_dismissal_survives_branch_change(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    csrf, _ = _setup(client, db_session, settings)
    pr_id = _detected_pr(client, fake_github, frozen)
    client.delete(f"{RELEASES}/{VERSION}/pull-requests/{pr_id}", headers=csrf_headers(csrf))

    body = _view(client)
    changed = client.patch(
        f"{RELEASES}/{VERSION}",
        json={"row_version": body["row_version"], "branch": "release/2701"},
        headers=csrf_headers(csrf),
    )
    assert changed.status_code == 200, changed.text
    assert _view(client)["pull_requests"] == []
    assert fake_github.calls[-1] == ("example-org", "example-repo", "release/2701")
    dismissals = db_session.scalars(select(ReleasePullRequestDismissal)).all()
    assert [d.ref_key for d in dismissals] == [f"{REPO}#12"]


def test_manual_add_clears_dismissal(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    csrf, _ = _setup(client, db_session, settings)
    pr_id = _detected_pr(client, fake_github, frozen)
    client.delete(f"{RELEASES}/{VERSION}/pull-requests/{pr_id}", headers=csrf_headers(csrf))

    added = client.post(
        f"{RELEASES}/{VERSION}/pull-requests",
        json={"url": f"https://github.com/{REPO}/pull/12"},
        headers=csrf_headers(csrf),
    )
    assert added.status_code == 201
    assert added.json()["source"] == "manual"
    assert db_session.scalars(select(ReleasePullRequestDismissal)).all() == []
    events = _events(db_session, audit_actions.RELEASE_PULL_REQUEST_ADDED)
    assert [e.changes["pull_request"] for e in events] == ["example-org/example-repo#12"]
    prs = db_session.scalars(select(ReleasePullRequest)).all()
    assert [(p.number, p.source) for p in prs] == [(12, "manual")]


def test_release_out_pr_detection_shape(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _setup(client, db_session, settings)
    db_session.scalars(select(GitHubSettings)).one().always_check_repos = [
        "example-org/Alpha",
        "EXAMPLE-ORG/example-repo",
    ]
    db_session.flush()

    first = _view(client)["pr_detection"]
    assert first == {
        "enabled": True,
        "limit_reached": False,
        "repos": [
            {
                "owner": "example-org",
                "repo": "Alpha",
                "result": None,
                "scanned_at": None,
                "always_check": True,
            },
            {
                "owner": "example-org",
                "repo": "example-repo",
                "result": None,
                "scanned_at": None,
                "always_check": True,
            },
        ],
    }
    second = _view(client)["pr_detection"]
    assert [(r["repo"], r["result"]) for r in second["repos"]] == [
        ("Alpha", "ok"),
        ("example-repo", "ok"),
    ]
    assert all(r["scanned_at"] == "2026-12-22T09:00:00Z" for r in second["repos"])


def test_release_out_limit_reached(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _setup(client, db_session, settings)
    fake_github.pulls[REPO] = [_found(n) for n in range(1, MAX_PULL_REQUESTS + 5)]
    _view(client)
    assert _view(client)["pr_detection"]["limit_reached"] is True


def test_pr_out_source(
    client: TestClient, db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    csrf, _ = _setup(client, db_session, settings, detection=False)
    added = client.post(
        f"{RELEASES}/{VERSION}/pull-requests",
        json={"url": f"https://github.com/{REPO}/pull/12"},
        headers=csrf_headers(csrf),
    )
    assert added.json()["source"] == "manual"
    assert [p["source"] for p in _view(client)["pull_requests"]] == ["manual"]
