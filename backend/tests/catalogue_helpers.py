"""Shared helpers for the catalogue (component / destination) API tests."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from factories import login, make_user
from release_manager.domain.roles import Role
from release_manager.models.component import Component
from release_manager.models.destination import Destination


def csrf_headers(csrf: str) -> dict[str, str]:
    return {"X-CSRF-Token": csrf}


def admin_login(client: TestClient, db: Session, name: str = "root") -> str:
    make_user(db, username=name, role=Role.ADMIN)
    return login(client, name)


def make_component(
    db: Session,
    name: str = "API",
    description: str = "",
    *,
    is_active: bool = True,
    deployment_method: str | None = "bamboo",
) -> Component:
    component = Component(
        name=name,
        description=description,
        is_active=is_active,
        deployment_method=deployment_method,
    )
    db.add(component)
    db.flush()
    return component


def make_destination(
    db: Session,
    name: str = "Europe",
    code: str = "EU",
    sort_order: int = 1,
    *,
    is_active: bool = True,
) -> Destination:
    destination = Destination(name=name, code=code, sort_order=sort_order, is_active=is_active)
    db.add(destination)
    db.flush()
    return destination


def _reorder_payload(destination: Destination) -> dict[str, list[str]]:
    return {"ids": [str(destination.id)], "expected_ids": [str(destination.id)]}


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

# Destination writes live here (not in test_destinations.py) so they are registered before
# test_components.py parametrizes the permission matrix at import time.
CATALOGUE_WRITE_CASES.extend(
    [
        WriteCase(
            id="create-destination",
            method="POST",
            path=lambda db: "/api/v1/destinations",
            payload=lambda db: {"name": "Denied", "code": "DN"},
        ),
        WriteCase(
            id="update-destination",
            method="PATCH",
            path=lambda db: f"/api/v1/destinations/{make_destination(db, 'Existing', 'EX').id}",
            payload=lambda db: {"row_version": 1, "name": "Renamed"},
        ),
        WriteCase(
            id="reorder-destinations",
            method="POST",
            path=lambda db: "/api/v1/destinations/reorder",
            payload=lambda db: _reorder_payload(make_destination(db, "Existing", "EX")),
        ),
    ]
)
