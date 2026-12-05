"""Derived runbook progress: per-destination status and counts, read in grouped queries."""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from sqlalchemy import ColumnElement, exists, func, or_, select
from sqlalchemy.orm import Session

from release_manager.domain.step_status import (
    DestinationProgress,
    DestinationStatus,
    StepStatus,
    destination_status,
    every_destination_completed,
)
from release_manager.models.destination import Destination
from release_manager.models.runbook import ReleaseDestination, RunbookStep

__all__ = [
    "DestinationProgress",
    "DestinationSummary",
    "any_step_started",
    "can_complete",
    "destination_progress",
    "release_summaries",
    "step_has_started",
]


@dataclass(frozen=True)
class DestinationSummary:
    """One destination's progress on the releases list."""

    code: str
    status: DestinationStatus
    done_count: int
    total_count: int
    planned_on: date | None


def step_has_started() -> ColumnElement[bool]:
    """SQL form of domain.step_status.has_started: failure history counts as started."""
    return or_(
        RunbookStep.status != StepStatus.NOT_STARTED.value,
        RunbookStep.last_failed_at.is_not(None),
    )


def _count(status: StepStatus) -> ColumnElement[int]:
    return func.count(RunbookStep.id).filter(RunbookStep.status == status.value)


def _aggregates() -> tuple[ColumnElement[Any], ...]:
    """Per-destination step aggregates; read back by _progress in this order."""
    return (
        func.count(RunbookStep.id),
        _count(StepStatus.DONE),
        _count(StepStatus.SKIPPED),
        _count(StepStatus.FAILED),
        # Null when the destination has no steps (outer join); _progress treats it as false.
        func.bool_or(step_has_started()),
        func.min(RunbookStep.started_at),
        func.max(RunbookStep.completed_at),
    )


def _progress(
    rd_id: uuid.UUID,
    total: int,
    done: int,
    skipped: int,
    failed: int,
    any_started: bool | None,
    started_at: datetime | None,
    completed_at: datetime | None,
) -> DestinationProgress:
    counts = {StepStatus.DONE: done, StepStatus.SKIPPED: skipped, StepStatus.FAILED: failed}
    status = destination_status(counts, total, bool(any_started))
    return DestinationProgress(
        id=rd_id,
        status=status,
        done_count=done + skipped,
        total_count=total,
        started_at=started_at,
        completed_at=completed_at if status == DestinationStatus.COMPLETED else None,
    )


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
        select(RunbookStep.release_destination_id, *_aggregates())
        .where(RunbookStep.release_destination_id.in_(rd_ids))
        .group_by(RunbookStep.release_destination_id)
    ).all()
    for rd_id, *values in rows:
        result[rd_id] = _progress(rd_id, *values)
    return result


def release_progress(db: Session, release_id: uuid.UUID) -> list[DestinationProgress]:
    rd_ids = list(
        db.scalars(select(ReleaseDestination.id).where(ReleaseDestination.release_id == release_id))
    )
    return list(destination_progress(db, rd_ids).values())


def can_complete(db: Session, release_id: uuid.UUID) -> bool:
    return every_destination_completed(p.status for p in release_progress(db, release_id))


def any_step_started(db: Session, release_id: uuid.UUID) -> bool:
    """Whether any step in the release has started (failure history counts)."""
    started = (
        select(RunbookStep.id)
        .join(ReleaseDestination, ReleaseDestination.id == RunbookStep.release_destination_id)
        .where(ReleaseDestination.release_id == release_id, step_has_started())
    )
    return bool(db.scalar(select(exists(started))))


def release_summaries(
    db: Session, release_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[DestinationSummary]]:
    """Destination progress for many releases in one statement, in destination name order."""
    result: dict[uuid.UUID, list[DestinationSummary]] = {i: [] for i in release_ids}
    if not release_ids:
        return result
    rows = db.execute(
        select(
            ReleaseDestination.release_id,
            ReleaseDestination.id,
            Destination.code,
            ReleaseDestination.planned_on,
            *_aggregates(),
        )
        .join(Destination, Destination.id == ReleaseDestination.destination_id)
        .outerjoin(RunbookStep, RunbookStep.release_destination_id == ReleaseDestination.id)
        .where(ReleaseDestination.release_id.in_(release_ids))
        .group_by(ReleaseDestination.id, Destination.id)
        .order_by(
            ReleaseDestination.release_id, func.lower(Destination.name), ReleaseDestination.id
        )
    ).all()
    for release_id, rd_id, code, planned_on, *values in rows:
        progress = _progress(rd_id, *values)
        result[release_id].append(
            DestinationSummary(
                code=code,
                status=progress.status,
                done_count=progress.done_count,
                total_count=progress.total_count,
                planned_on=planned_on,
            )
        )
    return result
