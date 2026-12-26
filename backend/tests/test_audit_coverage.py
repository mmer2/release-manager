"""Audit-coverage gate: every mutating route must write exactly one audit event.

Plans 2 and 3: append a RouteCase to MUTATING_ROUTES for every new POST/PUT/PATCH/DELETE route
(except login, logout and change-password, which have dedicated tests). The payload must make a
real change, because a no-op update intentionally writes no audit row. A new mutating route that
is neither listed here nor in EXEMPT makes test_every_mutating_route_is_covered fail.
"""

from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from catalogue_helpers import make_component, make_destination
from factories import login, make_user
from release_manager.app import create_app
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.component import Component
from release_manager.models.destination import Destination
from release_manager.models.github_settings import GitHubSettings
from release_manager.models.release import Release, ReleaseComponent, ReleasePullRequest
from release_manager.models.runbook import ReleaseDestination, RunbookStep
from release_manager.models.template_step import TemplateStep
from release_manager.models.user import User
from release_manager.services import github
from release_manager.services import users as user_service

TEMP = "temporary-pass-phrase"  # noqa: S105 (test fixture value)


class _FakeGitHub:
    def login(self) -> str:
        return "sam-okafor"


@dataclass(frozen=True)
class Context:
    """Pre-made rows a case can target. Extend (don't replace) when adding routes."""

    actor: User
    target: User
    component: Component
    destination: Destination
    other_destination: Destination
    template_step: TemplateStep
    other_template_step: TemplateStep
    release: Release
    cancelled_release: Release
    pull_request: ReleasePullRequest
    entry: ReleaseComponent
    spare_component: Component
    release_destination: ReleaseDestination
    step: RunbookStep
    other_step: RunbookStep
    # In an in_progress release, so a tick writes only its own event (no release.started).
    started_release: Release
    started_step: RunbookStep
    # In progress with its only destination done, so Mark complete succeeds.
    ready_release: Release
    # Marked ready with no step recorded, so it can go back to planning.
    marked_ready_release: Release
    # The one GitHub settings row, with a token already set (so removing it is a real change).
    github: GitHubSettings


@dataclass(frozen=True)
class RouteCase:
    id: str
    method: str
    template: str  # as declared on the route, e.g. /api/v1/users/{user_id}
    path: Callable[[Context], str]
    payload: Callable[[Context], dict[str, Any]]
    expected_action: str
    status: int


MUTATING_ROUTES: list[RouteCase] = [
    RouteCase(
        id="create-user",
        method="POST",
        template="/api/v1/users",
        path=lambda ctx: "/api/v1/users",
        payload=lambda ctx: {
            "username": "newuser",
            "display_name": "New User",
            "role": "reader",
            "temporary_password": TEMP,
            "email": "audited@example.com",
        },
        expected_action=audit_actions.USER_CREATED,
        status=201,
    ),
    RouteCase(
        id="update-user",
        method="PATCH",
        template="/api/v1/users/{user_id}",
        path=lambda ctx: f"/api/v1/users/{ctx.target.id}",
        payload=lambda ctx: {"row_version": ctx.target.row_version, "role": "contributor"},
        expected_action=audit_actions.USER_UPDATED,
        status=200,
    ),
    RouteCase(
        id="reset-password",
        method="POST",
        template="/api/v1/users/{user_id}/reset-password",
        path=lambda ctx: f"/api/v1/users/{ctx.target.id}/reset-password",
        payload=lambda ctx: {"temporary_password": TEMP},
        expected_action=audit_actions.USER_PASSWORD_RESET,
        status=200,
    ),
    RouteCase(
        id="create-component",
        method="POST",
        template="/api/v1/components",
        path=lambda ctx: "/api/v1/components",
        payload=lambda ctx: {
            "name": "Brand new",
            "description": "d",
            "deployment_method": "bamboo",
        },
        expected_action=audit_actions.COMPONENT_CREATED,
        status=201,
    ),
    RouteCase(
        id="update-component",
        method="PATCH",
        template="/api/v1/components/{component_id}",
        path=lambda ctx: f"/api/v1/components/{ctx.component.id}",
        payload=lambda ctx: {"row_version": ctx.component.row_version, "name": "Renamed"},
        expected_action=audit_actions.COMPONENT_UPDATED,
        status=200,
    ),
    RouteCase(
        id="create-destination",
        method="POST",
        template="/api/v1/destinations",
        path=lambda ctx: "/api/v1/destinations",
        payload=lambda ctx: {"name": "Brand new", "code": "new"},
        expected_action=audit_actions.DESTINATION_CREATED,
        status=201,
    ),
    RouteCase(
        id="update-destination",
        method="PATCH",
        template="/api/v1/destinations/{destination_id}",
        path=lambda ctx: f"/api/v1/destinations/{ctx.destination.id}",
        payload=lambda ctx: {"row_version": ctx.destination.row_version, "name": "Renamed"},
        expected_action=audit_actions.DESTINATION_UPDATED,
        status=200,
    ),
    RouteCase(
        id="create-template-step",
        method="POST",
        template="/api/v1/runbook-template/steps",
        path=lambda ctx: "/api/v1/runbook-template/steps",
        payload=lambda ctx: {"phase": "pre_deployment", "title": "Brand new"},
        expected_action=audit_actions.TEMPLATE_STEP_CREATED,
        status=201,
    ),
    RouteCase(
        id="update-template-step",
        method="PATCH",
        template="/api/v1/runbook-template/steps/{step_id}",
        path=lambda ctx: f"/api/v1/runbook-template/steps/{ctx.template_step.id}",
        payload=lambda ctx: {"row_version": ctx.template_step.row_version, "title": "Renamed"},
        expected_action=audit_actions.TEMPLATE_STEP_UPDATED,
        status=200,
    ),
    RouteCase(
        id="delete-template-step",
        method="DELETE",
        template="/api/v1/runbook-template/steps/{step_id}",
        path=lambda ctx: (
            f"/api/v1/runbook-template/steps/{ctx.template_step.id}"
            f"?row_version={ctx.template_step.row_version}"
        ),
        payload=lambda ctx: {},
        expected_action=audit_actions.TEMPLATE_STEP_REMOVED,
        status=204,
    ),
    RouteCase(
        id="reorder-template",
        method="POST",
        template="/api/v1/runbook-template/order",
        path=lambda ctx: "/api/v1/runbook-template/order",
        payload=lambda ctx: {
            "phase": "pre_deployment",
            "ids": [str(ctx.other_template_step.id), str(ctx.template_step.id)],
            "expected_ids": [str(ctx.template_step.id), str(ctx.other_template_step.id)],
        },
        expected_action=audit_actions.TEMPLATE_REORDERED,
        status=200,
    ),
    RouteCase(
        id="create-release",
        method="POST",
        template="/api/v1/releases",
        path=lambda ctx: "/api/v1/releases",
        payload=lambda ctx: {"version": "9.9.9", "owner_id": str(ctx.actor.id)},
        expected_action=audit_actions.RELEASE_CREATED,
        status=201,
    ),
    RouteCase(
        id="update-release",
        method="PATCH",
        template="/api/v1/releases/{version}",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}",
        payload=lambda ctx: {"row_version": ctx.release.row_version, "summary_md": "notes"},
        expected_action=audit_actions.RELEASE_UPDATED,
        status=200,
    ),
    RouteCase(
        id="cancel-release",
        method="POST",
        template="/api/v1/releases/{version}/cancel",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}/cancel",
        payload=lambda ctx: {"row_version": ctx.release.row_version, "reason": "No longer needed"},
        expected_action=audit_actions.RELEASE_CANCELLED,
        status=200,
    ),
    RouteCase(
        id="complete-release",
        method="POST",
        template="/api/v1/releases/{version}/complete",
        path=lambda ctx: f"/api/v1/releases/{ctx.ready_release.version}/complete",
        payload=lambda ctx: {"row_version": ctx.ready_release.row_version},
        expected_action=audit_actions.RELEASE_COMPLETED,
        status=200,
    ),
    RouteCase(
        id="mark-release-ready",
        method="POST",
        template="/api/v1/releases/{version}/ready",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}/ready",
        payload=lambda ctx: {"row_version": ctx.release.row_version},
        expected_action=audit_actions.RELEASE_MARKED_READY,
        status=200,
    ),
    RouteCase(
        id="return-release-to-planning",
        method="POST",
        template="/api/v1/releases/{version}/planning",
        path=lambda ctx: f"/api/v1/releases/{ctx.marked_ready_release.version}/planning",
        payload=lambda ctx: {"row_version": ctx.marked_ready_release.row_version},
        expected_action=audit_actions.RELEASE_RETURNED_TO_PLANNING,
        status=200,
    ),
    RouteCase(
        id="reopen-release",
        method="POST",
        template="/api/v1/releases/{version}/reopen",
        path=lambda ctx: f"/api/v1/releases/{ctx.cancelled_release.version}/reopen",
        payload=lambda ctx: {
            "row_version": ctx.cancelled_release.row_version,
            "reason": "Needed after all",
        },
        expected_action=audit_actions.RELEASE_REOPENED,
        status=200,
    ),
    RouteCase(
        id="add-release-pull-request",
        method="POST",
        template="/api/v1/releases/{version}/pull-requests",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}/pull-requests",
        payload=lambda ctx: {"url": "https://github.com/example-org/docs/pull/2"},
        expected_action=audit_actions.RELEASE_PULL_REQUEST_ADDED,
        status=201,
    ),
    RouteCase(
        id="update-release-pull-request",
        method="PATCH",
        template="/api/v1/releases/{version}/pull-requests/{pull_request_id}",
        path=lambda ctx: (
            f"/api/v1/releases/{ctx.release.version}/pull-requests/{ctx.pull_request.id}"
        ),
        payload=lambda ctx: {"url": "https://github.com/example-org/core/pull/3"},
        expected_action=audit_actions.RELEASE_PULL_REQUEST_UPDATED,
        status=200,
    ),
    RouteCase(
        id="remove-release-pull-request",
        method="DELETE",
        template="/api/v1/releases/{version}/pull-requests/{pull_request_id}",
        path=lambda ctx: (
            f"/api/v1/releases/{ctx.release.version}/pull-requests/{ctx.pull_request.id}"
        ),
        payload=lambda ctx: {},
        expected_action=audit_actions.RELEASE_PULL_REQUEST_REMOVED,
        status=204,
    ),
    RouteCase(
        id="add-release-component",
        method="POST",
        template="/api/v1/releases/{version}/components",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}/components",
        payload=lambda ctx: {"component_id": str(ctx.spare_component.id)},
        expected_action=audit_actions.RELEASE_COMPONENT_ADDED,
        status=201,
    ),
    RouteCase(
        id="remove-release-component",
        method="DELETE",
        template="/api/v1/releases/{version}/components/{entry_id}",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}/components/{ctx.entry.id}",
        payload=lambda ctx: {},
        expected_action=audit_actions.RELEASE_COMPONENT_REMOVED,
        status=204,
    ),
    RouteCase(
        id="set-component-destinations",
        method="PUT",
        template="/api/v1/releases/{version}/components/{entry_id}/destinations",
        path=lambda ctx: (
            f"/api/v1/releases/{ctx.release.version}/components/{ctx.entry.id}/destinations"
        ),
        payload=lambda ctx: {
            "all_destinations": False,
            "destination_ids": [str(ctx.release_destination.id)],
        },
        expected_action=audit_actions.RELEASE_COMPONENT_DESTINATIONS_CHANGED,
        status=200,
    ),
    RouteCase(
        id="add-release-destination",
        method="POST",
        template="/api/v1/releases/{version}/destinations",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}/destinations",
        payload=lambda ctx: {"destination_id": str(ctx.other_destination.id)},
        expected_action=audit_actions.RELEASE_DESTINATION_ADDED,
        status=201,
    ),
    RouteCase(
        id="plan-release-destination",
        method="PATCH",
        template="/api/v1/releases/{version}/destinations/{rd_id}",
        path=lambda ctx: (
            f"/api/v1/releases/{ctx.release.version}/destinations/{ctx.release_destination.id}"
        ),
        payload=lambda ctx: {"planned_on": "2027-01-02"},
        expected_action=audit_actions.RELEASE_DESTINATION_PLANNED,
        status=200,
    ),
    RouteCase(
        id="remove-release-destination",
        method="DELETE",
        template="/api/v1/releases/{version}/destinations/{rd_id}",
        path=lambda ctx: (
            f"/api/v1/releases/{ctx.release.version}/destinations/{ctx.release_destination.id}"
        ),
        payload=lambda ctx: {},
        expected_action=audit_actions.RELEASE_DESTINATION_REMOVED,
        status=204,
    ),
    RouteCase(
        id="add-runbook-step",
        method="POST",
        template="/api/v1/releases/{version}/runbook/steps",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}/runbook/steps",
        payload=lambda ctx: {"title": "Flush cache"},
        expected_action=audit_actions.RELEASE_STEP_ADDED,
        status=201,
    ),
    RouteCase(
        id="update-runbook-step",
        method="PATCH",
        template="/api/v1/releases/{version}/runbook/steps/{step_id}",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}/runbook/steps/{ctx.step.id}",
        payload=lambda ctx: {"row_version": ctx.step.row_version, "title": "Renamed"},
        expected_action=audit_actions.RELEASE_STEP_UPDATED,
        status=200,
    ),
    RouteCase(
        id="remove-runbook-step",
        method="DELETE",
        template="/api/v1/releases/{version}/runbook/steps/{step_id}",
        path=lambda ctx: (
            f"/api/v1/releases/{ctx.release.version}/runbook/steps/{ctx.step.id}"
            f"?row_version={ctx.step.row_version}"
        ),
        payload=lambda ctx: {},
        expected_action=audit_actions.RELEASE_STEP_REMOVED,
        status=204,
    ),
    RouteCase(
        id="reorder-runbook",
        method="POST",
        template="/api/v1/releases/{version}/runbook/order",
        path=lambda ctx: f"/api/v1/releases/{ctx.release.version}/runbook/order",
        payload=lambda ctx: {
            "release_destination_id": str(ctx.release_destination.id),
            "phase": "deployment",
            "ids": [str(ctx.other_step.id), str(ctx.step.id)],
            "expected_ids": [str(ctx.step.id), str(ctx.other_step.id)],
        },
        expected_action=audit_actions.RELEASE_STEPS_REORDERED,
        status=200,
    ),
    RouteCase(
        id="change-step-status",
        method="POST",
        template="/api/v1/releases/{version}/runbook/steps/{step_id}/status",
        path=lambda ctx: (
            f"/api/v1/releases/{ctx.started_release.version}/runbook/steps/"
            f"{ctx.started_step.id}/status"
        ),
        payload=lambda ctx: {"from": "not_started", "to": "done"},
        expected_action=audit_actions.RELEASE_STEP_STATUS_CHANGED,
        status=200,
    ),
    RouteCase(
        id="update-step-notes",
        method="PATCH",
        template="/api/v1/releases/{version}/runbook/steps/{step_id}/notes",
        path=lambda ctx: (
            f"/api/v1/releases/{ctx.release.version}/runbook/steps/{ctx.step.id}/notes"
        ),
        payload=lambda ctx: {"row_version": ctx.step.row_version, "notes_md": "Checked"},
        expected_action=audit_actions.RELEASE_STEP_UPDATED,
        status=200,
    ),
    RouteCase(
        id="set-github-token",
        method="PUT",
        template="/api/v1/system-settings/github/token",
        path=lambda ctx: "/api/v1/system-settings/github/token",
        payload=lambda ctx: {
            "token": "github_pat_replacement",
            "row_version": ctx.github.row_version,
        },
        expected_action=audit_actions.GITHUB_TOKEN_SET,
        status=200,
    ),
    RouteCase(
        id="remove-github-token",
        method="DELETE",
        template="/api/v1/system-settings/github/token",
        path=lambda ctx: (
            f"/api/v1/system-settings/github/token?row_version={ctx.github.row_version}"
        ),
        payload=lambda ctx: {},
        expected_action=audit_actions.GITHUB_TOKEN_REMOVED,
        status=204,
    ),
    RouteCase(
        id="update-github-settings",
        method="PATCH",
        template="/api/v1/system-settings/github",
        path=lambda ctx: "/api/v1/system-settings/github",
        payload=lambda ctx: {"recheck_minutes": 9, "row_version": ctx.github.row_version},
        expected_action=audit_actions.GITHUB_SETTINGS_UPDATED,
        status=200,
    ),
    RouteCase(
        id="update-app-url",
        method="PATCH",
        template="/api/v1/system-settings/app-url",
        path=lambda ctx: "/api/v1/system-settings/app-url",
        payload=lambda ctx: {"app_url": "http://releases.example.com", "row_version": 1},
        expected_action=audit_actions.SYSTEM_APP_URL_UPDATED,
        status=200,
    ),
    RouteCase(
        id="update-email-settings",
        method="PUT",
        template="/api/v1/system-settings/email",
        path=lambda ctx: "/api/v1/system-settings/email",
        payload=lambda ctx: {
            "provider": "resend",
            "email_from": "Release Manager <releases@example.com>",
            "resend_api_key": "re_example",
            "row_version": 1,
        },
        expected_action=audit_actions.EMAIL_SETTINGS_UPDATED,
        status=200,
    ),
    RouteCase(
        id="update-release-emails",
        method="PUT",
        template="/api/v1/system-settings/release-emails",
        path=lambda ctx: "/api/v1/system-settings/release-emails",
        payload=lambda ctx: {"emails": ["sam@example.com"], "row_version": 1},
        expected_action=audit_actions.RELEASE_EMAILS_UPDATED,
        status=200,
    ),
]


EXEMPT: frozenset[tuple[str, str]] = frozenset(
    {
        ("POST", "/api/v1/auth/login"),
        ("POST", "/api/v1/auth/logout"),
        ("POST", "/api/v1/auth/change-password"),
        # Audited by dedicated tests: test_password_reset_service (requested, completed).
        ("POST", "/api/v1/auth/password-reset/request"),
        ("POST", "/api/v1/auth/password-reset/confirm"),
        # Read-only; a POST only so the token stays out of URLs and the access log.
        ("POST", "/api/v1/auth/password-reset/check"),
        # Audited by a dedicated test: test_system_settings (email.test_sent).
        ("POST", "/api/v1/system-settings/test-email"),
        # Changes no setting (only who the token reads as, or that it stopped working).
        ("POST", "/api/v1/system-settings/github/test"),
    }
)


def _api_routes(routes: Sequence[Any]) -> Iterator[APIRoute]:
    for route in routes:
        if isinstance(route, APIRoute):
            yield route
        elif hasattr(route, "original_router"):
            # Newer FastAPI wraps include_router() results lazily; unwrap to the real routes.
            # Routers here carry their prefix in route.path and are included without one.
            yield from _api_routes(route.original_router.routes)


def test_every_mutating_route_is_covered(settings: Settings) -> None:
    covered = {(c.method, c.template) for c in MUTATING_ROUTES} | EXEMPT
    actual = {
        (method, route.path)
        for route in _api_routes(create_app(settings).routes)
        if route.path.startswith("/api/")
        for method in route.methods
        if method in {"POST", "PUT", "PATCH", "DELETE"}
    }
    assert actual, "route enumeration found nothing; the gate would be vacuous"
    missing = sorted(actual - covered)
    assert not missing, f"Mutating routes missing from MUTATING_ROUTES (or EXEMPT): {missing}"
    stale = sorted(covered - actual)
    assert not stale, f"MUTATING_ROUTES/EXEMPT entries with no matching route: {stale}"


def _count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(AuditEvent)) or 0


@pytest.mark.parametrize("case", MUTATING_ROUTES, ids=lambda c: c.id)
def test_every_mutating_route_writes_exactly_one_audit_event(
    case: RouteCase,
    client: TestClient,
    db_session: Session,
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Saving a token asks GitHub who it reads as; nothing here may reach the network.
    monkeypatch.setattr(github, "client_for", lambda token: _FakeGitHub())
    actor = make_user(db_session, username="root", role=Role.ADMIN)
    target = make_user(db_session, username="target", role=Role.READER)
    component = make_component(db_session, "Existing")
    destination = make_destination(db_session, "Europe", "EU", 1)
    other_destination = make_destination(db_session, "Australia", "AU", 2)
    template_step = TemplateStep(phase="pre_deployment", position=1, title="First")
    other_template_step = TemplateStep(phase="pre_deployment", position=2, title="Second")
    release = Release(
        version="1.0.0", branch="1.0.0", status="planning", created_by=actor.id, owner_id=actor.id
    )
    cancelled_release = Release(
        version="0.9.0", branch="0.9.0", status="cancelled", created_by=actor.id, owner_id=actor.id
    )
    started_release = Release(
        version="0.8.0",
        branch="0.8.0",
        status="in_progress",
        created_by=actor.id,
        owner_id=actor.id,
    )
    ready_release = Release(
        version="0.7.0",
        branch="0.7.0",
        status="in_progress",
        created_by=actor.id,
        owner_id=actor.id,
    )
    marked_ready_release = Release(
        version="0.6.0", branch="0.6.0", status="ready", created_by=actor.id, owner_id=actor.id
    )
    db_session.add_all(
        [
            template_step,
            other_template_step,
            release,
            cancelled_release,
            started_release,
            ready_release,
            marked_ready_release,
        ]
    )
    db_session.flush()
    pull_request = ReleasePullRequest(
        release_id=release.id,
        owner="example-org",
        repo="core",
        number=1,
        ref_key="example-org/core#1",
        url="https://github.com/example-org/core/pull/1",
        added_by=actor.id,
    )
    spare_component = make_component(db_session, "Spare")
    db_session.add(pull_request)
    db_session.flush()
    entry = ReleaseComponent(release_id=release.id, component_id=component.id, added_by=actor.id)
    release_destination = ReleaseDestination(
        release_id=release.id, destination_id=destination.id, added_by=actor.id
    )
    started_destination = ReleaseDestination(
        release_id=started_release.id, destination_id=destination.id, added_by=actor.id
    )
    ready_destination = ReleaseDestination(
        release_id=ready_release.id, destination_id=destination.id, added_by=actor.id
    )
    db_session.add_all([entry, release_destination, started_destination, ready_destination])
    db_session.flush()
    done_at = datetime.now(UTC)
    done_step = RunbookStep(
        release_destination_id=ready_destination.id,
        phase="deployment",
        position=1,
        title="Done already",
        source="ad_hoc",
        added_by=actor.id,
        status="done",
        started_at=done_at,
        started_by=actor.id,
        completed_at=done_at,
        completed_by=actor.id,
    )
    started_step = RunbookStep(
        release_destination_id=started_destination.id,
        phase="deployment",
        position=1,
        title="Tick me",
        source="ad_hoc",
        added_by=actor.id,
    )
    step, other_step = (
        RunbookStep(
            release_destination_id=release_destination.id,
            phase="deployment",
            position=position,
            title=title,
            source="ad_hoc",
            added_by=actor.id,
        )
        for position, title in ((1, "First"), (2, "Second"))
    )
    db_session.add_all([step, other_step, started_step, done_step])
    db_session.flush()
    github_row = db_session.scalars(select(GitHubSettings)).one()
    github_row.token_ciphertext = github.encrypt_token(
        "github_pat_example", settings.secret_key.get_secret_value()
    )
    github_row.token_login = "sam-okafor"
    db_session.flush()
    ctx = Context(
        actor=actor,
        target=target,
        component=component,
        destination=destination,
        other_destination=other_destination,
        template_step=template_step,
        other_template_step=other_template_step,
        release=release,
        cancelled_release=cancelled_release,
        pull_request=pull_request,
        entry=entry,
        spare_component=spare_component,
        release_destination=release_destination,
        step=step,
        other_step=other_step,
        started_release=started_release,
        started_step=started_step,
        ready_release=ready_release,
        marked_ready_release=marked_ready_release,
        github=github_row,
    )
    csrf = login(client, "root")
    before = _count(db_session)
    last_id = db_session.scalar(select(func.max(AuditEvent.id))) or 0

    response = client.request(
        case.method,
        case.path(ctx),
        json=case.payload(ctx) or None,
        headers={"X-CSRF-Token": csrf},
    )

    assert response.status_code == case.status, response.text
    assert _count(db_session) == before + 1
    new = db_session.scalars(select(AuditEvent).where(AuditEvent.id > last_id)).one()
    assert new.action == case.expected_action
    assert new.actor_user_id == actor.id


def test_audit_failure_rolls_back_change(
    client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_user(db_session, username="root", role=Role.ADMIN)
    csrf = login(client, "root")

    def boom(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("audit store unavailable")

    # Patch where services/users.py looks it up.
    monkeypatch.setattr(user_service.audit, "record", boom)
    # Same app and db override as `client`, but surface server errors as 500 responses.
    quiet = TestClient(client.app, raise_server_exceptions=False)
    quiet.cookies.update(client.cookies)

    response = quiet.post(
        "/api/v1/users",
        json={
            "username": "carol",
            "display_name": "Carol",
            "role": "reader",
            "temporary_password": TEMP,
            "email": "rollback@example.com",
        },
        headers={"X-CSRF-Token": csrf},
    )

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    assert db_session.scalar(select(User).where(User.username == "carol")) is None
