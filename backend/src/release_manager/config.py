from datetime import timedelta
from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    secret_key: SecretStr = Field(min_length=32)
    allowed_hosts: list[str] = ["localhost", "127.0.0.1", "testserver"]
    secure_cookies: bool = True
    log_level: str = "INFO"
    forwarded_allow_ips: str = "127.0.0.1"
    static_dir: Path | None = None
    session_idle: timedelta = timedelta(hours=12)
    session_absolute: timedelta = timedelta(days=7)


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
