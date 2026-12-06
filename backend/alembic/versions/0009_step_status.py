"""step status: runbook_step execution columns, release completion columns

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "runbook_step",
        sa.Column("status", sa.String(length=16), server_default="not_started", nullable=False),
    )
    op.add_column("runbook_step", sa.Column("status_reason", sa.String(length=500)))
    op.add_column("runbook_step", sa.Column("started_at", sa.DateTime(timezone=True)))
    op.add_column("runbook_step", sa.Column("started_by", sa.Uuid()))
    op.add_column("runbook_step", sa.Column("completed_at", sa.DateTime(timezone=True)))
    op.add_column("runbook_step", sa.Column("completed_by", sa.Uuid()))
    op.add_column("runbook_step", sa.Column("last_failed_at", sa.DateTime(timezone=True)))
    op.add_column("runbook_step", sa.Column("last_failed_by", sa.Uuid()))
    op.add_column("runbook_step", sa.Column("last_failure_reason", sa.String(length=500)))
    for column in ("started_by", "completed_by", "last_failed_by"):
        op.create_foreign_key(
            f"fk_runbook_step_{column}_user",
            "runbook_step",
            "user",
            [column],
            ["id"],
            ondelete="RESTRICT",
        )
    op.create_check_constraint(
        "ck_runbook_step_status",
        "runbook_step",
        "status IN ('not_started', 'in_progress', 'done', 'skipped', 'failed')",
    )
    op.create_check_constraint(
        "ck_runbook_step_reason",
        "runbook_step",
        "(status IN ('skipped', 'failed')) = (status_reason IS NOT NULL)",
    )
    op.create_check_constraint(
        "ck_runbook_step_completed",
        "runbook_step",
        "(status IN ('done', 'skipped')) = (completed_at IS NOT NULL)",
    )
    op.create_index(
        "ix_runbook_step_rd_status", "runbook_step", ["release_destination_id", "status"]
    )

    op.add_column("release", sa.Column("completed_at", sa.DateTime(timezone=True)))
    op.add_column("release", sa.Column("completed_by", sa.Uuid()))
    op.create_foreign_key(
        "fk_release_completed_by_user",
        "release",
        "user",
        ["completed_by"],
        ["id"],
        ondelete="RESTRICT",
    )


def downgrade() -> None:
    op.drop_constraint("fk_release_completed_by_user", "release", type_="foreignkey")
    op.drop_column("release", "completed_by")
    op.drop_column("release", "completed_at")

    op.drop_index("ix_runbook_step_rd_status", table_name="runbook_step")
    op.drop_constraint("ck_runbook_step_completed", "runbook_step", type_="check")
    op.drop_constraint("ck_runbook_step_reason", "runbook_step", type_="check")
    op.drop_constraint("ck_runbook_step_status", "runbook_step", type_="check")
    for column in ("last_failed_by", "completed_by", "started_by"):
        op.drop_constraint(f"fk_runbook_step_{column}_user", "runbook_step", type_="foreignkey")
    for column in (
        "last_failure_reason",
        "last_failed_by",
        "last_failed_at",
        "completed_by",
        "completed_at",
        "started_by",
        "started_at",
        "status_reason",
        "status",
    ):
        op.drop_column("runbook_step", column)
