from fastapi import FastAPI
from starlette.middleware import Middleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from release_manager.api import auth, health, users
from release_manager.config import Settings, get_settings
from release_manager.errors import install_error_handlers
from release_manager.logging_setup import configure_logging
from release_manager.middleware import (
    JsonContentTypeMiddleware,
    RequestIdMiddleware,
    SecurityHeadersMiddleware,
)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)
    # Outermost first: host check, then request id, then security headers,
    # then the content-type guard (inside the first two so a 415 carries their headers).
    app = FastAPI(
        title="Release Manager",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        middleware=[
            Middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_hosts),
            Middleware(RequestIdMiddleware),
            Middleware(SecurityHeadersMiddleware, hsts=settings.secure_cookies),
            Middleware(JsonContentTypeMiddleware),
        ],
    )
    app.state.settings = settings
    install_error_handlers(app)
    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(users.router)
    return app
