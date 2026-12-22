from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from factories import make_user
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.component import Component
from release_manager.models.github_settings import GitHubSettings
from release_manager.models.release import (
    Release,
    ReleaseComponent,
    ReleasePullRequest,
    ReleaseRepoScan,
)
from release_manager.services import pr_detection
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

    assert (release.row_version, release.updated_at) == before
