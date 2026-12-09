"""step notes stamp: who last changed a runbook step's notes, and when

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-09

Existing notes have no recorded author, so they keep a null stamp until next edited.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("runbook_step", sa.Column("notes_updated_at", sa.DateTime(timezone=True)))
    op.add_column("runbook_step", sa.Column("notes_updated_by", sa.Uuid()))
    op.create_foreign_key(
        "fk_runbook_step_notes_updated_by_user",
        "runbook_step",
        "user",
        ["notes_updated_by"],
        ["id"],
        ondelete="RESTRICT",
    )


def downgrade() -> None:
    op.drop_constraint("fk_runbook_step_notes_updated_by_user", "runbook_step", type_="foreignkey")
    op.drop_column("runbook_step", "notes_updated_by")
    op.drop_column("runbook_step", "notes_updated_at")
