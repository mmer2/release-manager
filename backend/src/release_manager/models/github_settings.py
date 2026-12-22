import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Mapped, mapped_column

from release_manager.models.base import Base


class GitHubSettings(Base):
    """The one row of GitHub settings (id 1), inserted by the migration that made the table."""

    __tablename__ = "github_settings"
    __table_args__ = (
        sa.CheckConstraint("id = 1", name="ck_github_settings_single_row"),
        sa.CheckConstraint(
            "recheck_minutes BETWEEN 1 AND 60", name="ck_github_settings_recheck_minutes"
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True, autoincrement=False)
    # Fernet ciphertext; never returned, logged or audited. Null when no token is set.
    token_ciphertext: Mapped[str | None] = mapped_column(sa.Text)
    # Who GitHub says the token reads as, from GET /user when it was saved or last tested.
    token_login: Mapped[str | None] = mapped_column(sa.String(100))
    token_set_by: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("user.id", ondelete="RESTRICT")
    )
    token_set_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    # Set when GitHub refuses the token during a check; checks stop until it is replaced or
    # passes a Test.
    token_failed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    recheck_minutes: Mapped[int] = mapped_column(default=2, server_default="2")
    pr_detection_enabled: Mapped[bool] = mapped_column(default=False, server_default=sa.false())
    # Repositories every release looks in, as well as its components'. "owner/repo" as typed.
    always_check_repos: Mapped[list[str]] = mapped_column(
        postgresql.ARRAY(sa.String(201)), default=list, server_default="{}"
    )
    row_version: Mapped[int] = mapped_column(default=1, server_default="1")
