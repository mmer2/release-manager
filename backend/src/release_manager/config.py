import json
from datetime import timedelta
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any

from pydantic import Field, SecretStr, ValidationError, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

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

    @field_validator("secret_key")
    @classmethod
    def _reject_example_key(cls, value: SecretStr) -> SecretStr:
        if value.get_secret_value() == _EXAMPLE_SECRET_KEY:
            raise ValueError("SECRET_KEY is still the example value - generate a new one.")
        return value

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
