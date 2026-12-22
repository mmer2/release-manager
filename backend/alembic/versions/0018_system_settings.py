"""system settings: the app URL and email provider, set on the System Settings page

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Additive: every value starts null, so email is off until an Administrator saves the
    # settings on the page (the APP_URL, EMAIL_FROM and RESEND_API_KEY env vars are retired).
    op.create_table(
        "system_settings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("app_url", sa.String(length=500), nullable=True),
        sa.Column("email_provider", sa.String(length=16), nullable=True),
        sa.Column("email_from", sa.String(length=320), nullable=True),
        # Fernet ciphertexts; the keys derive from SECRET_KEY.
        sa.Column("resend_api_key_ciphertext", sa.Text(), nullable=True),
        sa.Column("ses_access_key_id", sa.String(length=128), nullable=True),
        sa.Column("ses_secret_access_key_ciphertext", sa.Text(), nullable=True),
        sa.Column("ses_region", sa.String(length=32), nullable=True),
        sa.Column("updated_by", sa.Uuid(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.CheckConstraint("id = 1", name="ck_system_settings_single_row"),
        sa.CheckConstraint(
            "email_provider IN ('off', 'resend', 'ses')",
            name="ck_system_settings_email_provider",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["user.id"],
            name=op.f("fk_system_settings_updated_by_user"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_system_settings")),
    )
    op.execute("INSERT INTO system_settings (id) VALUES (1)")


def downgrade() -> None:
    op.drop_table("system_settings")
