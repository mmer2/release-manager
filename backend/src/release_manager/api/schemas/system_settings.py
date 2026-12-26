import uuid
from datetime import datetime
from typing import Annotated, Literal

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
    pr_detection_enabled: bool
    always_check_repos: list[str]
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
            pr_detection_enabled=row.pr_detection_enabled,
            always_check_repos=list(row.always_check_repos),
            row_version=row.row_version,
        )


class SecretOut(BaseModel):
    """Whether a secret is saved; never the secret or its ciphertext."""

    set: bool
    # False when it is saved but can't be read, as after SECRET_KEY changes.
    readable: bool


class EmailSettingsOut(BaseModel):
    provider: Literal["off", "resend", "ses"]
    email_from: str | None
    resend_api_key: SecretOut
    # Masked to its last four characters.
    ses_access_key_id: str | None
    ses_secret_access_key: SecretOut
    ses_region: str | None
    configured: bool
    regions: list[str]


class SystemSettingsOut(BaseModel):
    """How the app is configured. No key, secret or token is ever included."""

    app_url: str | None
    email: EmailSettingsOut
    # Who every release email goes to. Empty means none are sent.
    release_emails: list[str]
    # Of the System Settings row: the app URL, email and release emails writes check it.
    row_version: int
    # Where the test email goes: the signed-in Administrator's own address, if they have one.
    test_recipient: str | None
    github: GitHubSettingsOut


class AppUrlRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Required: null or blank is refused with a field error, as the address can't be cleared.
    app_url: str | None = Field(default=None, max_length=2000)
    row_version: int


class EmailSettingsRequest(BaseModel):
    """A credential left null keeps the saved one."""

    model_config = ConfigDict(extra="forbid")

    provider: Literal["off", "resend", "ses"]
    email_from: str | None = Field(default=None, max_length=320)
    resend_api_key: str | None = Field(default=None, max_length=512)
    ses_access_key_id: str | None = Field(default=None, max_length=128)
    ses_secret_access_key: str | None = Field(default=None, max_length=512)
    ses_region: str | None = Field(default=None, max_length=32)
    row_version: int


class ReleaseEmailsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Each entry is checked, and the list de-duplicated and capped, by the service.
    emails: list[str] = Field(max_length=200)
    row_version: int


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

    # A setting left out (or null) is left as it is.
    recheck_minutes: int | None = Field(default=None, ge=1, le=60)
    pr_detection_enabled: bool | None = None
    # Each entry is checked, and the list de-duplicated and capped, by the service.
    always_check_repos: list[str] | None = Field(default=None, max_length=200)
    row_version: int
