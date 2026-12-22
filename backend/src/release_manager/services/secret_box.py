"""Secrets the app keeps in its own database: sealed with a key derived from SECRET_KEY.

Each purpose derives its own key, so a value sealed for one use never opens as another.
"""

import base64

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF


def _fernet(secret_key: str, purpose: str) -> Fernet:
    info = f"release-manager/{purpose}".encode()
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=info).derive(
        secret_key.encode()
    )
    return Fernet(base64.urlsafe_b64encode(key))


def seal(text: str, secret_key: str, *, purpose: str) -> str:
    return _fernet(secret_key, purpose).encrypt(text.encode()).decode()


def open_sealed(ciphertext: str, secret_key: str, *, purpose: str) -> str | None:
    """None when the value can't be opened, as after SECRET_KEY changes."""
    try:
        return _fernet(secret_key, purpose).decrypt(ciphertext.encode()).decode()
    except (InvalidToken, ValueError):
        return None
