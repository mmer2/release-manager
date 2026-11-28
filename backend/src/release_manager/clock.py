from datetime import UTC, datetime


def utcnow() -> datetime:
    """Single time source so tests can freeze it and all timestamps are aware UTC."""
    return datetime.now(UTC)
