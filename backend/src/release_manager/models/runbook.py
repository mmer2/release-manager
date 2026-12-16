import uuid
from datetime import date, datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from release_manager.domain.runbooks import RunbookPhase, StepSource
from release_manager.domain.step_status import StepStatus
from release_manager.models.base import Base

_PHASE_VALUES = ", ".join(f"'{p.value}'" for p in RunbookPhase)
_SOURCE_VALUES = ", ".join(f"'{s.value}'" for s in StepSource)
_STATUS_VALUES = ", ".join(f"'{s.value}'" for s in StepStatus)


class ReleaseDestination(Base):
    __tablename__ = "release_destination"
    __table_args__ = (
        # A destination appears at most once per release.
        sa.UniqueConstraint(
            "release_id", "destination_id", name="uq_release_destination_release_destination"
        ),
        # The unique constraint leads with release_id; the RESTRICT check on a destination
        # delete, and joins from the catalogue side, look rows up by destination_id.
        sa.Index("ix_release_destination_destination_id", "destination_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    release_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("release.id", ondelete="CASCADE"))
    destination_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("destination.id", ondelete="RESTRICT")
    )
    planned_on: Mapped[date | None] = mapped_column(sa.Date)
    added_by: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("user.id", ondelete="RESTRICT"))
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )


class ReleaseComponentDestination(Base):
    """Scope of a component entry that doesn't go to every destination."""

    __tablename__ = "release_component_destination"
    __table_args__ = (
        # The primary key leads with the entry; a release destination's delete cascades by this.
        sa.Index(
            "ix_release_component_destination_release_destination_id", "release_destination_id"
        ),
    )

    release_component_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("release_component.id", ondelete="CASCADE"), primary_key=True
    )
    release_destination_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("release_destination.id", ondelete="CASCADE"), primary_key=True
    )


class RunbookStep(Base):
    __tablename__ = "runbook_step"
    __table_args__ = (
        sa.CheckConstraint(f"phase IN ({_PHASE_VALUES})", name="ck_runbook_step_phase"),
        sa.CheckConstraint(f"source IN ({_SOURCE_VALUES})", name="ck_runbook_step_source"),
        sa.CheckConstraint(f"status IN ({_STATUS_VALUES})", name="ck_runbook_step_status"),
        sa.CheckConstraint(
            "(status IN ('skipped', 'failed')) = (status_reason IS NOT NULL)",
            name="ck_runbook_step_reason",
        ),
        sa.CheckConstraint(
            "(status IN ('done', 'skipped')) = (completed_at IS NOT NULL)",
            name="ck_runbook_step_completed",
        ),
        # Grouped progress counts per destination.
        sa.Index("ix_runbook_step_rd_status", "release_destination_id", "status"),
        # Not unique: renumbering passes through duplicates. The service keeps positions
        # gap-free (1..n) within each destination and phase.
        sa.Index(
            "ix_runbook_step_rd_phase_position",
            "release_destination_id",
            "phase",
            "position",
        ),
        # Scope changes and entry deletes find a component's Deploy steps by it.
        sa.Index("ix_runbook_step_release_component_id", "release_component_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    release_destination_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("release_destination.id", ondelete="CASCADE")
    )
    phase: Mapped[str] = mapped_column(sa.String(32))
    position: Mapped[int] = mapped_column(sa.Integer)
    title: Mapped[str] = mapped_column(sa.String(200))
    instructions_md: Mapped[str] = mapped_column(sa.Text, default="", server_default="")
    notes_md: Mapped[str] = mapped_column(sa.Text, default="", server_default="")
    # This destination's pipeline run, for Deploy steps of Azure DevOps components; "" when unset.
    pipeline_url: Mapped[str] = mapped_column(sa.Text, default="", server_default="")
    source: Mapped[str] = mapped_column(sa.String(16))
    release_component_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("release_component.id", ondelete="CASCADE")
    )
    added_by: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("user.id", ondelete="RESTRICT"))
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )
    row_version: Mapped[int] = mapped_column(default=1, server_default="1")
    status: Mapped[str] = mapped_column(
        sa.String(16),
        default=StepStatus.NOT_STARTED.value,
        server_default=StepStatus.NOT_STARTED.value,
    )
    # Reason for the current skipped/failed state; null otherwise.
    status_reason: Mapped[str | None] = mapped_column(sa.String(500))
    started_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    started_by: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("user.id", ondelete="RESTRICT")
    )
    completed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    completed_by: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("user.id", ondelete="RESTRICT")
    )
    # Failure history is overwritten on each failure and never cleared.
    last_failed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    last_failed_by: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("user.id", ondelete="RESTRICT")
    )
    last_failure_reason: Mapped[str | None] = mapped_column(sa.String(500))
    # Who last changed the notes, and when; null while the step has no notes.
    notes_updated_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    notes_updated_by: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("user.id", ondelete="RESTRICT")
    )
