import secrets
from functools import lru_cache
from importlib import resources

from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher

from release_manager.errors import ValidationFailed

MIN_LENGTH = 12
MAX_LENGTH = 128

_hasher = PasswordHash((Argon2Hasher(),))

# Verified against for unknown usernames so sign-in timing does not reveal
# whether an account exists.
DUMMY_HASH: str = _hasher.hash(secrets.token_urlsafe(32))


def hash_password(plain: str) -> str:
    return _hasher.hash(plain)


def verify_password(plain: str, hashed: str) -> bool:
    return _hasher.verify(plain, hashed)


@lru_cache(maxsize=1)
def _common_passwords() -> frozenset[str]:
    text = (
        resources.files("release_manager.data")
        .joinpath("common_passwords.txt")
        .read_text(encoding="utf-8")
    )
    return frozenset(line for line in text.splitlines() if line and not line.startswith("#"))


def validate_new_password(plain: str, *, username: str, field: str = "password") -> None:
    """Enforce the password policy. Input is never stripped or normalised."""
    message: str | None = None
    if len(plain) < MIN_LENGTH:
        message = f"Use at least {MIN_LENGTH} characters."
    elif len(plain) > MAX_LENGTH:
        message = f"Use at most {MAX_LENGTH} characters."
    elif plain.lower() in _common_passwords():
        message = "This password is too common. Choose another."
    elif plain.lower() == username.lower():
        message = "Password must not match the username."
    if message is not None:
        raise ValidationFailed(
            message,
            code="weak_password",
            fields=[{"field": field, "message": message}],
        )
