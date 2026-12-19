"""github merge check: the GitHub settings row and each PR's merge status

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-18
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "github_settings",
        sa.Column("id", sa.Integer(), nullable=False),
        # Fernet ciphertext of the token; the key derives from SECRET_KEY.
        sa.Column("token_ciphertext", sa.Text(), nullable=True),
        sa.Column("token_login", sa.String(length=100), nullable=True),
        sa.Column("token_set_by", sa.Uuid(), nullable=True),
        sa.Column("token_set_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("token_failed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("recheck_minutes", sa.Integer(), server_default="2", nullable=False),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.CheckConstraint("id = 1", name="ck_github_settings_single_row"),
        sa.CheckConstraint(
            "recheck_minutes BETWEEN 1 AND 60", name="ck_github_settings_recheck_minutes"
        ),
        sa.ForeignKeyConstraint(
            ["token_set_by"],
            ["user.id"],
            name=op.f("fk_github_settings_token_set_by_user"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_github_settings")),
    )
    op.execute("INSERT INTO github_settings (id) VALUES (1)")
    op.add_column("release_pull_request", sa.Column("status", sa.String(length=16), nullable=True))
    op.add_column(
        "release_pull_request",
        sa.Column("status_checked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "release_pull_request", sa.Column("merged_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_check_constraint(
        "ck_release_pull_request_status",
        "release_pull_request",
        "status IN ('open', 'merged', 'closed', 'unknown')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_release_pull_request_status", "release_pull_request", type_="check")
    op.drop_column("release_pull_request", "merged_at")
    op.drop_column("release_pull_request", "status_checked_at")
    op.drop_column("release_pull_request", "status")
    op.drop_table("github_settings")
