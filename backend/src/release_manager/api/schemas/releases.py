import uuid
from collections.abc import Callable
from datetime import date, datetime
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator
from pydantic_core import PydanticCustomError

from release_manager.api.schemas.runbooks import (
    CATALOGUE_DESTINATION_IDS,
    MAX_DESTINATION_IDS,
    ComponentScopeRequest,
    EntryDestinationOut,
    ReleaseDestinationOut,
    destination_ids_field,
)
from release_manager.domain.catalogue import DeploymentMethod
from release_manager.domain.releases import (
    BRANCH_MAX,
    LINK_LABEL_MAX,
    LINK_URL_MAX,
    REASON_MAX,
    SUMMARY_MAX,
    VERSION_MAX,
    VERSION_PATTERN,
    InvalidReleaseText,
    ReleaseStatus,
    check_summary,
    normalize_branch,
    normalize_link_label,
    normalize_link_url,
    normalize_reason,
    normalize_version,
)
from release_manager.domain.step_status import DestinationStatus
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.release import Release, ReleaseComponent, ReleaseLink
from release_manager.models.runbook import ReleaseDestination
from release_manager.models.user import User

# Bounds the request size only; a release has far fewer components.
MAX_CREATE_COMPONENTS = 500


def _friendly(normalize: Callable[[str], str], error_type: str) -> BeforeValidator:
    """Run the shared rule and surface its message verbatim (no 'Value error, ' prefix)."""

    def check(value: Any) -> Any:
        if not isinstance(value, str):
            return value  # the str type check reports it
        try:
            return normalize(value)
        except InvalidReleaseText as exc:
            raise PydanticCustomError(error_type, str(exc)) from None

    return BeforeValidator(check)


# The Field constraints are redundant with the validators but keep the OpenAPI schema precise.
Version = Annotated[
    str,
    _friendly(normalize_version, "version_invalid"),
    Field(min_length=1, max_length=VERSION_MAX, pattern=VERSION_PATTERN),
]
GitBranch = Annotated[
    str, _friendly(normalize_branch, "git_branch_invalid"), Field(max_length=BRANCH_MAX)
]
SummaryMd = Annotated[
    str, _friendly(check_summary, "summary_md_invalid"), Field(max_length=SUMMARY_MAX)
]
Reason = Annotated[
    str, _friendly(normalize_reason, "reason_invalid"), Field(min_length=1, max_length=REASON_MAX)
]
LinkLabel = Annotated[
    str,
    _friendly(normalize_link_label, "label_invalid"),
    Field(min_length=1, max_length=LINK_LABEL_MAX),
]
LinkUrl = Annotated[
    str, _friendly(normalize_link_url, "url_invalid"), Field(min_length=1, max_length=LINK_URL_MAX)
]


class CreateReleaseDestinationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    destination_id: uuid.UUID = Field(
        description="Catalogue destination id (GET /api/v1/destinations)."
    )
    # Any valid date, past included.
    planned_on: date | None = None


class CreateReleaseComponentRequest(ComponentScopeRequest):
    component_id: uuid.UUID
    # Same scope shape, but in the catalogue's id space: at create the release destinations
    # are made in the same request, so the client can't know their ids.
    destination_ids: list[uuid.UUID] = destination_ids_field(
        f"{CATALOGUE_DESTINATION_IDS} Each must also be one of the request's destinations. "
        "Used only when all_destinations is false."
    )


class CreateReleaseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Version
    git_branch: GitBranch = ""
    summary_md: SummaryMd = ""
    # Must be an active Admin or Release Admin.
    owner_id: uuid.UUID
    # Each is added to the release with its runbook, in destination-name order.
    destinations: list[CreateReleaseDestinationRequest] = Field(
        default_factory=list, max_length=MAX_DESTINATION_IDS
    )
    # Added in component-name order, after the destinations, whatever order is sent.
    components: list[CreateReleaseComponentRequest] = Field(
        default_factory=list, max_length=MAX_CREATE_COMPONENTS
    )


class UpdateReleaseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    git_branch: GitBranch | None = None
    summary_md: SummaryMd | None = None
    # Must be an active Admin or Release Admin when sent; omit to keep the current owner.
    owner_id: uuid.UUID | None = None

    @field_validator("git_branch", "summary_md", "owner_id")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        # Omit a field to leave it unchanged; an explicit null is a client error.
        if value is None:
            raise ValueError("This field cannot be null.")
        return value


class CompleteReleaseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int


class TransitionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    reason: Reason


class CreateLinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: LinkLabel
    url: LinkUrl


class UpdateLinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: LinkLabel | None = None
    url: LinkUrl | None = None

    @field_validator("label", "url")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("This field cannot be null.")
        return value


class AddComponentRequest(ComponentScopeRequest):
    component_id: uuid.UUID


class PersonOut(BaseModel):
    id: uuid.UUID
    display_name: str

    @classmethod
    def from_user(cls, user: User) -> "PersonOut":
        return cls(id=user.id, display_name=user.display_name)


class LinkOut(BaseModel):
    id: uuid.UUID
    label: str
    url: str

    @classmethod
    def from_link(cls, link: ReleaseLink) -> "LinkOut":
        return cls(id=link.id, label=link.label, url=link.url)


class EntryComponentOut(BaseModel):
    id: uuid.UUID
    name: str
    deployment_method: DeploymentMethod | None
    is_active: bool
    team: str


class ReleaseComponentOut(BaseModel):
    id: uuid.UUID
    component: EntryComponentOut
    added_by: PersonOut
    added_at: datetime
    all_destinations: bool
    # The entry's limited scope, by name; empty when it goes to all destinations.
    destinations: list[EntryDestinationOut]

    @classmethod
    def from_entry(
        cls,
        entry: ReleaseComponent,
        component: Component,
        added_by: User,
        destinations: list[tuple[ReleaseDestination, Destination]],
    ) -> "ReleaseComponentOut":
        return cls(
            id=entry.id,
            component=EntryComponentOut(
                id=component.id,
                name=component.name,
                deployment_method=(
                    None
                    if component.deployment_method is None
                    else DeploymentMethod(component.deployment_method)
                ),
                is_active=component.is_active,
                team=component.team,
            ),
            added_by=PersonOut.from_user(added_by),
            added_at=entry.added_at,
            all_destinations=entry.all_destinations,
            destinations=[EntryDestinationOut.from_row(rd, d) for rd, d in destinations],
        )


class DestinationSummaryOut(BaseModel):
    code: str
    status: DestinationStatus
    # Done plus skipped steps.
    done_count: int
    total_count: int
    planned_on: date | None


class ReleaseSummaryOut(BaseModel):
    version: str
    status: ReleaseStatus
    git_branch: str
    owner: PersonOut
    component_count: int
    created_at: datetime
    updated_at: datetime
    # In destination name order.
    destinations: list[DestinationSummaryOut]


class ReleaseOut(BaseModel):
    version: str
    status: ReleaseStatus
    git_branch: str
    summary_md: str
    links: list[LinkOut]
    components: list[ReleaseComponentOut]
    destinations: list[ReleaseDestinationOut]
    status_reason: str | None
    created_at: datetime
    created_by: PersonOut
    # May have lost eligibility since being chosen; it stays until someone changes it.
    owner: PersonOut
    updated_at: datetime
    row_version: int
    # Set by Mark complete, cleared by Reopen.
    completed_at: datetime | None
    completed_by: PersonOut | None
    # Every destination is completed (at least one). Independent of the release status:
    # the client decides whether to offer Mark complete.
    can_complete: bool

    @classmethod
    def from_release(
        cls,
        release: Release,
        *,
        links: list[ReleaseLink],
        components: list[ReleaseComponentOut],
        destinations: list[ReleaseDestinationOut],
        created_by: User,
        owner: User,
        completed_by: User | None,
        can_complete: bool,
    ) -> "ReleaseOut":
        return cls(
            version=release.version,
            status=ReleaseStatus(release.status),
            git_branch=release.git_branch,
            summary_md=release.summary_md,
            links=[LinkOut.from_link(link) for link in links],
            components=components,
            destinations=destinations,
            status_reason=release.status_reason,
            created_at=release.created_at,
            created_by=PersonOut.from_user(created_by),
            owner=PersonOut.from_user(owner),
            updated_at=release.updated_at,
            row_version=release.row_version,
            completed_at=release.completed_at,
            completed_by=None if completed_by is None else PersonOut.from_user(completed_by),
            can_complete=can_complete,
        )
