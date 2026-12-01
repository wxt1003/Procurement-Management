"""Configuration loader for the AIO DataCenter update server."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv(env_path: Path) -> None:
    """Load simple KEY=VALUE lines from .env without overriding existing os.environ."""
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        value = int(raw.strip())
    except ValueError:
        return default
    return max(minimum, value)


@dataclass(frozen=True)
class Settings:
    app_host: str = "127.0.0.1"
    app_port: int = 8787
    data_dir: Path = BASE_DIR / "data"
    storage_dir: Path = BASE_DIR / "storage" / "releases"
    expected_product_name: str = "AIO DataCenter"
    max_upload_mb: int = 300
    update_client_key: str = ""
    admin_token: str = ""
    ed25519_public_key: str = ""
    require_signature: bool = True
    use_x_accel_redirect: bool = False
    x_accel_prefix: str = "/internal-releases"
    trust_proxy_headers: bool = True
    cookie_secure: str = "auto"  # "auto" | "true" | "false"
    session_ttl_hours: int = 24
    event_retention_days: int = 90
    root_path: str = ""
    public_base_url: str = ""

    @property
    def db_path(self) -> Path:
        return self.data_dir / "updater.db"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @classmethod
    def from_env(cls, env_file: Path | None = None) -> "Settings":
        _load_dotenv(env_file or (BASE_DIR / ".env"))

        data_raw = os.environ.get("DATA_DIR", "").strip()
        storage_raw = os.environ.get("STORAGE_DIR", "").strip()
        data_dir = Path(data_raw) if data_raw else (BASE_DIR / "data")
        storage_dir = Path(storage_raw) if storage_raw else (BASE_DIR / "storage" / "releases")

        cookie_secure = os.environ.get("COOKIE_SECURE", "auto").strip().lower()
        if cookie_secure not in ("auto", "true", "false"):
            cookie_secure = "auto"

        root_path_raw = os.environ.get("ROOT_PATH", "").strip().rstrip("/")
        if root_path_raw and not root_path_raw.startswith("/"):
            root_path_raw = "/" + root_path_raw

        return cls(
            app_host=os.environ.get("APP_HOST", "127.0.0.1").strip() or "127.0.0.1",
            app_port=_env_int("APP_PORT", 8787, minimum=1),
            data_dir=data_dir.resolve(),
            storage_dir=storage_dir.resolve(),
            expected_product_name=os.environ.get("EXPECTED_PRODUCT_NAME", "AIO DataCenter").strip()
            or "AIO DataCenter",
            max_upload_mb=_env_int("MAX_UPLOAD_MB", 300, minimum=1),
            update_client_key=os.environ.get("UPDATE_CLIENT_KEY", "").strip(),
            admin_token=os.environ.get("ADMIN_TOKEN", "").strip(),
            ed25519_public_key=os.environ.get("ED25519_PUBLIC_KEY", "").strip(),
            require_signature=_env_bool("REQUIRE_SIGNATURE", True),
            use_x_accel_redirect=_env_bool("USE_X_ACCEL_REDIRECT", False),
            x_accel_prefix=(os.environ.get("X_ACCEL_PREFIX", "/internal-releases").strip() or "/internal-releases").rstrip("/"),
            trust_proxy_headers=_env_bool("TRUST_PROXY_HEADERS", True),
            cookie_secure=cookie_secure,
            session_ttl_hours=_env_int("SESSION_TTL_HOURS", 24, minimum=1),
            event_retention_days=_env_int("EVENT_RETENTION_DAYS", 90, minimum=1),
            root_path=root_path_raw,
            public_base_url=os.environ.get("PUBLIC_BASE_URL", "").strip().rstrip("/"),
        )
