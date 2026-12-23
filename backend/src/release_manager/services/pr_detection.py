"""Which GitHub repositories a release looks in for its PRs, and what is due to be scanned.

Like pull_request_checks, nothing here touches the release's row_version or updated_at: detection
is background work, and must not make someone's open Edit release form stale.

The look runs as a background task after a release page view, possibly several at once for one
release. Each repo's scan row is claimed with a conditional update first, so two views never both
ask GitHub about one repo, and no transaction stays open across a GitHub call.
"""

import logging
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.db import SessionFactory
from release_manager.domain import audit_actions
from release_manager.domain.catalogue import repo_key
from release_manager.domain.releases import MAX_PULL_REQUESTS, READ_ONLY, PullRequestRef
from release_manager.models.component import Component
from release_manager.models.github_settings import GitHubSettings
from release_manager.models.release import (
    Release,
    ReleaseComponent,
    ReleasePullRequest,
    ReleasePullRequestDismissal,
    ReleaseRepoScan,
)
from release_manager.services import audit, github, github_settings
from release_manager.services.pull_request_checks import (
    MergeCheck,
    merge_check_state,
    record_token_failed,
)

logger = logging.getLogger(__name__)

# The unique (release_id, ref_key) constraint: the one IntegrityError that means "already there".
_PULL_REQUEST_CONSTRAINT = "uq_release_pull_request_ref"


@dataclass(frozen=True)
class WantedRepo:
    owner: str
    repo: str
    key: str
    always_check: bool


@dataclass(frozen=True)
class Plan:
    release_id: uuid.UUID
    reconcile: bool
    due: list[str]


def _split(full_name: str) -> tuple[str, str]:
    owner, _, repo = full_name.partition("/")
    return owner, repo


def wanted_repos(db: Session, release: Release, row: GitHubSettings) -> dict[str, WantedRepo]:
    """Component repos (archived components included, so history stays explained), then the
    Always check list. The first spelling of a repo wins; the order is fixed so it is stable."""
    component_repos = db.scalars(
        select(Component.github_repo)
        .join(ReleaseComponent, ReleaseComponent.component_id == Component.id)
        .where(ReleaseComponent.release_id == release.id, Component.github_repo != "")
        .order_by(func.lower(Component.name), Component.id)
    )
    wanted: dict[str, WantedRepo] = {}
    for full_name in component_repos:
        key = repo_key(full_name)
        if key not in wanted:
            owner, repo = _split(full_name)
            wanted[key] = WantedRepo(owner, repo, key, always_check=False)
    for full_name in row.always_check_repos:
        key = repo_key(full_name)
        existing = wanted.get(key)
        if existing is None:
            owner, repo = _split(full_name)
            wanted[key] = WantedRepo(owner, repo, key, always_check=True)
        elif not existing.always_check:
            wanted[key] = WantedRepo(existing.owner, existing.repo, key, always_check=True)
    return wanted


def enabled(row: GitHubSettings, state: MergeCheck, release: Release) -> bool:
    return row.pr_detection_enabled and state == "on" and release.status not in READ_ONLY


@dataclass(frozen=True)
class RepoView:
    owner: str
    repo: str
    result: str | None
    scanned_at: datetime | None
    always_check: bool


@dataclass(frozen=True)
class DetectionView:
    enabled: bool
    repos: list[RepoView]
    limit_reached: bool


def view(db: Session, release: Release, row: GitHubSettings, state: MergeCheck) -> DetectionView:
    """What the release page shows of detection: the repos wanted and how the last look went."""
    wanted = wanted_repos(db, release, row)
    scans = {
        scan.repo_key: scan
        for scan in db.scalars(
            select(ReleaseRepoScan).where(ReleaseRepoScan.release_id == release.id)
        )
    }
    repos = []
    for key in sorted(wanted, key=lambda k: f"{wanted[k].owner}/{wanted[k].repo}".lower()):
        target, scan = wanted[key], scans.get(key)
        repos.append(
            RepoView(
                target.owner,
                target.repo,
                None if scan is None else scan.result,
                None if scan is None else scan.scanned_at,
                target.always_check,
            )
        )
    return DetectionView(
        enabled=enabled(row, state, release),
        repos=repos,
        limit_reached=any(key in scans and scans[key].limit_reached for key in wanted),
    )


def plan(
    db: Session, release: Release, row: GitHubSettings, state: MergeCheck, now: datetime
) -> Plan | None:
    if not enabled(row, state, release):
        return None
    wanted = wanted_repos(db, release, row)
    scans = {
        scan.repo_key: scan
        for scan in db.scalars(
            select(ReleaseRepoScan).where(ReleaseRepoScan.release_id == release.id)
        )
    }
    detected_keys = {
        repo_key(f"{owner}/{repo}")
        for owner, repo in db.execute(
            select(ReleasePullRequest.owner, ReleasePullRequest.repo).where(
                ReleasePullRequest.release_id == release.id,
                ReleasePullRequest.source == "detected",
            )
        )
    }
    needs_reconcile = any(key not in wanted for key in (*detected_keys, *scans))
    due_before = now - timedelta(minutes=row.recheck_minutes)
    due = [
        key
        for key in wanted
        if (scan := scans.get(key)) is None
        or scan.scanned_at is None
        or scan.scanned_at < due_before
        or scan.branch != release.branch
    ]
    if not needs_reconcile and not due:
        return None
    return Plan(release_id=release.id, reconcile=needs_reconcile, due=due)


def reconcile(db: Session, release: Release, wanted: dict[str, WantedRepo]) -> None:
    """Drop detected PRs and scan rows for repos the release no longer looks in. The caller holds
    the release lock and owns the transaction. Manual PRs are never touched."""
    detected = db.scalars(
        select(ReleasePullRequest)
        .where(ReleasePullRequest.release_id == release.id, ReleasePullRequest.source == "detected")
        .order_by(ReleasePullRequest.created_at, ReleasePullRequest.id)
    )
    for pr in list(detected):
        if repo_key(f"{pr.owner}/{pr.repo}") in wanted:
            continue
        audit.record(
            db,
            actor_id=None,
            action=audit_actions.RELEASE_PULL_REQUEST_DROPPED,
            entity_type="release_pull_request",
            entity_id=str(pr.id),
            release_id=release.id,
            changes={
                "pull_request": f"{pr.owner}/{pr.repo}#{pr.number}",
                "repo": f"{pr.owner}/{pr.repo}",
                "reason": "repo_not_on_release",
            },
        )
        db.delete(pr)
    db.flush()
    db.execute(
        delete(ReleaseRepoScan)
        .where(
            ReleaseRepoScan.release_id == release.id, ReleaseRepoScan.repo_key.not_in(list(wanted))
        )
        .execution_options(synchronize_session="fetch")
    )


def detect(sessions_for: SessionFactory, plan: Plan, secret_key: str) -> None:
    """The background task. It has no caller to report to: failures are logged, never raised."""
    try:
        with sessions_for() as db:
            _detect(db, plan, secret_key)
    except Exception:
        logger.exception("pr detection failed release_id=%s", plan.release_id)


def _detect(db: Session, plan: Plan, secret_key: str) -> None:
    row = github_settings.load(db)
    ciphertext, recheck_minutes = row.token_ciphertext, row.recheck_minutes
    token = github_settings.token_of(row, secret_key)
    release = _lock_release(db, plan.release_id)
    if (
        release is None
        or token is None
        or ciphertext is None
        or not enabled(row, merge_check_state(row, secret_key), release)
    ):
        db.commit()
        return
    # Always reconciled, not only when planned: the wanted repos may have changed since the view.
    wanted = wanted_repos(db, release, row)
    reconcile(db, release, wanted)
    version = release.version
    db.commit()

    client = github.client_for(token)
    for key in plan.due:
        target = wanted.get(key)
        if target is None:
            continue
        now = utcnow()
        branch = _claim(db, plan.release_id, target, now - timedelta(minutes=recheck_minutes), now)
        # No transaction may stay open across a GitHub call: a slow GitHub would pin pooled
        # connections that every other request needs.
        db.commit()
        if branch is None:
            continue
        try:
            found = client.pulls_for_branch(target.owner, target.repo, branch)
        except github.GitHubUnauthorized:
            record_token_failed(db, now, ciphertext)
            return
        except github.GitHubUnavailable as exc:
            # An outage or rate limit hits every repo alike; the rest stay due for the next view.
            logger.warning(
                "pr detection skipped release=%s repo=%s/%s: %s",
                version,
                target.owner,
                target.repo,
                exc,
            )
            return
        scan = _still_asked_about(db, plan.release_id, target.key, branch, secret_key)
        if scan is not None:
            _record(db, scan, version, target, branch, found, now)
        db.commit()


def _lock_release(db: Session, release_id: uuid.UUID) -> Release | None:
    """The release as it is now, locked as every release write does."""
    return db.scalars(
        select(Release)
        .where(Release.id == release_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()


def _claim(
    db: Session, release_id: uuid.UUID, target: WantedRepo, due_before: datetime, now: datetime
) -> str | None:
    """Claim the repo's scan if it is still due; the branch it was claimed for, or None.

    The WHERE repeats the due rule, so a second look started from the same plan claims nothing.
    """
    db.execute(
        insert(ReleaseRepoScan)
        .values(release_id=release_id, repo_key=target.key, owner=target.owner, repo=target.repo)
        .on_conflict_do_nothing(index_elements=["release_id", "repo_key"])
    )
    current_branch = select(Release.branch).where(Release.id == release_id).scalar_subquery()
    writable = select(Release.id).where(
        Release.id == release_id, Release.status.not_in([s.value for s in READ_ONLY])
    )
    return db.execute(
        update(ReleaseRepoScan)
        .where(
            ReleaseRepoScan.release_id.in_(writable),
            ReleaseRepoScan.repo_key == target.key,
            or_(
                ReleaseRepoScan.scanned_at.is_(None),
                ReleaseRepoScan.scanned_at < due_before,
                ReleaseRepoScan.branch.is_distinct_from(current_branch),
            ),
        )
        .values(scanned_at=now, branch=current_branch, owner=target.owner, repo=target.repo)
        .returning(ReleaseRepoScan.branch)
        .execution_options(synchronize_session=False)
    ).scalar_one_or_none()


def _still_asked_about(
    db: Session, release_id: uuid.UUID, key: str, branch: str, secret_key: str
) -> ReleaseRepoScan | None:
    """The scan row, if GitHub's answer may still be written: the release still exists, is
    writable, is on the branch that was asked about, still looks in the repo, and detection is
    still eligible (switched on, with a token that is still set and has not failed)."""
    release = _lock_release(db, release_id)
    if release is None or release.status in READ_ONLY or release.branch != branch:
        return None
    row = github_settings.load(db)
    db.refresh(row)
    if not enabled(row, merge_check_state(row, secret_key), release) or key not in wanted_repos(
        db, release, row
    ):
        return None
    return db.get(ReleaseRepoScan, (release_id, key), populate_existing=True)


def _record(
    db: Session,
    scan: ReleaseRepoScan,
    version: str,
    target: WantedRepo,
    branch: str,
    found: list[github.FoundPull] | None,
    now: datetime,
) -> None:
    scan.limit_reached = False
    if found is None:
        scan.result = "unknown"
        return
    scan.result = "ok"
    release_id = scan.release_id
    on_release = set(
        db.scalars(
            select(ReleasePullRequest.ref_key).where(ReleasePullRequest.release_id == release_id)
        )
    )
    dismissed = set(
        db.scalars(
            select(ReleasePullRequestDismissal.ref_key).where(
                ReleasePullRequestDismissal.release_id == release_id
            )
        )
    )
    count = len(on_release)
    for pull in found:
        ref = PullRequestRef(target.owner, target.repo, pull.number)
        if ref.key in on_release or ref.key in dismissed:
            continue
        if count >= MAX_PULL_REQUESTS:
            scan.limit_reached = True
            logger.warning(
                "pr detection skipped PRs at the %s-PR limit release=%s repo=%s/%s",
                MAX_PULL_REQUESTS,
                version,
                target.owner,
                target.repo,
            )
            return
        if _insert(db, release_id, ref, branch, pull, now):
            on_release.add(ref.key)
            count += 1


def _insert(
    db: Session,
    release_id: uuid.UUID,
    ref: PullRequestRef,
    branch: str,
    pull: github.FoundPull,
    now: datetime,
) -> bool:
    pr = ReleasePullRequest(
        release_id=release_id,
        owner=ref.owner,
        repo=ref.repo,
        number=ref.number,
        ref_key=ref.key,
        url=ref.url,
        source="detected",
        added_by=None,
        status=pull.status,
        status_checked_at=now,
        merged_at=pull.merged_at,
    )
    try:
        # A savepoint per PR: one that lands concurrently by hand is skipped, not the batch.
        with db.begin_nested():
            db.add(pr)
            db.flush()
    except IntegrityError as exc:
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
        if constraint != _PULL_REQUEST_CONSTRAINT:
            raise
        logger.info("detected pr already on the release, skipped pr=%s", ref.ref)
        return False
    audit.record(
        db,
        actor_id=None,
        action=audit_actions.RELEASE_PULL_REQUEST_DETECTED,
        entity_type="release_pull_request",
        entity_id=str(pr.id),
        release_id=release_id,
        changes={"pull_request": ref.ref, "branch": branch, "status": pull.status},
    )
    return True
