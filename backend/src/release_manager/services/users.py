import uuid

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.errors import Conflict, NotFound
from release_manager.models.user import User
from release_manager.services import audit, passwords, sessions

# Serialises every last-admin check. Taken before any user row lock so two admins changing
# different admin rows cannot lock rows in opposite orders and deadlock.
_LAST_ADMIN_LOCK_KEY = 0x524D5F41444D494E


def _taken() -> Conflict:
    return Conflict("That username is already taken.", code="username_taken")


def _email_taken() -> Conflict:
    return Conflict("That email address is already used by another user.", code="email_taken")


def _email_in_use(db: Session, email: str, *, other_than: uuid.UUID | None = None) -> bool:
    query = select(User.id).where(User.email == email)
    if other_than is not None:
        query = query.where(User.id != other_than)
    return db.scalar(query) is not None


def _unique_violation(exc: IntegrityError) -> Conflict:
    # A lost race lands here; the constraint name says which value collided.
    return _email_taken() if "uq_user_email" in str(exc.orig) else _taken()


def list_users(db: Session) -> list[User]:
    return list(db.scalars(select(User).order_by(User.username)))


def create(
    db: Session,
    actor: User,
    *,
    username: str,
    display_name: str,
    email: str,
    role: Role,
    temporary_password: str,
) -> User:
    username = username.lower()
    passwords.validate_new_password(
        temporary_password, username=username, field="temporary_password"
    )
    if db.scalar(select(User.id).where(User.username == username)) is not None:
        raise _taken()
    if _email_in_use(db, email):
        raise _email_taken()
    user = User(
        username=username,
        display_name=display_name,
        email=email,
        role=role,
        password_hash=passwords.hash_password(temporary_password),
        must_change_password=True,
        is_active=True,
    )
    try:
        # Savepoint so a lost race on the unique index leaves the outer transaction usable.
        with db.begin_nested():
            db.add(user)
            db.flush()
    except IntegrityError as exc:
        raise _unique_violation(exc) from exc
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.USER_CREATED,
        entity_type="user",
        entity_id=str(user.id),
        changes={
            "username": username,
            "display_name": display_name,
            "email": email,
            "role": role,
        },
    )
    return user


def _lock_user(db: Session, user_id: uuid.UUID) -> User:
    user = db.scalars(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()
    if user is None:
        raise NotFound("User not found.")
    return user


def _ensure_another_active_admin(db: Session, target: User) -> None:
    # Lock every active admin row (stable order) so concurrent demotions serialise here.
    admin_ids = db.scalars(
        select(User.id)
        .where(User.role == Role.ADMIN, User.is_active.is_(True))
        .order_by(User.id)
        .with_for_update()
    ).all()
    if not any(admin_id != target.id for admin_id in admin_ids):
        raise Conflict("At least one active Administrator is required.", code="last_admin")


def update(
    db: Session,
    actor: User,
    user_id: uuid.UUID,
    *,
    row_version: int,
    display_name: str | None = None,
    email: str | None = None,
    role: Role | None = None,
    is_active: bool | None = None,
) -> User:
    if role is not None or is_active is not None:
        db.execute(select(func.pg_advisory_xact_lock(_LAST_ADMIN_LOCK_KEY)))
    user = _lock_user(db, user_id)
    if user.row_version != row_version:
        raise Conflict(
            "This user was changed by someone else. Reload and try again.",
            code="stale_row_version",
        )
    new_name = user.display_name if display_name is None else display_name
    new_email = user.email if email is None else email
    new_role = user.role if role is None else role
    new_active = user.is_active if is_active is None else is_active
    changes = audit.diff(
        {
            "display_name": user.display_name,
            "email": user.email,
            "role": user.role,
            "is_active": user.is_active,
        },
        {"display_name": new_name, "email": new_email, "role": new_role, "is_active": new_active},
    )
    if not changes:
        return user
    if "email" in changes and new_email and _email_in_use(db, new_email, other_than=user.id):
        raise _email_taken()
    was_active = user.is_active
    if user.role == Role.ADMIN and was_active and (new_role != Role.ADMIN or not new_active):
        _ensure_another_active_admin(db, user)
    user.display_name = new_name
    user.email = new_email
    user.role = new_role
    user.is_active = new_active
    user.row_version += 1
    user.updated_at = utcnow()
    if was_active and not new_active:
        sessions.revoke_all(db, user.id)
    try:
        # Savepoint: a lost race on the email index must leave the transaction usable.
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        raise _unique_violation(exc) from exc
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.USER_UPDATED,
        entity_type="user",
        entity_id=str(user.id),
        changes=changes,
    )
    return user


def reset_password(
    db: Session, actor: User, user_id: uuid.UUID, *, temporary_password: str
) -> User:
    if user_id == actor.id:
        raise Conflict(
            "Use Change password to change your own password.", code="use_change_password"
        )
    user = _lock_user(db, user_id)
    passwords.validate_new_password(
        temporary_password, username=user.username, field="temporary_password"
    )
    user.password_hash = passwords.hash_password(temporary_password)
    user.must_change_password = True
    user.failed_login_count = 0
    user.locked_until = None
    user.row_version += 1
    user.updated_at = utcnow()
    sessions.revoke_all(db, user.id)
    db.flush()
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.USER_PASSWORD_RESET,
        entity_type="user",
        entity_id=str(user.id),
        changes=None,
    )
    return user
