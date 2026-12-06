"""release owner: release.owner_id, backfilled from created_by

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("release", sa.Column("owner_id", sa.Uuid(), nullable=True))
    # Every existing release starts owned by its creator, whatever their role is today.
    op.execute("UPDATE release SET owner_id = created_by")
    op.alter_column("release", "owner_id", nullable=False)
    op.create_foreign_key(
        "fk_release_owner_id_user",
        "release",
        "user",
        ["owner_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index("ix_release_owner_id", "release", ["owner_id"])


def downgrade() -> None:
    op.drop_index("ix_release_owner_id", table_name="release")
    op.drop_constraint("fk_release_owner_id_user", "release", type_="foreignkey")
    op.drop_column("release", "owner_id")
