"""Release destinations and their runbooks: generation, component scope and step writes.

Every write locks the release row first (lock_release), so generation, scope changes and a
concurrent cancel serialise. Positions stay gap-free (1..n) per destination and phase.
"""

import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date

import sqlalchemy as sa
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from release_manager.domain import audit_actions
from release_manager.domain.catalogue import DEPLOYMENT_ORDER_MAX, DeploymentMethod
from release_manager.domain.releases import ReleaseStatus
from release_manager.domain.roles import Permission, has_permission
from release_manager.domain.runbooks import (
    CHOOSE_ACTIVE_DESTINATION_MESSAGE,
    CHOOSE_RELEASE_DESTINATIONS_MESSAGE,
    INVALID_ORDER_MESSAGE,
    NO_DESTINATIONS_MESSAGE,
    ONLY_OWN_STEPS_MESSAGE,
    PIPELINE_URL_NOT_ALLOWED_MESSAGE,
    STALE_STEP_MESSAGE,
    RunbookPhase,
    StepSource,
    deploy_step_title,
    destination_already_added_message,
    substitute_version,
)
from release_manager.domain.step_status import (
    DESTINATION_STARTED_MESSAGE,
    STEP_STARTED_MESSAGE,
    DestinationProgress,
    StepStatus,
    deploy_step_started_message,
    has_started,
)
from release_manager.errors import Conflict, NotFound, PermissionDenied, ValidationFailed
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.release import Release, ReleaseComponent
from release_manager.models.runbook import (
    ReleaseComponentDestination,
    ReleaseDestination,
    RunbookStep,
)
from release_manager.models.template_step import TemplateStep
from release_manager.models.user import User
from release_manager.services import audit
from release_manager.services.progress import destination_progress
from release_manager.services.releases import (
    _record,
    _touch,
    ensure_plan_open,
    lock_release,
    plan_locked,
)
from release_manager.services.releases import get as get_release

_UNIQUE_CONSTRAINT = "uq_release_destination_release_destination"
_ALL = "All"
_PHASE_INDEX = {phase.value: index for index, phase in enumerate(RunbookPhase)}
# Slice 2's order wording: an order is not one step, so the step message would mislead.
_STALE_ORDER_MESSAGE = "This was changed by someone else. Reload and try again."


@dataclass(frozen=True)
class StepRow:
    step: RunbookStep
    component: Component | None
    added_by: User
    started_by: User | None
    completed_by: User | None
    last_failed_by: User | None
    notes_updated_by: User | None


@dataclass(frozen=True)
class DestinationRunbook:
    release_destination: ReleaseDestination
    destination: Destination
    progress: DestinationProgress
    # Phase order (pre, deployment, post), then position.
    steps: list[StepRow]


# --- lookups -------------------------------------------------------------------------------


def release_destinations(
    db: Session, release_id: uuid.UUID
) -> list[tuple[ReleaseDestination, Destination]]:
    rows = db.execute(
        select(ReleaseDestination, Destination)
        .join(Destination, Destination.id == ReleaseDestination.destination_id)
        .where(ReleaseDestination.release_id == release_id)
        .order_by(func.lower(Destination.name), ReleaseDestination.id)
    ).all()
    return [(r[0], r[1]) for r in rows]


def entry_destinations(
    db: Session, entry_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[tuple[ReleaseDestination, Destination]]]:
    """Scope rows per limited entry; an entry going to all destinations has none."""
    result: dict[uuid.UUID, list[tuple[ReleaseDestination, Destination]]] = {
        i: [] for i in entry_ids
    }
    if not entry_ids:
        return result
    rows = db.execute(
        select(ReleaseComponentDestination.release_component_id, ReleaseDestination, Destination)
        .join(
            ReleaseDestination,
            ReleaseDestination.id == ReleaseComponentDestination.release_destination_id,
        )
        .join(Destination, Destination.id == ReleaseDestination.destination_id)
        .where(ReleaseComponentDestination.release_component_id.in_(entry_ids))
        .order_by(func.lower(Destination.name), ReleaseDestination.id)
    ).all()
    for entry_id, rd, destination in rows:
        result[entry_id].append((rd, destination))
    return result


def _release_destination_or_404(
    db: Session, release: Release, rd_id: uuid.UUID
) -> tuple[ReleaseDestination, Destination]:
    rd = db.get(ReleaseDestination, rd_id)
    if rd is None or rd.release_id != release.id:
        raise NotFound("Destination not found.")
    destination = db.scalars(select(Destination).where(Destination.id == rd.destination_id)).one()
    return rd, destination


def resolve_scope(
    db: Session, release: Release, destination_ids: Iterable[uuid.UUID]
) -> list[ReleaseDestination]:
    """Release destinations named by id (duplicates ignored); every id must belong to `release`."""
    wanted = set(destination_ids)
    if not wanted:
        return []
    found = list(
        db.scalars(
            select(ReleaseDestination).where(
                ReleaseDestination.id.in_(wanted), ReleaseDestination.release_id == release.id
            )
        )
    )
    if len(found) != len(wanted):
        raise ValidationFailed(
            CHOOSE_RELEASE_DESTINATIONS_MESSAGE,
            fields=[{"field": "destination_ids", "message": CHOOSE_RELEASE_DESTINATIONS_MESSAGE}],
        )
    return found


# --- started guards ------------------------------------------------------------------------


def ensure_not_started(steps: Sequence[RunbookStep], message: str) -> None:
    """Refuse a removal that would delete a step with release-night history."""
    if any(has_started(StepStatus(s.status), s.last_failed_at) for s in steps):
        raise Conflict(message, code="step_started")


def ensure_deploy_steps_not_started(
    db: Session, entry: ReleaseComponent, destinations: Iterable[ReleaseDestination]
) -> None:
    """Refuse removing the entry's Deploy steps from these destinations if any has started.

    Destinations are checked in name order, so the message names the first one by name.
    """
    rd_ids = [rd.id for rd in destinations]
    if not rd_ids:
        return
    rows = db.execute(
        select(RunbookStep, Destination.name)
        .join(ReleaseDestination, ReleaseDestination.id == RunbookStep.release_destination_id)
        .join(Destination, Destination.id == ReleaseDestination.destination_id)
        .where(
            RunbookStep.release_component_id == entry.id,
            RunbookStep.release_destination_id.in_(rd_ids),
        )
        .order_by(func.lower(Destination.name), Destination.id)
    ).all()
    if not rows:
        return
    component = db.scalars(select(Component).where(Component.id == entry.component_id)).one()
    for step, destination_name in rows:
        ensure_not_started([step], deploy_step_started_message(component.name, destination_name))


# --- step housekeeping ---------------------------------------------------------------------


def _group(db: Session, rd_id: uuid.UUID, phase: RunbookPhase) -> list[RunbookStep]:
    return list(
        db.scalars(
            select(RunbookStep)
            .where(RunbookStep.release_destination_id == rd_id, RunbookStep.phase == phase.value)
            .order_by(RunbookStep.position, RunbookStep.id)
        )
    )


def _renumber(ordered: list[RunbookStep]) -> None:
    # Position-only housekeeping: not a change to the step's content, so no row_version bump.
    for position, step in enumerate(ordered, start=1):
        if step.position != position:
            step.position = position


def _next_position(db: Session, rd_id: uuid.UUID, phase: RunbookPhase) -> int:
    current = db.scalar(
        select(func.max(RunbookStep.position)).where(
            RunbookStep.release_destination_id == rd_id, RunbookStep.phase == phase.value
        )
    )
    return (current or 0) + 1


def _deploy_step(
    entry: ReleaseComponent, component: Component, rd_id: uuid.UUID, position: int
) -> RunbookStep:
    # The Deploy step belongs to whoever added the component, whichever write created it.
    return RunbookStep(
        release_destination_id=rd_id,
        phase=RunbookPhase.DEPLOYMENT.value,
        position=position,
        title=deploy_step_title(component.name),
        instructions_md="",
        notes_md="",
        source=StepSource.COMPONENT.value,
        release_component_id=entry.id,
        added_by=entry.added_by,
    )


def _copied_order(release: Release, component_id: uuid.UUID) -> int | None:
    """The component's deployment order when the release was created, never its current one."""
    return release.deployment_order.get(str(component_id))


def _slot(db: Session, release: Release, component: Component, group: Sequence[RunbookStep]) -> int:
    """Where a late component's Deploy step goes among the Deployment steps, as a list index.

    Below every Deploy step for an earlier component and everything already started, then just
    above the first Deploy step for a later one. Steps are matched to components by their entry,
    never by title: the title is editable.
    """
    entry_ids = [s.release_component_id for s in group if s.release_component_id is not None]
    others = db.execute(
        select(ReleaseComponent.id, Component.id)
        .join(Component, Component.id == ReleaseComponent.component_id)
        .where(ReleaseComponent.id.in_(entry_ids))
    ).all()
    # Ranked by the database, so ties sort exactly as a generated runbook sorts them.
    by_name = db.scalars(
        select(Component.id)
        .where(Component.id.in_([component.id, *(c for _, c in others)]))
        .order_by(func.lower(Component.name))
    ).all()
    rank = {component_id: index for index, component_id in enumerate(by_name)}

    def key(component_id: uuid.UUID) -> tuple[bool, int, int]:
        order = _copied_order(release, component_id)
        return order is None, order or 0, rank[component_id]

    entry_keys = {entry_id: key(component_id) for entry_id, component_id in others}
    keys = [
        entry_keys.get(s.release_component_id) if s.release_component_id else None for s in group
    ]
    own = key(component.id)
    floor = 0
    for index, step in enumerate(group):
        other = keys[index]
        started = has_started(StepStatus(step.status), step.last_failed_at)
        if started or (other is not None and other < own):
            floor = index + 1
    for index in range(floor, len(group)):
        other = keys[index]
        if other is not None and other > own:
            return index
    return len(group)


def add_deploy_steps(
    db: Session,
    release: Release,
    entry: ReleaseComponent,
    destinations: Iterable[ReleaseDestination],
) -> None:
    """Add the entry's Deploy step to the Deployment phase of each destination.

    It takes its place in the release's copied order, or goes last when it has none there.
    """
    component = db.scalars(select(Component).where(Component.id == entry.component_id)).one()
    for rd in destinations:
        if rd.release_id != release.id:
            raise ValueError("release destination belongs to another release")
        group = _group(db, rd.id, RunbookPhase.DEPLOYMENT)
        ordered = _copied_order(release, component.id) is not None
        index = _slot(db, release, component, group) if ordered else len(group)
        step = _deploy_step(entry, component, rd.id, index + 1)
        db.add(step)
        group.insert(index, step)
        _renumber(group)
        db.flush()


def remove_deploy_steps(
    db: Session, entry: ReleaseComponent, destinations: Iterable[ReleaseDestination]
) -> None:
    """Delete the entry's Deploy steps in these destinations and close the gaps.

    Matched by release_component_id, never by title: the title is editable.
    """
    rd_ids = [rd.id for rd in destinations]
    if not rd_ids:
        return
    db.execute(
        delete(RunbookStep)
        .where(
            RunbookStep.release_component_id == entry.id,
            RunbookStep.release_destination_id.in_(rd_ids),
        )
        .execution_options(synchronize_session="fetch")
    )
    for rd_id in rd_ids:
        _renumber(_group(db, rd_id, RunbookPhase.DEPLOYMENT))
    db.flush()


def entry_targets(
    db: Session, release: Release, entry: ReleaseComponent
) -> list[ReleaseDestination]:
    """The release destinations an entry currently goes to."""
    if entry.all_destinations:
        return [rd for rd, _ in release_destinations(db, release.id)]
    return [rd for rd, _ in entry_destinations(db, [entry.id])[entry.id]]


def set_entry_scope(
    db: Session,
    entry: ReleaseComponent,
    *,
    all_destinations: bool,
    scope: Sequence[ReleaseDestination] = (),
) -> None:
    """Store an entry's scope. Limited with an empty scope means no destination, never All."""
    db.execute(
        delete(ReleaseComponentDestination).where(
            ReleaseComponentDestination.release_component_id == entry.id
        )
    )
    entry.all_destinations = all_destinations
    for rd in [] if all_destinations else scope:
        db.add(
            ReleaseComponentDestination(release_component_id=entry.id, release_destination_id=rd.id)
        )
    db.flush()


# --- generation ----------------------------------------------------------------------------


def _generate(db: Session, actor: User, release: Release, rd: ReleaseDestination) -> int:
    """Build a new destination's runbook: template pre, all-destination components, post."""
    template = list(
        db.scalars(select(TemplateStep).order_by(TemplateStep.position, TemplateStep.id))
    )
    entries = db.execute(
        select(ReleaseComponent, Component)
        .join(Component, Component.id == ReleaseComponent.component_id)
        .where(ReleaseComponent.release_id == release.id, ReleaseComponent.all_destinations)
        .order_by(func.lower(Component.name), ReleaseComponent.id)
    ).all()
    # Stable, so equal numbers, and components without one, stay alphabetical.
    unordered = DEPLOYMENT_ORDER_MAX + 1
    entries = sorted(entries, key=lambda row: _copied_order(release, row[1].id) or unordered)
    steps: list[RunbookStep] = []
    for phase in (RunbookPhase.PRE_DEPLOYMENT, RunbookPhase.POST_DEPLOYMENT):
        copied = [t for t in template if t.phase == phase.value]
        for position, t in enumerate(copied, start=1):
            steps.append(
                RunbookStep(
                    release_destination_id=rd.id,
                    phase=phase.value,
                    position=position,
                    title=substitute_version(t.title, release.version),
                    instructions_md=substitute_version(t.instructions_md, release.version),
                    notes_md=substitute_version(t.notes_md, release.version),
                    source=StepSource.TEMPLATE.value,
                    added_by=actor.id,
                )
            )
    for position, (entry, component) in enumerate(entries, start=1):
        steps.append(_deploy_step(entry, component, rd.id, position))
    db.add_all(steps)
    db.flush()
    return len(steps)


# --- destination writes --------------------------------------------------------------------


def add_destination(
    db: Session,
    actor: User,
    version: str,
    destination_id: uuid.UUID,
    planned_on: date | None,
) -> tuple[ReleaseDestination, Destination]:
    release = lock_release(db, version)
    ensure_plan_open(release)
    destination = db.get(Destination, destination_id)
    if destination is None or not destination.is_active:
        raise ValidationFailed(
            CHOOSE_ACTIVE_DESTINATION_MESSAGE,
            fields=[{"field": "destination_id", "message": CHOOSE_ACTIVE_DESTINATION_MESSAGE}],
        )
    rd = ReleaseDestination(
        release_id=release.id,
        destination_id=destination.id,
        planned_on=planned_on,
        added_by=actor.id,
    )
    try:
        # Savepoint so a duplicate leaves the outer transaction usable.
        with db.begin_nested():
            db.add(rd)
            db.flush()
    except IntegrityError as exc:
        if _UNIQUE_CONSTRAINT in str(exc.orig):
            raise Conflict(
                destination_already_added_message(destination.name),
                code="destination_already_added",
            ) from exc
        raise
    count = _generate(db, actor, release, rd)
    # Not covered by the release's optimistic row_version, like component writes.
    _touch(db, release, bump_version=False)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_DESTINATION_ADDED,
        {"destination": destination.name, "steps": count, "planned_on": planned_on},
    )
    return rd, destination


def set_planned_on(
    db: Session, actor: User, version: str, rd_id: uuid.UUID, planned_on: date | None
) -> tuple[ReleaseDestination, Destination]:
    release = lock_release(db, version)
    ensure_plan_open(release)
    rd, destination = _release_destination_or_404(db, release, rd_id)
    if rd.planned_on == planned_on:
        return rd, destination
    before = rd.planned_on
    rd.planned_on = planned_on
    _touch(db, release, bump_version=False)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_DESTINATION_PLANNED,
        {"destination": destination.name, "planned_on": {"from": before, "to": planned_on}},
    )
    return rd, destination


def remove_destination(db: Session, actor: User, version: str, rd_id: uuid.UUID) -> None:
    release = lock_release(db, version)
    ensure_plan_open(release)
    rd, destination = _release_destination_or_404(db, release, rd_id)
    steps = db.scalars(select(RunbookStep).where(RunbookStep.release_destination_id == rd.id))
    ensure_not_started(list(steps), DESTINATION_STARTED_MESSAGE)
    # Its steps and component scope rows go with it (FK cascade).
    db.delete(rd)
    db.flush()
    _touch(db, release, bump_version=False)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_DESTINATION_REMOVED,
        {"destination": destination.name},
    )


# --- component scope -----------------------------------------------------------------------


def _scope_label(
    all_destinations: bool, scope: list[tuple[ReleaseDestination, Destination]]
) -> str | list[str]:
    if all_destinations:
        return _ALL
    return [d.name for _, d in scope]


def set_component_destinations(
    db: Session,
    actor: User,
    version: str,
    entry_id: uuid.UUID,
    *,
    all_destinations: bool,
    destination_ids: list[uuid.UUID],
) -> ReleaseComponent:
    release = lock_release(db, version)
    ensure_plan_open(release)
    entry = db.get(ReleaseComponent, entry_id)
    if entry is None or entry.release_id != release.id:
        raise NotFound("Component entry not found.")
    # Whoever may remove the entry may change where it goes.
    if entry.added_by != actor.id and not has_permission(
        actor.role, Permission.EDIT_ANY_RELEASE_COMPONENT
    ):
        raise PermissionDenied("You can only change components you added.")
    # All ignores the ids, so they aren't validated either.
    new_scope = [] if all_destinations else resolve_scope(db, release, destination_ids)
    old_scope = entry_destinations(db, [entry.id])[entry.id]
    if entry.all_destinations == all_destinations and {rd.id for rd, _ in old_scope} == {
        rd.id for rd in new_scope
    }:
        return entry
    _change_scope(db, actor, release, entry, all_destinations=all_destinations, scope=new_scope)
    return entry


def _change_scope(
    db: Session,
    actor: User,
    release: Release,
    entry: ReleaseComponent,
    *,
    all_destinations: bool,
    scope: Sequence[ReleaseDestination],
) -> None:
    """Store a new scope, add or remove Deploy steps to match, and audit the change."""
    old_all = entry.all_destinations
    old_scope = entry_destinations(db, [entry.id])[entry.id]
    before = {rd.id: rd for rd in entry_targets(db, release, entry)}
    # Guard the destinations being dropped before anything is written. All drops nothing,
    # and widening never trips it.
    kept = {rd.id for rd in scope}
    dropped = [] if all_destinations else [rd for i, rd in before.items() if i not in kept]
    ensure_deploy_steps_not_started(db, entry, dropped)
    set_entry_scope(db, entry, all_destinations=all_destinations, scope=scope)
    after = {rd.id: rd for rd in entry_targets(db, release, entry)}
    remove_deploy_steps(db, entry, [rd for i, rd in before.items() if i not in after])
    add_deploy_steps(db, release, entry, [rd for i, rd in after.items() if i not in before])

    component = db.scalars(select(Component).where(Component.id == entry.component_id)).one()
    new_named = entry_destinations(db, [entry.id])[entry.id]
    _touch(db, release, bump_version=False)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED,
        {
            "component": component.name,
            "destinations": {
                "from": _scope_label(old_all, old_scope),
                "to": _scope_label(all_destinations, new_named),
            },
        },
    )


# --- runbook read --------------------------------------------------------------------------


def _step_rows(db: Session, rd_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, list[StepRow]]:
    result: dict[uuid.UUID, list[StepRow]] = {i: [] for i in rd_ids}
    if not rd_ids:
        return result
    adder, starter, completer, failer, noter = (aliased(User) for _ in range(5))
    rows = db.execute(
        select(RunbookStep, Component, adder, starter, completer, failer, noter)
        .join(adder, adder.id == RunbookStep.added_by)
        .outerjoin(starter, starter.id == RunbookStep.started_by)
        .outerjoin(completer, completer.id == RunbookStep.completed_by)
        .outerjoin(failer, failer.id == RunbookStep.last_failed_by)
        .outerjoin(noter, noter.id == RunbookStep.notes_updated_by)
        .outerjoin(ReleaseComponent, ReleaseComponent.id == RunbookStep.release_component_id)
        .outerjoin(Component, Component.id == ReleaseComponent.component_id)
        .where(RunbookStep.release_destination_id.in_(rd_ids))
    ).all()
    ordered = sorted(rows, key=lambda r: (_PHASE_INDEX[r[0].phase], r[0].position, r[0].id))
    for step, component, added_by, started_by, completed_by, last_failed_by, noted_by in ordered:
        result[step.release_destination_id].append(
            StepRow(step, component, added_by, started_by, completed_by, last_failed_by, noted_by)
        )
    return result


def get_runbook(db: Session, version: str) -> list[DestinationRunbook]:
    release = get_release(db, version)
    pairs = release_destinations(db, release.id)
    rd_ids = [rd.id for rd, _ in pairs]
    steps = _step_rows(db, rd_ids)
    progress = destination_progress(db, rd_ids)
    return [DestinationRunbook(rd, d, progress[rd.id], steps[rd.id]) for rd, d in pairs]


def _destination_runbook(
    db: Session, rd: ReleaseDestination, destination: Destination
) -> DestinationRunbook:
    return DestinationRunbook(
        rd,
        destination,
        destination_progress(db, [rd.id])[rd.id],
        _step_rows(db, [rd.id])[rd.id],
    )


def step_rows(db: Session, steps: Sequence[RunbookStep]) -> list[StepRow]:
    """Response rows for these steps, in the given order."""
    by_id = {
        row.step.id: row
        for rows in _step_rows(db, list({s.release_destination_id for s in steps})).values()
        for row in rows
    }
    return [by_id[s.id] for s in steps]


# --- step writes ---------------------------------------------------------------------------


def _stale_step() -> Conflict:
    return Conflict(STALE_STEP_MESSAGE, code="stale_row_version")


def _locked_step(
    db: Session, release: Release, step_id: uuid.UUID
) -> tuple[RunbookStep, Destination]:
    step = db.get(RunbookStep, step_id, populate_existing=True)
    rd = None if step is None else db.get(ReleaseDestination, step.release_destination_id)
    if step is None or rd is None or rd.release_id != release.id:
        raise NotFound("Step not found.")
    destination = db.scalars(select(Destination).where(Destination.id == rd.destination_id)).one()
    return step, destination


def _ensure_may_change(actor: User, step: RunbookStep) -> None:
    if has_permission(actor.role, Permission.MANAGE_RELEASES):
        return
    # Deploy steps carry their component adder as added_by, so source must be checked too.
    if step.source == StepSource.AD_HOC.value and step.added_by == actor.id:
        return
    raise PermissionDenied(ONLY_OWN_STEPS_MESSAGE)


def add_ad_hoc_step(
    db: Session,
    actor: User,
    version: str,
    *,
    title: str,
    instructions_md: str,
    notes_md: str,
    destination_ids: list[uuid.UUID],
) -> list[RunbookStep]:
    release = lock_release(db, version)
    ensure_plan_open(release, live=True)
    pairs = release_destinations(db, release.id)
    if not pairs:
        raise Conflict(NO_DESTINATIONS_MESSAGE, code="no_destinations")
    chosen = {rd.id for rd in resolve_scope(db, release, destination_ids)}
    targets = [(rd, d) for rd, d in pairs if not chosen or rd.id in chosen]
    steps: list[RunbookStep] = []
    noted = bool(notes_md.strip())
    for rd, _ in targets:
        # Ad hoc steps always go to Deployment, appended: one independent copy per destination.
        step = RunbookStep(
            release_destination_id=rd.id,
            phase=RunbookPhase.DEPLOYMENT.value,
            position=_next_position(db, rd.id, RunbookPhase.DEPLOYMENT),
            title=title,
            instructions_md=instructions_md,
            notes_md=notes_md,
            source=StepSource.AD_HOC.value,
            added_by=actor.id,
            notes_updated_by=actor.id if noted else None,
            notes_updated_at=sa.func.clock_timestamp() if noted else None,
        )
        db.add(step)
        db.flush()
        steps.append(step)
    _touch(db, release, bump_version=False)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_STEP_ADDED,
        {"step": title, "destinations": [d.name for _, d in targets]},
    )
    return steps


def update_step(
    db: Session,
    actor: User,
    version: str,
    step_id: uuid.UUID,
    *,
    row_version: int,
    title: str | None = None,
    instructions_md: str | None = None,
    notes_md: str | None = None,
    pipeline_url: str | None = None,
) -> RunbookStep:
    release = lock_release(db, version)
    ensure_plan_open(release, live=True)
    step, destination = _locked_step(db, release, step_id)
    _ensure_may_change(actor, step)
    # On the night only the pipeline link may change; text sent back unchanged is no change.
    text = ((title, step.title), (instructions_md, step.instructions_md), (notes_md, step.notes_md))
    if release.status == ReleaseStatus.IN_PROGRESS.value and any(
        sent is not None and sent != now for sent, now in text
    ):
        raise plan_locked(release)
    # Clearing is always allowed, so a URL left after a method change can still be removed.
    if pipeline_url and not _takes_pipeline_url(db, step):
        raise ValidationFailed(
            PIPELINE_URL_NOT_ALLOWED_MESSAGE,
            fields=[{"field": "pipeline_url", "message": PIPELINE_URL_NOT_ALLOWED_MESSAGE}],
        )
    return save_step_text(
        db,
        actor,
        release,
        step,
        destination,
        row_version=row_version,
        title=title,
        instructions_md=instructions_md,
        notes_md=notes_md,
        pipeline_url=pipeline_url,
    )


def _takes_pipeline_url(db: Session, step: RunbookStep) -> bool:
    """Only a Deploy step whose component deploys through an Azure DevOps pipeline."""
    if step.source != StepSource.COMPONENT.value or step.release_component_id is None:
        return False
    method = db.scalar(
        select(Component.deployment_method)
        .join(ReleaseComponent, ReleaseComponent.component_id == Component.id)
        .where(ReleaseComponent.id == step.release_component_id)
    )
    return method == DeploymentMethod.AZURE_DEVOPS_PIPELINE.value


def save_step_text(
    db: Session,
    actor: User,
    release: Release,
    step: RunbookStep,
    destination: Destination,
    *,
    row_version: int,
    title: str | None = None,
    instructions_md: str | None = None,
    notes_md: str | None = None,
    pipeline_url: str | None = None,
) -> RunbookStep:
    """Apply a text edit to a locked step: stale check, no-op skip, version bump and audit.

    Shared by the step PATCH and the notes PATCH so both audit the same diff shape.
    """
    if step.row_version != row_version:
        raise _stale_step()
    before = {
        "title": step.title,
        "instructions_md": step.instructions_md,
        "notes_md": step.notes_md,
        "pipeline_url": step.pipeline_url,
    }
    after = {
        "title": step.title if title is None else title,
        "instructions_md": step.instructions_md if instructions_md is None else instructions_md,
        "notes_md": step.notes_md if notes_md is None else notes_md,
        "pipeline_url": step.pipeline_url if pipeline_url is None else pipeline_url,
    }
    changes = audit.diff(before, after)
    if not changes:
        return step
    step.title = after["title"]
    step.instructions_md = after["instructions_md"]
    if "notes_md" in changes:
        # The notes' own stamp: who to ask about them on the night. Cleared with the notes.
        noted = bool(after["notes_md"].strip())
        step.notes_updated_by = actor.id if noted else None
        step.notes_updated_at = sa.func.clock_timestamp() if noted else None
    step.notes_md = after["notes_md"]
    step.pipeline_url = after["pipeline_url"]
    step.row_version += 1
    step.updated_at = sa.func.clock_timestamp()
    db.flush()
    db.refresh(step, ["updated_at", "notes_updated_at"])
    _touch(db, release, bump_version=False)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_STEP_UPDATED,
        {**changes, "step": step.title, "destination": destination.name},
    )
    return step


def remove_step(
    db: Session, actor: User, version: str, step_id: uuid.UUID, *, row_version: int
) -> None:
    release = lock_release(db, version)
    ensure_plan_open(release)
    step, destination = _locked_step(db, release, step_id)
    _ensure_may_change(actor, step)
    if step.row_version != row_version:
        raise _stale_step()
    # Before the delete, so a started Deploy step never reaches the scope sync below.
    ensure_not_started([step], STEP_STARTED_MESSAGE)
    title, rd_id, phase = step.title, step.release_destination_id, RunbookPhase(step.phase)
    entry_id = step.release_component_id if step.source == StepSource.COMPONENT.value else None
    db.delete(step)
    db.flush()
    _renumber(_group(db, rd_id, phase))
    db.flush()
    _touch(db, release, bump_version=False)
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_STEP_REMOVED,
        {"step": title, "destination": destination.name},
    )
    if entry_id is not None:
        _drop_destination_from_entry(db, actor, release, entry_id, rd_id)


def _drop_destination_from_entry(
    db: Session, actor: User, release: Release, entry_id: uuid.UUID, rd_id: uuid.UUID
) -> None:
    """A removed Deploy step means the component no longer goes there: keep its scope truthful.

    Otherwise the scope would still list the destination (or say All) while the runbook has
    no Deploy step for it, and a later scope edit would quietly bring the step back.
    """
    entry = db.get(ReleaseComponent, entry_id)
    if entry is None:
        return
    if entry.all_destinations:
        remaining = [rd for rd, _ in release_destinations(db, release.id) if rd.id != rd_id]
    else:
        scope = [rd for rd, _ in entry_destinations(db, [entry.id])[entry.id]]
        if rd_id not in {rd.id for rd in scope}:
            return
        remaining = [rd for rd in scope if rd.id != rd_id]
    _change_scope(db, actor, release, entry, all_destinations=False, scope=remaining)


def reorder(
    db: Session,
    actor: User,
    version: str,
    rd_id: uuid.UUID,
    phase: RunbookPhase,
    ids: list[uuid.UUID],
    expected_ids: list[uuid.UUID],
) -> DestinationRunbook:
    """Reorder one destination's phase. Steps never move across phases or destinations."""
    release = lock_release(db, version)
    ensure_plan_open(release)
    rd, destination = _release_destination_or_404(db, release, rd_id)
    old = _group(db, rd.id, phase)
    old_ids = [s.id for s in old]
    # Staleness first (Slice 2 rule): an out-of-date client should reload, not be told its
    # equally out-of-date ids are malformed.
    if expected_ids != old_ids:
        raise Conflict(_STALE_ORDER_MESSAGE, code="stale_row_version")
    if len(ids) != len(set(ids)) or set(ids) != set(old_ids):
        raise ValidationFailed(INVALID_ORDER_MESSAGE, code="invalid_order")
    if ids != old_ids:
        by_id = {s.id: s for s in old}
        # Position is housekeeping, not content: no row_version bump, so a drag never makes a
        # concurrent text edit of the same step 409.
        _renumber([by_id[i] for i in ids])
        db.flush()
        _touch(db, release, bump_version=False)
        _record(
            db,
            actor,
            release,
            audit_actions.RELEASE_STEPS_REORDERED,
            {"destination": destination.name, "phase": phase.value},
        )
    return _destination_runbook(db, rd, destination)
