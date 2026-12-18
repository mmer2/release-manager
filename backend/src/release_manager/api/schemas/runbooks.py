import uuid
from datetime import date, datetime
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator
from pydantic_core import PydanticCustomError

from release_manager.api.schemas.runbook_template import _friendly
from release_manager.domain.catalogue import DeploymentMethod
from release_manager.domain.releases import LINK_URL_MAX, InvalidReleaseText, ReleaseStatus
from release_manager.domain.runbook_template import MARKDOWN_MAX, TITLE_MAX, TITLE_MIN
from release_manager.domain.runbooks import (
    RunbookPhase,
    StepSource,
    check_markdown,
    normalize_pipeline_url,
    normalize_title,
)
from release_manager.domain.step_status import (
    DestinationProgress,
    DestinationStatus,
    StepStatus,
    has_started,
)
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.runbook import ReleaseDestination, RunbookStep
from release_manager.models.user import User

# Generous cap: a release has a handful of destinations; this only bounds the request size.
MAX_DESTINATION_IDS = 100
MAX_ORDER_IDS = 500


RELEASE_DESTINATION_IDS = (
    "Release destination ids (ReleaseOut.destinations[].id), not catalogue ids."
)
CATALOGUE_DESTINATION_IDS = (
    "Catalogue destination ids (GET /api/v1/destinations), not release destination ids: "
    "the release's destinations don't exist yet."
)


def destination_ids_field(meaning: str, **kw: Any) -> Any:
    """`destination_ids` documented where declared, so the meaning reaches schema.ts."""
    return Field(
        default_factory=list,
        max_length=MAX_DESTINATION_IDS,
        description=meaning,
        **kw,
    )


ALL_DESTINATIONS_DESCRIPTION = (
    "True: every destination of the release, including ones added later; "
    "destination_ids is ignored. False: exactly destination_ids, where an empty list "
    "means no destination."
)


def all_destinations_field() -> Any:
    return Field(default=True, description=ALL_DESTINATIONS_DESCRIPTION)


class ComponentScopeRequest(BaseModel):
    """Where a component entry goes. Shared by add-component, the scope PUT and create."""

    model_config = ConfigDict(extra="forbid")

    all_destinations: bool = all_destinations_field()
    destination_ids: list[uuid.UUID] = destination_ids_field(
        f"{RELEASE_DESTINATION_IDS} Used only when all_destinations is false."
    )


def _markdown(field: str) -> Any:
    def check(raw: str) -> str:
        return check_markdown(raw, field=field)

    return check


# Slice 2's title and Markdown rules and messages. Placeholders are not checked: in a release
# step they are ordinary text.
StepTitle = Annotated[
    str,
    _friendly(normalize_title, "title_invalid"),
    Field(min_length=TITLE_MIN, max_length=TITLE_MAX),
]
Instructions = Annotated[
    str,
    _friendly(_markdown("instructions_md"), "instructions_invalid"),
    Field(max_length=MARKDOWN_MAX),
]
Notes = Annotated[
    str,
    _friendly(_markdown("notes_md"), "notes_invalid"),
    Field(max_length=MARKDOWN_MAX),
]


class AddReleaseDestinationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    destination_id: uuid.UUID
    planned_on: date | None = None


class UpdateReleaseDestinationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Required, and the one deliberate exception to the no-null rule: an explicit null means
    # "clear the planned date". Omitting the field is a 422, not a clear.
    planned_on: date | None


class SetComponentDestinationsRequest(ComponentScopeRequest):
    """Replaces the entry's scope. The flag is required here, unlike on add and create: a
    replace that omitted it would silently widen the entry to every destination."""

    all_destinations: bool = Field(description=ALL_DESTINATIONS_DESCRIPTION)


class DestinationRefOut(BaseModel):
    id: uuid.UUID
    name: str
    code: str
    is_active: bool

    @classmethod
    def from_destination(cls, destination: Destination) -> "DestinationRefOut":
        return cls(
            id=destination.id,
            name=destination.name,
            code=destination.code,
            is_active=destination.is_active,
        )


class ProgressFields(BaseModel):
    """A release destination's derived progress (DestinationProgress), flattened in."""

    status: DestinationStatus
    # Done plus skipped steps.
    done_count: int
    total_count: int
    started_at: datetime | None
    # Only once every step is done or skipped.
    completed_at: datetime | None

    @staticmethod
    def progress_fields(progress: DestinationProgress) -> dict[str, Any]:
        return {
            "status": progress.status,
            "done_count": progress.done_count,
            "total_count": progress.total_count,
            "started_at": progress.started_at,
            "completed_at": progress.completed_at,
        }


class ReleaseDestinationOut(ProgressFields):
    id: uuid.UUID
    destination: DestinationRefOut
    planned_on: date | None

    @classmethod
    def from_row(
        cls, rd: ReleaseDestination, destination: Destination, progress: DestinationProgress
    ) -> "ReleaseDestinationOut":
        return cls(
            id=rd.id,
            destination=DestinationRefOut.from_destination(destination),
            planned_on=rd.planned_on,
            **cls.progress_fields(progress),
        )


class EntryDestinationOut(BaseModel):
    """A release destination a component entry is limited to; `id` is the release destination's."""

    id: uuid.UUID
    name: str
    code: str

    @classmethod
    def from_row(cls, rd: ReleaseDestination, destination: Destination) -> "EntryDestinationOut":
        return cls(id=rd.id, name=destination.name, code=destination.code)


class AddRunbookStepRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: StepTitle
    instructions_md: Instructions = ""
    notes_md: Notes = ""
    destination_ids: list[uuid.UUID] = destination_ids_field(
        f"{RELEASE_DESTINATION_IDS} Empty means every destination."
    )


def _check_pipeline_url(value: Any) -> Any:
    # The release-link rule raises InvalidReleaseText; surface its message verbatim. Not the
    # releases schema's helper: that module imports this one.
    if not isinstance(value, str):
        return value  # the str type check reports it
    try:
        return normalize_pipeline_url(value)
    except InvalidReleaseText as exc:
        raise PydanticCustomError("url_invalid", str(exc)) from None


PipelineUrl = Annotated[str, BeforeValidator(_check_pipeline_url), Field(max_length=LINK_URL_MAX)]


class UpdateRunbookStepRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    title: StepTitle | None = None
    instructions_md: Instructions | None = None
    notes_md: Notes | None = None
    # Deploy steps of Azure DevOps components only; "" clears it.
    pipeline_url: PipelineUrl | None = None

    @field_validator("title", "instructions_md", "notes_md", "pipeline_url")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        # Omit a field to leave it unchanged; an explicit null is a client error.
        if value is None:
            raise ValueError("This field cannot be null.")
        return value


class ReorderRunbookRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    release_destination_id: uuid.UUID
    phase: RunbookPhase
    ids: list[uuid.UUID] = Field(max_length=MAX_ORDER_IDS)
    # The order the client rendered; a mismatch means someone else changed the phase since.
    expected_ids: list[uuid.UUID] = Field(max_length=MAX_ORDER_IDS)


class StepStatusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The status the client saw; a mismatch means someone else moved the step first.
    from_: StepStatus = Field(alias="from")
    to: StepStatus
    # Required (1-500 characters after trimming) for skipped and failed; must be absent or
    # blank for every other target. Checked in the service, after the transition rule.
    reason: str | None = None


class StepNotesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    notes_md: Notes
    row_version: int


class StepComponentOut(BaseModel):
    id: uuid.UUID
    name: str
    # Which steps take a pipeline URL: Deploy steps of azure_devops_pipeline components.
    deployment_method: DeploymentMethod | None


class StepPersonOut(BaseModel):
    id: uuid.UUID
    display_name: str


def _person(user: User) -> StepPersonOut:
    return StepPersonOut(id=user.id, display_name=user.display_name)


class StampOut(BaseModel):
    at: datetime
    by: StepPersonOut

    @classmethod
    def maybe(cls, at: datetime | None, by: User | None) -> "StampOut | None":
        if at is None or by is None:
            return None
        return cls(at=at, by=_person(by))


class RunbookStepOut(BaseModel):
    id: uuid.UUID
    phase: RunbookPhase
    title: str
    instructions_md: str
    notes_md: str
    # This destination's pipeline run; "" when unset or the step takes none.
    pipeline_url: str
    source: StepSource
    # The catalogue component, for Deploy steps; null for template and ad hoc steps.
    component: StepComponentOut | None
    added_by: StepPersonOut
    row_version: int
    status: StepStatus
    # Why the step is skipped or failed; null in every other status.
    status_reason: str | None
    started: StampOut | None
    completed: StampOut | None
    # The most recent failure; kept after the step is retried, resolved or undone.
    last_failed: StampOut | None
    last_failure_reason: str | None
    # Who last changed the notes, and when; null while there are none (or before it was kept).
    notes_updated: StampOut | None
    # Not started, or failure history: removal is refused once this is true.
    has_started: bool

    @classmethod
    def from_row(
        cls,
        step: RunbookStep,
        component: Component | None,
        added_by: User,
        *,
        # Required, so a caller can't silently drop the stamps (StepRow carries them all).
        started_by: User | None,
        completed_by: User | None,
        last_failed_by: User | None,
        notes_updated_by: User | None,
    ) -> "RunbookStepOut":
        status = StepStatus(step.status)
        return cls(
            id=step.id,
            phase=RunbookPhase(step.phase),
            title=step.title,
            instructions_md=step.instructions_md,
            notes_md=step.notes_md,
            pipeline_url=step.pipeline_url,
            source=StepSource(step.source),
            component=(
                None
                if component is None
                else StepComponentOut(
                    id=component.id,
                    name=component.name,
                    deployment_method=(
                        None
                        if component.deployment_method is None
                        else DeploymentMethod(component.deployment_method)
                    ),
                )
            ),
            added_by=_person(added_by),
            row_version=step.row_version,
            status=status,
            status_reason=step.status_reason,
            started=StampOut.maybe(step.started_at, started_by),
            completed=StampOut.maybe(step.completed_at, completed_by),
            last_failed=StampOut.maybe(step.last_failed_at, last_failed_by),
            last_failure_reason=step.last_failure_reason,
            notes_updated=StampOut.maybe(step.notes_updated_at, notes_updated_by),
            has_started=has_started(status, step.last_failed_at),
        )


class RunbookPhasesOut(BaseModel):
    pre_deployment: list[RunbookStepOut]
    deployment: list[RunbookStepOut]
    post_deployment: list[RunbookStepOut]


class RunbookDestinationOut(ProgressFields):
    id: uuid.UUID
    destination: DestinationRefOut
    planned_on: date | None
    phases: RunbookPhasesOut


class RunbookOut(BaseModel):
    destinations: list[RunbookDestinationOut]


class DestinationProgressOut(ProgressFields):
    # The release destination's id.
    id: uuid.UUID

    @classmethod
    def from_progress(cls, progress: DestinationProgress) -> "DestinationProgressOut":
        return cls(id=progress.id, **cls.progress_fields(progress))


class StepReleaseStateOut(BaseModel):
    status: ReleaseStatus
    row_version: int


class StepStatusOut(BaseModel):
    step: RunbookStepOut
    destination: DestinationProgressOut
    release: StepReleaseStateOut
