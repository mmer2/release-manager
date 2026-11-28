import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import AwareDatetime
from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.api.deps import require
from release_manager.api.schemas.audit import AuditActor, AuditEventOut, AuditPage
from release_manager.db import get_db
from release_manager.domain.roles import Permission
from release_manager.models.audit import AuditEvent
from release_manager.models.user import User

router = APIRouter(prefix="/api/v1/audit-events", tags=["audit"])

Viewer = Annotated[User, Depends(require(Permission.VIEW))]
Db = Annotated[Session, Depends(get_db)]


def _like_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("")
def list_audit_events(
    _: Viewer,
    db: Db,
    actor_id: uuid.UUID | None = None,
    release_id: uuid.UUID | None = None,
    action: Annotated[str | None, Query(min_length=1, max_length=64)] = None,
    occurred_from: AwareDatetime | None = None,
    occurred_to: AwareDatetime | None = None,
    cursor: Annotated[int | None, Query(ge=1, le=2**63 - 1)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> AuditPage:
    stmt = (
        select(AuditEvent, User)
        .outerjoin(User, User.id == AuditEvent.actor_user_id)
        .order_by(AuditEvent.id.desc())
        .limit(limit + 1)
    )
    if actor_id is not None:
        stmt = stmt.where(AuditEvent.actor_user_id == actor_id)
    if release_id is not None:
        stmt = stmt.where(AuditEvent.release_id == release_id)
    if action is not None:
        if action.endswith("."):
            stmt = stmt.where(AuditEvent.action.like(_like_escape(action) + "%", escape="\\"))
        else:
            stmt = stmt.where(AuditEvent.action == action)
    if occurred_from is not None:
        stmt = stmt.where(AuditEvent.occurred_at >= occurred_from)
    if occurred_to is not None:
        stmt = stmt.where(AuditEvent.occurred_at < occurred_to)
    if cursor is not None:
        stmt = stmt.where(AuditEvent.id < cursor)

    rows = db.execute(stmt).all()
    has_more = len(rows) > limit
    rows = rows[:limit]
    items = [
        AuditEventOut(
            id=event.id,
            occurred_at=event.occurred_at,
            actor=(
                AuditActor(id=actor.id, username=actor.username, display_name=actor.display_name)
                if actor is not None
                else None
            ),
            action=event.action,
            entity_type=event.entity_type,
            entity_id=event.entity_id,
            release_id=event.release_id,
            changes=event.changes,
        )
        for event, actor in rows
    ]
    return AuditPage(items=items, next_cursor=str(items[-1].id) if has_more else None)
