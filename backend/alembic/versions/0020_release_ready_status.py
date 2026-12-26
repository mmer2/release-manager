"""release ready status: a gate between planning and in progress

The previous app version can't read `ready`. Once a release has been marked ready, rolling the
app back needs this downgrade first; it moves those releases to planning.

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-26
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _replace_check(condition: str) -> None:
    op.drop_constraint("ck_release_status", "release", type_="check")
    op.create_check_constraint("ck_release_status", "release", condition)


def upgrade() -> None:
    _replace_check("status IN ('planning', 'ready', 'in_progress', 'completed', 'cancelled')")


def downgrade() -> None:
    op.execute("UPDATE release SET status = 'planning' WHERE status = 'ready'")
    _replace_check("status IN ('planning', 'in_progress', 'completed', 'cancelled')")
