"""Release-night writes on runbook steps: status changes and notes.

Status changes are guarded by the step's current status (`from`), not its row_version, so a
tick never collides with a notes or wording edit of the same step, and a double click can't
write twice.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from release_manager.domain import audit_actions
from release_manager.domain.releases import REASON_MAX, ReleaseStatus
from release_manager.domain.step_status import (
    REASON_MESSAGE,
    REASON_NOT_ALLOWED_MESSAGE,
    RELEASE_IN_PLANNING_MESSAGE,
    STALE_STATUS_MESSAGE,
    DestinationProgress,
    StepStatus,
    can_move,
    needs_reason,
    stamping,
    transition_message,
)
from release_manager.errors import Conflict, ValidationFailed
from release_manager.models.release import Release
from release_manager.models.runbook import RunbookStep
from release_manager.models.user import User
from release_manager.services.progress import destination_progress
from release_manager.services.releases import _record, _touch, ensure_writable, lock_release
from release_manager.services.runbooks import StepRow, _locked_step, save_step_text, step_rows


@dataclass(frozen=True)
class StatusChange:
    step_row: StepRow
    progress: DestinationProgress
    release: Release


def _reason_error(message: str) -> ValidationFailed:
    return ValidationFailed(message, fields=[{"field": "reason", "message": message}])


def _clean_reason(to: StepStatus, reason: str | None) -> str | None:
    """The reason to store: required for skipped/failed, refused for every other target."""
    text = (reason or "").strip()
    if needs_reason(to):
        if not 1 <= len(text) <= REASON_MAX:
            raise _reason_error(REASON_MESSAGE)
        return text
    # A blank reason is treated as none, so clients may send an empty field.
    if text:
        raise _reason_error(REASON_NOT_ALLOWED_MESSAGE)
    return None


def _apply(
    step: RunbookStep, to: StepStatus, reason: str | None, actor: User, now: datetime
) -> None:
    plan = stamping(to, has_started_at=step.started_at is not None)
    if plan.set_started:
        step.started_at, step.started_by = now, actor.id
    if plan.clear_started:
        step.started_at, step.started_by = None, None
    if plan.set_completed:
        step.completed_at, step.completed_by = now, actor.id
    if plan.clear_completed:
        step.completed_at, step.completed_by = None, None
    if plan.set_failed:
        step.last_failed_at, step.last_failed_by = now, actor.id
        step.last_failure_reason = reason
    step.status = to.value
    step.status_reason = reason


def _start_release(db: Session, actor: User, release: Release) -> None:
    """The first tick in a release marked ready puts it in progress.

    row_version is bumped once, here, so Back to planning sent from a page still showing Ready is
    refused as stale rather than pausing a release that has just started.
    """
    if release.status != ReleaseStatus.READY.value:
        return
    release.status = ReleaseStatus.IN_PROGRESS.value
    release.row_version += 1
    _record(
        db,
        actor,
        release,
        audit_actions.RELEASE_STARTED,
        {
            "status": {
                "from": ReleaseStatus.READY.value,
                "to": ReleaseStatus.IN_PROGRESS.value,
            }
        },
    )


def change_status(
    db: Session,
    actor: User,
    version: str,
    step_id: uuid.UUID,
    *,
    frm: StepStatus,
    to: StepStatus,
    reason: str | None,
) -> StatusChange:
    release = lock_release(db, version)
    ensure_writable(release)
    # The gate: until someone marks the release ready, its runbook is only being prepared.
    if release.status == ReleaseStatus.PLANNING.value:
        raise Conflict(RELEASE_IN_PLANNING_MESSAGE, code="release_in_planning")
    step, destination = _locked_step(db, release, step_id)
    current = StepStatus(step.status)
    # Staleness before the transition rule: a client acting on old state should reload,
    # not be told its (equally old) move is invalid.
    if frm != current:
        raise Conflict(STALE_STATUS_MESSAGE, code="stale_row_version")
    if not can_move(current, to):
        raise Conflict(transition_message(current, to), code="invalid_transition")
    stored_reason = _clean_reason(to, reason)
    # One DB-clock moment per request, so a single-tick Done has started == completed.
    now: datetime = db.execute(select(func.clock_timestamp())).scalar_one()
    _apply(step, to, stored_reason, actor, now)
    db.flush()
    _start_release(db, actor, release)
    _touch(db, release, bump_version=False)
    changes: dict[str, Any] = {
        "step": step.title,
        "destination": destination.name,
        "status": {"from": current.value, "to": to.value},
    }
    if stored_reason is not None:
        changes["reason"] = stored_reason
    _record(db, actor, release, audit_actions.RELEASE_STEP_STATUS_CHANGED, changes)
    [row] = step_rows(db, [step])
    progress = destination_progress(db, [step.release_destination_id])[step.release_destination_id]
    return StatusChange(step_row=row, progress=progress, release=release)


def update_notes(
    db: Session,
    actor: User,
    version: str,
    step_id: uuid.UUID,
    *,
    notes_md: str,
    row_version: int,
) -> StepRow:
    """Notes on any step, for everyone with UPDATE_STEPS (unlike the Slice 4 step PATCH)."""
    release = lock_release(db, version)
    ensure_writable(release)
    step, destination = _locked_step(db, release, step_id)
    save_step_text(
        db, actor, release, step, destination, row_version=row_version, notes_md=notes_md
    )
    [row] = step_rows(db, [step])
    return row
