"""One-step release creation: the release, its destinations and its components together.

A separate module because it builds on releases, runbooks and release_components, and those
import releases. Everything runs in the caller's transaction, so any error leaves nothing.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.domain.releases import (
    CHOOSE_ACTIVE_COMPONENT_MESSAGE,
    DUPLICATE_COMPONENT_MESSAGE,
    OWNER_MESSAGE,
)
from release_manager.domain.runbooks import (
    CHOOSE_ACTIVE_DESTINATION_MESSAGE,
    CHOOSE_RELEASE_DESTINATIONS_MESSAGE,
    destination_already_added_message,
)
from release_manager.errors import ValidationFailed
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.release import Release
from release_manager.models.user import User
from release_manager.services import release_components, releases, runbooks


@dataclass(frozen=True)
class DestinationChoice:
    destination_id: uuid.UUID
    # Any valid date, past included: a release can be recorded after the fact.
    planned_on: date | None = None


@dataclass(frozen=True)
class ComponentChoice:
    component_id: uuid.UUID
    all_destinations: bool = True
    # Catalogue destination ids; used only when all_destinations is false.
    destination_ids: Sequence[uuid.UUID] = field(default_factory=tuple)


def _field(path: str, message: str) -> dict[str, str]:
    return {"field": path, "message": message}


def _check_owner(db: Session, owner_id: uuid.UUID) -> list[dict[str, str]]:
    if releases.find_eligible_owner(db, owner_id) is None:
        return [_field("owner_id", OWNER_MESSAGE)]
    return []


def _check_destinations(
    db: Session, choices: Sequence[DestinationChoice]
) -> tuple[list[tuple[DestinationChoice, Destination]], list[dict[str, str]]]:
    wanted = {c.destination_id for c in choices}
    by_id = (
        {d.id: d for d in db.scalars(select(Destination).where(Destination.id.in_(wanted)))}
        if wanted
        else {}
    )
    valid: list[tuple[DestinationChoice, Destination]] = []
    errors: list[dict[str, str]] = []
    seen: set[uuid.UUID] = set()
    for index, choice in enumerate(choices):
        path = f"destinations.{index}.destination_id"
        destination = by_id.get(choice.destination_id)
        if destination is None or not destination.is_active:
            errors.append(_field(path, CHOOSE_ACTIVE_DESTINATION_MESSAGE))
        elif choice.destination_id in seen:
            # On the repeat, not the first row: the first one is the row the user meant.
            errors.append(_field(path, destination_already_added_message(destination.name)))
        else:
            valid.append((choice, destination))
        seen.add(choice.destination_id)
    return valid, errors


def _check_components(
    db: Session, choices: Sequence[ComponentChoice], destination_ids: Sequence[uuid.UUID]
) -> tuple[list[tuple[ComponentChoice, Component]], list[dict[str, str]]]:
    wanted = {c.component_id for c in choices}
    by_id = (
        {c.id: c for c in db.scalars(select(Component).where(Component.id.in_(wanted)))}
        if wanted
        else {}
    )
    in_release = set(destination_ids)
    valid: list[tuple[ComponentChoice, Component]] = []
    errors: list[dict[str, str]] = []
    seen: set[uuid.UUID] = set()
    for index, choice in enumerate(choices):
        prefix = f"components.{index}"
        component = by_id.get(choice.component_id)
        if component is None or not component.is_active:
            errors.append(_field(f"{prefix}.component_id", CHOOSE_ACTIVE_COMPONENT_MESSAGE))
        elif choice.component_id in seen:
            errors.append(_field(f"{prefix}.component_id", DUPLICATE_COMPONENT_MESSAGE))
        else:
            valid.append((choice, component))
        seen.add(choice.component_id)
        if not choice.all_destinations and not set(choice.destination_ids) <= in_release:
            errors.append(_field(f"{prefix}.destination_ids", CHOOSE_RELEASE_DESTINATIONS_MESSAGE))
    return valid, errors


def create_release(
    db: Session,
    actor: User,
    *,
    version: str,
    summary_md: str,
    owner_id: uuid.UUID,
    branch: str | None = None,
    destinations: Sequence[DestinationChoice] = (),
    components: Sequence[ComponentChoice] = (),
) -> Release:
    """Create a release, add its destinations (generating their runbooks), then its components.

    The whole request is validated before the first write, so field errors carry the request's
    own paths (`components.<i>.component_id`) rather than the per-route ones.
    """
    errors = _check_owner(db, owner_id)
    chosen_destinations, destination_errors = _check_destinations(db, destinations)
    errors += destination_errors
    in_release = [c.destination_id for c in destinations]
    chosen, component_errors = _check_components(db, components, in_release)
    errors += component_errors
    if errors:
        raise ValidationFailed(errors[0]["message"], fields=errors)

    release = releases.create(
        db,
        actor,
        version=version,
        summary_md=summary_md,
        owner_id=owner_id,
        branch=branch,
    )
    rd_ids: dict[uuid.UUID, uuid.UUID] = {}
    for dest_choice, destination in sorted(
        chosen_destinations, key=lambda pair: (pair[1].name.lower(), pair[1].id)
    ):
        rd, _ = runbooks.add_destination(
            db, actor, release.version, destination.id, dest_choice.planned_on
        )
        rd_ids[destination.id] = rd.id
    for choice, component in sorted(chosen, key=lambda pair: (pair[1].name.lower(), pair[1].id)):
        release_components.add(
            db,
            actor,
            release.version,
            component.id,
            all_destinations=choice.all_destinations,
            destination_ids=(
                [] if choice.all_destinations else [rd_ids[i] for i in choice.destination_ids]
            ),
        )
    return release
