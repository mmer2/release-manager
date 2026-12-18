import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from release_manager.api.deps import require
from release_manager.api.schemas.runbooks import (
    AddReleaseDestinationRequest,
    AddRunbookStepRequest,
    DestinationProgressOut,
    DestinationRefOut,
    ReleaseDestinationOut,
    ReorderRunbookRequest,
    RunbookDestinationOut,
    RunbookOut,
    RunbookPhasesOut,
    RunbookStepOut,
    StepNotesRequest,
    StepReleaseStateOut,
    StepStatusOut,
    StepStatusRequest,
    UpdateReleaseDestinationRequest,
    UpdateRunbookStepRequest,
)
from release_manager.db import get_db
from release_manager.domain.releases import ReleaseStatus
from release_manager.domain.roles import Permission
from release_manager.domain.runbooks import RunbookPhase
from release_manager.models.destination import Destination
from release_manager.models.runbook import ReleaseDestination
from release_manager.models.user import User
from release_manager.services import progress as progress_service
from release_manager.services import runbooks as runbook_service
from release_manager.services import step_status as step_status_service

router = APIRouter(prefix="/api/v1/releases", tags=["runbooks"])

Viewer = Annotated[User, Depends(require(Permission.VIEW))]
Manager = Annotated[User, Depends(require(Permission.MANAGE_RELEASES))]
# Step edit and remove also check ownership in the service (Contributors: own ad hoc only).
Contributor = Annotated[User, Depends(require(Permission.ADD_RELEASE_COMPONENTS))]
# Status and notes: any step, no ownership check.
StepUpdater = Annotated[User, Depends(require(Permission.UPDATE_STEPS))]
Db = Annotated[Session, Depends(get_db)]


def _destination_out(
    db: Session, rd: ReleaseDestination, destination: Destination
) -> ReleaseDestinationOut:
    progress = progress_service.destination_progress(db, [rd.id])[rd.id]
    return ReleaseDestinationOut.from_row(rd, destination, progress)


@router.post("/{version}/destinations", status_code=201)
def add_destination(
    version: str, body: AddReleaseDestinationRequest, actor: Manager, db: Db
) -> ReleaseDestinationOut:
    rd, destination = runbook_service.add_destination(
        db, actor, version, body.destination_id, body.planned_on
    )
    out = _destination_out(db, rd, destination)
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
    out = _destination_out(db, rd, destination)
    db.commit()
    return out


@router.delete("/{version}/destinations/{rd_id}", status_code=204)
def remove_destination(version: str, rd_id: uuid.UUID, actor: Manager, db: Db) -> Response:
    runbook_service.remove_destination(db, actor, version, rd_id)
    db.commit()
    return Response(status_code=204)


def _step_out(row: runbook_service.StepRow) -> RunbookStepOut:
    return RunbookStepOut.from_row(
        row.step,
        row.component,
        row.added_by,
        started_by=row.started_by,
        completed_by=row.completed_by,
        last_failed_by=row.last_failed_by,
        notes_updated_by=row.notes_updated_by,
    )


def _runbook_out(book: runbook_service.DestinationRunbook) -> RunbookDestinationOut:
    phases: dict[str, list[RunbookStepOut]] = {p.value: [] for p in RunbookPhase}
    for row in book.steps:
        phases[row.step.phase].append(_step_out(row))
    return RunbookDestinationOut(
        id=book.release_destination.id,
        destination=DestinationRefOut.from_destination(book.destination),
        planned_on=book.release_destination.planned_on,
        phases=RunbookPhasesOut(**phases),
        **RunbookDestinationOut.progress_fields(book.progress),
    )


@router.get("/{version}/runbook")
def get_runbook(version: str, _: Viewer, db: Db) -> RunbookOut:
    return RunbookOut(
        destinations=[_runbook_out(b) for b in runbook_service.get_runbook(db, version)]
    )


@router.post("/{version}/runbook/steps", status_code=201)
def add_step(
    version: str, body: AddRunbookStepRequest, actor: Contributor, db: Db
) -> list[RunbookStepOut]:
    steps = runbook_service.add_ad_hoc_step(
        db,
        actor,
        version,
        title=body.title,
        instructions_md=body.instructions_md,
        notes_md=body.notes_md,
        destination_ids=body.destination_ids,
    )
    out = [_step_out(row) for row in runbook_service.step_rows(db, steps)]
    db.commit()
    return out


@router.patch("/{version}/runbook/steps/{step_id}")
def update_step(
    version: str, step_id: uuid.UUID, body: UpdateRunbookStepRequest, actor: Contributor, db: Db
) -> RunbookStepOut:
    step = runbook_service.update_step(
        db,
        actor,
        version,
        step_id,
        row_version=body.row_version,
        title=body.title,
        instructions_md=body.instructions_md,
        notes_md=body.notes_md,
        pipeline_url=body.pipeline_url,
    )
    [row] = runbook_service.step_rows(db, [step])
    out = _step_out(row)
    db.commit()
    return out


@router.post("/{version}/runbook/steps/{step_id}/status")
def change_step_status(
    version: str, step_id: uuid.UUID, body: StepStatusRequest, actor: StepUpdater, db: Db
) -> StepStatusOut:
    change = step_status_service.change_status(
        db, actor, version, step_id, frm=body.from_, to=body.to, reason=body.reason
    )
    out = StepStatusOut(
        step=_step_out(change.step_row),
        destination=DestinationProgressOut.from_progress(change.progress),
        release=StepReleaseStateOut(
            status=ReleaseStatus(change.release.status),
            row_version=change.release.row_version,
        ),
    )
    db.commit()
    return out


@router.patch("/{version}/runbook/steps/{step_id}/notes")
def update_step_notes(
    version: str, step_id: uuid.UUID, body: StepNotesRequest, actor: StepUpdater, db: Db
) -> RunbookStepOut:
    row = step_status_service.update_notes(
        db, actor, version, step_id, notes_md=body.notes_md, row_version=body.row_version
    )
    out = _step_out(row)
    db.commit()
    return out


@router.delete("/{version}/runbook/steps/{step_id}", status_code=204)
def remove_step(
    version: str, step_id: uuid.UUID, row_version: int, actor: Contributor, db: Db
) -> Response:
    runbook_service.remove_step(db, actor, version, step_id, row_version=row_version)
    db.commit()
    return Response(status_code=204)


@router.post("/{version}/runbook/order")
def reorder_steps(
    version: str, body: ReorderRunbookRequest, actor: Manager, db: Db
) -> RunbookDestinationOut:
    book = runbook_service.reorder(
        db,
        actor,
        version,
        body.release_destination_id,
        body.phase,
        body.ids,
        body.expected_ids,
    )
    out = _runbook_out(book)
    db.commit()
    return out
