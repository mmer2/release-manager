import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from release_manager.api.deps import require
from release_manager.api.schemas.users import (
    CreateUserRequest,
    ResetPasswordRequest,
    UpdateUserRequest,
    UserOut,
)
from release_manager.db import get_db
from release_manager.domain.roles import Permission
from release_manager.models.user import User
from release_manager.services import users as user_service

router = APIRouter(prefix="/api/v1/users", tags=["users"])

Admin = Annotated[User, Depends(require(Permission.MANAGE_USERS))]
Db = Annotated[Session, Depends(get_db)]


@router.get("")
def list_users(_: Admin, db: Db) -> list[UserOut]:
    return [UserOut.from_user(u) for u in user_service.list_users(db)]


@router.post("", status_code=201)
def create_user(body: CreateUserRequest, actor: Admin, db: Db) -> UserOut:
    user = user_service.create(
        db,
        actor,
        username=body.username,
        display_name=body.display_name,
        email=body.email,
        role=body.role,
        temporary_password=body.temporary_password,
    )
    db.commit()
    return UserOut.from_user(user)


@router.patch("/{user_id}")
def update_user(user_id: uuid.UUID, body: UpdateUserRequest, actor: Admin, db: Db) -> UserOut:
    user = user_service.update(
        db,
        actor,
        user_id,
        row_version=body.row_version,
        display_name=body.display_name,
        email=body.email,
        role=body.role,
        is_active=body.is_active,
    )
    db.commit()
    return UserOut.from_user(user)


@router.post("/{user_id}/reset-password")
def reset_password(user_id: uuid.UUID, body: ResetPasswordRequest, actor: Admin, db: Db) -> UserOut:
    user = user_service.reset_password(
        db, actor, user_id, temporary_password=body.temporary_password
    )
    db.commit()
    return UserOut.from_user(user)
