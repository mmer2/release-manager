"""Derived runbook progress: per-destination status and counts, read in grouped queries."""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

from release_manager.domain.step_status import DestinationStatus, StepStatus, destination_status
from release_manager.models.runbook import RunbookStep


@dataclass(frozen=True)
class DestinationProgress:
    id: uuid.UUID
    status: DestinationStatus
    done_count: int
    total_count: int
    started_at: datetime | None
    completed_at: datetime | None


def step_has_started() -> ColumnElement[bool]:
    """SQL form of domain.step_status.has_started: failure history counts as started."""
    return or_(
        RunbookStep.status != StepStatus.NOT_STARTED.value,
        RunbookStep.last_failed_at.is_not(None),
    )


def _count(status: StepStatus) -> ColumnElement[int]:
    return func.count(RunbookStep.id).filter(RunbookStep.status == status.value)


def destination_progress(
    db: Session, rd_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, DestinationProgress]:
    """Progress for each release destination; one with no steps is not started, 0/0."""
    result = {
        rd_id: DestinationProgress(rd_id, DestinationStatus.NOT_STARTED, 0, 0, None, None)
        for rd_id in rd_ids
    }
    if not rd_ids:
        return result
    rows = db.execute(
        select(
            RunbookStep.release_destination_id,
            func.count(RunbookStep.id),
            _count(StepStatus.DONE),
            _count(StepStatus.SKIPPED),
            _count(StepStatus.FAILED),
            func.bool_or(step_has_started()),
            func.min(RunbookStep.started_at),
            func.max(RunbookStep.completed_at),
        )
        .where(RunbookStep.release_destination_id.in_(rd_ids))
        .group_by(RunbookStep.release_destination_id)
    ).all()
    for rd_id, total, done, skipped, failed, any_started, started_at, completed_at in rows:
        counts = {StepStatus.DONE: done, StepStatus.SKIPPED: skipped, StepStatus.FAILED: failed}
        status = destination_status(counts, total, bool(any_started))
        result[rd_id] = DestinationProgress(
            id=rd_id,
            status=status,
            done_count=done + skipped,
            total_count=total,
            started_at=started_at,
            completed_at=completed_at if status == DestinationStatus.COMPLETED else None,
        )
    return result
