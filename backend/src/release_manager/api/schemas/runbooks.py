import uuid
from datetime import date

from pydantic import BaseModel, ConfigDict, Field

from release_manager.models.destination import Destination
from release_manager.models.runbook import ReleaseDestination

# Generous cap: a release has a handful of destinations; this only bounds the request size.
MAX_DESTINATION_IDS = 100


class AddReleaseDestinationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    destination_id: uuid.UUID
    planned_on: date | None = None


class UpdateReleaseDestinationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Required, and the one deliberate exception to the no-null rule: an explicit null means
    # "clear the planned date". Omitting the field is a 422, not a clear.
    planned_on: date | None


class SetComponentDestinationsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Release destination ids (not catalogue destination ids). Empty means every destination.
    destination_ids: list[uuid.UUID] = Field(max_length=MAX_DESTINATION_IDS)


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
