from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse
from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.staticfiles import StaticFiles
from starlette.types import Scope

_RESERVED_PREFIXES = frozenset({"api", "healthz", "readyz"})
# index.html names the hashed bundles, so a stale copy would load missing assets after a deploy.
_NO_CACHE = "no-cache"
# Vite fingerprints everything under /assets, so those files can never change under one URL.
_IMMUTABLE = "public, max-age=31536000, immutable"


class _ImmutableStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope: Scope) -> Response:
        response = await super().get_response(path, scope)
        if response.status_code == 200:
            response.headers["Cache-Control"] = _IMMUTABLE
        return response


def _index_response(index: Path) -> FileResponse:
    return FileResponse(index, media_type="text/html", headers={"Cache-Control": _NO_CACHE})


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
        app.mount("/assets", _ImmutableStaticFiles(directory=assets), name="assets")

    # Without this, the GET-only fallback below makes unknown POST/PATCH /api paths answer 405
    # instead of the JSON 404. Registered after every real route, so those still win.
    @app.api_route(
        "/api/{path:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
        include_in_schema=False,
    )
    def unknown_api_path(path: str) -> None:
        raise HTTPException(status_code=404, detail="Not found.")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(request: Request, path: str) -> FileResponse:
        if path.split("/", 1)[0] in _RESERVED_PREFIXES:
            raise HTTPException(status_code=404, detail="Not found.")
        try:
            real = _resolve_file(root, path) if path else None
        except (ValueError, OSError):  # e.g. a null byte in the path
            raise HTTPException(status_code=404, detail="Not found.") from None
        if real is not None:
            return _index_response(real) if real == index else FileResponse(real)
        if "text/html" in request.headers.get("accept", "").lower():
            return _index_response(index)
        raise HTTPException(status_code=404, detail="Not found.")
