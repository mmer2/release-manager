import uuid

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


def list_components(db: Session) -> list[Component]:
    return list(db.scalars(select(Component).order_by(func.lower(Component.name), Component.id)))


def create(
    db: Session,
    actor: User,
    *,
    name: str,
    description: str,
    deployment_method: DeploymentMethod,
) -> Component:
    if db.scalar(select(Component.id).where(func.lower(Component.name) == name.lower())):
        raise _taken()
    component = Component(
        name=name,
        description=description,
        deployment_method=deployment_method.value,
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
    is_active: bool | None = None,
) -> Component:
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
    new_active = component.is_active if is_active is None else is_active
    changes = audit.diff(
        {
            "name": component.name,
            "description": component.description,
            "deployment_method": component.deployment_method,
            "is_active": component.is_active,
        },
        {
            "name": new_name,
            "description": new_description,
            "deployment_method": new_method,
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
