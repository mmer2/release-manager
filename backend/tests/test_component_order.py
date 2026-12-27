"""Deployment order in runbooks: a release copies it when created and keeps to the copy."""

import uuid
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import (
    admin_login,
    csrf_headers,
    make_component,
    make_destination,
    while_planning,
)
from factories import signed_in_user_id
from release_manager.models.component import Component
from release_manager.models.release import Release
from release_manager.models.runbook import RunbookStep

VERSION = "2523"
RELEASES = "/api/v1/releases"
BASE = f"{RELEASES}/{VERSION}"


class Night:
    """One release in one destination (Europe), driven through the API."""

    def __init__(self, client: TestClient, db: Session) -> None:
        self.client = client
        self.db = db
        self.csrf = admin_login(client, db)
        self.components: dict[str, Component] = {}
        self.entries: dict[str, str] = {}
        self.eu = ""

    def catalogue(self, orders: dict[str, int | None]) -> None:
        for name, order in orders.items():
            self.components[name] = make_component(self.db, name, deployment_order=order)
        self.db.commit()

    def send(self, method: str, path: str, body: dict[str, Any], status: int) -> Any:
        response = self.client.request(method, path, json=body, headers=csrf_headers(self.csrf))
        assert response.status_code == status, response.text
        return response.json()

    def create(self, *names: str) -> None:
        europe = make_destination(self.db)
        self.db.commit()
        body = self.send(
            "POST",
            RELEASES,
            {
                "version": VERSION,
                "owner_id": signed_in_user_id(self.client),
                "destinations": [{"destination_id": str(europe.id)}],
                "components": [{"component_id": str(self.components[n].id)} for n in names],
            },
            201,
        )
        self.eu = body["destinations"][0]["id"]
        self.entries = {c["component"]["name"]: c["id"] for c in body["components"]}

    def add(self, name: str, **scope: Any) -> None:
        body = {"component_id": str(self.components[name].id), **scope}
        with while_planning(self.db, VERSION):
            self.entries[name] = self.send("POST", f"{BASE}/components", body, 201)["id"]

    def add_destination(self, name: str, code: str) -> str:
        destination = make_destination(self.db, name, code)
        self.db.commit()
        body = {"destination_id": str(destination.id)}
        with while_planning(self.db, VERSION):
            rd_id: str = self.send("POST", f"{BASE}/destinations", body, 201)["id"]
        return rd_id

    def set_order(self, name: str, order: int | None) -> None:
        component = self.components[name]
        self.db.refresh(component)
        body = {"row_version": component.row_version, "deployment_order": order}
        self.send("PATCH", f"/api/v1/components/{component.id}", body, 200)

    def steps(self, rd_id: str | None = None) -> list[RunbookStep]:
        self.db.expire_all()
        found = list(
            self.db.scalars(
                select(RunbookStep)
                .where(
                    RunbookStep.release_destination_id == uuid.UUID(rd_id or self.eu),
                    RunbookStep.phase == "deployment",
                )
                .order_by(RunbookStep.position, RunbookStep.id)
            )
        )
        assert [s.position for s in found] == list(range(1, len(found) + 1))
        return found

    def order(self, rd_id: str | None = None) -> list[str]:
        return [s.title.removeprefix("Deploy ") for s in self.steps(rd_id)]

    def step(self, name: str) -> RunbookStep:
        return next(s for s in self.steps() if s.title.removeprefix("Deploy ") == name)

    def move(self, *names: str) -> None:
        body = {
            "release_destination_id": self.eu,
            "phase": "deployment",
            "ids": [str(self.step(n).id) for n in names],
            "expected_ids": [str(s.id) for s in self.steps()],
        }
        self.send("POST", f"{BASE}/runbook/order", body, 200)

    def ad_hoc(self, title: str) -> None:
        body = {"title": title, "destination_ids": [self.eu]}
        self.send("POST", f"{BASE}/runbook/steps", body, 201)

    def ready(self) -> None:
        self.send("POST", f"{BASE}/ready", {"row_version": 1}, 200)

    def status(self, name: str, frm: str, to: str, **extra: str) -> None:
        path = f"{BASE}/runbook/steps/{self.step(name).id}/status"
        self.send("POST", path, {"from": frm, "to": to, **extra}, 200)


def test_new_release_follows_the_order(client: TestClient, db_session: Session) -> None:
    night = Night(client, db_session)
    night.catalogue({"Alpha": None, "bravo": 2, "Charlie": 2, "Delta": 1, "echo": None})
    night.create("Alpha", "bravo", "Charlie", "Delta", "echo")
    assert night.order() == ["Delta", "bravo", "Charlie", "Alpha", "echo"]


def test_new_release_without_any_order_is_alphabetical(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"Charlie": None, "alpha": None, "Bravo": None})
    night.create("Charlie", "alpha", "Bravo")
    assert night.order() == ["alpha", "Bravo", "Charlie"]


def test_release_copies_every_number_not_just_its_components(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"Alpha": 2, "Bravo": 1, "Charlie": None})
    night.create("Alpha")
    release = db_session.scalars(select(Release)).one()
    assert release.deployment_order == {
        str(night.components["Alpha"].id): 2,
        str(night.components["Bravo"].id): 1,
    }


def test_destination_added_after_the_order_changed_uses_the_copy(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"Alpha": 3, "Bravo": 2, "Charlie": 1})
    night.create("Alpha", "Bravo", "Charlie")
    night.set_order("Alpha", 1)
    night.set_order("Charlie", None)
    asia = night.add_destination("Asia", "AS")
    assert night.order() == ["Charlie", "Bravo", "Alpha"]
    assert night.order(asia) == ["Charlie", "Bravo", "Alpha"]


def test_late_component_slots_before_between_and_after(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"Ten": 10, "Thirty": 30, "Five": 5, "Twenty": 20, "Forty": 40, "Also 30": 30})
    night.create("Ten", "Thirty")
    for name in ("Five", "Twenty", "Forty", "Also 30"):
        night.add(name)
    assert night.order() == ["Five", "Ten", "Twenty", "Also 30", "Thirty", "Forty"]


def test_late_component_goes_above_unordered_ones(client: TestClient, db_session: Session) -> None:
    night = Night(client, db_session)
    night.catalogue({"Alpha": None, "Zulu": 1})
    night.create("Alpha")
    night.add("Zulu")
    assert night.order() == ["Zulu", "Alpha"]


def test_late_component_goes_below_the_last_started_step(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20, "C": 30, "D": 40})
    night.create("A", "C", "D")
    night.ready()
    night.status("A", "not_started", "done")
    night.status("C", "not_started", "in_progress")
    night.add("B")
    assert night.order() == ["A", "C", "B", "D"]


def test_failed_then_undone_step_counts_as_started(client: TestClient, db_session: Session) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20})
    night.create("B")
    night.ready()
    night.status("B", "not_started", "failed", reason="Timed out")
    night.status("B", "failed", "done")
    night.status("B", "done", "not_started")
    night.add("A")
    assert night.order() == ["B", "A"]


def test_late_component_goes_below_every_earlier_one_after_a_reorder(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20, "C": 30})
    night.create("A", "C")
    night.move("C", "A")
    night.add("B")
    assert night.order() == ["C", "A", "B"]


def test_ad_hoc_steps_are_left_alone(client: TestClient, db_session: Session) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20, "C": 30})
    night.create("A", "C")
    night.ad_hoc("Flush cache")
    night.move("A", "Flush cache", "C")
    night.add("B")
    assert night.order() == ["A", "Flush cache", "B", "C"]


def test_edited_title_still_counts_as_its_component(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20, "C": 30})
    night.create("A", "C")
    path = f"{BASE}/runbook/steps/{night.step('C').id}"
    night.send("PATCH", path, {"row_version": 1, "title": "Ship it"}, 200)
    night.add("B")
    assert night.order() == ["A", "B", "Ship it"]


def test_late_component_without_a_number_goes_last(client: TestClient, db_session: Session) -> None:
    night = Night(client, db_session)
    night.catalogue({"Alpha": None, "Bravo": None, "Charlie": 1})
    night.create("Bravo", "Charlie")
    night.add("Alpha")
    assert night.order() == ["Charlie", "Bravo", "Alpha"]


def test_number_given_after_the_release_is_ignored(client: TestClient, db_session: Session) -> None:
    night = Night(client, db_session)
    night.catalogue({"Alpha": None, "Bravo": 5})
    night.create("Bravo")
    night.set_order("Alpha", 1)
    night.catalogue({"Aardvark": 1})
    night.add("Alpha")
    night.add("Aardvark")
    assert night.order() == ["Bravo", "Alpha", "Aardvark"]


def test_limited_component_given_another_destination_slots_in(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20, "C": 30})
    night.create("A", "C")
    asia = night.add_destination("Asia", "AS")
    night.add("B", all_destinations=False, destination_ids=[asia])
    assert night.order() == ["A", "C"]
    path = f"{BASE}/components/{night.entries['B']}/destinations"
    night.send("PUT", path, {"all_destinations": True, "destination_ids": []}, 200)
    assert night.order() == ["A", "B", "C"]
    assert night.order(asia) == ["A", "B", "C"]


def test_release_with_no_copy_appends_as_before(client: TestClient, db_session: Session) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": None, "B": None, "C": None})
    night.create("B")
    # A release from before the feature: no copy, even though the components have numbers now.
    night.set_order("A", 1)
    night.set_order("B", 3)
    night.set_order("C", 2)
    night.add("C")
    night.add("A")
    assert night.order() == ["B", "C", "A"]
    assert night.order(night.add_destination("Asia", "AS")) == ["A", "B", "C"]


def test_other_steps_keep_their_row_version(client: TestClient, db_session: Session) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20, "C": 30})
    night.create("A", "C")
    night.add("B")
    assert [s.row_version for s in night.steps()] == [1, 1, 1]


def test_late_component_goes_below_a_started_ad_hoc_step(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20})
    night.create("B")
    night.ad_hoc("Flush cache")
    night.ready()
    night.status("Flush cache", "not_started", "done")
    night.add("A")
    assert night.order() == ["B", "Flush cache", "A"]


def test_late_component_goes_below_a_skipped_step(client: TestClient, db_session: Session) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20, "C": 30})
    night.create("B", "C")
    night.ready()
    night.status("B", "not_started", "skipped", reason="No changes")
    night.add("A")
    assert night.order() == ["B", "A", "C"]


def test_component_removed_and_added_back_returns_to_its_place(
    client: TestClient, db_session: Session
) -> None:
    night = Night(client, db_session)
    night.catalogue({"A": 10, "B": 20, "C": 30})
    night.create("A", "B", "C")
    removed = client.delete(
        f"{BASE}/components/{night.entries['B']}", headers=csrf_headers(night.csrf)
    )
    assert removed.status_code == 204, removed.text
    night.add("B")
    assert night.order() == ["A", "B", "C"]
