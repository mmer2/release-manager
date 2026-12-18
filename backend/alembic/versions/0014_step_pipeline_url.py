"""runbook step pipeline URL: a Deploy step's link to its Azure DevOps run

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "runbook_step",
        sa.Column("pipeline_url", sa.Text(), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("runbook_step", "pipeline_url")
