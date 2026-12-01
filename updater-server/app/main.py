"""Default ASGI entry point for Uvicorn (uvicorn app.main:app)."""
from __future__ import annotations

from .factory import create_app

app = create_app()
