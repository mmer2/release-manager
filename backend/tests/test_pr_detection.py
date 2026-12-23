import logging
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager, nullcontext
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from factories import make_user
from release_manager.clock import utcnow
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.component import Component
from release_manager.models.github_settings import GitHubSettings
from release_manager.models.release import (
    Release,
    ReleaseComponent,
    ReleasePullRequest,
    ReleasePullRequestDismissal,
    ReleaseRepoScan,
)
from release_manager.services import github, pr_detection
from release_manager.services.github import FoundPull, GitHubUnauthorized, GitHubUnavailable
from release_manager.services.pull_request_checks import MergeCheck

NOW = datetime(2026, 12, 22, 9, 0, tzinfo=UTC)


def _settings(db: Session) -> GitHubSettings:
    row = db.scalars(select(GitHubSettings)).one()
    row.pr_detection_enabled = True
    row.recheck_minutes = 2
    row.always_check_repos = []
    db.flush()
    return row


def _release(db: Session, *, status: str = "planning", branch: str = "2701") -> Release:
    user = make_user(db, username="sam.okafor").id
    release = Release(version="2701", status=status, branch=branch, created_by=user, owner_id=user)
    db.add(release)
    db.flush()
    return release


def _component(db: Session, release: Release, name: str, repo: str) -> Component:
    component = Component(name=name, github_repo=repo, is_active=True)
    db.add(component)
    db.flush()
    db.add(
        ReleaseComponent(
            release_id=release.id, component_id=component.id, added_by=release.created_by
        )
    )
    db.flush()
    return component


def _unlink(db: Session, release: Release, component: Component) -> None:
    link = db.scalars(
        select(ReleaseComponent).where(
            ReleaseComponent.release_id == release.id,
            ReleaseComponent.component_id == component.id,
        )
    ).one()
    db.delete(link)
    db.flush()


def _pr(
    db: Session, release: Release, number: int, *, source: str, repo: str
) -> ReleasePullRequest:
    owner, _, name = repo.partition("/")
    pr = ReleasePullRequest(
        release_id=release.id,
        owner=owner,
        repo=name,
        number=number,
        ref_key=f"{repo}#{number}".lower(),
        url=f"https://github.com/{repo}/pull/{number}",
        source=source,
        added_by=release.created_by if source == "manual" else None,
    )
    db.add(pr)
    db.flush()
    return pr


def _scan(
    db: Session,
    release: Release,
    key: str,
    *,
    scanned_at: datetime | None,
    branch: str | None = "2701",
) -> None:
    owner, _, repo = key.partition("/")
    db.add(
        ReleaseRepoScan(
            release_id=release.id,
            repo_key=key,
            owner=owner,
            repo=repo,
            scanned_at=scanned_at,
            result="ok",
            branch=branch,
        )
    )
    db.flush()


def test_wanted_repos_from_components_and_always_check(db_session: Session) -> None:
    row = _settings(db_session)
    release = _release(db_session)
    _component(db_session, release, "Core", "example-org/core")
    _component(db_session, release, "Web", "example-org/web")
    _component(db_session, release, "Docs", "")
    row.always_check_repos = ["example-org/shared"]

    wanted = pr_detection.wanted_repos(db_session, release, row)

    assert list(wanted) == ["example-org/core", "example-org/web", "example-org/shared"]
    assert [w.always_check for w in wanted.values()] == [False, False, True]
    assert wanted["example-org/core"] == pr_detection.WantedRepo(
        "example-org", "core", "example-org/core", False
    )


def test_wanted_repos_collapse_case(db_session: Session) -> None:
    row = _settings(db_session)
    release = _release(db_session)
    _component(db_session, release, "Core", "Example-Org/Repo")
    row.always_check_repos = ["example-org/repo"]

    wanted = pr_detection.wanted_repos(db_session, release, row)

    assert list(wanted) == ["example-org/repo"]
    assert wanted["example-org/repo"] == pr_detection.WantedRepo(
        "Example-Org", "Repo", "example-org/repo", True
    )


def test_wanted_repos_include_archived_components(db_session: Session) -> None:
    row = _settings(db_session)
    release = _release(db_session)
    component = _component(db_session, release, "Core", "example-org/core")
    component.is_active = False
    db_session.flush()

    assert list(pr_detection.wanted_repos(db_session, release, row)) == ["example-org/core"]


@pytest.mark.parametrize(
    ("enabled", "state", "status"),
    [
        (False, "on", "planning"),
        (True, "off", "planning"),
        (True, "stalled", "planning"),
        (True, "on", "completed"),
        (True, "on", "cancelled"),
    ],
)
def test_plan_none_when_disabled_or_no_token_or_read_only(
    db_session: Session, enabled: bool, state: MergeCheck, status: str
) -> None:
    row = _settings(db_session)
    row.pr_detection_enabled = enabled
    release = _release(db_session, status=status)
    _component(db_session, release, "Core", "example-org/core")

    assert pr_detection.plan(db_session, release, row, state, NOW) is None


def test_plan_none_when_nothing_to_do(db_session: Session) -> None:
    row = _settings(db_session)
    release = _release(db_session)
    _component(db_session, release, "Core", "example-org/core")
    _scan(db_session, release, "example-org/core", scanned_at=NOW)

    assert pr_detection.plan(db_session, release, row, "on", NOW) is None


def test_plan_due_rules(db_session: Session) -> None:
    row = _settings(db_session)
    release = _release(db_session)
    for name in ("fresh", "stale", "moved", "missing", "never"):
        _component(db_session, release, name, f"example-org/{name}")
    _scan(db_session, release, "example-org/fresh", scanned_at=NOW - timedelta(minutes=1))
    _scan(db_session, release, "example-org/stale", scanned_at=NOW - timedelta(minutes=3))
    _scan(db_session, release, "example-org/moved", scanned_at=NOW, branch="2700")
    _scan(db_session, release, "example-org/never", scanned_at=None)

    result = pr_detection.plan(db_session, release, row, "on", NOW)

    assert result is not None
    assert result.release_id == release.id
    assert result.reconcile is False
    assert sorted(result.due) == [
        "example-org/missing",
        "example-org/moved",
        "example-org/never",
        "example-org/stale",
    ]


def test_plan_reconcile_when_detected_pr_or_scan_is_unwanted(db_session: Session) -> None:
    row = _settings(db_session)
    release = _release(db_session)
    _component(db_session, release, "Core", "example-org/core")
    _scan(db_session, release, "example-org/core", scanned_at=NOW)

    _pr(db_session, release, 1, source="manual", repo="example-org/gone")
    assert pr_detection.plan(db_session, release, row, "on", NOW) is None

    _pr(db_session, release, 2, source="detected", repo="Example-Org/Gone")
    result = pr_detection.plan(db_session, release, row, "on", NOW)
    assert result is not None
    assert result.reconcile is True
    assert result.due == []

    db_session.delete(
        db_session.scalars(select(ReleasePullRequest).where(ReleasePullRequest.number == 2)).one()
    )
    _scan(db_session, release, "example-org/gone", scanned_at=NOW)
    result = pr_detection.plan(db_session, release, row, "on", NOW)
    assert result is not None
    assert result.reconcile is True


def _dropped(db: Session) -> list[AuditEvent]:
    return list(
        db.scalars(
            select(AuditEvent)
            .where(AuditEvent.action == audit_actions.RELEASE_PULL_REQUEST_DROPPED)
            .order_by(AuditEvent.id)
        )
    )


def _numbers(db: Session, release: Release) -> list[int]:
    return sorted(
        db.scalars(
            select(ReleasePullRequest.number).where(ReleasePullRequest.release_id == release.id)
        )
    )


def test_reconcile_keeps_repo_while_any_component_uses_it(db_session: Session) -> None:
    row = _settings(db_session)
    release = _release(db_session)
    first = _component(db_session, release, "Core", "example-org/core")
    second = _component(db_session, release, "Api", "Example-Org/Core")
    pr = _pr(db_session, release, 7, source="detected", repo="example-org/core")
    _scan(db_session, release, "example-org/core", scanned_at=NOW)

    _unlink(db_session, release, first)
    pr_detection.reconcile(db_session, release, pr_detection.wanted_repos(db_session, release, row))
    assert _numbers(db_session, release) == [7]
    assert _dropped(db_session) == []

    _unlink(db_session, release, second)
    pr_detection.reconcile(db_session, release, pr_detection.wanted_repos(db_session, release, row))
    assert _numbers(db_session, release) == []
    (event,) = _dropped(db_session)
    assert event.changes == {
        "pull_request": "example-org/core#7",
        "repo": "example-org/core",
        "reason": "repo_not_on_release",
    }
    assert event.actor_user_id is None
    assert event.release_id == release.id
    assert event.entity_id == str(pr.id)
    assert db_session.scalars(select(ReleaseRepoScan)).all() == []


def test_reconcile_keeps_always_check_repo(db_session: Session) -> None:
    row = _settings(db_session)
    row.always_check_repos = ["example-org/shared"]
    release = _release(db_session)
    _pr(db_session, release, 3, source="detected", repo="example-org/shared")
    _scan(db_session, release, "example-org/shared", scanned_at=NOW)

    pr_detection.reconcile(db_session, release, pr_detection.wanted_repos(db_session, release, row))

    assert _numbers(db_session, release) == [3]
    assert _dropped(db_session) == []
    assert len(db_session.scalars(select(ReleaseRepoScan)).all()) == 1


def test_reconcile_never_drops_manual(db_session: Session) -> None:
    row = _settings(db_session)
    release = _release(db_session)
    _pr(db_session, release, 5, source="manual", repo="example-org/elsewhere")
    _pr(db_session, release, 6, source="detected", repo="example-org/elsewhere")

    pr_detection.reconcile(db_session, release, pr_detection.wanted_repos(db_session, release, row))

    assert _numbers(db_session, release) == [5]
    assert len(_dropped(db_session)) == 1


def test_reconcile_leaves_release_row_version(db_session: Session) -> None:
    row = _settings(db_session)
    release = _release(db_session)
    _pr(db_session, release, 6, source="detected", repo="example-org/elsewhere")
    db_session.commit()
    before = (release.row_version, release.updated_at)

    pr_detection.reconcile(db_session, release, pr_detection.wanted_repos(db_session, release, row))
    db_session.commit()
    db_session.refresh(release)

    assert _numbers(db_session, release) == []
    assert (release.row_version, release.updated_at) == before


TOKEN = "github_pat_example"  # noqa: S105 (placeholder)
REPO = "example-org/example-repo"
MERGED_AT = datetime(2026, 12, 18, 1, 2, 3, tzinfo=UTC)


class FakeGitHub:
    """Answers by repo key; counts every call. during_call runs while GitHub is being asked."""

    def __init__(self) -> None:
        self.pulls: dict[str, list[FoundPull] | None] = {}
        self.error: Exception | None = None
        self.calls: list[tuple[str, str, str]] = []
        self.during_call: Callable[[], None] | None = None

    def client_for(self, token: str) -> "FakeGitHub":
        assert token == TOKEN
        return self

    def pulls_for_branch(self, owner: str, repo: str, branch: str) -> list[FoundPull] | None:
        self.calls.append((owner, repo, branch))
        if self.during_call is not None:
            self.during_call()
        if self.error is not None:
            raise self.error
        return self.pulls.get(f"{owner}/{repo}".lower(), [])


@pytest.fixture
def fake_github(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeGitHub]:
    fake = FakeGitHub()
    monkeypatch.setattr(github, "client_for", fake.client_for)
    yield fake


def _found(number: int, status: github.PullStatus = "open") -> FoundPull:
    merged_at = MERGED_AT if status == "merged" else None
    return FoundPull(number, f"https://github.com/{REPO}/pull/{number}", status, merged_at)


def _sessions(db: Session) -> Any:
    return lambda: nullcontext(db)


def _ready(db: Session, settings: Settings) -> tuple[Release, str]:
    """A release with one component in REPO, detection on and a working token, committed."""
    secret = settings.secret_key.get_secret_value()
    row = _settings(db)
    row.token_ciphertext = github.encrypt_token(TOKEN, secret)
    row.token_login = "sam-okafor"
    release = _release(db)
    _component(db, release, "Core", REPO)
    db.commit()
    return release, secret


def _look(db: Session, release: Release, secret: str) -> None:
    row = db.scalars(select(GitHubSettings)).one()
    plan = pr_detection.plan(db, release, row, "on", utcnow())
    assert plan is not None
    db.commit()
    pr_detection.detect(_sessions(db), plan, secret)
    db.expire_all()


def _prs(db: Session, release: Release) -> list[ReleasePullRequest]:
    return list(
        db.scalars(
            select(ReleasePullRequest)
            .where(ReleasePullRequest.release_id == release.id)
            .order_by(ReleasePullRequest.number)
        )
    )


def _detected_events(db: Session) -> list[AuditEvent]:
    return list(
        db.scalars(
            select(AuditEvent)
            .where(AuditEvent.action == audit_actions.RELEASE_PULL_REQUEST_DETECTED)
            .order_by(AuditEvent.id)
        )
    )


def _repo_scan(db: Session, release: Release) -> ReleaseRepoScan:
    return db.scalars(
        select(ReleaseRepoScan).where(
            ReleaseRepoScan.release_id == release.id, ReleaseRepoScan.repo_key == REPO
        )
    ).one()


def test_look_adds_detected_prs_with_status(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    before = (release.row_version, release.updated_at)
    fake_github.pulls[REPO] = [_found(12, "merged"), _found(13, "open")]

    _look(db_session, release, secret)

    assert fake_github.calls == [("example-org", "example-repo", "2701")]
    prs = _prs(db_session, release)
    assert [(p.number, p.source, p.added_by, p.status) for p in prs] == [
        (12, "detected", None, "merged"),
        (13, "detected", None, "open"),
    ]
    assert prs[0].merged_at == MERGED_AT
    assert prs[0].url == f"https://github.com/{REPO}/pull/12"
    assert prs[0].ref_key == f"{REPO}#12"
    assert all(p.status_checked_at is not None for p in prs)
    events = _detected_events(db_session)
    assert [e.changes for e in events] == [
        {"pull_request": f"{REPO}#12", "branch": "2701", "status": "merged"},
        {"pull_request": f"{REPO}#13", "branch": "2701", "status": "open"},
    ]
    assert all(e.actor_user_id is None and e.release_id == release.id for e in events)
    assert [e.entity_id for e in events] == [str(p.id) for p in prs]
    scan = _repo_scan(db_session, release)
    assert (scan.result, scan.branch, scan.limit_reached) == ("ok", "2701", False)
    assert scan.scanned_at is not None
    db_session.refresh(release)
    assert (release.row_version, release.updated_at) == before


def test_look_leaves_manual_pr_alone(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    manual = _pr(db_session, release, 12, source="manual", repo="Example-Org/Example-Repo")
    db_session.commit()
    fake_github.pulls[REPO] = [_found(12), _found(13)]

    _look(db_session, release, secret)

    prs = _prs(db_session, release)
    assert [(p.number, p.source) for p in prs] == [(12, "manual"), (13, "detected")]
    assert prs[0].id == manual.id
    assert prs[0].status is None
    assert [e.changes["pull_request"] for e in _detected_events(db_session)] == [f"{REPO}#13"]


def test_look_skips_dismissed(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    db_session.add(
        ReleasePullRequestDismissal(
            release_id=release.id, ref_key=f"{REPO}#12", dismissed_by=release.created_by
        )
    )
    db_session.commit()
    fake_github.pulls[REPO] = [_found(12), _found(13)]

    _look(db_session, release, secret)

    assert _numbers(db_session, release) == [13]


def test_look_unseen_repo_marks_unknown(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    fake_github.pulls[REPO] = None

    _look(db_session, release, secret)

    assert _numbers(db_session, release) == []
    scan = _repo_scan(db_session, release)
    assert (scan.result, scan.branch, scan.limit_reached) == ("unknown", "2701", False)
    assert _detected_events(db_session) == []


def test_look_limit_reached(
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    caplog: pytest.LogCaptureFixture,
) -> None:
    release, secret = _ready(db_session, settings)
    for number in range(1, 19):
        _pr(db_session, release, number, source="manual", repo="example-org/elsewhere")
    db_session.commit()
    fake_github.pulls[REPO] = [_found(101), _found(102), _found(103)]
    caplog.set_level(logging.INFO)

    _look(db_session, release, secret)

    detected = [p.number for p in _prs(db_session, release) if p.source == "detected"]
    assert detected == [101, 102]
    assert _repo_scan(db_session, release).limit_reached is True
    assert any(
        r.levelno == logging.WARNING and "2701" in r.getMessage() and REPO in r.getMessage()
        for r in caplog.records
    )


def test_look_claim_prevents_double_call(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    fake_github.pulls[REPO] = [_found(12)]
    row = db_session.scalars(select(GitHubSettings)).one()
    plan = pr_detection.plan(db_session, release, row, "on", utcnow())
    assert plan is not None
    db_session.commit()

    # Two page views that both found the repo due before either look ran.
    pr_detection.detect(_sessions(db_session), plan, secret)
    pr_detection.detect(_sessions(db_session), plan, secret)

    assert len(fake_github.calls) == 1
    assert _numbers(db_session, release) == [12]


def test_look_holds_no_transaction_while_asking_github(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    held: list[bool] = []
    fake_github.during_call = lambda: held.append(db_session.in_transaction())

    _look(db_session, release, secret)

    assert held == [False]


def test_look_discards_answer_after_branch_change(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    fake_github.pulls[REPO] = [_found(12)]

    def branch_changed() -> None:
        row = db_session.get(Release, release.id)
        assert row is not None
        row.branch = "2702"
        db_session.commit()

    fake_github.during_call = branch_changed

    _look(db_session, release, secret)

    assert _numbers(db_session, release) == []
    assert _detected_events(db_session) == []


def test_look_discards_answer_after_detection_turned_off(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    fake_github.pulls[REPO] = [_found(12)]

    def turned_off() -> None:
        row = db_session.scalars(select(GitHubSettings)).one()
        row.pr_detection_enabled = False
        db_session.commit()

    fake_github.during_call = turned_off

    _look(db_session, release, secret)

    assert _numbers(db_session, release) == []
    assert _detected_events(db_session) == []


def test_look_discards_answer_after_token_removed(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    fake_github.pulls[REPO] = [_found(12)]

    def token_removed() -> None:
        row = db_session.scalars(select(GitHubSettings)).one()
        row.token_ciphertext = None
        db_session.commit()

    fake_github.during_call = token_removed

    _look(db_session, release, secret)

    assert _numbers(db_session, release) == []
    assert _detected_events(db_session) == []


def test_look_discards_answer_after_token_failed(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    fake_github.pulls[REPO] = [_found(12)]

    def token_failed() -> None:
        row = db_session.scalars(select(GitHubSettings)).one()
        row.token_failed_at = datetime.now(UTC)
        db_session.commit()

    fake_github.during_call = token_failed

    _look(db_session, release, secret)

    assert _numbers(db_session, release) == []
    assert _detected_events(db_session) == []


def test_look_discards_answer_for_repo_no_longer_wanted(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    component = db_session.scalars(select(Component)).one()
    fake_github.pulls[REPO] = [_found(12)]

    def unlinked() -> None:
        _unlink(db_session, release, component)
        db_session.commit()

    fake_github.during_call = unlinked

    _look(db_session, release, secret)

    assert _numbers(db_session, release) == []


@pytest.mark.parametrize("during_call", [False, True])
def test_look_writes_nothing_once_read_only(
    db_session: Session, settings: Settings, fake_github: FakeGitHub, during_call: bool
) -> None:
    release, secret = _ready(db_session, settings)
    fake_github.pulls[REPO] = [_found(12)]
    row = db_session.scalars(select(GitHubSettings)).one()
    plan = pr_detection.plan(db_session, release, row, "on", utcnow())
    assert plan is not None

    def complete() -> None:
        locked = db_session.get(Release, release.id)
        assert locked is not None
        locked.status = "completed"
        db_session.commit()

    if during_call:
        fake_github.during_call = complete
    else:
        complete()

    pr_detection.detect(_sessions(db_session), plan, secret)
    db_session.expire_all()

    assert _numbers(db_session, release) == []
    assert _detected_events(db_session) == []
    assert len(fake_github.calls) == (1 if during_call else 0)


def test_look_unauthorized_records_token_failed(
    db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    release, secret = _ready(db_session, settings)
    _component(db_session, release, "Web", "example-org/web")
    db_session.commit()
    fake_github.error = GitHubUnauthorized("GitHub didn't accept the token.")

    _look(db_session, release, secret)

    assert len(fake_github.calls) == 1
    assert db_session.scalars(select(GitHubSettings)).one().token_failed_at is not None
    assert _numbers(db_session, release) == []


def test_look_unavailable_leaves_state(
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    caplog: pytest.LogCaptureFixture,
) -> None:
    release, secret = _ready(db_session, settings)
    _component(db_session, release, "Web", "example-org/web")
    db_session.commit()
    fake_github.error = GitHubUnavailable("GitHub answered 503.")
    caplog.set_level(logging.DEBUG)

    _look(db_session, release, secret)

    assert len(fake_github.calls) == 1
    assert _numbers(db_session, release) == []
    assert db_session.scalars(select(GitHubSettings)).one().token_failed_at is None
    # Claimed, so the next view waits out the interval; no answer was recorded.
    assert [s.result for s in db_session.scalars(select(ReleaseRepoScan))] == [None]
    assert any(r.levelno == logging.WARNING and "2701" in r.getMessage() for r in caplog.records)
    assert TOKEN not in caplog.text


def test_look_skips_pr_added_by_hand_while_inserting(
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A manual add that lands after the look read the release's PRs loses nothing but the dup."""
    release, secret = _ready(db_session, settings)
    fake_github.pulls[REPO] = [_found(12), _found(13)]
    savepoint = db_session.begin_nested
    raced: list[bool] = []

    def added_by_hand_first() -> Any:
        if not raced:
            raced.append(True)
            db_session.execute(
                insert(ReleasePullRequest).values(
                    id=uuid.uuid4(),
                    release_id=release.id,
                    owner="example-org",
                    repo="example-repo",
                    number=12,
                    ref_key=f"{REPO}#12",
                    url=f"https://github.com/{REPO}/pull/12",
                    source="manual",
                    added_by=release.created_by,
                )
            )
        return savepoint()

    fake_github.during_call = lambda: monkeypatch.setattr(
        db_session, "begin_nested", added_by_hand_first
    )

    _look(db_session, release, secret)

    assert raced == [True]
    assert [(p.number, p.source) for p in _prs(db_session, release)] == [
        (12, "manual"),
        (13, "detected"),
    ]
    assert [e.changes["pull_request"] for e in _detected_events(db_session)] == [f"{REPO}#13"]
    assert _repo_scan(db_session, release).result == "ok"


def test_look_raises_other_integrity_errors(
    db_session: Session,
    settings: Settings,
    fake_github: FakeGitHub,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Only the duplicate constraint means "already on the release"; anything else is a bug."""
    release, secret = _ready(db_session, settings)
    bogus = FoundPull(13, f"https://github.com/{REPO}/pull/13", "bogus", None)  # type: ignore[arg-type]
    fake_github.pulls[REPO] = [_found(12), bogus]
    row = db_session.scalars(select(GitHubSettings)).one()
    plan = pr_detection.plan(db_session, release, row, "on", utcnow())
    assert plan is not None
    db_session.commit()

    @contextmanager
    def sessions() -> Iterator[Session]:
        # Like a real Session's context: what failed is rolled back, not left pending.
        try:
            yield db_session
        except Exception:
            db_session.rollback()
            raise

    pr_detection.detect(sessions, plan, secret)
    db_session.expire_all()

    assert any(
        r.levelno == logging.ERROR and "pr detection failed" in r.getMessage()
        for r in caplog.records
    )
    assert _numbers(db_session, release) == []
    assert _detected_events(db_session) == []
    assert _repo_scan(db_session, release).result is None
