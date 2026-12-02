import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from release_manager.domain.roles import Role
from release_manager.models.base import Base

_ROLE_VALUES = ", ".join(f"'{r.value}'" for r in Role)


class User(Base):
    __tablename__ = "user"
    __table_args__ = (
        sa.CheckConstraint(f"role IN ({_ROLE_VALUES})", name="ck_user_role"),
        # Case-insensitive uniqueness relies on writers lower-casing; the database enforces it.
        sa.CheckConstraint("username = lower(username)", name="ck_user_username_lower"),
        sa.CheckConstraint("email = lower(email)", name="ck_user_email_lower"),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    # Stored lower-case by the service layer; uniqueness is therefore case-insensitive.
    username: Mapped[str] = mapped_column(sa.String(64), unique=True)
    display_name: Mapped[str] = mapped_column(sa.String(100))
    # Contact only (sign-in stays by username). Null for users created before emails existed.
    email: Mapped[str | None] = mapped_column(sa.String(254), unique=True)
    role: Mapped[Role] = mapped_column(
        sa.Enum(
            Role,
            native_enum=False,
            length=32,
            create_constraint=False,
            values_callable=lambda e: [r.value for r in e],
        )
    )
    password_hash: Mapped[str] = mapped_column(sa.String(255))
    must_change_password: Mapped[bool] = mapped_column(default=False, server_default=sa.false())
    is_active: Mapped[bool] = mapped_column(default=True, server_default=sa.true())
    failed_login_count: Mapped[int] = mapped_column(default=0, server_default="0")
    locked_until: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now()
    )
    row_version: Mapped[int] = mapped_column(default=1, server_default="1")
