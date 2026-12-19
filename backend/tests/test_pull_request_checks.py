import logging
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import time_machine
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import admin_login, csrf_headers
from factories import signed_in_user_id
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.github_settings import GitHubSettings
from release_manager.models.release import Release, ReleasePullRequest
from release_manager.services import github
from release_manager.services import pull_request_checks as checks
from release_manager.services.github import GitHubUnauthorized, GitHubUnavailable, PullResult

RELEASES = "/api/v1/releases"
VERSION = "2523"
TOKEN = "github_pat_example"  # noqa: S105 (placeholder)
MERGED_AT = datetime(2026, 12, 18, 1, 2, 3, tzinfo=UTC)
START = datetime(2026, 12, 18, 9, 0, tzinfo=UTC)


class FakeGitHub:
    """Answers by PR number; counts every call."""

    def __init__(self) -> None:
        self.results: dict[int, PullResult] = {
            1: PullResult("merged", MERGED_AT),
            2: PullResult("open", None),
        }
        self.error: Exception | None = None
        self.calls: list[int] = []

    def client_for(self, token: str) -> "FakeGitHub":
        assert token == TOKEN
        return self

    def pull_request(self, owner: str, repo: str, number: int) -> PullResult:
        self.calls.append(number)
        if self.error is not None:
            raise self.error
        return self.results[number]


@pytest.fixture
def fake_github(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeGitHub]:
    fake = FakeGitHub()
    monkeypatch.setattr(github, "client_for", fake.client_for)
    yield fake


@pytest.fixture
def frozen() -> Iterator[time_machine.Traveller]:
    with time_machine.travel(START, tick=False) as traveller:
        yield traveller


def _token(db: Session, secret_key: str) -> GitHubSettings:
    row = db.scalars(select(GitHubSettings)).one()
    row.token_ciphertext = github.encrypt_token(TOKEN, secret_key)
    row.token_login = "sam-okafor"
    db.flush()
    return row


def _release_with_prs(client: TestClient, db: Session) -> str:
    csrf = admin_login(client, db)
    created = client.post(
        RELEASES,
        json={"version": VERSION, "owner_id": signed_in_user_id(client)},
        headers=csrf_headers(csrf),
    )
    assert created.status_code == 201, created.text
    for number in (1, 2):
        added = client.post(
            f"{RELEASES}/{VERSION}/pull-requests",
            json={"url": f"https://github.com/example-org/core/pull/{number}"},
            headers=csrf_headers(csrf),
        )
        assert added.status_code == 201, added.text
    return csrf


def _view(client: TestClient) -> dict[str, Any]:
    response = client.get(f"{RELEASES}/{VERSION}")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _statuses(body: dict[str, Any]) -> dict[int, str | None]:
    return {pr["number"]: pr["status"] for pr in body["pull_requests"]}


def _status_events(db: Session) -> list[AuditEvent]:
    return list(
        db.scalars(
            select(AuditEvent)
            .where(AuditEvent.action == audit_actions.RELEASE_PULL_REQUEST_STATUS_CHANGED)
            .order_by(AuditEvent.id)
        )
    )


def test_view_checks_due_prs_and_records_status(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())

    first = _view(client)
    # The page answers with what was stored; the check runs after the response.
    assert _statuses(first) == {1: None, 2: None}
    assert first["merge_check"] == "on"
    assert sorted(fake_github.calls) == [1, 2]

    second = _view(client)
    assert _statuses(second) == {1: "merged", 2: "open"}
    merged = next(pr for pr in second["pull_requests"] if pr["number"] == 1)
    assert merged["merged_at"] == "2026-12-18T01:02:03Z"
    events = _status_events(db_session)
    assert [e.changes for e in events] == [
        {"pull_request": "example-org/core#1", "from": None, "to": "merged"},
        {"pull_request": "example-org/core#2", "from": None, "to": "open"},
    ]
    assert all(e.actor_user_id is None for e in events)
    release = db_session.scalars(select(Release)).one()
    assert all(e.release_id == release.id for e in events)


def test_not_due_not_checked(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())
    _view(client)
    assert sorted(fake_github.calls) == [1, 2]

    frozen.shift(timedelta(minutes=1))
    _view(client)
    assert sorted(fake_github.calls) == [1, 2]

    # Past the 2-minute interval: the open PR is due again; the merged one never is.
    frozen.shift(timedelta(minutes=2))
    _view(client)
    assert sorted(fake_github.calls) == [1, 2, 2]


def test_claim_prevents_double_fetch(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())
    ids = list(db_session.scalars(select(ReleasePullRequest.id)))
    secret = settings.secret_key.get_secret_value()

    def sessions() -> Any:
        from contextlib import nullcontext

        return nullcontext(db_session)

    # Two page views that both found the same PRs due before either check ran.
    checks.check_pull_requests(sessions, ids, secret)
    checks.check_pull_requests(sessions, ids, secret)
    assert sorted(fake_github.calls) == [1, 2]


def test_check_leaves_release_version_alone(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())
    before = _view(client)
    db_session.expire_all()
    release = db_session.scalars(select(Release)).one()
    after = _view(client)
    assert _statuses(after) == {1: "merged", 2: "open"}
    assert after["row_version"] == before["row_version"]
    assert after["updated_at"] == before["updated_at"]
    assert release.row_version == before["row_version"]


def test_github_unavailable_keeps_status(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())
    _view(client)
    fake_github.error = GitHubUnavailable("GitHub answered 503.")
    frozen.shift(timedelta(minutes=3))
    caplog.set_level(logging.DEBUG)

    assert _statuses(_view(client)) == {1: "merged", 2: "open"}
    assert _statuses(_view(client)) == {1: "merged", 2: "open"}
    assert any(
        r.levelno == logging.WARNING and "pull request check skipped" in r.getMessage()
        for r in caplog.records
    )
    assert TOKEN not in caplog.text


def test_unauthorized_stalls_checks(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())
    _view(client)
    fake_github.error = GitHubUnauthorized("GitHub didn't accept the token.")
    frozen.shift(timedelta(minutes=3))

    _view(client)
    assert fake_github.calls.count(2) == 2
    db_session.expire_all()
    assert db_session.scalars(select(GitHubSettings)).one().token_failed_at is not None

    frozen.shift(timedelta(minutes=3))
    stalled = _view(client)
    assert stalled["merge_check"] == "stalled"
    # Last-known statuses stay; nothing more is asked of GitHub.
    assert _statuses(stalled) == {1: "merged", 2: "open"}
    assert fake_github.calls.count(2) == 2


def test_unreadable_token_stalls(
    client: TestClient,
    db_session: Session,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _release_with_prs(client, db_session)
    _token(db_session, "another-secret-key-0123456789-abcdefgh")
    body = _view(client)
    assert body["merge_check"] == "stalled"
    assert fake_github.calls == []


@pytest.mark.parametrize("case", ["no_token", "completed", "cancelled"])
def test_no_checks(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
    case: str,
) -> None:
    _release_with_prs(client, db_session)
    if case != "no_token":
        _token(db_session, settings.secret_key.get_secret_value())
        release = db_session.scalars(select(Release)).one()
        release.status = case
        db_session.flush()
    body = _view(client)
    assert body["merge_check"] == ("off" if case == "no_token" else "on")
    assert fake_github.calls == []


def test_unknown_status(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())
    fake_github.results[2] = PullResult("unknown", None)
    _view(client)
    assert _statuses(_view(client))[2] == "unknown"


def _sessions(db: Session) -> Any:
    from contextlib import nullcontext

    return lambda: nullcontext(db)


def test_no_transaction_held_while_asking_github(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    """A slow GitHub must not pin a pooled connection for the length of the call."""
    _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())
    ids = list(db_session.scalars(select(ReleasePullRequest.id)))
    db_session.commit()
    held: list[bool] = []
    answer = fake_github.pull_request

    def watching(owner: str, repo: str, number: int) -> PullResult:
        held.append(db_session.in_transaction())
        return answer(owner, repo, number)

    fake_github.pull_request = watching  # type: ignore[method-assign]
    checks.check_pull_requests(_sessions(db_session), ids, settings.secret_key.get_secret_value())
    assert held == [False, False]


def test_outage_stops_the_round(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    """An outage hits every PR alike: one failed call ends the round; the rest stay due."""
    fake_github.results[1] = PullResult("open", None)  # both stay due: merged is never re-asked
    _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())
    _view(client)
    assert len(fake_github.calls) == 2
    fake_github.error = GitHubUnavailable("GitHub answered 503.")
    frozen.shift(timedelta(minutes=3))
    _view(client)
    assert len(fake_github.calls) == 3


def test_old_token_refusal_leaves_a_new_token_alone(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    """An admin saves a new token, then revokes the old one, while a check still holds it."""
    secret = settings.secret_key.get_secret_value()
    _release_with_prs(client, db_session)
    _token(db_session, secret)
    ids = list(db_session.scalars(select(ReleasePullRequest.id)))
    db_session.commit()
    new_ciphertext = github.encrypt_token("github_pat_new_example", secret)

    def replaced_then_refused(owner: str, repo: str, number: int) -> PullResult:
        row = db_session.scalars(select(GitHubSettings)).one()
        row.token_ciphertext = new_ciphertext
        db_session.commit()
        raise GitHubUnauthorized("GitHub didn't accept the token.")

    fake_github.pull_request = replaced_then_refused  # type: ignore[method-assign]
    checks.check_pull_requests(_sessions(db_session), ids, secret)
    db_session.expire_all()
    row = db_session.scalars(select(GitHubSettings)).one()
    assert row.token_ciphertext == new_ciphertext
    assert row.token_failed_at is None


def test_new_link_drops_the_old_prs_status(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    """Merged is never re-asked, so a corrected link must not inherit the old PR's Merged."""
    csrf = _release_with_prs(client, db_session)
    _token(db_session, settings.secret_key.get_secret_value())
    _view(client)  # the check runs after this response
    first = _view(client)
    assert _statuses(first) == {1: "merged", 2: "open"}
    pr_id = next(pr["id"] for pr in first["pull_requests"] if pr["number"] == 1)
    fake_github.results[3] = PullResult("open", None)

    edited = client.patch(
        f"{RELEASES}/{VERSION}/pull-requests/{pr_id}",
        json={"url": "https://github.com/example-org/core/pull/3"},
        headers=csrf_headers(csrf),
    )
    assert edited.status_code == 200, edited.text
    assert _statuses(_view(client)) == {3: None, 2: "open"}
    after = _view(client)
    assert _statuses(after) == {3: "open", 2: "open"}
    assert next(pr for pr in after["pull_requests"] if pr["number"] == 3)["merged_at"] is None


def test_result_for_an_edited_link_is_dropped(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
) -> None:
    """The link changed while GitHub was asked: the answer was about another PR."""
    secret = settings.secret_key.get_secret_value()
    _release_with_prs(client, db_session)
    _token(db_session, secret)
    pr = db_session.scalars(select(ReleasePullRequest).where(ReleasePullRequest.number == 1)).one()
    db_session.commit()

    def edited_then_merged(owner: str, repo: str, number: int) -> PullResult:
        row = db_session.get(ReleasePullRequest, pr.id)
        assert row is not None
        row.number = 3
        row.ref_key = "example-org/core#3"
        db_session.commit()
        return PullResult("merged", MERGED_AT)

    fake_github.pull_request = edited_then_merged  # type: ignore[method-assign]
    checks.check_pull_requests(_sessions(db_session), [pr.id], secret)
    db_session.expire_all()
    row = db_session.get(ReleasePullRequest, pr.id)
    assert row is not None
    assert (row.number, row.status, row.merged_at) == (3, None, None)
    assert _status_events(db_session) == []


@pytest.mark.parametrize("during_call", [False, True])
def test_no_status_written_to_a_closed_release(
    client: TestClient,
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    frozen: time_machine.Traveller,
    during_call: bool,
) -> None:
    """Completed and cancelled releases are read-only, to background checks too."""
    secret = settings.secret_key.get_secret_value()
    _release_with_prs(client, db_session)
    _token(db_session, secret)
    ids = list(db_session.scalars(select(ReleasePullRequest.id)))
    release = db_session.scalars(select(Release)).one()

    def cancel() -> None:
        row = db_session.get(Release, release.id)
        assert row is not None
        row.status = "cancelled"
        db_session.commit()

    if during_call:
        answer = fake_github.pull_request

        def cancelled_then(owner: str, repo: str, number: int) -> PullResult:
            cancel()
            return answer(owner, repo, number)

        fake_github.pull_request = cancelled_then  # type: ignore[method-assign]
    else:
        cancel()
    checks.check_pull_requests(_sessions(db_session), ids, secret)
    db_session.expire_all()
    rows = db_session.scalars(select(ReleasePullRequest)).all()
    assert [(r.status, r.merged_at) for r in rows] == [(None, None), (None, None)]
    assert _status_events(db_session) == []
    assert len(fake_github.calls) == (1 if during_call else 0)
