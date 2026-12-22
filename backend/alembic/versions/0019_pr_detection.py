"""automated PR detection: component repo, release branch, PR source, scan and dismissal tables

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "component",
        sa.Column("github_repo", sa.String(length=201), server_default="", nullable=False),
    )

    # Nullable first so live rows can be filled (a release's branch starts as its version),
    # then NOT NULL.
    op.add_column("release", sa.Column("branch", sa.String(length=255), nullable=True))
    op.execute("UPDATE release SET branch = version")
    op.alter_column("release", "branch", nullable=False)
    # Migrations run before the new instance takes over, so the previous app version (which
    # doesn't know `branch`) keeps inserting releases against the NOT NULL column during the
    # deploy overlap, and for good if the deploy is rolled back. A BEFORE INSERT trigger runs
    # ahead of the NOT NULL check and fills the default. Kept permanently as it is harmless.
    op.execute(
        """
        CREATE FUNCTION release_default_branch() RETURNS trigger AS $$
        BEGIN
            IF NEW.branch IS NULL THEN
                NEW.branch := NEW.version;
            END IF;
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql
        """
    )
    op.execute(
        "CREATE TRIGGER release_default_branch BEFORE INSERT ON release "
        "FOR EACH ROW EXECUTE FUNCTION release_default_branch()"
    )

    op.add_column(
        "release_pull_request",
        sa.Column("source", sa.String(length=16), server_default="manual", nullable=False),
    )
    op.create_check_constraint(
        "ck_release_pull_request_source",
        "release_pull_request",
        "source IN ('manual', 'detected')",
    )
    # Detected PRs have no human adder.
    op.alter_column("release_pull_request", "added_by", nullable=True)
    op.create_check_constraint(
        "ck_release_pull_request_manual_has_adder",
        "release_pull_request",
        "source <> 'manual' OR added_by IS NOT NULL",
    )

    op.create_table(
        "release_repo_scan",
        sa.Column("release_id", sa.Uuid(), nullable=False),
        sa.Column("repo_key", sa.String(length=201), nullable=False),
        sa.Column("owner", sa.String(length=100), nullable=False),
        sa.Column("repo", sa.String(length=100), nullable=False),
        sa.Column("scanned_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("result", sa.String(length=16), nullable=True),
        sa.Column("branch", sa.String(length=255), nullable=True),
        sa.Column("limit_reached", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.CheckConstraint("result IN ('ok', 'unknown')", name="ck_release_repo_scan_result"),
        sa.ForeignKeyConstraint(
            ["release_id"],
            ["release.id"],
            name=op.f("fk_release_repo_scan_release_id_release"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("release_id", "repo_key", name=op.f("pk_release_repo_scan")),
    )
    op.create_table(
        "release_pull_request_dismissal",
        sa.Column("release_id", sa.Uuid(), nullable=False),
        sa.Column("ref_key", sa.String(length=220), nullable=False),
        sa.Column("dismissed_by", sa.Uuid(), nullable=False),
        sa.Column(
            "dismissed_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["release_id"],
            ["release.id"],
            name=op.f("fk_release_pull_request_dismissal_release_id_release"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["dismissed_by"],
            ["user.id"],
            name=op.f("fk_release_pull_request_dismissal_dismissed_by_user"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint(
            "release_id", "ref_key", name=op.f("pk_release_pull_request_dismissal")
        ),
    )

    op.add_column(
        "github_settings",
        sa.Column("pr_detection_enabled", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column(
        "github_settings",
        sa.Column(
            "always_check_repos",
            postgresql.ARRAY(sa.String(length=201)),
            server_default="{}",
            nullable=False,
        ),
    )


def downgrade() -> None:
    # Detected PRs have no adder, so they can't go back under a NOT NULL added_by. Refuse
    # rather than delete rows the user can see.
    detected = (
        op.get_bind()
        .execute(sa.text("SELECT count(*) FROM release_pull_request WHERE source = 'detected'"))
        .scalar_one()
    )
    if detected:
        raise RuntimeError(
            f"Cannot downgrade 0019: {detected} detected pull request(s) exist. Remove them first."
        )
    op.drop_column("github_settings", "always_check_repos")
    op.drop_column("github_settings", "pr_detection_enabled")
    op.drop_table("release_pull_request_dismissal")
    op.drop_table("release_repo_scan")
    op.drop_constraint(
        "ck_release_pull_request_manual_has_adder", "release_pull_request", type_="check"
    )
    op.alter_column("release_pull_request", "added_by", nullable=False)
    op.drop_constraint("ck_release_pull_request_source", "release_pull_request", type_="check")
    op.drop_column("release_pull_request", "source")
    op.execute("DROP TRIGGER release_default_branch ON release")
    op.execute("DROP FUNCTION release_default_branch()")
    op.drop_column("release", "branch")
    op.drop_column("component", "github_repo")
