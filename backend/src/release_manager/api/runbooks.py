import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from release_manager.api.deps import require
from release_manager.api.schemas.runbooks import (
    AddReleaseDestinationRequest,
    ReleaseDestinationOut,
    UpdateReleaseDestinationRequest,
)
from release_manager.db import get_db
from release_manager.domain.roles import Permission
from release_manager.models.user import User
from release_manager.services import runbooks as runbook_service

router = APIRouter(prefix="/api/v1/releases", tags=["runbooks"])

Manager = Annotated[User, Depends(require(Permission.MANAGE_RELEASES))]
Db = Annotated[Session, Depends(get_db)]


@router.post("/{version}/destinations", status_code=201)
def add_destination(
    version: str, body: AddReleaseDestinationRequest, actor: Manager, db: Db
) -> ReleaseDestinationOut:
    rd, destination = runbook_service.add_destination(
        db, actor, version, body.destination_id, body.planned_on
    )
    out = ReleaseDestinationOut.from_row(rd, destination)
    db.commit()
    return out


@router.patch("/{version}/destinations/{rd_id}")
def update_destination(
    version: str,
    rd_id: uuid.UUID,
    body: UpdateReleaseDestinationRequest,
    actor: Manager,
    db: Db,
) -> ReleaseDestinationOut:
    rd, destination = runbook_service.set_planned_on(db, actor, version, rd_id, body.planned_on)
    out = ReleaseDestinationOut.from_row(rd, destination)
    db.commit()
    return out


@router.delete("/{version}/destinations/{rd_id}", status_code=204)
def remove_destination(version: str, rd_id: uuid.UUID, actor: Manager, db: Db) -> Response:
    runbook_service.remove_destination(db, actor, version, rd_id)
    db.commit()
    return Response(status_code=204)
