from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.api.deps import require
from release_manager.api.schemas.activity import ReleaseAction, ReleaseActivityOut
from release_manager.api.schemas.audit import HistoryActor
from release_manager.db import get_db
from release_manager.domain.roles import Permission
from release_manager.models.audit import AuditEvent
from release_manager.models.release import Release
from release_manager.models.user import User

router = APIRouter(prefix="/api/v1/release-activity", tags=["releases"])

LATEST = 10


@router.get("")
def list_release_activity(
    _: Annotated[User, Depends(require(Permission.VIEW))],
    db: Annotated[Session, Depends(get_db)],
) -> list[ReleaseActivityOut]:
    """The latest turning points across every release, newest first. Smaller changes are left to
    each release's own history."""
    rows = db.execute(
        select(AuditEvent, Release.version, User)
        .join(Release, Release.id == AuditEvent.release_id)
        .outerjoin(User, User.id == AuditEvent.actor_user_id)
        .where(AuditEvent.action.in_([action.value for action in ReleaseAction]))
        .order_by(AuditEvent.id.desc())
        .limit(LATEST)
    )
    return [
        ReleaseActivityOut(
            id=event.id,
            occurred_at=event.occurred_at,
            actor=HistoryActor(id=actor.id, display_name=actor.display_name) if actor else None,
            action=ReleaseAction(event.action),
            version=version,
        )
        for event, version, actor in rows
    ]
