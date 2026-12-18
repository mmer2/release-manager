import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field
from pydantic_core import PydanticCustomError

from release_manager.models.github_settings import GitHubSettings
from release_manager.models.user import User


class GitHubPersonOut(BaseModel):
    id: uuid.UUID
    display_name: str


class GitHubSettingsOut(BaseModel):
    """The token itself, and its ciphertext, are never included."""

    token_set: bool
    # Set but can't be decrypted, as after SECRET_KEY changes: it must be entered again.
    token_unreadable: bool
    token_login: str | None
    token_set_by: GitHubPersonOut | None
    token_set_at: datetime | None
    token_failed_at: datetime | None
    recheck_minutes: int
    row_version: int

    @classmethod
    def from_row(
        cls, row: GitHubSettings, *, set_by: User | None, unreadable: bool
    ) -> "GitHubSettingsOut":
        return cls(
            token_set=row.token_ciphertext is not None,
            token_unreadable=unreadable,
            token_login=row.token_login,
            token_set_by=(
                GitHubPersonOut(id=set_by.id, display_name=set_by.display_name) if set_by else None
            ),
            token_set_at=row.token_set_at,
            token_failed_at=row.token_failed_at,
            recheck_minutes=row.recheck_minutes,
            row_version=row.row_version,
        )


class SystemSettingsOut(BaseModel):
    """How the app is configured. The Resend API key and the GitHub token are never included."""

    app_url: str | None
    email_configured: bool
    email_from: str | None
    # Where the test email goes: the signed-in Administrator's own address, if they have one.
    test_recipient: str | None
    github: GitHubSettingsOut


def _token_shape(value: str) -> str:
    value = value.strip()
    if not value or any(ch.isspace() for ch in value):
        # Raised as a custom error so the message reads verbatim, without "Value error, ".
        raise PydanticCustomError("token_invalid", "Paste the token without spaces.")
    return value


class GitHubTokenRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: Annotated[str, Field(min_length=1, max_length=255), AfterValidator(_token_shape)]
    row_version: int


class GitHubSettingsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    recheck_minutes: int = Field(ge=1, le=60)
    row_version: int
