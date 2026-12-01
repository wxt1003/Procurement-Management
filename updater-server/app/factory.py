"""FastAPI application factory."""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .config import Settings
from .models import error_response
from .routers import admin_api, admin_ui, public_api
from .state import AppHttpError, AppRuntime


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or Settings.from_env()
    runtime = AppRuntime.build(cfg)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        runtime.repo.prune_old_events(runtime.settings.event_retention_days)
        yield

    app = FastAPI(
        title="AIO DataCenter Update Server",
        version="1.0.0",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )
    app.state.runtime = runtime

    @app.middleware("http")
    async def security_headers_middleware(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        return response

    @app.exception_handler(AppHttpError)
    async def handle_app_error(_request: Request, exc: AppHttpError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=error_response(exc.code, exc.message, exc.details),
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        first = exc.errors()[0] if exc.errors() else None
        msg = first.get("msg", "请求参数无效") if isinstance(first, dict) else "请求参数无效"
        return JSONResponse(
            status_code=422,
            content=error_response("VALIDATION_ERROR", msg),
        )

    app.include_router(public_api.router)
    app.include_router(admin_api.router)
    app.include_router(admin_ui.router)
    return app
