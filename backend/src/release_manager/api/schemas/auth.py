import uuid

from pydantic import BaseModel, Field

from release_manager.api.schemas.users import Email
from release_manager.domain.roles import Role


class LoginRequest(BaseModel):
    username: str = Field(max_length=256)
    # Over-length passwords are rejected by the service as generic failures, not 422.
    password: str = Field(max_length=1024)


class MeResponse(BaseModel):
    id: uuid.UUID
    username: str
    display_name: str
    role: Role
    permissions: list[str]
    must_change_password: bool
    csrf_token: str


class ChangePasswordRequest(BaseModel):
    # Length is enforced by the service so over-length input gets the standard weak_password error.
    current_password: str = Field(max_length=1024)
    new_password: str = Field(max_length=1024)


class PasswordResetRequest(BaseModel):
    email: Email


class PasswordResetCheck(BaseModel):
    # In the body, not the query string: query strings are written to the access log.
    token: str = Field(min_length=1, max_length=200)


class PasswordResetConfirm(BaseModel):
    token: str = Field(min_length=1, max_length=200)
    # Length is enforced by the service so over-length input gets the standard weak_password error.
    new_password: str = Field(max_length=1024)
