import json
from datetime import timedelta
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any, Self

from pydantic import Field, SecretStr, ValidationError, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from release_manager.domain.app_url import normalise_app_url

# Host-run commands start in backend/ while the documented .env lives at the repo root; later
# files win, so a backend/.env still overrides the root one. Missing files are skipped.
_ENV_FILES = (".env", "../.env")
# The value in .env.example; copying the file without generating a key must not boot.
_EXAMPLE_SECRET_KEY = "change-me-generate-a-real-key-at-least-32-chars"  # noqa: S105


class Settings(BaseSettings):
    # hide_input_in_errors: a rejected SECRET_KEY must never be echoed into logs or terminals.
    model_config = SettingsConfigDict(
        env_file=_ENV_FILES, extra="ignore", hide_input_in_errors=True
    )

    database_url: str
    secret_key: SecretStr = Field(min_length=32)
    # NoDecode: let the validator below accept either a JSON list or "a.example,b.example".
    allowed_hosts: Annotated[list[str], NoDecode] = ["localhost", "127.0.0.1", "testserver"]
    secure_cookies: bool = True
    log_level: str = "INFO"
    forwarded_allow_ips: str = "127.0.0.1"
    static_dir: Path | None = None
    session_idle: timedelta = timedelta(hours=12)
    session_absolute: timedelta = timedelta(days=7)
    # Fallbacks for the System Settings page: a value saved there wins over these.
    # APP_URL is the public base for links in emails; never taken from a request's Host.
    app_url: str | None = None
    resend_api_key: SecretStr | None = None
    email_from: str | None = None

    @field_validator("secret_key")
    @classmethod
    def _reject_example_key(cls, value: SecretStr) -> SecretStr:
        if value.get_secret_value() == _EXAMPLE_SECRET_KEY:
            raise ValueError("SECRET_KEY is still the example value - generate a new one.")
        return value

    @field_validator("app_url", "resend_api_key", "email_from", mode="before")
    @classmethod
    def _blank_email_setting_is_none(cls, value: Any) -> Any:
        if isinstance(value, str) and not value.strip():
            return None
        return value.strip() if isinstance(value, str) else value

    @field_validator("app_url")
    @classmethod
    def _app_url_shape(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            return normalise_app_url(value, require_https=False)
        except ValueError as exc:
            raise ValueError(f"APP_URL: {exc}") from None

    @model_validator(mode="after")
    def _app_url_https_when_secure(self) -> Self:
        # Reset links carry a secret; behind HTTPS they must never be sent over plain HTTP.
        if self.secure_cookies and self.app_url and not self.app_url.startswith("https://"):
            raise ValueError("APP_URL must start with https:// when SECURE_COOKIES is true.")
        return self

    @field_validator("static_dir", mode="before")
    @classmethod
    def _blank_static_dir_is_none(cls, value: Any) -> Any:
        # Path("") is "." — a blank STATIC_DIR must disable the SPA, not serve the working dir.
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("allowed_hosts", mode="before")
    @classmethod
    def _split_allowed_hosts(cls, value: Any) -> Any:
        if not isinstance(value, str):
            return value
        text = value.strip()
        if text.startswith("["):
            return json.loads(text)
        return [host.strip() for host in text.split(",") if host.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


class _DatabaseOnlySettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_ENV_FILES, extra="ignore", hide_input_in_errors=True
    )

    database_url: str = ""


def load_database_url() -> str:
    """DATABASE_URL alone, for tools (migrate, create-admin, alembic) that need no SECRET_KEY."""
    try:
        url = _DatabaseOnlySettings().database_url
    except ValidationError as exc:
        raise RuntimeError(f"DATABASE_URL is invalid: {exc}") from exc
    if not url:
        raise RuntimeError("DATABASE_URL is not set.")
    return url
