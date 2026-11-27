import enum
import uuid
from collections.abc import Mapping
from datetime import date, datetime
from typing import Any, Final

from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.logging_setup import client_ip_var, request_id_var
from release_manager.models.audit import AuditEvent

__all__ = ["REDACTED_KEYS", "client_ip_var", "diff", "record"]

REDACTED_KEYS: Final = frozenset(
    {
        "password",
        "password_hash",
        "temporary_password",
        "new_password",
        "current_password",
        "token",
        "token_hash",
        "csrf_token",
    }
)
_REDACTED: Final = "[redacted]"


def _is_secret_key(key: Any) -> bool:
    return isinstance(key, str) and key.lower() in REDACTED_KEYS


def _redact(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {k: _REDACTED if _is_secret_key(k) else _redact(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_redact(v) for v in value]
    return value


def _serialise(value: Any, path: str = "$") -> Any:
    """Recursively convert to JSON-safe values; unknown types fail loudly with their path."""
    if isinstance(value, enum.Enum):
        return _serialise(value.value, path)
    if value is None or isinstance(value, str | int | float | bool):
        return value
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, Mapping):
        out: dict[str, Any] = {}
        for k, v in value.items():
            if not isinstance(k, str):
                raise TypeError(f"audit changes key at {path} must be str, got {type(k).__name__}")
            out[k] = _serialise(v, f"{path}.{k}")
        return out
    if isinstance(value, list | tuple):
        return [_serialise(v, f"{path}[{i}]") for i, v in enumerate(value)]
    raise TypeError(
        f"audit changes value at {path} is not JSON-serialisable: {type(value).__name__}"
    )


def diff(before: Mapping[str, Any], after: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """Changed fields only; a key missing on one side counts as None."""
    result: dict[str, dict[str, Any]] = {}
    for key in sorted(before.keys() | after.keys()):
        old, new = before.get(key), after.get(key)
        if old != new:
            result[key] = {
                "from": _serialise(old, f"$.{key}.from"),
                "to": _serialise(new, f"$.{key}.to"),
            }
    return result


def record(
    db: Session,
    *,
    actor_id: uuid.UUID | None,
    action: str,
    entity_type: str,
    entity_id: str | None = None,
    changes: dict[str, Any] | None = None,
    release_id: uuid.UUID | None = None,
) -> AuditEvent:
    """Add an audit row to the caller's transaction. Flushes only; the caller commits."""
    request_id = request_id_var.get()
    event = AuditEvent(
        occurred_at=utcnow(),
        actor_user_id=actor_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        release_id=release_id,
        changes=_serialise(_redact(changes)) if changes is not None else None,
        ip=client_ip_var.get(),
        request_id=None if request_id == "-" else request_id,
    )
    db.add(event)
    db.flush()
    return event
