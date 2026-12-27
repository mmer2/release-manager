from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel

from release_manager.api.schemas.audit import HistoryActor


class ReleaseAction(StrEnum):
    """The audit actions that are news on Home."""

    CREATED = "release.created"
    MARKED_READY = "release.marked_ready"
    RETURNED_TO_PLANNING = "release.returned_to_planning"
    STARTED = "release.started"
    COMPLETED = "release.completed"
    REOPENED = "release.reopened"
    CANCELLED = "release.cancelled"


class ReleaseActivityOut(BaseModel):
    id: int
    occurred_at: datetime
    actor: HistoryActor | None
    action: ReleaseAction
    version: str
