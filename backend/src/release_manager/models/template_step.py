import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from release_manager.models.base import Base


class TemplateStep(Base):
    __tablename__ = "template_step"
    __table_args__ = (
        sa.CheckConstraint(
            "phase IN ('pre_deployment', 'post_deployment')", name="ck_template_step_phase"
        ),
        # Not unique: renumbering passes through duplicates. The service keeps positions
        # gap-free (1..n) within each phase.
        sa.Index("ix_template_step_phase_position", "phase", "position"),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    phase: Mapped[str] = mapped_column(sa.String(32))
    position: Mapped[int] = mapped_column(sa.Integer)
    title: Mapped[str] = mapped_column(sa.String(200))
    instructions_md: Mapped[str] = mapped_column(sa.Text, default="", server_default="")
    notes_md: Mapped[str] = mapped_column(sa.Text, default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now()
    )
    row_version: Mapped[int] = mapped_column(default=1, server_default="1")
