import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from release_manager.api.deps import require
from release_manager.api.schemas.runbook_template import (
    CreateTemplateStepRequest,
    ReorderTemplateRequest,
    TemplateStepOut,
    UpdateTemplateStepRequest,
)
from release_manager.db import get_db
from release_manager.domain.roles import Permission
from release_manager.models.user import User
from release_manager.services import runbook_template as template_service

router = APIRouter(prefix="/api/v1/runbook-template", tags=["runbook-template"])

Viewer = Annotated[User, Depends(require(Permission.VIEW))]
Editor = Annotated[User, Depends(require(Permission.MANAGE_TEMPLATE))]
Db = Annotated[Session, Depends(get_db)]


@router.get("/steps")
def list_steps(_: Viewer, db: Db) -> list[TemplateStepOut]:
    return [TemplateStepOut.from_step(s) for s in template_service.list_steps(db)]


@router.post("/steps", status_code=201)
def create_step(body: CreateTemplateStepRequest, actor: Editor, db: Db) -> TemplateStepOut:
    step = template_service.create(
        db,
        actor,
        phase=body.phase,
        title=body.title,
        instructions_md=body.instructions_md,
        notes_md=body.notes_md,
        after_step_id=body.after_step_id,
    )
    db.commit()
    return TemplateStepOut.from_step(step)


@router.post("/order")
def reorder_steps(body: ReorderTemplateRequest, actor: Editor, db: Db) -> list[TemplateStepOut]:
    steps = template_service.reorder(db, actor, body.phase, body.ids, body.expected_ids)
    db.commit()
    return [TemplateStepOut.from_step(s) for s in steps]


@router.patch("/steps/{step_id}")
def update_step(
    step_id: uuid.UUID, body: UpdateTemplateStepRequest, actor: Editor, db: Db
) -> TemplateStepOut:
    step = template_service.update(
        db,
        actor,
        step_id,
        row_version=body.row_version,
        phase=body.phase,
        title=body.title,
        instructions_md=body.instructions_md,
        notes_md=body.notes_md,
    )
    db.commit()
    return TemplateStepOut.from_step(step)


@router.delete("/steps/{step_id}", status_code=204)
def delete_step(step_id: uuid.UUID, row_version: int, actor: Editor, db: Db) -> Response:
    template_service.remove(db, actor, step_id, row_version=row_version)
    db.commit()
    return Response(status_code=204)
