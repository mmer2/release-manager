import uuid
from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from release_manager.domain import audit_actions
from release_manager.domain.releases import CHOOSE_ACTIVE_COMPONENT_MESSAGE
from release_manager.domain.roles import Permission, has_permission
from release_manager.errors import Conflict, NotFound, PermissionDenied, ValidationFailed
from release_manager.models.component import Component
from release_manager.models.release import ReleaseComponent
from release_manager.models.user import User
from release_manager.services import runbooks
from release_manager.services.releases import _record, _touch, ensure_plan_open, lock_release

_UNIQUE_CONSTRAINT = "uq_release_component_release_component"


def add(
    db: Session,
    actor: User,
    version: str,
    component_id: uuid.UUID,
    *,
    all_destinations: bool = True,
    destination_ids: Sequence[uuid.UUID] = (),
) -> ReleaseComponent:
    """Add a component. All destinations (including later ones), or exactly `destination_ids`
    (release destination ids), where an empty list means none."""
    release = lock_release(db, version)
    ensure_plan_open(release)
    component = db.get(Component, component_id)
    if component is None or not component.is_active:
        raise ValidationFailed(
            CHOOSE_ACTIVE_COMPONENT_MESSAGE,
            fields=[{"field": "component_id", "message": CHOOSE_ACTIVE_COMPONENT_MESSAGE}],
        )
    scope = [] if all_destinations else runbooks.resolve_scope(db, release, destination_ids)
    entry = ReleaseComponent(
        release_id=release.id,
        component_id=component.id,
        added_by=actor.id,
    )
    try:
        # Savepoint so a duplicate leaves the outer transaction usable.
        with db.begin_nested():
            db.add(entry)
            db.flush()
    except IntegrityError as exc:
        if _UNIQUE_CONSTRAINT in str(exc.orig):
            raise Conflict(
                f"{component.name} is already in this release.", code="component_already_added"
            ) from exc
        raise
    db.refresh(entry, ["added_at"])
    runbooks.set_entry_scope(db, entry, all_destinations=all_destinations, scope=scope)
    # Its Deploy steps are covered by the component event, not audited separately.
    runbooks.add_deploy_steps(db, release, entry, runbooks.entry_targets(db, release, entry))
    # Component writes are not covered by the release's optimistic row_version.
    _touch(db, release, bump_version=False)
    _record(
        db, actor, release, audit_actions.RELEASE_COMPONENT_ADDED, {"component": component.name}
    )
    return entry


def remove(db: Session, actor: User, version: str, entry_id: uuid.UUID) -> None:
    release = lock_release(db, version)
    ensure_plan_open(release)
    entry = db.get(ReleaseComponent, entry_id)
    if entry is None or entry.release_id != release.id:
        raise NotFound("Component entry not found.")
    if entry.added_by != actor.id and not has_permission(
        actor.role, Permission.EDIT_ANY_RELEASE_COMPONENT
    ):
        raise PermissionDenied("You can only remove components you added.")
    component = db.scalars(select(Component).where(Component.id == entry.component_id)).one()
    destinations = [rd for rd, _ in runbooks.release_destinations(db, release.id)]
    runbooks.ensure_deploy_steps_not_started(db, entry, destinations)
    # Explicit rather than left to the FK cascade, so each Deployment phase closes its gap.
    runbooks.remove_deploy_steps(db, entry, destinations)
    db.delete(entry)
    _touch(db, release, bump_version=False)
    _record(
        db, actor, release, audit_actions.RELEASE_COMPONENT_REMOVED, {"component": component.name}
    )
