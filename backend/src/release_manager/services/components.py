import uuid
from types import EllipsisType

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.domain import audit_actions
from release_manager.domain.catalogue import DeploymentMethod
from release_manager.errors import Conflict, NotFound
from release_manager.models.component import Component
from release_manager.models.user import User
from release_manager.services import audit

_NAME_INDEX = "uq_component_name_lower"


def _taken() -> Conflict:
    return Conflict("A component with that name already exists.", code="component_name_taken")


def _conflict_from(exc: IntegrityError) -> Conflict | None:
    """Map a lost race on the name index to its 409; None means a genuine, unrecognised error."""
    constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
    return _taken() if constraint == _NAME_INDEX else None


def _canonical_team(db: Session, team: str, exclude_id: uuid.UUID | None) -> str:
    """Reuse the spelling another component already has, so one team isn't split by case."""
    if not team:
        return team
    query = select(Component.team).where(func.lower(Component.team) == team.lower())
    if exclude_id is not None:
        query = query.where(Component.id != exclude_id)
    # Ordered so that pre-existing variant spellings always resolve to the same one.
    existing = db.scalars(query.order_by(func.lower(Component.name), Component.id).limit(1)).first()
    return team if existing is None else existing


def list_components(db: Session) -> list[Component]:
    return list(db.scalars(select(Component).order_by(func.lower(Component.name), Component.id)))


def create(
    db: Session,
    actor: User,
    *,
    name: str,
    description: str,
    deployment_method: DeploymentMethod,
    team: str = "",
    github_repo: str = "",
    deployment_order: int | None = None,
) -> Component:
    if db.scalar(select(Component.id).where(func.lower(Component.name) == name.lower())):
        raise _taken()
    team = _canonical_team(db, team, None)
    component = Component(
        name=name,
        description=description,
        deployment_method=deployment_method.value,
        team=team,
        github_repo=github_repo,
        deployment_order=deployment_order,
        is_active=True,
    )
    try:
        # Savepoint so a lost race on the unique index leaves the outer transaction usable.
        with db.begin_nested():
            db.add(component)
            db.flush()
    except IntegrityError as exc:
        conflict = _conflict_from(exc)
        if conflict is None:
            raise
        raise conflict from exc
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.COMPONENT_CREATED,
        entity_type="component",
        entity_id=str(component.id),
        changes={
            "name": name,
            "description": description,
            "deployment_method": deployment_method,
            "team": team,
            "github_repo": github_repo,
            "deployment_order": deployment_order,
        },
    )
    return component


def _lock_component(db: Session, component_id: uuid.UUID) -> Component:
    component = db.scalars(
        select(Component)
        .where(Component.id == component_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()
    if component is None:
        raise NotFound("Component not found.")
    return component


def update(
    db: Session,
    actor: User,
    component_id: uuid.UUID,
    *,
    row_version: int,
    name: str | None = None,
    description: str | None = None,
    deployment_method: DeploymentMethod | None = None,
    team: str | None = None,
    github_repo: str | None = None,
    deployment_order: int | None | EllipsisType = ...,
    is_active: bool | None = None,
) -> Component:
    """None leaves a field as it is, except deployment_order: None clears it and ... keeps it."""
    component = _lock_component(db, component_id)
    if component.row_version != row_version:
        raise Conflict(
            "This was changed by someone else. Reload and try again.",
            code="stale_row_version",
        )
    new_name = component.name if name is None else name
    new_description = component.description if description is None else description
    new_method = (
        component.deployment_method if deployment_method is None else deployment_method.value
    )
    new_team = component.team if team is None else _canonical_team(db, team, component.id)
    new_repo = component.github_repo if github_repo is None else github_repo
    new_order = component.deployment_order if deployment_order is ... else deployment_order
    new_active = component.is_active if is_active is None else is_active
    changes = audit.diff(
        {
            "name": component.name,
            "description": component.description,
            "deployment_method": component.deployment_method,
            "team": component.team,
            "github_repo": component.github_repo,
            "deployment_order": component.deployment_order,
            "is_active": component.is_active,
        },
        {
            "name": new_name,
            "description": new_description,
            "deployment_method": new_method,
            "team": new_team,
            "github_repo": new_repo,
            "deployment_order": new_order,
            "is_active": new_active,
        },
    )
    if not changes:
        return component
    if new_name.lower() != component.name.lower():
        clash = db.scalar(
            select(Component.id).where(
                func.lower(Component.name) == new_name.lower(), Component.id != component.id
            )
        )
        if clash is not None:
            raise _taken()
    component.name = new_name
    component.description = new_description
    component.deployment_method = new_method
    component.team = new_team
    component.github_repo = new_repo
    component.deployment_order = new_order
    component.is_active = new_active
    component.row_version += 1
    component.updated_at = utcnow()
    try:
        # Savepoint so a lost race on the unique index leaves the outer transaction usable.
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        conflict = _conflict_from(exc)
        if conflict is None:
            raise
        raise conflict from exc
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.COMPONENT_UPDATED,
        entity_type="component",
        entity_id=str(component.id),
        changes=changes,
    )
    return component
