import uuid
from collections.abc import Callable
from datetime import datetime
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator
from pydantic_core import PydanticCustomError

from release_manager.domain.catalogue import (
    DEPLOYMENT_ORDER_MAX,
    DEPLOYMENT_ORDER_MESSAGE,
    DEPLOYMENT_ORDER_MIN,
    DESCRIPTION_MAX,
    GITHUB_REPO_MAX,
    NAME_MAX,
    NAME_MIN,
    TEAM_MAX,
    DeploymentMethod,
    InvalidCatalogueText,
    normalize_code,
    normalize_description,
    normalize_github_repo,
    normalize_name,
    normalize_team,
)
from release_manager.models.component import Component
from release_manager.models.destination import Destination


def _friendly(normalize: Callable[[str], str], error_type: str) -> BeforeValidator:
    """Run the shared rule and surface its message verbatim (no 'Value error, ' prefix)."""

    def check(value: Any) -> Any:
        if not isinstance(value, str):
            return value  # the str type check reports it
        try:
            return normalize(value)
        except InvalidCatalogueText as exc:
            raise PydanticCustomError(error_type, str(exc)) from None

    return BeforeValidator(check)


# The Field constraints are redundant with the validators but keep the OpenAPI schema precise.
CatalogueName = Annotated[
    str,
    _friendly(normalize_name, "name_invalid"),
    Field(min_length=NAME_MIN, max_length=NAME_MAX),
]
CatalogueDescription = Annotated[
    str,
    _friendly(normalize_description, "description_invalid"),
    Field(max_length=DESCRIPTION_MAX),
]

CatalogueTeam = Annotated[
    str,
    _friendly(normalize_team, "team_invalid"),
    Field(max_length=TEAM_MAX),
]

CatalogueGitHubRepo = Annotated[
    str,
    _friendly(normalize_github_repo, "github_repo_invalid"),
    Field(max_length=GITHUB_REPO_MAX),
]


def _whole_order(value: Any) -> Any:
    # Exactly int: bool is a subclass, and pydantic would otherwise accept "3" and 3.0.
    if type(value) is not int or not DEPLOYMENT_ORDER_MIN <= value <= DEPLOYMENT_ORDER_MAX:
        raise PydanticCustomError("deployment_order_invalid", DEPLOYMENT_ORDER_MESSAGE)
    return value


CatalogueDeploymentOrder = Annotated[
    int,
    BeforeValidator(_whole_order),
    Field(ge=DEPLOYMENT_ORDER_MIN, le=DEPLOYMENT_ORDER_MAX),
]


DestinationCode = Annotated[str, _friendly(normalize_code, "code_invalid")]


class CreateComponentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: CatalogueName
    description: CatalogueDescription = ""
    deployment_method: DeploymentMethod
    team: CatalogueTeam = ""
    github_repo: CatalogueGitHubRepo = ""
    deployment_order: CatalogueDeploymentOrder | None = None


class UpdateComponentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    name: CatalogueName | None = None
    description: CatalogueDescription | None = None
    deployment_method: DeploymentMethod | None = None
    team: CatalogueTeam | None = None
    github_repo: CatalogueGitHubRepo | None = None
    # Unlike the others, null means something here: no set order. Omit it to leave it unchanged.
    deployment_order: CatalogueDeploymentOrder | None = None
    is_active: bool | None = None

    @field_validator("name", "description", "deployment_method", "team", "github_repo", "is_active")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        # Omit a field to leave it unchanged; an explicit null is a client error.
        if value is None:
            raise ValueError("This field cannot be null.")
        return value


class ComponentOut(BaseModel):
    id: uuid.UUID
    name: str
    description: str
    deployment_method: DeploymentMethod | None
    team: str
    github_repo: str
    deployment_order: int | None
    is_active: bool
    created_at: datetime
    row_version: int

    @classmethod
    def from_component(cls, component: Component) -> "ComponentOut":
        return cls(
            id=component.id,
            name=component.name,
            description=component.description,
            deployment_method=(
                None
                if component.deployment_method is None
                else DeploymentMethod(component.deployment_method)
            ),
            team=component.team,
            github_repo=component.github_repo,
            deployment_order=component.deployment_order,
            is_active=component.is_active,
            created_at=component.created_at,
            row_version=component.row_version,
        )


class CreateDestinationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: CatalogueName
    code: DestinationCode


class UpdateDestinationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    name: CatalogueName | None = None
    code: DestinationCode | None = None
    is_active: bool | None = None

    @field_validator("name", "code", "is_active")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        # Omit a field to leave it unchanged; an explicit null is a client error.
        if value is None:
            raise ValueError("This field cannot be null.")
        return value


class DestinationOut(BaseModel):
    id: uuid.UUID
    name: str
    code: str
    is_active: bool
    created_at: datetime
    row_version: int

    @classmethod
    def from_destination(cls, destination: Destination) -> "DestinationOut":
        return cls(
            id=destination.id,
            name=destination.name,
            code=destination.code,
            is_active=destination.is_active,
            created_at=destination.created_at,
            row_version=destination.row_version,
        )
