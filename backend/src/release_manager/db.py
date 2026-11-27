from collections.abc import Iterator

from fastapi import Request
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

from release_manager.config import Settings

CONNECT_TIMEOUT_SECONDS = 2


def get_engine(settings: Settings) -> Engine:
    return create_engine(
        settings.database_url,
        pool_pre_ping=True,
        connect_args={"connect_timeout": CONNECT_TIMEOUT_SECONDS},
    )


def get_app_engine(request: Request) -> Engine:
    """Engine for this app, created lazily so create_app() stays DB-free.

    Tests may replace it by assigning app.state.engine or via dependency_overrides.
    """
    app = request.app
    engine: Engine | None = getattr(app.state, "engine", None)
    if engine is None:
        engine = get_engine(app.state.settings)
        app.state.engine = engine
    return engine


def get_db(request: Request) -> Iterator[Session]:
    """Request-scoped session. Handlers commit explicitly; anything else rolls back on close."""
    with Session(get_app_engine(request)) as session:
        yield session
