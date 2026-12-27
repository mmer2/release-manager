import uuid
from typing import Annotated, Literal, cast

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.api.audit import query_history
from release_manager.api.deps import get_settings_dep, require
from release_manager.api.schemas.audit import HistoryPage
from release_manager.api.schemas.releases import (
    AddComponentRequest,
    CompleteReleaseRequest,
    CreateReleaseRequest,
    DestinationSummaryOut,
    PersonOut,
    PrDetectionOut,
    PrDetectionRepoOut,
    PullRequestOut,
    PullRequestRequest,
    ReadinessRequest,
    ReleaseComponentOut,
    ReleaseOut,
    ReleaseSummaryOut,
    TransitionRequest,
    UpdateReleaseRequest,
)
from release_manager.api.schemas.runbooks import (
    ReleaseDestinationOut,
    SetComponentDestinationsRequest,
)
from release_manager.clock import utcnow
from release_manager.config import Settings
from release_manager.db import SessionFactory, get_db, get_session_factory
from release_manager.domain.releases import ReleaseStatus, parse_pull_request_url
from release_manager.domain.roles import Permission
from release_manager.domain.step_status import every_destination_completed
from release_manager.models.component import Component
from release_manager.models.release import Release, ReleaseComponent
from release_manager.models.user import User
from release_manager.services import (
    github_settings,
    pr_detection,
    pull_request_checks,
    release_emails,
)
from release_manager.services import progress as progress_service
from release_manager.services import release_components as component_service
from release_manager.services import release_setup as setup_service
from release_manager.services import releases as release_service
from release_manager.services import runbooks as runbook_service
from release_manager.services.release_email_content import ReleaseEmail

router = APIRouter(prefix="/api/v1/releases", tags=["releases"])

Viewer = Annotated[User, Depends(require(Permission.VIEW))]
Manager = Annotated[User, Depends(require(Permission.MANAGE_RELEASES))]
Contributor = Annotated[User, Depends(require(Permission.ADD_RELEASE_COMPONENTS))]
Reopener = Annotated[User, Depends(require(Permission.REOPEN_RELEASES))]
Db = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings_dep)]
# For work done after the response, once the request's own session has closed.
Sessions = Annotated[SessionFactory, Depends(get_session_factory)]


def _out(db: Session, release: Release, settings: Settings) -> ReleaseOut:
    view = release_service.detail(db, release)
    scopes = runbook_service.entry_destinations(db, [entry.id for entry, _, _ in view.entries])
    pairs = runbook_service.release_destinations(db, release.id)
    progress = progress_service.destination_progress(db, [rd.id for rd, _ in pairs])
    row = github_settings.load(db)
    state = pull_request_checks.merge_check_state(row, settings.secret_key.get_secret_value())
    detection = pr_detection.view(db, release, row, state)
    return ReleaseOut.from_release(
        release,
        pull_requests=view.pull_requests,
        components=[
            ReleaseComponentOut.from_entry(entry, component, adder, scopes[entry.id])
            for entry, component, adder in view.entries
        ],
        destinations=[ReleaseDestinationOut.from_row(rd, d, progress[rd.id]) for rd, d in pairs],
        created_by=view.created_by,
        owner=view.owner,
        completed_by=view.completed_by,
        # Same rule as progress.can_complete, from the progress already read above.
        can_complete=every_destination_completed(p.status for p in progress.values()),
        merge_check=state,
        pr_detection=PrDetectionOut(
            enabled=detection.enabled,
            repos=[
                PrDetectionRepoOut(
                    owner=r.owner,
                    repo=r.repo,
                    result=cast(Literal["ok", "unknown"] | None, r.result),
                    scanned_at=r.scanned_at,
                    always_check=r.always_check,
                )
                for r in detection.repos
            ],
            limit_reached=detection.limit_reached,
        ),
    )


def _entry_out(db: Session, entry: ReleaseComponent) -> ReleaseComponentOut:
    component = db.scalars(select(Component).where(Component.id == entry.component_id)).one()
    adder = db.scalars(select(User).where(User.id == entry.added_by)).one()
    scope = runbook_service.entry_destinations(db, [entry.id])[entry.id]
    return ReleaseComponentOut.from_entry(entry, component, adder, scope)


def _send_later(
    background_tasks: BackgroundTasks,
    sessions_for: SessionFactory,
    settings: Settings,
    email: release_emails.Outgoing | None,
) -> None:
    """Sends a prepared release email after the response. Call it once the change is committed."""
    if email is not None:
        background_tasks.add_task(release_emails.deliver, sessions_for, settings, email)


@router.get("")
def list_releases(
    _: Viewer, db: Db, settings: AppSettings, status: ReleaseStatus | None = None
) -> list[ReleaseSummaryOut]:
    releases = release_service.list_releases(db, status)
    ids = [r.id for r, _, _ in releases]
    summaries = progress_service.release_summaries(db, ids)
    state = pull_request_checks.merge_check_state(
        github_settings.load(db), settings.secret_key.get_secret_value()
    )
    # Without a token the statuses kept from before are neither checked nor shown.
    unmerged = {} if state == "off" else release_service.unmerged_pr_counts(db, ids)
    return [
        ReleaseSummaryOut(
            version=r.version,
            branch=r.branch,
            status=ReleaseStatus(r.status),
            owner=PersonOut.from_user(owner),
            component_count=count,
            unmerged_pr_count=unmerged.get(r.id, 0),
            created_at=r.created_at,
            updated_at=r.updated_at,
            completed_at=r.completed_at,
            destinations=[
                DestinationSummaryOut(
                    code=d.code,
                    status=d.status,
                    done_count=d.done_count,
                    total_count=d.total_count,
                    planned_on=d.planned_on,
                )
                for d in summaries[r.id]
            ],
        )
        for r, count, owner in releases
    ]


# Registered before /{version} so "owner-candidates" is never read as a version.
@router.get("/owner-candidates")
def owner_candidates(_: Manager, db: Db) -> list[PersonOut]:
    """Who may be chosen as a release owner (the user list itself is Admin-only)."""
    return [PersonOut.from_user(u) for u in release_service.owner_candidates(db)]


@router.get("/{version}")
def get_release(
    version: str,
    _: Viewer,
    db: Db,
    settings: AppSettings,
    background_tasks: BackgroundTasks,
    sessions_for: Sessions,
) -> ReleaseOut:
    release = release_service.get(db, version)
    out = _out(db, release, settings)
    # Answered from what is stored; PRs that are due are checked after the response is sent.
    secret_key = settings.secret_key.get_secret_value()
    row = github_settings.load(db)
    state = pull_request_checks.merge_check_state(row, secret_key)
    now = utcnow()
    due = pull_request_checks.due_pull_request_ids(db, release, row, state, now)
    if due:
        background_tasks.add_task(
            pull_request_checks.check_pull_requests, sessions_for, due, secret_key
        )
    detection_plan = pr_detection.plan(db, release, row, state, now)
    if detection_plan is not None:
        background_tasks.add_task(pr_detection.detect, sessions_for, detection_plan, secret_key)
    return out


@router.get("/{version}/history")
def release_history(
    version: str,
    _: Viewer,
    db: Db,
    cursor: Annotated[int | None, Query(ge=1, le=2**63 - 1)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> HistoryPage:
    release = release_service.get(db, version)
    return query_history(db, release_id=release.id, cursor=cursor, limit=limit)


@router.post("", status_code=201)
def create_release(
    body: CreateReleaseRequest,
    actor: Manager,
    db: Db,
    settings: AppSettings,
    background_tasks: BackgroundTasks,
    sessions_for: Sessions,
) -> ReleaseOut:
    release = setup_service.create_release(
        db,
        actor,
        version=body.version,
        summary_md=body.summary_md,
        owner_id=body.owner_id,
        branch=body.branch,
        destinations=[
            setup_service.DestinationChoice(
                destination_id=d.destination_id, planned_on=d.planned_on
            )
            for d in body.destinations
        ],
        components=[
            setup_service.ComponentChoice(
                component_id=c.component_id,
                all_destinations=c.all_destinations,
                destination_ids=c.destination_ids,
            )
            for c in body.components
        ],
    )
    out = _out(db, release, settings)
    email = release_emails.prepare(db, settings, release, actor, ReleaseEmail.CREATED)
    db.commit()
    _send_later(background_tasks, sessions_for, settings, email)
    return out


@router.patch("/{version}")
def update_release(
    version: str, body: UpdateReleaseRequest, actor: Manager, db: Db, settings: AppSettings
) -> ReleaseOut:
    release = release_service.update(
        db,
        actor,
        version,
        row_version=body.row_version,
        summary_md=body.summary_md,
        owner_id=body.owner_id,
        branch=body.branch,
    )
    out = _out(db, release, settings)
    db.commit()
    return out


@router.post("/{version}/cancel")
def cancel_release(
    version: str,
    body: TransitionRequest,
    actor: Manager,
    db: Db,
    settings: AppSettings,
    background_tasks: BackgroundTasks,
    sessions_for: Sessions,
) -> ReleaseOut:
    release = release_service.cancel(
        db, actor, version, row_version=body.row_version, reason=body.reason
    )
    out = _out(db, release, settings)
    email = release_emails.prepare(db, settings, release, actor, ReleaseEmail.CANCELLED)
    db.commit()
    _send_later(background_tasks, sessions_for, settings, email)
    return out


@router.post("/{version}/ready")
def mark_release_ready(
    version: str,
    body: ReadinessRequest,
    actor: Manager,
    db: Db,
    settings: AppSettings,
    background_tasks: BackgroundTasks,
    sessions_for: Sessions,
) -> ReleaseOut:
    release = release_service.mark_ready(db, actor, version, row_version=body.row_version)
    out = _out(db, release, settings)
    email = release_emails.prepare(db, settings, release, actor, ReleaseEmail.READY)
    db.commit()
    _send_later(background_tasks, sessions_for, settings, email)
    return out


@router.post("/{version}/planning")
def return_release_to_planning(
    version: str,
    body: ReadinessRequest,
    actor: Manager,
    db: Db,
    settings: AppSettings,
    background_tasks: BackgroundTasks,
    sessions_for: Sessions,
) -> ReleaseOut:
    release = release_service.return_to_planning(db, actor, version, row_version=body.row_version)
    out = _out(db, release, settings)
    email = release_emails.prepare(db, settings, release, actor, ReleaseEmail.PLANNING)
    db.commit()
    _send_later(background_tasks, sessions_for, settings, email)
    return out


@router.post("/{version}/complete")
def complete_release(
    version: str, body: CompleteReleaseRequest, actor: Manager, db: Db, settings: AppSettings
) -> ReleaseOut:
    release = release_service.complete(db, actor, version, row_version=body.row_version)
    out = _out(db, release, settings)
    db.commit()
    return out


@router.post("/{version}/reopen")
def reopen_release(
    version: str, body: TransitionRequest, actor: Reopener, db: Db, settings: AppSettings
) -> ReleaseOut:
    release = release_service.reopen(
        db, actor, version, row_version=body.row_version, reason=body.reason
    )
    out = _out(db, release, settings)
    db.commit()
    return out


@router.post("/{version}/pull-requests", status_code=201)
def add_pull_request(
    version: str, body: PullRequestRequest, actor: Manager, db: Db
) -> PullRequestOut:
    pr = release_service.add_pull_request(db, actor, version, pr=parse_pull_request_url(body.url))
    out = PullRequestOut.from_row(pr)
    db.commit()
    return out


@router.patch("/{version}/pull-requests/{pull_request_id}")
def update_pull_request(
    version: str, pull_request_id: uuid.UUID, body: PullRequestRequest, actor: Manager, db: Db
) -> PullRequestOut:
    pr = release_service.update_pull_request(
        db, actor, version, pull_request_id, pr=parse_pull_request_url(body.url)
    )
    out = PullRequestOut.from_row(pr)
    db.commit()
    return out


@router.delete("/{version}/pull-requests/{pull_request_id}", status_code=204)
def remove_pull_request(
    version: str, pull_request_id: uuid.UUID, actor: Manager, db: Db
) -> Response:
    release_service.remove_pull_request(db, actor, version, pull_request_id)
    db.commit()
    return Response(status_code=204)


@router.post("/{version}/components", status_code=201)
def add_component(
    version: str, body: AddComponentRequest, actor: Contributor, db: Db
) -> ReleaseComponentOut:
    entry = component_service.add(
        db,
        actor,
        version,
        body.component_id,
        all_destinations=body.all_destinations,
        destination_ids=body.destination_ids,
    )
    out = _entry_out(db, entry)
    db.commit()
    return out


@router.put("/{version}/components/{entry_id}/destinations")
def set_component_destinations(
    version: str,
    entry_id: uuid.UUID,
    body: SetComponentDestinationsRequest,
    actor: Contributor,
    db: Db,
) -> ReleaseComponentOut:
    entry = runbook_service.set_component_destinations(
        db,
        actor,
        version,
        entry_id,
        all_destinations=body.all_destinations,
        destination_ids=body.destination_ids,
    )
    out = _entry_out(db, entry)
    db.commit()
    return out


@router.delete("/{version}/components/{entry_id}", status_code=204)
def remove_component(version: str, entry_id: uuid.UUID, actor: Contributor, db: Db) -> Response:
    component_service.remove(db, actor, version, entry_id)
    db.commit()
    return Response(status_code=204)
