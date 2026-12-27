import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

import sqlalchemy as sa
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from release_manager.domain import audit_actions
from release_manager.domain.releases import (
    MAX_PULL_REQUESTS,
    OWNER_MESSAGE,
    OWNER_ROLES,
    PULL_REQUEST_DETECTED_MESSAGE,
    PULL_REQUEST_DUPLICATE_MESSAGE,
    READ_ONLY,
    TOO_MANY_PULL_REQUESTS_MESSAGE,
    PullRequestRef,
    ReleaseStatus,
    can_cancel,
    can_mark_ready,
    can_reopen,
    can_return_to_planning,
    is_eligible_owner,
    plan_locked_message,
)
from release_manager.domain.step_status import COMPLETE_TRANSITION_MESSAGE, NOT_READY_MESSAGE
from release_manager.errors import Conflict, NotFound, ValidationFailed
from release_manager.models.component import Component
from release_manager.models.release import (
    Release,
    ReleaseComponent,
    ReleasePullRequest,
    ReleasePullRequestDismissal,
    ReleaseRepoScan,
)
from release_manager.models.user import User
from release_manager.services import audit, progress

_VERSION_CONSTRAINT = "uq_release_version"
_PULL_REQUEST_CONSTRAINT = "uq_release_pull_request_ref"


@dataclass(frozen=True)
class ReleaseDetail:
    release: Release
    created_by: User
    owner: User
    # Who marked it complete; null unless the release is completed.
    completed_by: User | None
    pull_requests: list[ReleasePullRequest]
    entries: list[tuple[ReleaseComponent, Component, User]]


def _stale() -> Conflict:
    return Conflict(
        "This release was changed by someone else. Reload and try again.",
        code="stale_row_version",
    )


def _version_taken(version: str) -> Conflict:
    return Conflict(f"Release {version} already exists.", code="version_taken")


def lock_release(db: Session, version: str) -> Release:
    """Lock the release row so status checks and writes can't interleave with a cancel."""
    release = db.scalars(
        select(Release)
        .where(Release.version == version)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()
    if release is None:
        raise NotFound("Release not found.")
    return release


def ensure_writable(release: Release) -> None:
    if ReleaseStatus(release.status) in READ_ONLY:
        raise Conflict(
            f"This release is {release.status}, so it can't be changed.",
            code="release_read_only",
        )


def plan_locked(release: Release) -> Conflict:
    return Conflict(plan_locked_message(ReleaseStatus(release.status)), code="release_locked")


def ensure_plan_open(release: Release, *, live: bool = False) -> None:
    """Refuse changing the plan once the release is ready.

    `live` is for the few changes release night can't wait for: allowed while in progress too.
    """
    ensure_writable(release)
    status = ReleaseStatus(release.status)
    if status == ReleaseStatus.PLANNING or (live and status == ReleaseStatus.IN_PROGRESS):
        return
    raise plan_locked(release)


def _touch(db: Session, release: Release, *, bump_version: bool) -> None:
    if bump_version:
        release.row_version += 1
    # DB clock, like created_at, so both share one time source.
    release.updated_at = sa.func.clock_timestamp()
    db.flush()
    db.refresh(release, ["updated_at"])


def _record(
    db: Session, actor: User, release: Release, action: str, changes: dict[str, Any]
) -> None:
    audit.record(
        db,
        actor_id=actor.id,
        action=action,
        entity_type="release",
        entity_id=str(release.id),
        changes=changes,
        release_id=release.id,
    )


def list_releases(
    db: Session, status: ReleaseStatus | None = None
) -> list[tuple[Release, int, User]]:
    """Each release with its component count and owner."""
    count = (
        select(func.count(ReleaseComponent.id))
        .where(ReleaseComponent.release_id == Release.id)
        .scalar_subquery()
    )
    stmt = (
        select(Release, count, User)
        .join(User, User.id == Release.owner_id)
        .order_by(Release.created_at.desc(), Release.id)
    )
    if status is not None:
        stmt = stmt.where(Release.status == status.value)
    # paginate when >200
    return [(row[0], row[1], row[2]) for row in db.execute(stmt)]


def unmerged_pr_counts(db: Session, release_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, int]:
    """PRs known to be unmerged, by release; a release with none is left out. A PR GitHub hasn't
    answered for, or can't see, isn't called unmerged."""
    rows = db.execute(
        select(ReleasePullRequest.release_id, func.count())
        .where(
            ReleasePullRequest.release_id.in_(release_ids),
            ReleasePullRequest.status.in_(("open", "closed")),
        )
        .group_by(ReleasePullRequest.release_id)
    )
    return {release_id: count for release_id, count in rows}


def owner_candidates(db: Session) -> list[User]:
    """Users who may own a release; the SQL mirrors domain.releases.is_eligible_owner."""
    return list(
        db.scalars(
            select(User)
            .where(User.is_active.is_(True), User.role.in_(OWNER_ROLES))
            .order_by(func.lower(User.display_name), User.id)
        )
    )


def find_eligible_owner(db: Session, owner_id: uuid.UUID) -> User | None:
    """The user, if they may be chosen as owner now; None for unknown or ineligible ids."""
    owner = db.get(User, owner_id)
    return owner if owner is not None and is_eligible_owner(owner) else None


def _eligible_owner(db: Session, owner_id: uuid.UUID) -> User:
    owner = find_eligible_owner(db, owner_id)
    if owner is None:
        raise ValidationFailed(
            OWNER_MESSAGE, fields=[{"field": "owner_id", "message": OWNER_MESSAGE}]
        )
    return owner


def detail(db: Session, release: Release) -> ReleaseDetail:
    created_by = db.scalars(select(User).where(User.id == release.created_by)).one()
    owner = db.scalars(select(User).where(User.id == release.owner_id)).one()
    completed_by = None if release.completed_by is None else db.get(User, release.completed_by)
    pull_requests = list(
        db.scalars(
            select(ReleasePullRequest)
            .where(ReleasePullRequest.release_id == release.id)
            .order_by(ReleasePullRequest.created_at, ReleasePullRequest.id)
        )
    )
    rows = db.execute(
        select(ReleaseComponent, Component, User)
        .join(Component, Component.id == ReleaseComponent.component_id)
        .join(User, User.id == ReleaseComponent.added_by)
        .where(ReleaseComponent.release_id == release.id)
        .order_by(func.lower(Component.name), ReleaseComponent.id)
    ).all()
    return ReleaseDetail(
        release=release,
        created_by=created_by,
        owner=owner,
        completed_by=completed_by,
        pull_requests=pull_requests,
        entries=[(r[0], r[1], r[2]) for r in rows],
    )


def get(db: Session, version: str) -> Release:
    release = db.scalar(select(Release).where(Release.version == version))
    if release is None:
        raise NotFound("Release not found.")
    return release


def _version_exists(db: Session, version: str) -> bool:
    return db.scalar(select(Release.id).where(Release.version == version)) is not None


def _current_deployment_order(db: Session) -> dict[str, int]:
    """Every component's number, not just this release's: one added later needs its place too."""
    rows = db.execute(select(Component.id, Component.deployment_order)).all()
    return {str(component_id): order for component_id, order in rows if order is not None}


def create(
    db: Session,
    actor: User,
    *,
    version: str,
    summary_md: str,
    owner_id: uuid.UUID,
    branch: str | None = None,
) -> Release:
    """`branch` is the version unless one is given."""
    owner = _eligible_owner(db, owner_id)
    if _version_exists(db, version):
        raise _version_taken(version)
    # created_at/updated_at come from the DB's clock_timestamp(): microsecond resolution, so
    # rows made in one transaction still order by insertion (now() would tie them).
    release = Release(
        version=version,
        branch=branch or version,
        status=ReleaseStatus.PLANNING.value,
        summary_md=summary_md,
        deployment_order=_current_deployment_order(db),
        created_by=actor.id,
        owner_id=owner.id,
    )
    try:
        # Savepoint so a lost race on the unique constraint leaves the outer transaction usable.
        with db.begin_nested():
            db.add(release)
            db.flush()
    except IntegrityError as exc:
        if _VERSION_CONSTRAINT in str(exc.orig):
            raise _version_taken(version) from exc
        raise
    # Names are snapshots: history keeps the name the owner had at the time.
    created: dict[str, Any] = {"version": version, "owner": owner.display_name}
    if release.branch != version:
        created["branch"] = release.branch
    _record(db, actor, release, audit_actions.RELEASE_CREATED, created)
    return release


def update(
    db: Session,
    actor: User,
    version: str,
    *,
    row_version: int,
    summary_md: str | None = None,
    owner_id: uuid.UUID | None = None,
    branch: str | None = None,
) -> Release:
    release = lock_release(db, version)
    # Read-only is checked before row_version: a stale client should learn the release is closed.
    ensure_plan_open(release)
    if release.row_version != row_version:
        raise _stale()
    # Validated only when sent: an owner who has since lost eligibility stays until replaced.
    new_owner = None if owner_id is None else _eligible_owner(db, owner_id)
    changes: dict[str, Any] = audit.diff(
        {"summary_md": release.summary_md, "branch": release.branch},
        {
            "summary_md": release.summary_md if summary_md is None else summary_md,
            "branch": release.branch if branch is None else branch,
        },
    )
    if new_owner is not None and new_owner.id != release.owner_id:
        current = db.scalars(select(User).where(User.id == release.owner_id)).one()
        changes["owner"] = {"from": current.display_name, "to": new_owner.display_name}
    if not changes:
        return release
    if summary_md is not None:
        release.summary_md = summary_md
    if branch is not None and "branch" in changes:
        release.branch = branch
        removed = _reset_detection(db, release)
        if removed:
            changes["detected_pull_requests_removed"] = removed
    if new_owner is not None:
        release.owner_id = new_owner.id
    _touch(db, release, bump_version=True)
    _record(db, actor, release, audit_actions.RELEASE_UPDATED, changes)
    return release


def _reset_detection(db: Session, release: Release) -> list[str]:
    """A new branch invalidates what detection found: drop detected PRs, make scans due again.

    Returns the removed PR refs for the audit event. Dismissals stay: they name PRs a person
    rejected, which is still true on any branch.
    """
    rows = db.execute(
        delete(ReleasePullRequest)
        .where(
            ReleasePullRequest.release_id == release.id,
            ReleasePullRequest.source == "detected",
        )
        .returning(ReleasePullRequest.owner, ReleasePullRequest.repo, ReleasePullRequest.number)
    ).all()
    db.execute(
        sa.update(ReleaseRepoScan)
        .where(ReleaseRepoScan.release_id == release.id)
        .values(scanned_at=None)
    )
    return sorted(f"{r.owner}/{r.repo}#{r.number}" for r in rows)


def cancel(db: Session, actor: User, version: str, *, row_version: int, reason: str) -> Release:
    release = lock_release(db, version)
    # row_version first (unlike update): the transition check below is the read-only check.
    if release.row_version != row_version:
        raise _stale()
    if not can_cancel(ReleaseStatus(release.status)):
        raise Conflict(
            "Only a release that isn't completed or cancelled can be cancelled.",
            code="invalid_transition",
        )
    release.status = ReleaseStatus.CANCELLED.value
    release.status_reason = reason
    _touch(db, release, bump_version=True)
    _record(db, actor, release, audit_actions.RELEASE_CANCELLED, {"reason": reason})
    return release


def reopen(db: Session, actor: User, version: str, *, row_version: int, reason: str) -> Release:
    release = lock_release(db, version)
    # row_version first (unlike update): reopen is the one write allowed on a read-only release.
    if release.row_version != row_version:
        raise _stale()
    before = ReleaseStatus(release.status)
    if not can_reopen(before):
        raise Conflict(
            "Only a completed or cancelled release can be reopened.",
            code="invalid_transition",
        )
    # Back to where the work actually is: failure history counts as started.
    started = progress.any_step_started(db, release.id)
    after = ReleaseStatus.IN_PROGRESS if started else ReleaseStatus.PLANNING
    release.status = after.value
    release.status_reason = reason
    release.completed_at = None
    release.completed_by = None
    _touch(db, release, bump_version=True)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_REOPENED,
        {"reason": reason, "status": {"from": before.value, "to": after.value}},
    )
    return release


def _move(
    db: Session,
    actor: User,
    version: str,
    *,
    row_version: int,
    allowed: Callable[[ReleaseStatus], bool],
    refusal: str,
    to: Callable[[Session, Release], ReleaseStatus],
    action: str,
) -> Release:
    release = lock_release(db, version)
    ensure_writable(release)
    # Then row_version, before the transition: a stale client should reload first.
    if release.row_version != row_version:
        raise _stale()
    before = ReleaseStatus(release.status)
    if not allowed(before):
        raise Conflict(refusal, code="invalid_transition")
    after = to(db, release)
    release.status = after.value
    _touch(db, release, bump_version=True)
    _record(db, actor, release, action, {"status": {"from": before.value, "to": after.value}})
    return release


def mark_ready(db: Session, actor: User, version: str, *, row_version: int) -> Release:
    """Settle the plan and open the runbook: steps can be recorded from here on.

    A release paused after it started goes straight back in progress. Left at Ready, one whose
    steps were all done before the pause could never be completed.
    """
    return _move(
        db,
        actor,
        version,
        row_version=row_version,
        allowed=can_mark_ready,
        refusal="Only a release in planning can be marked ready.",
        to=lambda db, release: (
            ReleaseStatus.IN_PROGRESS
            if progress.any_step_started(db, release.id)
            else ReleaseStatus.READY
        ),
        action=audit_actions.RELEASE_MARKED_READY,
    )


def return_to_planning(db: Session, actor: User, version: str, *, row_version: int) -> Release:
    """Open the plan for changes again. Recorded steps stay; no more can be recorded meanwhile."""
    return _move(
        db,
        actor,
        version,
        row_version=row_version,
        allowed=can_return_to_planning,
        refusal="Only a ready or in progress release can go back to planning.",
        to=lambda _db, _release: ReleaseStatus.PLANNING,
        action=audit_actions.RELEASE_RETURNED_TO_PLANNING,
    )


def complete(db: Session, actor: User, version: str, *, row_version: int) -> Release:
    """Mark complete: never automatic, and only once every destination is done."""
    release = lock_release(db, version)
    # row_version first, like cancel and reopen: a stale client should reload first.
    if release.row_version != row_version:
        raise _stale()
    if release.status != ReleaseStatus.IN_PROGRESS.value:
        raise Conflict(COMPLETE_TRANSITION_MESSAGE, code="invalid_transition")
    # Under the release lock, so no tick can slip in between this check and the write.
    if not progress.can_complete(db, release.id):
        raise Conflict(NOT_READY_MESSAGE, code="not_ready")
    release.status = ReleaseStatus.COMPLETED.value
    release.completed_at = db.execute(select(func.clock_timestamp())).scalar_one()
    release.completed_by = actor.id
    _touch(db, release, bump_version=True)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_COMPLETED,
        {
            "status": {
                "from": ReleaseStatus.IN_PROGRESS.value,
                "to": ReleaseStatus.COMPLETED.value,
            }
        },
    )
    return release


def _pull_request_or_404(
    db: Session, release: Release, pull_request_id: uuid.UUID
) -> ReleasePullRequest:
    pr = db.get(ReleasePullRequest, pull_request_id)
    if pr is None or pr.release_id != release.id:
        raise NotFound("PR not found.")
    return pr


def _duplicate_pull_request() -> ValidationFailed:
    return ValidationFailed(
        PULL_REQUEST_DUPLICATE_MESSAGE,
        code="pull_request_duplicate",
        fields=[{"field": "url", "message": PULL_REQUEST_DUPLICATE_MESSAGE}],
    )


def _pull_request_taken(
    db: Session, release: Release, ref_key: str, *, other_than: uuid.UUID | None = None
) -> bool:
    query = select(ReleasePullRequest.id).where(
        ReleasePullRequest.release_id == release.id, ReleasePullRequest.ref_key == ref_key
    )
    if other_than is not None:
        query = query.where(ReleasePullRequest.id != other_than)
    return db.scalar(query) is not None


def _save_pull_request(db: Session, pr: ReleasePullRequest) -> None:
    # Savepoint: the release lock serialises writers, but the constraint is the last word.
    try:
        with db.begin_nested():
            db.add(pr)
            db.flush()
    except IntegrityError as exc:
        if _PULL_REQUEST_CONSTRAINT in str(exc.orig):
            raise _duplicate_pull_request() from exc
        raise


def add_pull_request(
    db: Session, actor: User, version: str, *, pr: PullRequestRef
) -> ReleasePullRequest:
    release = lock_release(db, version)
    ensure_plan_open(release)
    existing = db.scalar(
        select(func.count(ReleasePullRequest.id)).where(ReleasePullRequest.release_id == release.id)
    )
    if (existing or 0) >= MAX_PULL_REQUESTS:
        raise ValidationFailed(TOO_MANY_PULL_REQUESTS_MESSAGE, code="too_many_pull_requests")
    if _pull_request_taken(db, release, pr.key):
        raise _duplicate_pull_request()
    # Adding it by hand undoes an earlier removal of the same PR as detected.
    db.execute(
        delete(ReleasePullRequestDismissal).where(
            ReleasePullRequestDismissal.release_id == release.id,
            ReleasePullRequestDismissal.ref_key == pr.key,
        )
    )
    row = ReleasePullRequest(
        release_id=release.id,
        owner=pr.owner,
        repo=pr.repo,
        number=pr.number,
        ref_key=pr.key,
        url=pr.url,
        added_by=actor.id,
    )
    _save_pull_request(db, row)
    _touch(db, release, bump_version=True)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_PULL_REQUEST_ADDED,
        {"pull_request": pr.ref, "url": pr.url},
    )
    return row


def update_pull_request(
    db: Session, actor: User, version: str, pull_request_id: uuid.UUID, *, pr: PullRequestRef
) -> ReleasePullRequest:
    release = lock_release(db, version)
    ensure_plan_open(release)
    row = _pull_request_or_404(db, release, pull_request_id)
    if row.source == "detected":
        raise Conflict(PULL_REQUEST_DETECTED_MESSAGE, code="pull_request_detected")
    if (row.ref_key, row.url) == (pr.key, pr.url):
        return row
    if _pull_request_taken(db, release, pr.key, other_than=row.id):
        raise _duplicate_pull_request()
    before = f"{row.owner}/{row.repo}#{row.number}"
    if row.ref_key != pr.key:
        # Another PR now: what GitHub said about the old one doesn't carry over (Merged is final).
        row.status, row.status_checked_at, row.merged_at = None, None, None
    row.owner, row.repo, row.number = pr.owner, pr.repo, pr.number
    row.ref_key, row.url = pr.key, pr.url
    _save_pull_request(db, row)
    _touch(db, release, bump_version=True)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_PULL_REQUEST_UPDATED,
        {"pull_request": {"from": before, "to": pr.ref}},
    )
    return row


def remove_pull_request(db: Session, actor: User, version: str, pull_request_id: uuid.UUID) -> None:
    release = lock_release(db, version)
    ensure_plan_open(release)
    row = _pull_request_or_404(db, release, pull_request_id)
    ref = f"{row.owner}/{row.repo}#{row.number}"
    changes: dict[str, Any] = {"pull_request": ref}
    if row.source == "detected":
        # Remembered, so the next look at GitHub doesn't add it back.
        db.add(
            ReleasePullRequestDismissal(
                release_id=release.id, ref_key=row.ref_key, dismissed_by=actor.id
            )
        )
        changes["dismissed"] = True
    db.delete(row)
    _touch(db, release, bump_version=True)
    _record(db, actor, release, audit_actions.RELEASE_PULL_REQUEST_REMOVED, changes)
