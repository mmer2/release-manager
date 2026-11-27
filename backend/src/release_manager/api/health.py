import logging
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import Engine, text
from sqlalchemy.exc import SQLAlchemyError

from release_manager.db import get_app_engine
from release_manager.errors import DomainError

logger = logging.getLogger(__name__)

router = APIRouter()


class DbUnavailable(DomainError):
    code = "db_unavailable"
    status = 503
    message = "Database is unavailable."


@router.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/readyz")
def readyz(engine: Annotated[Engine, Depends(get_app_engine)]) -> dict[str, str]:
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except SQLAlchemyError as exc:
        logger.warning("readiness check failed: %s", type(exc).__name__)
        raise DbUnavailable() from exc
    return {"status": "ready"}
