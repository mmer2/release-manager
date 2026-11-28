import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel


class AuditActor(BaseModel):
    id: uuid.UUID
    username: str
    display_name: str


class AuditEventOut(BaseModel):
    id: int
    occurred_at: datetime
    actor: AuditActor | None
    # The user the event was done to, when the event concerns a user.
    subject: AuditActor | None
    action: str
    entity_type: str
    entity_id: str | None
    release_id: uuid.UUID | None
    changes: dict[str, Any] | None


class AuditPage(BaseModel):
    items: list[AuditEventOut]
    next_cursor: str | None
