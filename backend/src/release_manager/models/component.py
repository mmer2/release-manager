import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from release_manager.domain.catalogue import (
    DEPLOYMENT_ORDER_MAX,
    DEPLOYMENT_ORDER_MIN,
    DeploymentMethod,
)
from release_manager.models.base import Base


class Component(Base):
    __tablename__ = "component"
    __table_args__ = (
        # Archived rows keep their name reserved, so this index covers every row.
        sa.Index("uq_component_name_lower", sa.text("lower(name)"), unique=True),
        # NULL is allowed: components that predate the field stay unset.
        sa.CheckConstraint(
            "deployment_method IN ('" + "', '".join(m.value for m in DeploymentMethod) + "')",
            name="ck_component_deployment_method",
        ),
        sa.CheckConstraint(
            f"deployment_order BETWEEN {DEPLOYMENT_ORDER_MIN} AND {DEPLOYMENT_ORDER_MAX}",
            name="ck_component_deployment_order",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(sa.String(100))
    description: Mapped[str] = mapped_column(sa.Text, default="", server_default="")
    deployment_method: Mapped[str | None] = mapped_column(sa.String(32), default=None)
    # "" means no team, matching how description is stored.
    team: Mapped[str] = mapped_column(sa.String(60), default="", server_default="")
    # "owner/repo" as stored by the API; "" means none, so releases skip PR detection for it.
    github_repo: Mapped[str] = mapped_column(sa.String(201), default="", server_default="")
    # Lower deploys first; NULL means no set order. Not unique: components may share a number.
    # Releases copy these when they are created, so a change reaches new releases only.
    deployment_order: Mapped[int | None] = mapped_column(default=None)
    is_active: Mapped[bool] = mapped_column(default=True, server_default=sa.true())
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now()
    )
    row_version: Mapped[int] = mapped_column(default=1, server_default="1")
