import json
from datetime import timedelta
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any

from pydantic import Field, SecretStr, ValidationError, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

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
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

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
