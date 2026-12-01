"""Shared runtime container attached to FastAPI app.state."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from fastapi import Request

from .config import Settings
from .db import ReleaseRepository
from .security import AdminSessionManager, LoginRateLimiter, load_ed25519_public_key


class AppHttpError(Exception):
    def __init__(self, status_code: int, code: str, message: str, details: object = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


@dataclass
class AppRuntime:
    settings: Settings
    repo: ReleaseRepository
    sessions: AdminSessionManager
    login_limiter: LoginRateLimiter
    public_key: Ed25519PublicKey | None

    @classmethod
    def build(cls, settings: Settings) -> "AppRuntime":
        settings.data_dir.mkdir(parents=True, exist_ok=True)
        settings.storage_dir.mkdir(parents=True, exist_ok=True)
        repo = ReleaseRepository(settings.db_path)
        repo.init()
        repo.prune_old_events(settings.event_retention_days)
        public_key = (
            load_ed25519_public_key(settings.ed25519_public_key)
            if settings.ed25519_public_key
            else None
        )
        return cls(
            settings=settings,
            repo=repo,
            sessions=AdminSessionManager(settings.admin_token, settings.session_ttl_hours),
            login_limiter=LoginRateLimiter(max_attempts=10, window_seconds=300),
            public_key=public_key,
        )

    def resolve_stored_file(self, stored_path: str) -> Path:
        root = self.settings.storage_dir.resolve()
        candidate = (root / stored_path).resolve()
        if not candidate.is_relative_to(root):
            raise AppHttpError(500, "INVALID_STORAGE_PATH", "安装包存储路径异常")
        return candidate


def get_runtime(request: Request) -> AppRuntime:
    return request.app.state.runtime
