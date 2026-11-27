from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse
from starlette.exceptions import HTTPException
from starlette.staticfiles import StaticFiles

_RESERVED_PREFIXES = frozenset({"api", "healthz", "readyz"})


def _resolve_file(root: Path, relative: str) -> Path | None:
    """A regular file strictly inside root, or None (blocks ../ and symlink escapes)."""
    candidate = (root / relative).resolve()
    if candidate.is_file() and candidate.is_relative_to(root):
        return candidate
    return None


def mount_spa(app: FastAPI, static_dir: Path) -> None:
    """Serve the built frontend: real files as-is, index.html for client-side routes.

    Registered last so every API and health route wins. API-looking paths and non-HTML
    requests get the normal JSON 404 instead of the page.
    """
    root = static_dir.resolve()
    index = root / "index.html"
    if not index.is_file():
        raise RuntimeError(f"STATIC_DIR {root} has no index.html.")

    assets = root / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(request: Request, path: str) -> FileResponse:
        if path.split("/", 1)[0] in _RESERVED_PREFIXES:
            raise HTTPException(status_code=404, detail="Not found.")
        try:
            real = _resolve_file(root, path) if path else None
        except (ValueError, OSError):  # e.g. a null byte in the path
            raise HTTPException(status_code=404, detail="Not found.") from None
        if real is not None:
            return FileResponse(real)
        if "text/html" in request.headers.get("accept", "").lower():
            return FileResponse(index, media_type="text/html")
        raise HTTPException(status_code=404, detail="Not found.")
