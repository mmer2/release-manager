"""drop release.git_branch: the contract step after 0015 stopped the app using it

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Safe only because the deployed app (0016's) no longer maps the column.
    op.drop_column("release", "git_branch")


def downgrade() -> None:
    # The values are gone; the column comes back empty, as it was before anyone set one.
    op.add_column(
        "release",
        sa.Column("git_branch", sa.String(length=200), server_default="", nullable=False),
    )
