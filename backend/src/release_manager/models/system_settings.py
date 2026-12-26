import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Mapped, mapped_column

from release_manager.models.base import Base


class SystemSettings(Base):
    """The one row of settings saved on the System Settings page (id 1).

    A null value means "not set on the page": the environment's value applies instead.
    """

    __tablename__ = "system_settings"
    __table_args__ = (
        sa.CheckConstraint("id = 1", name="ck_system_settings_single_row"),
        sa.CheckConstraint(
            "email_provider IN ('off', 'resend', 'ses')",
            name="ck_system_settings_email_provider",
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True, autoincrement=False)
    app_url: Mapped[str | None] = mapped_column(sa.String(500))
    email_provider: Mapped[str | None] = mapped_column(sa.String(16))
    email_from: Mapped[str | None] = mapped_column(sa.String(320))
    # Fernet ciphertexts; never returned, logged or audited.
    resend_api_key_ciphertext: Mapped[str | None] = mapped_column(sa.Text)
    ses_access_key_id: Mapped[str | None] = mapped_column(sa.String(128))
    ses_secret_access_key_ciphertext: Mapped[str | None] = mapped_column(sa.Text)
    ses_region: Mapped[str | None] = mapped_column(sa.String(32))
    # Who every release email goes to, as well as the release's owner. Empty sends none.
    release_emails: Mapped[list[str]] = mapped_column(
        postgresql.ARRAY(sa.String(254)), default=list, server_default="{}"
    )
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("user.id", ondelete="RESTRICT")
    )
    updated_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    row_version: Mapped[int] = mapped_column(default=1, server_default="1")
