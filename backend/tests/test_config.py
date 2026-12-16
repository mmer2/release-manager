from pathlib import Path

import pytest
from pydantic import SecretStr, ValidationError

from release_manager import config
from release_manager.config import Settings

BASE = {"database_url": "postgresql+psycopg://x:x@localhost/x", "secret_key": "k" * 32}


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ('["a.example","b.example"]', ["a.example", "b.example"]),
        ("a.example,b.example", ["a.example", "b.example"]),
        (" a.example , b.example ,", ["a.example", "b.example"]),
        ("a.example", ["a.example"]),
    ],
)
def test_allowed_hosts_from_env(
    monkeypatch: pytest.MonkeyPatch, raw: str, expected: list[str]
) -> None:
    monkeypatch.setenv("ALLOWED_HOSTS", raw)
    settings = Settings(**BASE, _env_file=None)  # type: ignore[arg-type]
    assert settings.allowed_hosts == expected


def test_allowed_hosts_default_and_list_kwarg() -> None:
    assert "localhost" in Settings(**BASE, _env_file=None).allowed_hosts  # type: ignore[arg-type]
    explicit = Settings(**BASE, allowed_hosts=["x.example"], _env_file=None)  # type: ignore[arg-type]
    assert explicit.allowed_hosts == ["x.example"]
    assert isinstance(explicit.secret_key, SecretStr)


def test_example_secret_key_is_rejected() -> None:
    placeholder = "change-me-generate-a-real-key-at-least-32-chars"
    with pytest.raises(ValidationError, match="still the example value"):
        Settings(database_url=BASE["database_url"], secret_key=placeholder, _env_file=None)  # type: ignore[arg-type]


def test_validation_error_does_not_echo_secret_key() -> None:
    short = "tooshort-but-secret"
    with pytest.raises(ValidationError) as caught:
        Settings(database_url=BASE["database_url"], secret_key=short, _env_file=None)  # type: ignore[arg-type]
    assert short not in str(caught.value)
    assert "input_value" not in str(caught.value)


def test_root_env_file_is_found_from_backend_dir(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / ".env").write_text("DATABASE_URL=postgresql+psycopg://r:r@h/db\n", encoding="utf-8")
    backend = tmp_path / "backend"
    backend.mkdir()
    monkeypatch.chdir(backend)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setitem(config._DatabaseOnlySettings.model_config, "env_file", config._ENV_FILES)
    assert config.load_database_url() == "postgresql+psycopg://r:r@h/db"


@pytest.mark.parametrize("raw", ["", "   "])
def test_blank_static_dir_means_no_spa(monkeypatch: pytest.MonkeyPatch, raw: str) -> None:
    # A blank path would otherwise resolve to "." and serve the working directory.
    monkeypatch.setenv("STATIC_DIR", raw)
    settings = Settings(**BASE, _env_file=None)  # type: ignore[arg-type]
    assert settings.static_dir is None


def test_static_dir_path_is_kept(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("STATIC_DIR", "/app/static")
    settings = Settings(**BASE, _env_file=None)  # type: ignore[arg-type]
    assert settings.static_dir == Path("/app/static")


def _settings(**overrides: object) -> Settings:
    return Settings(**{**BASE, **overrides}, _env_file=None)  # type: ignore[arg-type]


def test_email_unconfigured_by_default() -> None:
    settings = _settings()
    assert settings.email_configured is False
    assert settings.link_base == "http://localhost:5173"


def test_email_configured_needs_all_three() -> None:
    two = _settings(app_url="https://r.example.com", resend_api_key="re_x")
    assert two.email_configured is False
    three = _settings(
        app_url="https://r.example.com", resend_api_key="re_x", email_from="RM <rm@example.com>"
    )
    assert three.email_configured is True
    assert three.link_base == "https://r.example.com"


def test_blank_email_settings_are_unset() -> None:
    settings = _settings(app_url=" ", resend_api_key="", email_from="")
    assert settings.app_url is None
    assert settings.resend_api_key is None
    assert settings.email_from is None


def test_app_url_strips_trailing_slash() -> None:
    assert _settings(app_url="https://r.example.com/").app_url == "https://r.example.com"


def test_app_url_must_be_https_with_secure_cookies() -> None:
    with pytest.raises(ValidationError, match="APP_URL must start with https://"):
        _settings(secure_cookies=True, app_url="http://r.example.com")
    assert _settings(secure_cookies=False, app_url="http://localhost:8000").app_url == (
        "http://localhost:8000"
    )


def test_app_url_must_be_http_or_https() -> None:
    with pytest.raises(ValidationError, match="APP_URL"):
        _settings(secure_cookies=False, app_url="r.example.com")


def test_resend_key_not_in_repr() -> None:
    assert "re_secret" not in repr(_settings(resend_api_key="re_secret"))
