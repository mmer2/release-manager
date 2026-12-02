import uuid
from collections.abc import Callable
from datetime import datetime
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator
from pydantic_core import PydanticCustomError

from release_manager.clock import utcnow
from release_manager.domain.identity import (
    DISPLAY_NAME_MAX,
    DISPLAY_NAME_MIN,
    EMAIL_MAX,
    USERNAME_MAX,
    USERNAME_MIN,
    USERNAME_PATTERN,
    InvalidIdentity,
    normalize_display_name,
    normalize_email,
    normalize_username,
)
from release_manager.domain.roles import Role
from release_manager.models.user import User


def _friendly(normalize: Callable[[str], str], error_type: str) -> BeforeValidator:
    """Run the shared rule and surface its message verbatim (no 'Value error, ' prefix)."""

    def check(value: Any) -> Any:
        if not isinstance(value, str):
            return value  # the str type check reports it
        try:
            return normalize(value)
        except InvalidIdentity as exc:
            raise PydanticCustomError(error_type, str(exc)) from None

    return BeforeValidator(check)


# The Field constraints are redundant with the validators but keep the OpenAPI schema precise.
Username = Annotated[
    str,
    _friendly(normalize_username, "username_invalid"),
    Field(min_length=USERNAME_MIN, max_length=USERNAME_MAX, pattern=USERNAME_PATTERN),
]
DisplayName = Annotated[
    str,
    _friendly(normalize_display_name, "display_name_invalid"),
    Field(min_length=DISPLAY_NAME_MIN, max_length=DISPLAY_NAME_MAX),
]

Email = Annotated[
    str,
    _friendly(normalize_email, "email_invalid"),
    Field(max_length=EMAIL_MAX),
]


class CreateUserRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: Username
    display_name: DisplayName
    email: Email
    role: Role
    # Policy (length, common list) is enforced by the service so errors use weak_password.
    temporary_password: str = Field(max_length=1024)


class UpdateUserRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    display_name: DisplayName | None = None
    email: Email | None = None
    role: Role | None = None
    is_active: bool | None = None

    @field_validator("display_name", "email", "role", "is_active")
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
    email: str | None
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
            email=user.email,
            role=user.role,
            is_active=user.is_active,
            must_change_password=user.must_change_password,
            locked_until=locked if locked is not None and locked > utcnow() else None,
            created_at=user.created_at,
            row_version=user.row_version,
        )
