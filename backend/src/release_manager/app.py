import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.middleware import Middleware

from release_manager.api import (
    audit,
    auth,
    components,
    destinations,
    health,
    releases,
    runbook_template,
    runbooks,
    system_settings,
    users,
)
from release_manager.config import Settings, get_settings
from release_manager.db import get_engine
from release_manager.errors import install_error_handlers
from release_manager.logging_setup import configure_logging
from release_manager.middleware import (
    JsonContentTypeMiddleware,
    ProbeExemptTrustedHostMiddleware,
    RequestIdMiddleware,
    SecurityHeadersMiddleware,
    UnhandledErrorMiddleware,
)
from release_manager.spa import mount_spa

logger = logging.getLogger(__name__)


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    # create_engine does not connect, so startup never depends on the database being up
    # (/readyz reports that). An engine injected before startup (tests) is left alone.
    owned = getattr(app.state, "engine", None) is None
    if owned:
        app.state.engine = get_engine(app.state.settings)
    try:
        yield
    finally:
        if owned:
            app.state.engine.dispose()


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)
    if settings.secure_cookies and not settings.email_configured:
        logger.warning(
            "email is not configured: set APP_URL, RESEND_API_KEY and EMAIL_FROM; "
            "password reset emails are dropped until then"
        )
    # Outermost first: host check, then request id, then security headers,
    # then the 500 catch-all and the content-type guard (inside the first two so their
    # responses carry the request id and security headers).
    app = FastAPI(
        title="Release Manager",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=_lifespan,
        middleware=[
            Middleware(ProbeExemptTrustedHostMiddleware, allowed_hosts=settings.allowed_hosts),
            Middleware(RequestIdMiddleware),
            Middleware(SecurityHeadersMiddleware, hsts=settings.secure_cookies),
            Middleware(UnhandledErrorMiddleware),
            Middleware(JsonContentTypeMiddleware),
        ],
    )
    app.state.settings = settings
    install_error_handlers(app)
    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(users.router)
    app.include_router(audit.router)
    app.include_router(components.router)
    app.include_router(destinations.router)
    app.include_router(releases.router)
    app.include_router(runbook_template.router)
    app.include_router(runbooks.router)
    app.include_router(system_settings.router)
    if settings.static_dir is not None:
        mount_spa(app, settings.static_dir)  # last: API and health routes take precedence
    return app
