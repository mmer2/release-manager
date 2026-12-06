"""One-step release creation: the release, its destinations and its components together.

A separate module because it builds on releases, runbooks and release_components, and those
import releases. Everything runs in the caller's transaction, so any error leaves nothing.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.domain.releases import (
    CHOOSE_ACTIVE_COMPONENT_MESSAGE,
    DUPLICATE_COMPONENT_MESSAGE,
    OWNER_MESSAGE,
)
from release_manager.domain.runbooks import (
    CHOOSE_ACTIVE_DESTINATIONS_MESSAGE,
    CHOOSE_RELEASE_DESTINATIONS_MESSAGE,
)
from release_manager.errors import ValidationFailed
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.release import Release
from release_manager.models.user import User
from release_manager.services import release_components, releases, runbooks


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
    db: Session, destination_ids: Sequence[uuid.UUID]
) -> tuple[list[Destination], list[dict[str, str]]]:
    wanted = set(destination_ids)
    found = (
        list(db.scalars(select(Destination).where(Destination.id.in_(wanted)))) if wanted else []
    )
    ok = (
        len(wanted) == len(destination_ids)
        and len(found) == len(wanted)
        and all(d.is_active for d in found)
    )
    return found, [] if ok else [_field("destination_ids", CHOOSE_ACTIVE_DESTINATIONS_MESSAGE)]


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
    git_branch: str,
    summary_md: str,
    owner_id: uuid.UUID,
    destination_ids: Sequence[uuid.UUID] = (),
    components: Sequence[ComponentChoice] = (),
) -> Release:
    """Create a release, add its destinations (generating their runbooks), then its components.

    The whole request is validated before the first write, so field errors carry the request's
    own paths (`components.<i>.component_id`) rather than the per-route ones.
    """
    errors = _check_owner(db, owner_id)
    destinations, destination_errors = _check_destinations(db, destination_ids)
    errors += destination_errors
    chosen, component_errors = _check_components(db, components, destination_ids)
    errors += component_errors
    if errors:
        raise ValidationFailed(errors[0]["message"], fields=errors)

    release = releases.create(
        db,
        actor,
        version=version,
        git_branch=git_branch,
        summary_md=summary_md,
        owner_id=owner_id,
    )
    rd_ids: dict[uuid.UUID, uuid.UUID] = {}
    for destination in sorted(destinations, key=lambda d: (d.name.lower(), d.id)):
        rd, _ = runbooks.add_destination(db, actor, release.version, destination.id, None)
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
