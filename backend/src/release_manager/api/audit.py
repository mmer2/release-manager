import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from pydantic import AwareDatetime
from sqlalchemy import String, and_, cast, func, or_, select
from sqlalchemy.orm import Session, aliased

from release_manager.api.deps import require
from release_manager.api.schemas.audit import (
    AuditActor,
    AuditEventOut,
    AuditPage,
    HistoryActor,
    HistoryEventOut,
    HistoryPage,
)
from release_manager.db import get_db
from release_manager.domain.roles import Permission
from release_manager.models.audit import AuditEvent
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.release import Release
from release_manager.models.template_step import TemplateStep
from release_manager.models.user import User

router = APIRouter(prefix="/api/v1/audit-events", tags=["audit"])

Viewer = Annotated[User, Depends(require(Permission.VIEW_AUDIT))]
Db = Annotated[Session, Depends(get_db)]


def _like_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


Actor = aliased(User, name="actor")
# The user an event was done to: user-entity events store the user id as text in entity_id.
Subject = aliased(User, name="subject")


def _person(user: User | None) -> AuditActor | None:
    if user is None:
        return None
    return AuditActor(id=user.id, username=user.username, display_name=user.display_name)


def _history_person(user: User | None) -> HistoryActor | None:
    if user is None:
        return None
    return HistoryActor(id=user.id, display_name=user.display_name)


def query_events(
    db: Session,
    *,
    actor_id: uuid.UUID | None = None,
    release_id: uuid.UUID | None = None,
    action: str | None = None,
    q: str | None = None,
    occurred_from: AwareDatetime | None = None,
    occurred_to: AwareDatetime | None = None,
    cursor: int | None = None,
    limit: int = 50,
) -> AuditPage:
    """The audit log's event list: the full serialisation, usernames included."""
    rows, next_cursor = _event_rows(
        db,
        actor_id=actor_id,
        release_id=release_id,
        action=action,
        q=q,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        cursor=cursor,
        limit=limit,
    )
    items = [
        AuditEventOut(
            id=event.id,
            occurred_at=event.occurred_at,
            actor=_person(actor),
            subject=_person(subject),
            action=event.action,
            entity_type=event.entity_type,
            entity_id=event.entity_id,
            release_id=event.release_id,
            entity_label=entity_label,
            changes=event.changes,
        )
        for event, actor, subject, entity_label in rows
    ]
    return AuditPage(items=items, next_cursor=next_cursor)


def query_history(
    db: Session, *, release_id: uuid.UUID, cursor: int | None = None, limit: int = 50
) -> HistoryPage:
    """A release's events for every viewer: same query as the audit log, no usernames."""
    rows, next_cursor = _event_rows(db, release_id=release_id, cursor=cursor, limit=limit)
    items = [
        HistoryEventOut(
            id=event.id,
            occurred_at=event.occurred_at,
            actor=_history_person(actor),
            subject=_history_person(subject),
            action=event.action,
            entity_type=event.entity_type,
            entity_id=event.entity_id,
            release_id=event.release_id,
            entity_label=entity_label,
            changes=event.changes,
        )
        for event, actor, subject, entity_label in rows
    ]
    return HistoryPage(items=items, next_cursor=next_cursor)


def _event_rows(
    db: Session,
    *,
    actor_id: uuid.UUID | None = None,
    release_id: uuid.UUID | None = None,
    action: str | None = None,
    q: str | None = None,
    occurred_from: AwareDatetime | None = None,
    occurred_to: AwareDatetime | None = None,
    cursor: int | None = None,
    limit: int = 50,
) -> tuple[list[Any], str | None]:
    """The one event list query, shared by the audit log and release history."""
    stmt = (
        select(
            AuditEvent,
            Actor,
            Subject,
            func.coalesce(
                Component.name, Destination.name, TemplateStep.title, Release.version
            ).label("entity_label"),
        )
        .outerjoin(Actor, Actor.id == AuditEvent.actor_user_id)
        .outerjoin(
            Subject,
            and_(
                AuditEvent.entity_type == "user",
                AuditEvent.entity_id == cast(Subject.id, String),
            ),
        )
        .outerjoin(
            Component,
            and_(
                AuditEvent.entity_type == "component",
                AuditEvent.entity_id == cast(Component.id, String),
            ),
        )
        .outerjoin(
            Destination,
            and_(
                AuditEvent.entity_type == "destination",
                AuditEvent.entity_id == cast(Destination.id, String),
            ),
        )
        .outerjoin(
            TemplateStep,
            and_(
                AuditEvent.entity_type == "template_step",
                AuditEvent.entity_id == cast(TemplateStep.id, String),
            ),
        )
        .outerjoin(
            Release,
            and_(
                AuditEvent.entity_type == "release",
                AuditEvent.entity_id == cast(Release.id, String),
            ),
        )
        .order_by(AuditEvent.id.desc())
        .limit(limit + 1)
    )
    term = (q or "").strip()
    if term:
        # "Involving this person": who did it, who it was done to, or the name typed into a
        # failed sign-in. Case-insensitive substring; % and _ are literals.
        pattern = f"%{_like_escape(term)}%"
        stmt = stmt.where(
            or_(
                Actor.username.ilike(pattern, escape="\\"),
                Actor.display_name.ilike(pattern, escape="\\"),
                Subject.username.ilike(pattern, escape="\\"),
                Subject.display_name.ilike(pattern, escape="\\"),
                AuditEvent.changes["username"].astext.ilike(pattern, escape="\\"),
            )
        )
    if actor_id is not None:
        stmt = stmt.where(AuditEvent.actor_user_id == actor_id)
    if release_id is not None:
        stmt = stmt.where(AuditEvent.release_id == release_id)
    if action is not None:
        if action.endswith(".") or action.endswith("*"):
            # "user." and "template*" both mean "starts with"; the star is not part of the match.
            prefix = action[:-1] if action.endswith("*") else action
            stmt = stmt.where(AuditEvent.action.like(_like_escape(prefix) + "%", escape="\\"))
        else:
            stmt = stmt.where(AuditEvent.action == action)
    if occurred_from is not None:
        stmt = stmt.where(AuditEvent.occurred_at >= occurred_from)
    if occurred_to is not None:
        stmt = stmt.where(AuditEvent.occurred_at < occurred_to)
    if cursor is not None:
        stmt = stmt.where(AuditEvent.id < cursor)

    rows = list(db.execute(stmt).all())
    has_more = len(rows) > limit
    rows = rows[:limit]
    return rows, str(rows[-1][0].id) if has_more else None


@router.get("")
def list_audit_events(
    _: Viewer,
    db: Db,
    actor_id: uuid.UUID | None = None,
    release_id: uuid.UUID | None = None,
    action: Annotated[str | None, Query(min_length=1, max_length=64)] = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    occurred_from: AwareDatetime | None = None,
    occurred_to: AwareDatetime | None = None,
    cursor: Annotated[int | None, Query(ge=1, le=2**63 - 1)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> AuditPage:
    return query_events(
        db,
        actor_id=actor_id,
        release_id=release_id,
        action=action,
        q=q,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        cursor=cursor,
        limit=limit,
    )
