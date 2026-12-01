"""Serve the lightweight single-file Web Admin Console at /admin."""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends
from fastapi.responses import HTMLResponse, RedirectResponse

from ..state import AppRuntime, get_runtime

router = APIRouter(tags=["admin-ui"])

TEMPLATE_PATH = Path(__file__).resolve().parent.parent / "templates" / "admin.html"

ADMIN_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)


@router.get("/", include_in_schema=False)
def root_redirect(runtime: AppRuntime = Depends(get_runtime)) -> RedirectResponse:
    target = f"{runtime.settings.root_path}/admin"
    return RedirectResponse(url=target, status_code=302)


@router.get("/admin", include_in_schema=False)
def admin_console() -> HTMLResponse:
    html = TEMPLATE_PATH.read_text(encoding="utf-8")
    return HTMLResponse(
        content=html,
        headers={
            "Content-Security-Policy": ADMIN_CSP,
            "Cache-Control": "no-store",
        },
    )
