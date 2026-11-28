"""Shared helpers for the catalogue (component / destination) API tests."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from factories import login, make_user
from release_manager.domain.roles import Role
from release_manager.models.component import Component


def csrf_headers(csrf: str) -> dict[str, str]:
    return {"X-CSRF-Token": csrf}


def admin_login(client: TestClient, db: Session, name: str = "root") -> str:
    make_user(db, username=name, role=Role.ADMIN)
    return login(client, name)


def make_component(
    db: Session, name: str = "API", description: str = "", *, is_active: bool = True
) -> Component:
    component = Component(name=name, description=description, is_active=is_active)
    db.add(component)
    db.flush()
    return component


@dataclass(frozen=True)
class WriteCase:
    """One catalogue write endpoint, for the admin-only permission matrix.

    Later tasks append their own cases to CATALOGUE_WRITE_CASES; the matrix test in
    test_components.py picks them up.
    """

    id: str
    method: str
    path: Callable[[Session], str]
    payload: Callable[[Session], dict[str, Any]]


CATALOGUE_WRITE_CASES: list[WriteCase] = []
