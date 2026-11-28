import uuid
from datetime import datetime
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from release_manager.models.base import Base


class AuditEvent(Base):
    """Append-only: a database trigger rejects UPDATE and DELETE (see migration 0001)."""

    __tablename__ = "audit_event"
    __table_args__ = (
        sa.Index("ix_audit_event_release_id_occurred_at", "release_id", "occurred_at"),
        sa.Index("ix_audit_event_actor_user_id_occurred_at", "actor_user_id", "occurred_at"),
        sa.Index("ix_audit_event_occurred_at", "occurred_at"),
    )

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    occurred_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now()
    )
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("user.id"))
    action: Mapped[str] = mapped_column(sa.String(64))
    entity_type: Mapped[str] = mapped_column(sa.String(32))
    entity_id: Mapped[str | None] = mapped_column(sa.String(64))
    # No FK yet: the release table arrives in Plan 2.
    release_id: Mapped[uuid.UUID | None] = mapped_column(sa.Uuid)
    changes: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    ip: Mapped[str | None] = mapped_column(sa.String(45))
    request_id: Mapped[str | None] = mapped_column(sa.String(64))
