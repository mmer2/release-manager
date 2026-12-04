"""runbooks: release_destination, runbook_step, component destination scope

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-03
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "release_destination",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("release_id", sa.Uuid(), nullable=False),
        sa.Column("destination_id", sa.Uuid(), nullable=False),
        sa.Column("planned_on", sa.Date(), nullable=True),
        sa.Column("added_by", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["release_id"],
            ["release.id"],
            name=op.f("fk_release_destination_release_id_release"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["destination_id"],
            ["destination.id"],
            name=op.f("fk_release_destination_destination_id_destination"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["added_by"],
            ["user.id"],
            name=op.f("fk_release_destination_added_by_user"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_release_destination")),
        sa.UniqueConstraint(
            "release_id", "destination_id", name="uq_release_destination_release_destination"
        ),
    )
    op.create_index(
        "ix_release_destination_destination_id", "release_destination", ["destination_id"]
    )

    op.add_column(
        "release_component",
        sa.Column("all_destinations", sa.Boolean(), server_default=sa.true(), nullable=False),
    )

    op.create_table(
        "release_component_destination",
        sa.Column("release_component_id", sa.Uuid(), nullable=False),
        sa.Column("release_destination_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["release_component_id"],
            ["release_component.id"],
            name=op.f("fk_release_component_destination_release_component_id_release_component"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["release_destination_id"],
            ["release_destination.id"],
            name=op.f(
                "fk_release_component_destination_release_destination_id_release_destination"
            ),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "release_component_id",
            "release_destination_id",
            name=op.f("pk_release_component_destination"),
        ),
    )
    op.create_index(
        "ix_release_component_destination_release_destination_id",
        "release_component_destination",
        ["release_destination_id"],
    )

    op.create_table(
        "runbook_step",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("release_destination_id", sa.Uuid(), nullable=False),
        sa.Column("phase", sa.String(length=32), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("instructions_md", sa.Text(), server_default="", nullable=False),
        sa.Column("notes_md", sa.Text(), server_default="", nullable=False),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("release_component_id", sa.Uuid(), nullable=True),
        sa.Column("added_by", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.CheckConstraint(
            "phase IN ('pre_deployment', 'deployment', 'post_deployment')",
            name="ck_runbook_step_phase",
        ),
        sa.CheckConstraint(
            "source IN ('template', 'component', 'ad_hoc')", name="ck_runbook_step_source"
        ),
        sa.ForeignKeyConstraint(
            ["release_destination_id"],
            ["release_destination.id"],
            name=op.f("fk_runbook_step_release_destination_id_release_destination"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["release_component_id"],
            ["release_component.id"],
            name=op.f("fk_runbook_step_release_component_id_release_component"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["added_by"],
            ["user.id"],
            name=op.f("fk_runbook_step_added_by_user"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_runbook_step")),
    )
    op.create_index(
        "ix_runbook_step_rd_phase_position",
        "runbook_step",
        ["release_destination_id", "phase", "position"],
    )
    op.create_index(
        "ix_runbook_step_release_component_id", "runbook_step", ["release_component_id"]
    )


def downgrade() -> None:
    op.drop_table("runbook_step")
    op.drop_table("release_component_destination")
    op.drop_column("release_component", "all_destinations")
    op.drop_table("release_destination")
