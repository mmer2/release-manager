"""release emails: the addresses every release email goes to

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # The default fills the live row, and keeps the previous app version working mid-deploy.
    op.add_column(
        "system_settings",
        sa.Column(
            "release_emails",
            postgresql.ARRAY(sa.String(length=254)),
            server_default="{}",
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("system_settings", "release_emails")
