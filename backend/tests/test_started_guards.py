"""Started steps can't be removed, directly or through structural changes (Slice 5, Task 4)."""

from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from catalogue_helpers import (
    admin_login,
    csrf_headers,
    make_component,
    make_destination,
    while_planning,
)
from release_manager.domain import audit_actions
from release_manager.domain.step_status import (
    DESTINATION_STARTED_MESSAGE,
    STEP_STARTED_MESSAGE,
)
from release_manager.models.audit import AuditEvent
from release_manager.models.release import Release, ReleaseComponent
from release_manager.models.runbook import ReleaseDestination, RunbookStep
from release_manager.models.user import User

RELEASES = "/api/v1/releases"
VERSION = "2526"
BASE = f"{RELEASES}/{VERSION}"


# --- helpers -------------------------------------------------------------------------------


class World:
    """A release marked ready, with Europe, Australia and united states, and component API."""

    def __init__(self, client: TestClient, db: Session) -> None:
        self.client, self.db = client, db
        self.csrf = admin_login(client, db)
        admin = db.scalars(select(User).where(User.username == "root")).one()
        db.add(
            Release(
                version=VERSION,
                branch=VERSION,
                status="ready",
                created_by=admin.id,
                owner_id=admin.id,
            )
        )
        self.api = make_component(db, "API")
        europe = make_destination(db, "Europe", "EU", 1)
        australia = make_destination(db, "Australia", "AU", 2)
        united_states = make_destination(db, "united states", "US", 3)
        db.commit()
        self.eu = self._rd(europe.id)
        self.au = self._rd(australia.id)
        self.us = self._rd(united_states.id)

    def _ok(self, response: Any, status: int = 200) -> Any:
        assert response.status_code == status, response.text
        return response.json() if status != 204 else None

    def _rd(self, destination_id: Any) -> str:
        with while_planning(self.db, VERSION):
            body = self._ok(
                self.client.post(
                    f"{BASE}/destinations",
                    json={"destination_id": str(destination_id)},
                    headers=csrf_headers(self.csrf),
                ),
                201,
            )
        rd_id: str = body["id"]
        return rd_id

    def add_component(self) -> str:
        with while_planning(self.db, VERSION):
            body = self._ok(
                self.client.post(
                    f"{BASE}/components",
                    json={"component_id": str(self.api.id)},
                    headers=csrf_headers(self.csrf),
                ),
                201,
            )
        entry_id: str = body["id"]
        return entry_id

    def ad_hoc(self, title: str, rd: str) -> str:
        with while_planning(self.db, VERSION):
            body = self._ok(
                self.client.post(
                    f"{BASE}/runbook/steps",
                    json={"title": title, "destination_ids": [rd]},
                    headers=csrf_headers(self.csrf),
                ),
                201,
            )
        step_id: str = body[0]["id"]
        return step_id

    def deploy_step(self, rd: str) -> str:
        book = next(
            b for b in self._ok(self.client.get(f"{BASE}/runbook"))["destinations"] if b["id"] == rd
        )
        [step_id] = [s["id"] for s in book["phases"]["deployment"] if s["title"] == "Deploy API"]
        assert isinstance(step_id, str)
        return step_id

    def tick(self, step_id: str, frm: str, to: str, reason: str | None = None) -> None:
        body: dict[str, Any] = {"from": frm, "to": to}
        if reason is not None:
            body["reason"] = reason
        self._ok(
            self.client.post(
                f"{BASE}/runbook/steps/{step_id}/status",
                json=body,
                headers=csrf_headers(self.csrf),
            )
        )

    def remove_step(self, step_id: str) -> Any:
        with while_planning(self.db, VERSION):
            return self.client.delete(
                f"{BASE}/runbook/steps/{step_id}?row_version=1", headers=csrf_headers(self.csrf)
            )

    def remove_destination(self, rd: str) -> Any:
        with while_planning(self.db, VERSION):
            return self.client.delete(f"{BASE}/destinations/{rd}", headers=csrf_headers(self.csrf))

    def remove_component(self, entry_id: str) -> Any:
        with while_planning(self.db, VERSION):
            return self.client.delete(
                f"{BASE}/components/{entry_id}", headers=csrf_headers(self.csrf)
            )

    def set_scope(self, entry_id: str, rds: list[str] | None) -> Any:
        body: dict[str, Any] = (
            {"all_destinations": True}
            if rds is None
            else {"all_destinations": False, "destination_ids": rds}
        )
        with while_planning(self.db, VERSION):
            return self.client.put(
                f"{BASE}/components/{entry_id}/destinations",
                json=body,
                headers=csrf_headers(self.csrf),
            )

    def audits(self, action: str) -> int:
        self.db.expire_all()
        return (
            self.db.scalar(
                select(func.count()).select_from(AuditEvent).where(AuditEvent.action == action)
            )
            or 0
        )

    def step_exists(self, step_id: str) -> bool:
        self.db.expire_all()
        return self.db.scalar(select(RunbookStep.id).where(RunbookStep.id == step_id)) is not None

    def release_status(self) -> str:
        self.db.expire_all()
        return self.db.scalars(select(Release.status).where(Release.version == VERSION)).one()


def _refused(response: Any, message: str) -> None:
    assert response.status_code == 409, response.text
    assert response.json()["error"] == {"code": "step_started", "message": message}


# --- guards --------------------------------------------------------------------------------


def test_remove_started_step_409(client: TestClient, db_session: Session) -> None:
    w = World(client, db_session)
    step = w.ad_hoc("Flush cache", w.eu)
    w.tick(step, "not_started", "in_progress")

    _refused(w.remove_step(step), STEP_STARTED_MESSAGE)

    assert w.step_exists(step)
    assert w.audits(audit_actions.RELEASE_STEP_REMOVED) == 0


def test_remove_destination_with_started_step_409(client: TestClient, db_session: Session) -> None:
    w = World(client, db_session)
    step = w.ad_hoc("Flush cache", w.eu)
    w.ad_hoc("Warm cache", w.eu)
    w.tick(step, "not_started", "done")

    _refused(w.remove_destination(w.eu), DESTINATION_STARTED_MESSAGE)

    assert db_session.get(ReleaseDestination, w.eu) is not None
    assert w.step_exists(step)
    assert w.audits(audit_actions.RELEASE_DESTINATION_REMOVED) == 0


def test_remove_component_with_started_deploy_step_409(
    client: TestClient, db_session: Session
) -> None:
    w = World(client, db_session)
    entry = w.add_component()
    # Started in two destinations: the message names the first by name (Europe < united states).
    w.tick(w.deploy_step(w.us), "not_started", "done")
    w.tick(w.deploy_step(w.eu), "not_started", "in_progress")
    au_deploy = w.deploy_step(w.au)

    _refused(w.remove_component(entry), "Deploy API has started in Europe, so it can't be removed.")

    db_session.expire_all()
    assert db_session.get(ReleaseComponent, entry) is not None
    assert w.step_exists(au_deploy)
    assert w.audits(audit_actions.RELEASE_COMPONENT_REMOVED) == 0


def test_narrow_scope_over_started_deploy_step_409(client: TestClient, db_session: Session) -> None:
    w = World(client, db_session)
    entry = w.add_component()
    eu_deploy = w.deploy_step(w.eu)
    w.tick(eu_deploy, "not_started", "done")

    _refused(
        w.set_scope(entry, [w.au]), "Deploy API has started in Europe, so it can't be removed."
    )

    db_session.expire_all()
    unchanged = db_session.get(ReleaseComponent, entry)
    assert unchanged is not None
    assert unchanged.all_destinations is True
    assert w.step_exists(eu_deploy)
    assert w.audits(audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED) == 0

    # Dropping only untouched destinations, and widening again, still work.
    assert w.set_scope(entry, [w.eu]).status_code == 200
    assert w.step_exists(eu_deploy)
    assert w.set_scope(entry, None).status_code == 200
    assert w.step_exists(eu_deploy)
    assert w.audits(audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED) == 2


def test_failed_then_undone_still_counts_as_started(
    client: TestClient, db_session: Session
) -> None:
    w = World(client, db_session)
    entry = w.add_component()
    step = w.ad_hoc("Flush cache", w.au)
    deploy = w.deploy_step(w.eu)
    for target in (step, deploy):
        w.tick(target, "not_started", "failed", "Timed out")
        w.tick(target, "failed", "in_progress")
        w.tick(target, "in_progress", "not_started")

    _refused(w.remove_step(step), STEP_STARTED_MESSAGE)
    _refused(w.remove_destination(w.au), DESTINATION_STARTED_MESSAGE)
    _refused(w.remove_step(deploy), STEP_STARTED_MESSAGE)
    message = "Deploy API has started in Europe, so it can't be removed."
    _refused(w.remove_component(entry), message)
    _refused(w.set_scope(entry, [w.au]), message)


def test_unstarted_removals_still_work_and_do_not_change_release_status(
    client: TestClient, db_session: Session
) -> None:
    w = World(client, db_session)
    entry = w.add_component()
    started = w.ad_hoc("Flush cache", w.eu)
    spare = w.ad_hoc("Warm cache", w.eu)
    w.tick(started, "not_started", "done")
    assert w.release_status() == "in_progress"

    # A Deploy step that hasn't started can go (Slice 4 then narrows the entry's scope).
    assert w.remove_step(w.deploy_step(w.us)).status_code == 204
    assert w.remove_step(spare).status_code == 204
    assert w.remove_destination(w.au).status_code == 204
    # Europe's Deploy step hasn't started, even though another Europe step has.
    assert w.remove_component(entry).status_code == 204

    assert w.step_exists(started)
    assert w.release_status() == "in_progress"
