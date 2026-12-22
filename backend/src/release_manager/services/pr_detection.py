"""Which GitHub repositories a release looks in for its PRs, and what is due to be scanned.

Like pull_request_checks, nothing here touches the release's row_version or updated_at: detection
is background work, and must not make someone's open Edit release form stale.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from release_manager.domain import audit_actions
from release_manager.domain.catalogue import repo_key
from release_manager.domain.releases import READ_ONLY
from release_manager.models.component import Component
from release_manager.models.github_settings import GitHubSettings
from release_manager.models.release import (
    Release,
    ReleaseComponent,
    ReleasePullRequest,
    ReleaseRepoScan,
)
from release_manager.services import audit
from release_manager.services.pull_request_checks import MergeCheck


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
