"""release pull requests: GitHub PR links get their own table

release.git_branch is no longer used but stays for now: the app instance still serving during
a deploy reads it, so dropping it here would fail its release queries until the new one is up.
A later revision drops it (expand, then contract).

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-18
"""

import re
import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# A frozen copy of the app's rule at the time of this revision: migrations must not change
# meaning when the app's code later does.
_PULL_REQUEST_RE = re.compile(
    r"https?://(?:www\.)?github\.com/"
    r"(?P<owner>[A-Za-z0-9._-]{1,100})/(?P<repo>[A-Za-z0-9._-]{1,100})"
    r"/pull/(?P<number>[1-9][0-9]*)(?:[/?#].*)?",
    re.IGNORECASE,
)
_NUMBER_MAX = 2_147_483_647


def upgrade() -> None:
    op.create_table(
        "release_pull_request",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("release_id", sa.Uuid(), nullable=False),
        sa.Column("owner", sa.String(length=100), nullable=False),
        sa.Column("repo", sa.String(length=100), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("ref_key", sa.String(length=220), nullable=False),
        sa.Column("url", sa.String(length=2000), nullable=False),
        sa.Column("added_by", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.CheckConstraint("number > 0", name="ck_release_pull_request_number"),
        sa.ForeignKeyConstraint(
            ["release_id"],
            ["release.id"],
            name=op.f("fk_release_pull_request_release_id_release"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["added_by"],
            ["user.id"],
            name=op.f("fk_release_pull_request_added_by_user"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_release_pull_request")),
        sa.UniqueConstraint("release_id", "ref_key", name="uq_release_pull_request_ref"),
    )
    op.create_index(
        "ix_release_pull_request_release_id_created_at",
        "release_pull_request",
        ["release_id", "created_at"],
    )
    _copy_pull_request_links()


def _copy_pull_request_links() -> None:
    """Links that are GitHub PRs become PRs; every link row stays where it is."""
    conn = op.get_bind()
    links = conn.execute(
        sa.text(
            "SELECT l.release_id, l.url, l.created_at, r.created_by "
            "FROM release_link l JOIN release r ON r.id = l.release_id "
            "ORDER BY l.release_id, l.created_at, l.id"
        )
    ).all()
    seen: set[tuple[object, str]] = set()
    insert = sa.text(
        "INSERT INTO release_pull_request "
        "(id, release_id, owner, repo, number, ref_key, url, added_by, created_at) "
        "VALUES (:id, :release_id, :owner, :repo, :number, :ref_key, :url, "
        ":added_by, :created_at)"
    )
    for release_id, url, created_at, created_by in links:
        match = _PULL_REQUEST_RE.fullmatch(url.strip())
        if match is None or {match["owner"], match["repo"]} & {".", ".."}:
            continue
        number = int(match["number"])
        if number > _NUMBER_MAX:
            continue
        owner, repo = match["owner"], match["repo"]
        ref_key = f"{owner}/{repo}#{number}".lower()
        if (release_id, ref_key) in seen:
            continue
        seen.add((release_id, ref_key))
        conn.execute(
            insert,
            {
                "id": uuid.uuid4(),
                "release_id": release_id,
                "owner": owner,
                "repo": repo,
                "number": number,
                "ref_key": ref_key,
                "url": f"https://github.com/{owner}/{repo}/pull/{number}",
                # Links never recorded who added them; the release's creator is the nearest.
                "added_by": created_by,
                "created_at": created_at,
            },
        )


def downgrade() -> None:
    # PRs added since the upgrade go with the table: the links they came from are still in
    # release_link, but PRs added through the new section have no link to fall back on.
    op.drop_index("ix_release_pull_request_release_id_created_at", "release_pull_request")
    op.drop_table("release_pull_request")
