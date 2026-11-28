import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from release_manager.models.base import Base


class Destination(Base):
    __tablename__ = "destination"
    __table_args__ = (
        sa.Index("uq_destination_name_lower", sa.text("lower(name)"), unique=True),
        sa.Index("uq_destination_code", "code", unique=True),
        # Uniqueness of code is only case-insensitive if every writer upper-cases it.
        sa.CheckConstraint("code = upper(code)", name="ck_destination_code_upper"),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(sa.String(100))
    code: Mapped[str] = mapped_column(sa.String(16))
    # Unused since destination ordering was removed (lists are alphabetical). Kept to avoid a
    # migration; drop it in a later cleanup if nothing needs an order.
    sort_order: Mapped[int] = mapped_column(sa.Integer)
    is_active: Mapped[bool] = mapped_column(default=True, server_default=sa.true())
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now()
    )
    row_version: Mapped[int] = mapped_column(default=1, server_default="1")
