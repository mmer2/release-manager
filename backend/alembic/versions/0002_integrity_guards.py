"""integrity guards: audit_event TRUNCATE trigger, lower-case username check

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-28
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # The row-level trigger from 0001 does not fire for TRUNCATE, which would wipe the trail.
    op.execute(
        """
        CREATE TRIGGER trg_audit_event_no_truncate
        BEFORE TRUNCATE ON audit_event
        FOR EACH STATEMENT EXECUTE FUNCTION audit_event_append_only()
        """
    )
    op.create_check_constraint("ck_user_username_lower", "user", "username = lower(username)")


def downgrade() -> None:
    op.drop_constraint("ck_user_username_lower", "user", type_="check")
    op.execute("DROP TRIGGER trg_audit_event_no_truncate ON audit_event")
