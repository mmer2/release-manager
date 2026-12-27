import uuid
from collections.abc import Callable
from datetime import date, datetime
from typing import Annotated, Any, Literal, cast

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
    LINK_URL_MAX,
    REASON_MAX,
    SUMMARY_MAX,
    VERSION_MAX,
    VERSION_PATTERN,
    InvalidReleaseText,
    ReleaseStatus,
    check_summary,
    normalize_branch,
    normalize_reason,
    normalize_version,
    parse_pull_request_url,
)
from release_manager.domain.step_status import DestinationStatus
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.release import Release, ReleaseComponent, ReleasePullRequest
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
SummaryMd = Annotated[
    str, _friendly(check_summary, "summary_md_invalid"), Field(max_length=SUMMARY_MAX)
]
Branch = Annotated[
    str, _friendly(normalize_branch, "branch_invalid"), Field(min_length=1, max_length=BRANCH_MAX)
]
Reason = Annotated[
    str, _friendly(normalize_reason, "reason_invalid"), Field(min_length=1, max_length=REASON_MAX)
]


def _canonical_pull_request_url(raw: str) -> str:
    return parse_pull_request_url(raw).url


# Arrives as any view of the PR (/files, #comment) and leaves as the PR's own URL.
PullRequestUrl = Annotated[
    str,
    _friendly(_canonical_pull_request_url, "url_invalid"),
    Field(min_length=1, max_length=LINK_URL_MAX),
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
    summary_md: SummaryMd = ""
    # The Git branch detection looks for PRs from; omit (or null) to use the version.
    branch: Branch | None = None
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
    summary_md: SummaryMd | None = None
    # Must be an active Admin or Release Admin when sent; omit to keep the current owner.
    owner_id: uuid.UUID | None = None
    # The Git branch detection looks for PRs from; omit to keep the current one.
    branch: Branch | None = None

    @field_validator("summary_md", "owner_id", "branch")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        # Omit a field to leave it unchanged; an explicit null is a client error.
        if value is None:
            raise ValueError("This field cannot be null.")
        return value


class ReadinessRequest(BaseModel):
    """Mark ready, and Back to planning."""

    model_config = ConfigDict(extra="forbid")

    row_version: int


class CompleteReleaseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int


class TransitionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    reason: Reason


class PullRequestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # A GitHub pull request link: github.com/<org>/<repo>/pull/<number>.
    url: PullRequestUrl


class AddComponentRequest(ComponentScopeRequest):
    component_id: uuid.UUID


class PersonOut(BaseModel):
    id: uuid.UUID
    display_name: str

    @classmethod
    def from_user(cls, user: User) -> "PersonOut":
        return cls(id=user.id, display_name=user.display_name)


PullRequestStatus = Literal["open", "merged", "closed", "unknown"]


class PullRequestOut(BaseModel):
    id: uuid.UUID
    owner: str
    repo: str
    number: int
    url: str
    # From GitHub; null until first checked. "unknown": GitHub couldn't find it, or the token
    # can't see it.
    status: PullRequestStatus | None
    merged_at: datetime | None
    # detected: found on GitHub by the release's branch; it can be removed but not edited.
    source: Literal["manual", "detected"]

    @classmethod
    def from_row(cls, pr: ReleasePullRequest) -> "PullRequestOut":
        return cls(
            id=pr.id,
            owner=pr.owner,
            repo=pr.repo,
            number=pr.number,
            url=pr.url,
            status=cast(PullRequestStatus | None, pr.status),
            merged_at=pr.merged_at,
            source=cast(Literal["manual", "detected"], pr.source),
        )


class PrDetectionRepoOut(BaseModel):
    owner: str
    repo: str
    # null: not looked at yet. unknown: GitHub couldn't find the repo, or the token can't see it.
    result: Literal["ok", "unknown"] | None
    scanned_at: datetime | None
    # On the Always check list rather than (only) a component's repo.
    always_check: bool


class PrDetectionOut(BaseModel):
    enabled: bool
    # The repositories this release looks in, by name.
    repos: list[PrDetectionRepoOut]
    # Some PRs weren't added because the release is at its PR limit.
    limit_reached: bool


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
    branch: str
    status: ReleaseStatus
    owner: PersonOut
    component_count: int
    # PRs known to be open or closed without merging; 0 while there is no GitHub token.
    unmerged_pr_count: int
    created_at: datetime
    updated_at: datetime
    # Null unless the release is completed.
    completed_at: datetime | None
    # In destination name order.
    destinations: list[DestinationSummaryOut]


class ReleaseOut(BaseModel):
    version: str
    branch: str
    status: ReleaseStatus
    summary_md: str
    # In the order they were added.
    pull_requests: list[PullRequestOut]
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
    # off: no GitHub token, so no merge status is shown. stalled: the token stopped working or
    # can't be read; the last-known statuses stay but aren't updating.
    merge_check: Literal["off", "on", "stalled"]
    pr_detection: PrDetectionOut

    @classmethod
    def from_release(
        cls,
        release: Release,
        *,
        pull_requests: list[ReleasePullRequest],
        components: list[ReleaseComponentOut],
        destinations: list[ReleaseDestinationOut],
        created_by: User,
        owner: User,
        completed_by: User | None,
        can_complete: bool,
        merge_check: Literal["off", "on", "stalled"],
        pr_detection: PrDetectionOut,
    ) -> "ReleaseOut":
        return cls(
            version=release.version,
            branch=release.branch,
            status=ReleaseStatus(release.status),
            summary_md=release.summary_md,
            pull_requests=[PullRequestOut.from_row(pr) for pr in pull_requests],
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
            merge_check=merge_check,
            pr_detection=pr_detection,
        )
