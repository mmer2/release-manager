import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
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
    # The Git branch PR detection looks for; starts as the version. No SQL default: the app
    # always sets it; a BEFORE INSERT trigger (migration 0019) fills it for an older app
    # version that doesn't, during a deploy overlap or rollback.
    branch: Mapped[str] = mapped_column(sa.String(255))
    # Every component's deployment order when the release was created, component id to number.
    # Never updated: the order is point in time. Empty for releases that predate it.
    deployment_order: Mapped[dict[str, int]] = mapped_column(
        postgresql.JSONB, default=dict, server_default="{}"
    )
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
        sa.CheckConstraint(
            "source IN ('manual', 'detected')", name="ck_release_pull_request_source"
        ),
        # Detected PRs have no human adder; manual ones always do.
        sa.CheckConstraint(
            "source <> 'manual' OR added_by IS NOT NULL",
            name="ck_release_pull_request_manual_has_adder",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    release_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("release.id", ondelete="CASCADE"))
    owner: Mapped[str] = mapped_column(sa.String(100))
    repo: Mapped[str] = mapped_column(sa.String(100))
    number: Mapped[int] = mapped_column(sa.Integer)
    ref_key: Mapped[str] = mapped_column(sa.String(220))
    url: Mapped[str] = mapped_column(sa.String(2000))
    added_by: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("user.id", ondelete="RESTRICT")
    )
    source: Mapped[str] = mapped_column(sa.String(16), default="manual", server_default="manual")
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )
    # Merge status from GitHub: null until first checked. "merged" is final.
    status: Mapped[str | None] = mapped_column(sa.String(16))
    # When a check last claimed this PR; it is due again recheck_minutes later.
    status_checked_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    merged_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))


class ReleaseRepoScan(Base):
    """What the last detection scan of one repository for one release found."""

    __tablename__ = "release_repo_scan"
    __table_args__ = (
        sa.CheckConstraint("result IN ('ok', 'unknown')", name="ck_release_repo_scan_result"),
    )

    release_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("release.id", ondelete="CASCADE"), primary_key=True
    )
    # "owner/repo" lowercased.
    repo_key: Mapped[str] = mapped_column(sa.String(201), primary_key=True)
    owner: Mapped[str] = mapped_column(sa.String(100))
    repo: Mapped[str] = mapped_column(sa.String(100))
    scanned_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    result: Mapped[str | None] = mapped_column(sa.String(16))
    # The branch that was scanned, so a branch change makes the scan due again.
    branch: Mapped[str | None] = mapped_column(sa.String(255))
    limit_reached: Mapped[bool] = mapped_column(default=False, server_default=sa.false())


class ReleasePullRequestDismissal(Base):
    """A detected PR a person removed, so detection doesn't add it back."""

    __tablename__ = "release_pull_request_dismissal"

    release_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("release.id", ondelete="CASCADE"), primary_key=True
    )
    ref_key: Mapped[str] = mapped_column(sa.String(220), primary_key=True)
    dismissed_by: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("user.id", ondelete="RESTRICT"))
    dismissed_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()")
    )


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
