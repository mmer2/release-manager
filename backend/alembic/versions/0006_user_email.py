"""user email: nullable, lower-case, unique

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Nullable: existing users have no email until an admin adds one (no backfill).
    op.add_column("user", sa.Column("email", sa.String(length=254), nullable=True))
    op.create_unique_constraint("uq_user_email", "user", ["email"])
    op.create_check_constraint("ck_user_email_lower", "user", "email = lower(email)")


def downgrade() -> None:
    op.drop_constraint("ck_user_email_lower", "user", type_="check")
    op.drop_constraint("uq_user_email", "user", type_="unique")
    op.drop_column("user", "email")
