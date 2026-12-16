from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager

from fastapi import Request
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

from release_manager.config import Settings

CONNECT_TIMEOUT_SECONDS = 2


def get_engine(settings: Settings) -> Engine:
    return create_engine(
        settings.database_url,
        pool_pre_ping=True,
        # DBAPI errors otherwise append [parameters: {...}], which includes password hashes.
        hide_parameters=True,
        connect_args={"connect_timeout": CONNECT_TIMEOUT_SECONDS},
    )


def get_app_engine(request: Request) -> Engine:
    """Engine created by the app lifespan (or injected by tests via app.state.engine)."""
    engine: Engine | None = getattr(request.app.state, "engine", None)
    if engine is None:
        raise RuntimeError("Database engine is not initialised; the app lifespan did not run.")
    return engine


def get_db(request: Request) -> Iterator[Session]:
    """Request-scoped session. Handlers commit explicitly; anything else rolls back on close."""
    with Session(get_app_engine(request)) as session:
        yield session


SessionFactory = Callable[[], AbstractContextManager[Session]]


def get_session_factory(request: Request) -> SessionFactory:
    """For background tasks: they run after the request's own session has closed."""
    engine = get_app_engine(request)
    return lambda: Session(engine)
