"""component deployment order, and the copy each release keeps

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("component", sa.Column("deployment_order", sa.Integer(), nullable=True))
    op.create_check_constraint(
        "ck_component_deployment_order", "component", "deployment_order BETWEEN 1 AND 999"
    )
    # Existing releases get an empty copy, so their runbooks keep behaving as they did. The
    # default also keeps the previous app version working mid-deploy.
    op.add_column(
        "release",
        sa.Column("deployment_order", postgresql.JSONB(), server_default="{}", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("release", "deployment_order")
    op.drop_constraint("ck_component_deployment_order", "component", type_="check")
    op.drop_column("component", "deployment_order")
