"""Every /api route except sign-in must sit behind current_session.

This guards Plans 2-3 too: a new router that forgets its auth dependency fails here. If a
route is intentionally public, add it to PUBLIC below with a reason, in the same change.
"""

from collections.abc import Iterator, Sequence
from typing import Any

from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute

from release_manager.api.deps import current_session
from release_manager.app import create_app
from release_manager.config import Settings

PUBLIC = {
    ("POST", "/api/v1/auth/login"),  # establishes the session
    ("POST", "/api/v1/auth/password-reset/request"),  # password reset: no session yet
    ("POST", "/api/v1/auth/password-reset/check"),  # password reset: no session yet
    ("POST", "/api/v1/auth/password-reset/confirm"),  # password reset: no session yet
    ("*", "/api/{path:path}"),  # JSON 404 catch-all; never reaches a handler
}


def _depends_on_session(dependant: Dependant) -> bool:
    return any(
        dep.call is current_session or _depends_on_session(dep) for dep in dependant.dependencies
    )


def _api_routes(routes: Sequence[Any]) -> Iterator[APIRoute]:
    for route in routes:
        if isinstance(route, APIRoute):
            yield route
        elif hasattr(route, "original_router"):
            # Newer FastAPI wraps include_router() results lazily; unwrap to the real routes.
            yield from _api_routes(route.original_router.routes)


def test_every_api_route_requires_a_session(settings: Settings) -> None:
    offenders: list[str] = []
    checked = 0
    for route in _api_routes(create_app(settings).routes):
        if not route.path.startswith("/api/"):
            continue
        for method in sorted(route.methods):
            if (method, route.path) in PUBLIC or ("*", route.path) in PUBLIC:
                continue
            checked += 1
            if not _depends_on_session(route.dependant):
                offenders.append(f"{method} {route.path}")
    assert checked >= 8, "route enumeration found too little; the gate would be vacuous"
    assert not offenders, f"routes without current_session: {offenders}"
