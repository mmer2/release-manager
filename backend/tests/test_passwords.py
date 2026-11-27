import pytest

from release_manager.errors import ValidationFailed
from release_manager.services.passwords import (
    DUMMY_HASH,
    _common_passwords,
    hash_password,
    validate_new_password,
    verify_password,
)

# 12 characters and present in the bundled common-password list.
COMMON_12 = "password1234"


def _fail(plain: str, username: str = "alice") -> ValidationFailed:
    with pytest.raises(ValidationFailed) as exc:
        validate_new_password(plain, username=username)
    assert exc.value.code == "weak_password"
    return exc.value


def test_hash_roundtrip() -> None:
    hashed = hash_password("a-fine-passphrase")
    assert hashed.startswith("$argon2id$")
    assert verify_password("a-fine-passphrase", hashed)
    assert not verify_password("another-passphrase", hashed)
    assert not verify_password("anything", DUMMY_HASH)


def test_rejects_short() -> None:
    err = _fail("x" * 11)
    assert err.fields == [{"field": "password", "message": "Use at least 12 characters."}]
    validate_new_password("x" * 12 + "q", username="alice")


def test_rejects_long() -> None:
    err = _fail("x" * 129)
    assert err.fields == [{"field": "password", "message": "Use at most 128 characters."}]
    validate_new_password("x" * 127 + "q", username="alice")
    validate_new_password("x" * 126 + "qz", username="alice")


def test_rejects_common() -> None:
    assert COMMON_12 in _common_passwords()
    assert len(COMMON_12) == 12
    for candidate in (COMMON_12, COMMON_12.upper()):
        err = _fail(candidate)
        assert err.fields == [
            {"field": "password", "message": "This password is too common. Choose another."}
        ]


def test_common_list_has_meaningful_coverage() -> None:
    entries = _common_passwords()
    assert sum(1 for e in entries if len(e) >= 12) >= 1000


def test_rejects_username_match() -> None:
    err = _fail("Release.Manager1", username="release.manager1")
    assert err.fields == [{"field": "password", "message": "Password must not match the username."}]


def test_field_name_is_overridable() -> None:
    with pytest.raises(ValidationFailed) as exc:
        validate_new_password("short", username="alice", field="new_password")
    assert exc.value.fields[0]["field"] == "new_password"


def test_whitespace_and_unicode_preserved() -> None:
    plain = "  correct horse ☃  "
    validate_new_password(plain, username="alice")
    hashed = hash_password(plain)
    assert verify_password(plain, hashed)
    assert not verify_password(plain.strip(), hashed)


def test_length_counts_characters_not_bytes() -> None:
    # 12 snowmen = 12 characters, 36 UTF-8 bytes.
    validate_new_password("☃" * 12, username="alice")
    _fail("☃" * 11)
