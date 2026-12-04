import uuid
from datetime import date
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from release_manager.api.schemas.runbook_template import _friendly
from release_manager.domain.runbook_template import MARKDOWN_MAX, TITLE_MAX, TITLE_MIN
from release_manager.domain.runbooks import (
    RunbookPhase,
    StepSource,
    check_markdown,
    normalize_title,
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


class ReleaseDestinationOut(BaseModel):
    id: uuid.UUID
    destination: DestinationRefOut
    planned_on: date | None

    @classmethod
    def from_row(cls, rd: ReleaseDestination, destination: Destination) -> "ReleaseDestinationOut":
        return cls(
            id=rd.id,
            destination=DestinationRefOut.from_destination(destination),
            planned_on=rd.planned_on,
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


class UpdateRunbookStepRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    title: StepTitle | None = None
    instructions_md: Instructions | None = None
    notes_md: Notes | None = None

    @field_validator("title", "instructions_md", "notes_md")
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


class StepComponentOut(BaseModel):
    id: uuid.UUID
    name: str


class StepPersonOut(BaseModel):
    id: uuid.UUID
    display_name: str


class RunbookStepOut(BaseModel):
    id: uuid.UUID
    phase: RunbookPhase
    title: str
    instructions_md: str
    notes_md: str
    source: StepSource
    # The catalogue component, for Deploy steps; null for template and ad hoc steps.
    component: StepComponentOut | None
    added_by: StepPersonOut
    row_version: int

    @classmethod
    def from_row(
        cls, step: RunbookStep, component: Component | None, added_by: User
    ) -> "RunbookStepOut":
        return cls(
            id=step.id,
            phase=RunbookPhase(step.phase),
            title=step.title,
            instructions_md=step.instructions_md,
            notes_md=step.notes_md,
            source=StepSource(step.source),
            component=(
                None
                if component is None
                else StepComponentOut(id=component.id, name=component.name)
            ),
            added_by=StepPersonOut(id=added_by.id, display_name=added_by.display_name),
            row_version=step.row_version,
        )


class RunbookPhasesOut(BaseModel):
    pre_deployment: list[RunbookStepOut]
    deployment: list[RunbookStepOut]
    post_deployment: list[RunbookStepOut]


class RunbookDestinationOut(BaseModel):
    id: uuid.UUID
    destination: DestinationRefOut
    planned_on: date | None
    phases: RunbookPhasesOut


class RunbookOut(BaseModel):
    destinations: list[RunbookDestinationOut]
