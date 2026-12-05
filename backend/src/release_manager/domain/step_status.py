"""Rules for runbook step status, stamping and derived destination status."""

import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum

from release_manager.domain.releases import REASON_MESSAGE

__all__ = [
    "ALLOWED",
    "COMPLETE_TRANSITION_MESSAGE",
    "DESTINATION_STARTED_MESSAGE",
    "NOT_READY_MESSAGE",
    "REASON_MESSAGE",
    "REASON_NOT_ALLOWED_MESSAGE",
    "STALE_STATUS_MESSAGE",
    "STEP_STARTED_MESSAGE",
    "DestinationProgress",
    "DestinationStatus",
    "Stamp",
    "StepStatus",
    "can_move",
    "deploy_step_started_message",
    "destination_status",
    "every_destination_completed",
    "has_started",
    "needs_reason",
    "stamping",
    "status_words",
    "transition_message",
    "undo_target",
]

REASON_NOT_ALLOWED_MESSAGE = "Only a skip or a failure takes a reason."
STALE_STATUS_MESSAGE = "This step just changed. Showing the latest."
STEP_STARTED_MESSAGE = "This step has started, so it can't be removed."
DESTINATION_STARTED_MESSAGE = "This destination's runbook has started, so it can't be removed."
NOT_READY_MESSAGE = "Every destination must be done first."
COMPLETE_TRANSITION_MESSAGE = "Only a release in progress can be marked complete."


class StepStatus(StrEnum):
    NOT_STARTED = "not_started"
    IN_PROGRESS = "in_progress"
    DONE = "done"
    SKIPPED = "skipped"
    FAILED = "failed"


class DestinationStatus(StrEnum):
    NOT_STARTED = "not_started"
    IN_PROGRESS = "in_progress"
    FAILED_ATTENTION = "failed_attention"
    COMPLETED = "completed"


ALLOWED: Mapping[StepStatus, frozenset[StepStatus]] = {
    StepStatus.NOT_STARTED: frozenset(
        {StepStatus.IN_PROGRESS, StepStatus.DONE, StepStatus.SKIPPED, StepStatus.FAILED}
    ),
    StepStatus.IN_PROGRESS: frozenset(
        {StepStatus.DONE, StepStatus.SKIPPED, StepStatus.FAILED, StepStatus.NOT_STARTED}
    ),
    StepStatus.FAILED: frozenset({StepStatus.IN_PROGRESS, StepStatus.DONE, StepStatus.SKIPPED}),
    StepStatus.DONE: frozenset({StepStatus.FAILED, StepStatus.IN_PROGRESS, StepStatus.NOT_STARTED}),
    StepStatus.SKIPPED: frozenset(
        {StepStatus.FAILED, StepStatus.IN_PROGRESS, StepStatus.NOT_STARTED}
    ),
}

_REASON_STATUSES = frozenset({StepStatus.SKIPPED, StepStatus.FAILED})


def can_move(frm: StepStatus, to: StepStatus) -> bool:
    return to in ALLOWED[frm]


def status_words(s: StepStatus) -> str:
    return s.value.replace("_", " ")


def transition_message(frm: StepStatus, to: StepStatus) -> str:
    return f"This step can't go from {status_words(frm)} to {status_words(to)}."


def deploy_step_started_message(component: str, destination: str) -> str:
    return f"Deploy {component} has started in {destination}, so it can't be removed."


def needs_reason(to: StepStatus) -> bool:
    return to in _REASON_STATUSES


@dataclass(frozen=True)
class Stamp:
    set_started: bool
    clear_started: bool
    set_completed: bool
    clear_completed: bool
    set_failed: bool


def stamping(to: StepStatus, *, has_started_at: bool) -> Stamp:
    """What a move to `to` does to the step's who/when fields."""
    # Started is stamped on first contact only, so a later retry keeps the original start.
    first_start = not has_started_at
    match to:
        case StepStatus.IN_PROGRESS:
            return Stamp(first_start, False, False, True, False)
        case StepStatus.DONE | StepStatus.SKIPPED:
            return Stamp(first_start, False, True, False, False)
        case StepStatus.FAILED:
            return Stamp(first_start, False, False, True, True)
        case StepStatus.NOT_STARTED:
            return Stamp(False, True, False, True, False)


def has_started(status: StepStatus, last_failed_at: datetime | None) -> bool:
    """Failure history counts, so undoing a failed step doesn't hide that it ran."""
    return status != StepStatus.NOT_STARTED or last_failed_at is not None


def destination_status(
    counts: Mapping[StepStatus, int], total: int, any_started: bool
) -> DestinationStatus:
    if counts.get(StepStatus.FAILED, 0) > 0:
        return DestinationStatus.FAILED_ATTENTION
    finished = counts.get(StepStatus.DONE, 0) + counts.get(StepStatus.SKIPPED, 0)
    if total > 0 and finished == total:
        return DestinationStatus.COMPLETED
    if any_started:
        return DestinationStatus.IN_PROGRESS
    return DestinationStatus.NOT_STARTED


@dataclass(frozen=True)
class DestinationProgress:
    # The release destination's id.
    id: uuid.UUID
    status: DestinationStatus
    # Done plus skipped steps.
    done_count: int
    total_count: int
    started_at: datetime | None
    # Only when status is completed.
    completed_at: datetime | None


def every_destination_completed(statuses: Iterable[DestinationStatus]) -> bool:
    """Mark complete's readiness: at least one destination, and all of them completed."""
    seen = list(statuses)
    return bool(seen) and all(s == DestinationStatus.COMPLETED for s in seen)


def undo_target(
    status: StepStatus, started_at: datetime | None, completed_at: datetime | None
) -> StepStatus:
    """Where the UI's single Undo sends a step."""
    if status in (StepStatus.DONE, StepStatus.SKIPPED):
        # A step that was started before it finished goes back to in progress;
        # one finished in a single tick (started == completed) goes back to the start.
        if started_at is not None and completed_at is not None and started_at < completed_at:
            return StepStatus.IN_PROGRESS
        return StepStatus.NOT_STARTED
    if status in (StepStatus.IN_PROGRESS, StepStatus.FAILED):
        return StepStatus.NOT_STARTED
    raise ValueError("A step that hasn't started has nothing to undo.")
