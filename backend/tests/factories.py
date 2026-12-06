from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from release_manager.domain.roles import Role
from release_manager.models.user import User
from release_manager.services.passwords import hash_password

DEFAULT_PASSWORD = "correct-horse-battery"  # noqa: S105 (test fixture value)


def make_user(
    db: Session,
    *,
    username: str = "alice",
    role: Role = Role.ADMIN,
    password: str = DEFAULT_PASSWORD,
    must_change_password: bool = False,
    is_active: bool = True,
    display_name: str | None = None,
) -> User:
    user = User(
        username=username.lower(),
        display_name=display_name or username.title(),
        role=role,
        password_hash=hash_password(password),
        must_change_password=must_change_password,
        is_active=is_active,
    )
    db.add(user)
    db.flush()
    return user


def login(client: TestClient, username: str, password: str = DEFAULT_PASSWORD) -> str:
    """Sign in and return the CSRF token to send on later non-GET requests."""
    response = client.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert response.status_code == 200, response.text
    token: str = response.json()["csrf_token"]
    return token


def signed_in_user_id(client: TestClient) -> str:
    """The id of whoever the client is signed in as (a release needs an owner)."""
    response = client.get("/api/v1/auth/me")
    assert response.status_code == 200, response.text
    user_id: str = response.json()["id"]
    return user_id
