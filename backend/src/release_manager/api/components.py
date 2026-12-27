import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from release_manager.api.deps import require
from release_manager.api.schemas.catalogue import (
    ComponentOut,
    CreateComponentRequest,
    UpdateComponentRequest,
)
from release_manager.db import get_db
from release_manager.domain.roles import Permission
from release_manager.models.user import User
from release_manager.services import components as component_service

router = APIRouter(prefix="/api/v1/components", tags=["components"])

Viewer = Annotated[User, Depends(require(Permission.VIEW))]
Admin = Annotated[User, Depends(require(Permission.MANAGE_CATALOGUE))]
Db = Annotated[Session, Depends(get_db)]


@router.get("")
def list_components(_: Viewer, db: Db) -> list[ComponentOut]:
    return [ComponentOut.from_component(c) for c in component_service.list_components(db)]


@router.post("", status_code=201)
def create_component(body: CreateComponentRequest, actor: Admin, db: Db) -> ComponentOut:
    component = component_service.create(
        db,
        actor,
        name=body.name,
        description=body.description,
        deployment_method=body.deployment_method,
        team=body.team,
        github_repo=body.github_repo,
        deployment_order=body.deployment_order,
    )
    db.commit()
    return ComponentOut.from_component(component)


@router.patch("/{component_id}")
def update_component(
    component_id: uuid.UUID, body: UpdateComponentRequest, actor: Admin, db: Db
) -> ComponentOut:
    component = component_service.update(
        db,
        actor,
        component_id,
        row_version=body.row_version,
        name=body.name,
        description=body.description,
        deployment_method=body.deployment_method,
        team=body.team,
        github_repo=body.github_repo,
        deployment_order=(
            body.deployment_order if "deployment_order" in body.model_fields_set else ...
        ),
        is_active=body.is_active,
    )
    db.commit()
    return ComponentOut.from_component(component)
