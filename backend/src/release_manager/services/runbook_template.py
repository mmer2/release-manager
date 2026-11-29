import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.domain import audit_actions
from release_manager.domain.runbook_template import TemplatePhase
from release_manager.errors import Conflict, NotFound, ValidationFailed
from release_manager.models.template_step import TemplateStep
from release_manager.models.user import User
from release_manager.services import audit

# Serialises every template write. Held until commit, it makes writers queue up even when they
# only insert (or the table is empty), which row locks alone cannot do.
_TEMPLATE_LOCK_KEY = 0x524D5F5445504C54

_PHASE_ORDER = [TemplatePhase.PRE_DEPLOYMENT.value, TemplatePhase.POST_DEPLOYMENT.value]


def _stale() -> Conflict:
    return Conflict(
        "This was changed by someone else. Reload and try again.", code="stale_row_version"
    )


def _after_error(message: str) -> ValidationFailed:
    return ValidationFailed(fields=[{"field": "after_step_id", "message": message}])


def _lock_all(db: Session) -> list[TemplateStep]:
    """Serialise template writes, then lock and read every step in a fixed (id) order.

    FOR UPDATE alone is not enough: under READ COMMITTED a waiter re-reads only the rows it
    waited on, so it would miss rows a concurrent writer inserted. The advisory lock makes the
    whole write (and the read that follows it) wait for the previous writer's commit.
    """
    db.execute(select(func.pg_advisory_xact_lock(_TEMPLATE_LOCK_KEY)))
    return list(
        db.scalars(
            select(TemplateStep)
            .order_by(TemplateStep.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )


def _in_phase(rows: list[TemplateStep], phase: str) -> list[TemplateStep]:
    return sorted((r for r in rows if r.phase == phase), key=lambda r: (r.position, r.id))


def _renumber(ordered: list[TemplateStep]) -> None:
    # Position-only housekeeping: not a change to the step's content, so no row_version bump.
    for position, step in enumerate(ordered, start=1):
        if step.position != position:
            step.position = position


def list_steps(db: Session) -> list[TemplateStep]:
    rows = list(db.scalars(select(TemplateStep)))
    return [s for phase in _PHASE_ORDER for s in _in_phase(rows, phase)]


def create(
    db: Session,
    actor: User,
    *,
    phase: TemplatePhase,
    title: str,
    instructions_md: str,
    notes_md: str,
    after_step_id: uuid.UUID | None,
) -> TemplateStep:
    rows = _lock_all(db)
    ordered = _in_phase(rows, phase.value)
    index = len(ordered)
    if after_step_id is not None:
        after = next((r for r in rows if r.id == after_step_id), None)
        if after is None:
            raise _after_error("That step no longer exists. Reload and try again.")
        if after.phase != phase.value:
            raise _after_error("Choose a step in the same phase.")
        index = ordered.index(after) + 1
    step = TemplateStep(
        phase=phase.value,
        position=index + 1,
        title=title,
        instructions_md=instructions_md,
        notes_md=notes_md,
    )
    ordered.insert(index, step)
    db.add(step)
    _renumber(ordered)
    db.flush()
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.TEMPLATE_STEP_CREATED,
        entity_type="template_step",
        entity_id=str(step.id),
        changes={"title": title, "phase": phase},
    )
    return step


def _locked_step(rows: list[TemplateStep], step_id: uuid.UUID) -> TemplateStep:
    step = next((r for r in rows if r.id == step_id), None)
    if step is None:
        raise NotFound("Step not found.")
    return step


def update(
    db: Session,
    actor: User,
    step_id: uuid.UUID,
    *,
    row_version: int,
    phase: TemplatePhase | None = None,
    title: str | None = None,
    instructions_md: str | None = None,
    notes_md: str | None = None,
) -> TemplateStep:
    rows = _lock_all(db)
    step = _locked_step(rows, step_id)
    if step.row_version != row_version:
        raise _stale()
    new = {
        "phase": step.phase if phase is None else phase.value,
        "title": step.title if title is None else title,
        "instructions_md": step.instructions_md if instructions_md is None else instructions_md,
        "notes_md": step.notes_md if notes_md is None else notes_md,
    }
    changes = audit.diff(
        {
            "phase": step.phase,
            "title": step.title,
            "instructions_md": step.instructions_md,
            "notes_md": step.notes_md,
        },
        new,
    )
    if not changes:
        return step
    if new["phase"] != step.phase:
        old_phase = [r for r in _in_phase(rows, step.phase) if r.id != step.id]
        step.position = len(_in_phase(rows, new["phase"])) + 1
        _renumber(old_phase)
    step.phase = new["phase"]
    step.title = new["title"]
    step.instructions_md = new["instructions_md"]
    step.notes_md = new["notes_md"]
    step.row_version += 1
    step.updated_at = utcnow()
    db.flush()
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.TEMPLATE_STEP_UPDATED,
        entity_type="template_step",
        entity_id=str(step.id),
        changes=changes,
    )
    return step


def remove(db: Session, actor: User, step_id: uuid.UUID, *, row_version: int) -> None:
    rows = _lock_all(db)
    step = _locked_step(rows, step_id)
    if step.row_version != row_version:
        raise _stale()
    remaining = [r for r in _in_phase(rows, step.phase) if r.id != step.id]
    title = step.title
    db.delete(step)
    _renumber(remaining)
    db.flush()
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.TEMPLATE_STEP_REMOVED,
        entity_type="template_step",
        entity_id=str(step_id),
        changes={"title": title},
    )


def reorder(
    db: Session,
    actor: User,
    phase: TemplatePhase,
    ids: list[uuid.UUID],
    expected_ids: list[uuid.UUID],
) -> list[TemplateStep]:
    rows = _lock_all(db)
    old = _in_phase(rows, phase.value)
    old_ids = [r.id for r in old]
    # Staleness first: a client that rendered an out-of-date list should reload, not be
    # told its (equally out-of-date) ids are malformed.
    if expected_ids != old_ids:
        raise _stale()
    if len(ids) != len(set(ids)) or set(ids) != set(old_ids):
        raise ValidationFailed("The order must list every step exactly once.", code="invalid_order")
    by_id = {r.id: r for r in old}
    # Position is housekeeping everywhere (it is not part of a step's content), so no
    # row_version bump: a drag must not make a concurrent edit of that step's text 409.
    _renumber([by_id[i] for i in ids])
    db.flush()
    # Renumbering gaps or duplicates is housekeeping; only a changed order is an event.
    if old_ids != ids:
        audit.record(
            db,
            actor_id=actor.id,
            action=audit_actions.TEMPLATE_REORDERED,
            entity_type="template_step",
            entity_id=None,
            changes={
                "phase": phase,
                "order": {
                    "from": [r.title for r in old],
                    "to": [by_id[i].title for i in ids],
                },
            },
        )
    # The whole template, not just this phase: clients cache the response as the list.
    return list_steps(db)
