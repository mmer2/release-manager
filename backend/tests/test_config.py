import pytest
from pydantic import SecretStr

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
