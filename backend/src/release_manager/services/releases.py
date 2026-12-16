import uuid
from dataclasses import dataclass
from typing import Any

import sqlalchemy as sa
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from release_manager.domain import audit_actions
from release_manager.domain.releases import (
    MAX_LINKS,
    OWNER_MESSAGE,
    OWNER_ROLES,
    READ_ONLY,
    TOO_MANY_LINKS_MESSAGE,
    ReleaseStatus,
    can_cancel,
    can_reopen,
    is_eligible_owner,
)
from release_manager.domain.step_status import COMPLETE_TRANSITION_MESSAGE, NOT_READY_MESSAGE
from release_manager.errors import Conflict, NotFound, ValidationFailed
from release_manager.models.component import Component
from release_manager.models.release import Release, ReleaseComponent, ReleaseLink
from release_manager.models.user import User
from release_manager.services import audit, progress

_VERSION_CONSTRAINT = "uq_release_version"


@dataclass(frozen=True)
class ReleaseDetail:
    release: Release
    created_by: User
    owner: User
    # Who marked it complete; null unless the release is completed.
    completed_by: User | None
    links: list[ReleaseLink]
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
    links = list(
        db.scalars(
            select(ReleaseLink)
            .where(ReleaseLink.release_id == release.id)
            .order_by(ReleaseLink.created_at, ReleaseLink.id)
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
        links=links,
        entries=[(r[0], r[1], r[2]) for r in rows],
    )


def get(db: Session, version: str) -> Release:
    release = db.scalar(select(Release).where(Release.version == version))
    if release is None:
        raise NotFound("Release not found.")
    return release


def _version_exists(db: Session, version: str) -> bool:
    return db.scalar(select(Release.id).where(Release.version == version)) is not None


def create(
    db: Session,
    actor: User,
    *,
    version: str,
    git_branch: str,
    summary_md: str,
    owner_id: uuid.UUID,
) -> Release:
    owner = _eligible_owner(db, owner_id)
    if _version_exists(db, version):
        raise _version_taken(version)
    # created_at/updated_at come from the DB's clock_timestamp(): microsecond resolution, so
    # rows made in one transaction still order by insertion (now() would tie them).
    release = Release(
        version=version,
        status=ReleaseStatus.PLANNING.value,
        git_branch=git_branch,
        summary_md=summary_md,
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
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_CREATED,
        # Names are snapshots: history keeps the name the owner had at the time.
        {"version": version, "git_branch": git_branch, "owner": owner.display_name},
    )
    return release


def update(
    db: Session,
    actor: User,
    version: str,
    *,
    row_version: int,
    git_branch: str | None = None,
    summary_md: str | None = None,
    owner_id: uuid.UUID | None = None,
) -> Release:
    release = lock_release(db, version)
    # Read-only is checked before row_version: a stale client should learn the release is closed.
    ensure_writable(release)
    if release.row_version != row_version:
        raise _stale()
    # Validated only when sent: an owner who has since lost eligibility stays until replaced.
    new_owner = None if owner_id is None else _eligible_owner(db, owner_id)
    changes = audit.diff(
        {"git_branch": release.git_branch, "summary_md": release.summary_md},
        {
            "git_branch": release.git_branch if git_branch is None else git_branch,
            "summary_md": release.summary_md if summary_md is None else summary_md,
        },
    )
    if new_owner is not None and new_owner.id != release.owner_id:
        current = db.scalars(select(User).where(User.id == release.owner_id)).one()
        changes["owner"] = {"from": current.display_name, "to": new_owner.display_name}
    if not changes:
        return release
    if git_branch is not None:
        release.git_branch = git_branch
    if summary_md is not None:
        release.summary_md = summary_md
    if new_owner is not None:
        release.owner_id = new_owner.id
    _touch(db, release, bump_version=True)
    _record(db, actor, release, audit_actions.RELEASE_UPDATED, changes)
    return release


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


def _link_or_404(db: Session, release: Release, link_id: uuid.UUID) -> ReleaseLink:
    link = db.get(ReleaseLink, link_id)
    if link is None or link.release_id != release.id:
        raise NotFound("Link not found.")
    return link


def add_link(db: Session, actor: User, version: str, *, label: str, url: str) -> ReleaseLink:
    release = lock_release(db, version)
    ensure_writable(release)
    existing = db.scalar(
        select(func.count(ReleaseLink.id)).where(ReleaseLink.release_id == release.id)
    )
    if (existing or 0) >= MAX_LINKS:
        raise ValidationFailed(TOO_MANY_LINKS_MESSAGE, code="too_many_links")
    link = ReleaseLink(release_id=release.id, label=label, url=url)
    db.add(link)
    _touch(db, release, bump_version=True)
    _record(db, actor, release, audit_actions.RELEASE_LINK_ADDED, {"label": label, "url": url})
    return link


def update_link(
    db: Session,
    actor: User,
    version: str,
    link_id: uuid.UUID,
    *,
    label: str | None = None,
    url: str | None = None,
) -> ReleaseLink:
    release = lock_release(db, version)
    ensure_writable(release)
    link = _link_or_404(db, release, link_id)
    changes = audit.diff(
        {"label": link.label, "url": link.url},
        {"label": link.label if label is None else label, "url": link.url if url is None else url},
    )
    if not changes:
        return link
    if label is not None:
        link.label = label
    if url is not None:
        link.url = url
    _touch(db, release, bump_version=True)
    # The link's current label rides along so history can name it even when only the url changed.
    _record(db, actor, release, audit_actions.RELEASE_LINK_UPDATED, {**changes, "link": link.label})
    return link


def remove_link(db: Session, actor: User, version: str, link_id: uuid.UUID) -> None:
    release = lock_release(db, version)
    ensure_writable(release)
    link = _link_or_404(db, release, link_id)
    label = link.label
    db.delete(link)
    _touch(db, release, bump_version=True)
    _record(db, actor, release, audit_actions.RELEASE_LINK_REMOVED, {"label": label})
