import uuid
from datetime import datetime
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from release_manager.clock import utcnow
from release_manager.domain.roles import Role
from release_manager.models.user import User

DisplayName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class CreateUserRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: Annotated[str, Field(min_length=3, max_length=64, pattern=r"^[a-z0-9._-]+$")]
    display_name: DisplayName
    role: Role
    # Policy (length, common list) is enforced by the service so errors use weak_password.
    temporary_password: str = Field(max_length=1024)

    @field_validator("username", mode="before")
    @classmethod
    def _lower(cls, value: Any) -> Any:
        return value.lower() if isinstance(value, str) else value


class UpdateUserRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    display_name: DisplayName | None = None
    role: Role | None = None
    is_active: bool | None = None

    @field_validator("display_name", "role", "is_active")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        # Omit a field to leave it unchanged; an explicit null is a client error.
        if value is None:
            raise ValueError("This field cannot be null.")
        return value


class ResetPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    temporary_password: str = Field(max_length=1024)


class UserOut(BaseModel):
    id: uuid.UUID
    username: str
    display_name: str
    role: Role
    is_active: bool
    must_change_password: bool
    locked_until: datetime | None
    created_at: datetime
    row_version: int

    @classmethod
    def from_user(cls, user: User) -> "UserOut":
        locked = user.locked_until
        return cls(
            id=user.id,
            username=user.username,
            display_name=user.display_name,
            role=user.role,
            is_active=user.is_active,
            must_change_password=user.must_change_password,
            locked_until=locked if locked is not None and locked > utcnow() else None,
            created_at=user.created_at,
            row_version=user.row_version,
        )
