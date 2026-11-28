"""component deployment method

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Nullable: existing components stay unset until an administrator chooses a method.
    op.add_column("component", sa.Column("deployment_method", sa.String(length=32), nullable=True))
    op.create_check_constraint(
        "ck_component_deployment_method",
        "component",
        "deployment_method IN ('azure_devops_pipeline', 'bamboo')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_component_deployment_method", "component", type_="check")
    op.drop_column("component", "deployment_method")
