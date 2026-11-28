import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from release_manager.api.deps import require
from release_manager.api.schemas.catalogue import (
    CreateDestinationRequest,
    DestinationOut,
    ReorderDestinationsRequest,
    UpdateDestinationRequest,
)
from release_manager.db import get_db
from release_manager.domain.roles import Permission
from release_manager.models.user import User
from release_manager.services import destinations as destination_service

router = APIRouter(prefix="/api/v1/destinations", tags=["destinations"])

Viewer = Annotated[User, Depends(require(Permission.VIEW))]
Admin = Annotated[User, Depends(require(Permission.MANAGE_CATALOGUE))]
Db = Annotated[Session, Depends(get_db)]


@router.get("")
def list_destinations(_: Viewer, db: Db) -> list[DestinationOut]:
    return [DestinationOut.from_destination(d) for d in destination_service.list_destinations(db)]


@router.post("", status_code=201)
def create_destination(body: CreateDestinationRequest, actor: Admin, db: Db) -> DestinationOut:
    destination = destination_service.create(db, actor, name=body.name, code=body.code)
    db.commit()
    return DestinationOut.from_destination(destination)


@router.post("/reorder")
def reorder_destinations(
    body: ReorderDestinationsRequest, actor: Admin, db: Db
) -> list[DestinationOut]:
    destinations = destination_service.reorder(db, actor, body.ids, body.expected_ids)
    db.commit()
    return [DestinationOut.from_destination(d) for d in destinations]


@router.patch("/{destination_id}")
def update_destination(
    destination_id: uuid.UUID, body: UpdateDestinationRequest, actor: Admin, db: Db
) -> DestinationOut:
    destination = destination_service.update(
        db,
        actor,
        destination_id,
        row_version=body.row_version,
        name=body.name,
        code=body.code,
        is_active=body.is_active,
    )
    db.commit()
    return DestinationOut.from_destination(destination)
