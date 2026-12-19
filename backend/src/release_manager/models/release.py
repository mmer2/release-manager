import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from release_manager.domain.releases import ReleaseStatus
from release_manager.models.base import Base

_STATUS_VALUES = ", ".join(f"'{s.value}'" for s in ReleaseStatus)


class Release(Base):
    __tablename__ = "release"
    __table_args__ = (
        sa.CheckConstraint(f"status IN ({_STATUS_VALUES})", name="ck_release_status"),
        # Case-sensitive, and cancelled releases keep their version reserved.
        sa.UniqueConstraint("version", name="uq_release_version"),
        sa.Index("ix_release_created_at", "created_at"),
        sa.Index("ix_release_owner_id", "owner_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    version: Mapped[str] = mapped_column(sa.String(32))
    status: Mapped[str] = mapped_column(sa.String(32))
    summary_md: Mapped[str] = mapped_column(sa.Text, default="", server_default="")
    # Last cancel or reopen reason; null until one happens.
    status_reason: Mapped[str | None] = mapped_column(sa.String(500))
    created_by: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("user.id", ondelete="RESTRICT"))
    # Eligibility (active Admin or Release Admin) is checked only when the owner is chosen.
    owner_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("user.id", ondelete="RESTRICT"))
    # Set by Mark complete, cleared by Reopen.
    completed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    completed_by: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("user.id", ondelete="RESTRICT")
    )
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )
    row_version: Mapped[int] = mapped_column(default=1, server_default="1")


# The table stays, unused, for a future "other links" field: PRs replaced links on the release
# page, and links that weren't GitHub PRs were kept rather than thrown away.
class ReleaseLink(Base):
    __tablename__ = "release_link"
    __table_args__ = (
        sa.Index("ix_release_link_release_id_created_at", "release_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    release_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("release.id", ondelete="CASCADE"))
    label: Mapped[str] = mapped_column(sa.String(100))
    url: Mapped[str] = mapped_column(sa.String(2000))
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )


class ReleasePullRequest(Base):
    __tablename__ = "release_pull_request"
    __table_args__ = (
        # ref_key is "owner/repo#number" lowercased: GitHub ignores case in owners and repos.
        sa.UniqueConstraint("release_id", "ref_key", name="uq_release_pull_request_ref"),
        sa.CheckConstraint("number > 0", name="ck_release_pull_request_number"),
        sa.CheckConstraint(
            "status IN ('open', 'merged', 'closed', 'unknown')",
            name="ck_release_pull_request_status",
        ),
        sa.Index("ix_release_pull_request_release_id_created_at", "release_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    release_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("release.id", ondelete="CASCADE"))
    owner: Mapped[str] = mapped_column(sa.String(100))
    repo: Mapped[str] = mapped_column(sa.String(100))
    number: Mapped[int] = mapped_column(sa.Integer)
    ref_key: Mapped[str] = mapped_column(sa.String(220))
    url: Mapped[str] = mapped_column(sa.String(2000))
    added_by: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("user.id", ondelete="RESTRICT"))
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )
    # Merge status from GitHub: null until first checked. "merged" is final.
    status: Mapped[str | None] = mapped_column(sa.String(16))
    # When a check last claimed this PR; it is due again recheck_minutes later.
    status_checked_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    merged_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))


class ReleaseComponent(Base):
    __tablename__ = "release_component"
    __table_args__ = (
        # A component appears at most once per release.
        sa.UniqueConstraint(
            "release_id", "component_id", name="uq_release_component_release_component"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    release_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("release.id", ondelete="CASCADE"))
    component_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("component.id", ondelete="RESTRICT")
    )
    added_by: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("user.id", ondelete="RESTRICT"))
    added_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )
    # True means the component goes to every destination, including ones added later.
    all_destinations: Mapped[bool] = mapped_column(default=True, server_default=sa.true())
