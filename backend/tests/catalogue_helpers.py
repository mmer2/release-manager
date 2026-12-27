"""Shared helpers for the catalogue (component / destination) API tests."""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from factories import login, make_user
from release_manager.domain.roles import Role
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.release import Release


def csrf_headers(csrf: str) -> dict[str, str]:
    return {"X-CSRF-Token": csrf}


def admin_login(client: TestClient, db: Session, name: str = "root") -> str:
    make_user(db, username=name, role=Role.ADMIN)
    return login(client, name)


@contextmanager
def while_planning(db: Session, version: str) -> Iterator[None]:
    """Change a release's plan as setup, whatever its status, without the emails and history of
    really moving it back to planning. A ready or in progress release refuses plan changes."""
    where = Release.version == version
    status = db.scalars(select(Release.status).where(where)).one()
    db.execute(update(Release).where(where).values(status="planning"))
    db.commit()
    try:
        yield
    finally:
        db.execute(update(Release).where(where).values(status=status))
        db.commit()


def make_component(
    db: Session,
    name: str = "API",
    description: str = "",
    *,
    is_active: bool = True,
    deployment_method: str | None = "bamboo",
    team: str = "",
    github_repo: str = "",
    deployment_order: int | None = None,
) -> Component:
    component = Component(
        name=name,
        description=description,
        is_active=is_active,
        deployment_method=deployment_method,
        team=team,
        github_repo=github_repo,
        deployment_order=deployment_order,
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
    ]
)
