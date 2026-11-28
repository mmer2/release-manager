import uuid

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.domain import audit_actions
from release_manager.errors import Conflict, NotFound, ValidationFailed
from release_manager.models.destination import Destination
from release_manager.models.user import User
from release_manager.services import audit

_NAME_INDEX = "uq_destination_name_lower"
_CODE_INDEX = "uq_destination_code"


def _name_taken() -> Conflict:
    return Conflict("A destination with that name already exists.", code="destination_name_taken")


def _code_taken() -> Conflict:
    return Conflict(
        "That code is already used by another destination.", code="destination_code_taken"
    )


def _conflict_from(exc: IntegrityError) -> Conflict | None:
    """Map a lost race on a unique index to its 409; None means a genuine, unrecognised error."""
    constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
    if constraint == _NAME_INDEX:
        return _name_taken()
    if constraint == _CODE_INDEX:
        return _code_taken()
    return None


def _check_free(
    db: Session, *, name: str | None, code: str | None, exclude: uuid.UUID | None = None
) -> None:
    if name is not None:
        query = select(Destination.id).where(func.lower(Destination.name) == name.lower())
        if exclude is not None:
            query = query.where(Destination.id != exclude)
        if db.scalar(query) is not None:
            raise _name_taken()
    if code is not None:
        query = select(Destination.id).where(Destination.code == code)
        if exclude is not None:
            query = query.where(Destination.id != exclude)
        if db.scalar(query) is not None:
            raise _code_taken()


def list_destinations(db: Session) -> list[Destination]:
    return list(db.scalars(select(Destination).order_by(Destination.sort_order, Destination.name)))


def create(db: Session, actor: User, *, name: str, code: str) -> Destination:
    _check_free(db, name=name, code=code)
    next_order = (db.scalar(select(func.max(Destination.sort_order))) or 0) + 1
    destination = Destination(name=name, code=code, sort_order=next_order, is_active=True)
    try:
        # Savepoint so a lost race on a unique index leaves the outer transaction usable.
        with db.begin_nested():
            db.add(destination)
            db.flush()
    except IntegrityError as exc:
        conflict = _conflict_from(exc)
        if conflict is None:
            raise
        raise conflict from exc
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.DESTINATION_CREATED,
        entity_type="destination",
        entity_id=str(destination.id),
        changes={"name": name, "code": code},
    )
    return destination


def _lock_destination(db: Session, destination_id: uuid.UUID) -> Destination:
    destination = db.scalars(
        select(Destination)
        .where(Destination.id == destination_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()
    if destination is None:
        raise NotFound("Destination not found.")
    return destination


def update(
    db: Session,
    actor: User,
    destination_id: uuid.UUID,
    *,
    row_version: int,
    name: str | None = None,
    code: str | None = None,
    is_active: bool | None = None,
) -> Destination:
    destination = _lock_destination(db, destination_id)
    if destination.row_version != row_version:
        raise Conflict(
            "This was changed by someone else. Reload and try again.",
            code="stale_row_version",
        )
    new_name = destination.name if name is None else name
    new_code = destination.code if code is None else code
    new_active = destination.is_active if is_active is None else is_active
    changes = audit.diff(
        {"name": destination.name, "code": destination.code, "is_active": destination.is_active},
        {"name": new_name, "code": new_code, "is_active": new_active},
    )
    if not changes:
        return destination
    _check_free(
        db,
        name=new_name if new_name.lower() != destination.name.lower() else None,
        code=new_code if new_code != destination.code else None,
        exclude=destination.id,
    )
    destination.name = new_name
    destination.code = new_code
    destination.is_active = new_active
    destination.row_version += 1
    destination.updated_at = utcnow()
    try:
        # Savepoint so a lost race on a unique index leaves the outer transaction usable.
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
        action=audit_actions.DESTINATION_UPDATED,
        entity_type="destination",
        entity_id=str(destination.id),
        changes=changes,
    )
    return destination


def reorder(
    db: Session, actor: User, ids: list[uuid.UUID], expected_ids: list[uuid.UUID]
) -> list[Destination]:
    # Lock every row in a fixed (id) order so concurrent reorders cannot deadlock. FOR UPDATE
    # serialises reorders and updates; it does NOT block concurrent creates (an insert takes no
    # lock on existing rows). A duplicate sort_order from racing creates is tolerated: the list
    # breaks ties by name, and the next reorder renumbers.
    rows = list(
        db.scalars(
            select(Destination)
            .order_by(Destination.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    by_id = {d.id: d for d in rows}
    if len(ids) != len(set(ids)) or set(ids) != set(by_id):
        raise ValidationFailed(
            "The order must list every destination exactly once.", code="invalid_order"
        )
    # Same ORDER BY as list_destinations, so the comparison matches what the client rendered
    # (Python's string sort could disagree with the database collation on tied sort_orders).
    old_ids = list(
        db.scalars(select(Destination.id).order_by(Destination.sort_order, Destination.name))
    )
    old_order = [by_id[i] for i in old_ids]
    if expected_ids != old_ids:
        raise Conflict(
            "This was changed by someone else. Reload and try again.",
            code="stale_row_version",
        )
    now = utcnow()
    for position, destination_id in enumerate(ids, start=1):
        destination = by_id[destination_id]
        if destination.sort_order != position:
            destination.sort_order = position
            destination.row_version += 1
            destination.updated_at = now
    db.flush()
    # Renumbering gaps or duplicates is housekeeping; only a changed order is an event.
    if old_ids != ids:
        audit.record(
            db,
            actor_id=actor.id,
            action=audit_actions.DESTINATION_REORDERED,
            entity_type="destination",
            entity_id=None,
            changes={
                "order": {
                    "from": [d.code for d in old_order],
                    "to": [by_id[i].code for i in ids],
                }
            },
        )
    return [by_id[i] for i in ids]
