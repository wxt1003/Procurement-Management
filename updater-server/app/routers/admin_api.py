"""Admin release-management API (/api/admin/*)."""
from __future__ import annotations

import base64
import hashlib
import secrets
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile

from ..db import VALID_CHANNELS, VALID_PLATFORMS
from ..models import AdminLoginRequest, ReleaseUpdateRequest, ok_response
from ..pe_parser import InstallerValidationError, assert_installer
from ..security import (
    ADMIN_SESSION_COOKIE,
    constant_time_equals,
    extract_client_ip,
    verify_release_signature,
)
from ..semver import is_valid_version
from ..state import AppHttpError, AppRuntime, get_runtime

router = APIRouter(prefix="/api/admin", tags=["admin"])

UPLOAD_CHUNK_SIZE = 1024 * 1024  # 1 MiB


def _is_https_request(request: Request, runtime: AppRuntime) -> bool:
    mode = runtime.settings.cookie_secure
    if mode == "true":
        return True
    if mode == "false":
        return False
    if request.url.scheme == "https":
        return True
    if runtime.settings.trust_proxy_headers:
        proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
        return proto == "https"
    return False


def _authenticate_admin(request: Request, runtime: AppRuntime) -> str:
    """Return auth method ('bearer' | 'cookie') or raise AppHttpError."""
    if not runtime.settings.admin_token:
        raise AppHttpError(503, "ADMIN_NOT_CONFIGURED", "服务端尚未配置 ADMIN_TOKEN，管理接口已锁定")

    auth_header = request.headers.get("authorization", "").strip()
    if auth_header.lower().startswith("bearer "):
        provided = auth_header[7:].strip()
        if constant_time_equals(provided, runtime.settings.admin_token):
            return "bearer"
        raise AppHttpError(401, "INVALID_ADMIN_TOKEN", "管理员令牌无效")

    cookie_val = request.cookies.get(ADMIN_SESSION_COOKIE)
    if runtime.sessions.verify_token(cookie_val):
        # Defense-in-depth CSRF guard for cookie-authenticated mutations
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            if request.headers.get("x-requested-with", "").lower() != "fetch":
                raise AppHttpError(403, "CSRF_CHECK_FAILED", "缺少安全请求头，请刷新后台页面后重试")
        return "cookie"

    raise AppHttpError(401, "ADMIN_AUTH_REQUIRED", "请先登录管理后台")


def require_admin(request: Request, runtime: AppRuntime = Depends(get_runtime)) -> str:
    return _authenticate_admin(request, runtime)


def _safe_unlink(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def _cleanup_empty_dir(path: Path, stop_at: Path) -> None:
    try:
        resolved = path.resolve()
        root = stop_at.resolve()
        if resolved != root and resolved.is_relative_to(root) and not any(resolved.iterdir()):
            resolved.rmdir()
    except OSError:
        pass


@router.get("/session")
def get_admin_session(request: Request, runtime: AppRuntime = Depends(get_runtime)) -> dict:
    authenticated = False
    try:
        _authenticate_admin(request, runtime)
        authenticated = True
    except AppHttpError:
        authenticated = False

    return ok_response(
        {
            "authenticated": authenticated,
            "adminConfigured": bool(runtime.settings.admin_token),
            "requireSignature": runtime.settings.require_signature,
            "signatureConfigured": runtime.public_key is not None,
            "clientKeyEnabled": bool(runtime.settings.update_client_key),
            "expectedProductName": runtime.settings.expected_product_name,
            "maxUploadMb": runtime.settings.max_upload_mb,
            "useXAccelRedirect": runtime.settings.use_x_accel_redirect,
            "publicBaseUrl": runtime.settings.public_base_url,
        }
    )


@router.post("/login")
def admin_login(
    payload: AdminLoginRequest,
    request: Request,
    response: Response,
    runtime: AppRuntime = Depends(get_runtime),
) -> dict:
    if not runtime.settings.admin_token:
        raise AppHttpError(503, "ADMIN_NOT_CONFIGURED", "服务端尚未配置 ADMIN_TOKEN")

    client_ip = extract_client_ip(request, runtime.settings.trust_proxy_headers)
    allowed, retry_after = runtime.login_limiter.check(client_ip)
    if not allowed:
        raise AppHttpError(
            429,
            "TOO_MANY_REQUESTS",
            f"登录失败次数过多，请 {retry_after} 秒后再试",
            details={"retryAfterSeconds": retry_after},
        )

    if not constant_time_equals(payload.token.strip(), runtime.settings.admin_token):
        runtime.login_limiter.record_failure(client_ip)
        raise AppHttpError(401, "INVALID_ADMIN_TOKEN", "管理员令牌不正确")

    runtime.login_limiter.reset(client_ip)
    session_token = runtime.sessions.create_token()
    cookie_path = runtime.settings.root_path or "/"
    response.set_cookie(
        key=ADMIN_SESSION_COOKIE,
        value=session_token,
        max_age=runtime.sessions.ttl_seconds,
        httponly=True,
        samesite="strict",
        secure=_is_https_request(request, runtime),
        path=cookie_path,
    )
    return ok_response({"authenticated": True})


@router.post("/logout")
def admin_logout(request: Request, response: Response, runtime: AppRuntime = Depends(get_runtime)) -> dict:
    cookie_path = runtime.settings.root_path or "/"
    response.delete_cookie(
        key=ADMIN_SESSION_COOKIE,
        httponly=True,
        samesite="strict",
        secure=_is_https_request(request, runtime),
        path=cookie_path,
    )
    return ok_response({"authenticated": False})


@router.get("/releases", dependencies=[Depends(require_admin)])
def list_all_releases(
    channel: str | None = Query(default=None),
    status: str | None = Query(default=None),
    runtime: AppRuntime = Depends(get_runtime),
) -> dict:
    items = runtime.repo.list_releases(
        channel=channel.strip().lower() if channel else None,
        status=status.strip().lower() if status else None,
    )
    return ok_response({"releases": items})


@router.post("/releases", dependencies=[Depends(require_admin)])
async def upload_release(
    file: UploadFile = File(...),
    channel: str = Form(default="stable"),
    platform: str = Form(default="win-x64"),
    release_notes: str = Form(default=""),
    signature: str = Form(default=""),
    force_update: bool = Form(default=False),
    min_supported_version: str = Form(default=""),
    publish_now: bool = Form(default=True),
    replace_draft: bool = Form(default=False),
    expected_version: str = Form(default=""),
    runtime: AppRuntime = Depends(get_runtime),
) -> dict:
    ch = channel.strip().lower()
    if ch not in VALID_CHANNELS:
        raise AppHttpError(400, "INVALID_CHANNEL", f"不支持的通道：{channel}（仅支持 stable / beta）")
    plat = platform.strip().lower()
    if plat not in VALID_PLATFORMS:
        raise AppHttpError(400, "INVALID_PLATFORM", f"不支持的平台：{platform}")

    min_ver = min_supported_version.strip()
    if min_ver and not is_valid_version(min_ver):
        raise AppHttpError(422, "INVALID_MIN_VERSION", f"最低支持版本号格式无效：{min_ver}")

    exp_ver = expected_version.strip()
    if exp_ver and not is_valid_version(exp_ver):
        raise AppHttpError(422, "INVALID_VERSION", f"预期版本号格式无效：{exp_ver}")

    if runtime.settings.require_signature and runtime.public_key is None:
        raise AppHttpError(
            503,
            "SIGNING_KEY_NOT_CONFIGURED",
            "服务端开启了 REQUIRE_SIGNATURE，但未配置 ED25519_PUBLIC_KEY",
        )

    original_name = Path(file.filename or "installer.exe").name[:200]
    tmp_dir = runtime.settings.storage_dir / "_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = tmp_dir / f"upload-{secrets.token_hex(12)}.uploading"

    hasher = hashlib.sha512()
    total_size = 0
    max_bytes = runtime.settings.max_upload_bytes
    final_path: Path | None = None

    try:
        with tmp_path.open("wb") as out:
            while True:
                chunk = await file.read(UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                total_size += len(chunk)
                if total_size > max_bytes:
                    raise AppHttpError(
                        413,
                        "FILE_TOO_LARGE",
                        f"安装包超过大小上限（最大 {runtime.settings.max_upload_mb} MB）",
                    )
                hasher.update(chunk)
                out.write(chunk)

        if total_size == 0:
            raise AppHttpError(400, "EMPTY_FILE", "上传文件为空")

        try:
            info = assert_installer(tmp_path, runtime.settings.expected_product_name)
        except InstallerValidationError as exc:
            raise AppHttpError(422, "INVALID_INSTALLER", str(exc)) from exc

        version = info.version
        if exp_ver and exp_ver != version:
            raise AppHttpError(
                422,
                "VERSION_MISMATCH",
                f"安装包内嵌版本号是 {version}，与指定的 {exp_ver} 不一致",
            )

        sha512_b64 = base64.b64encode(hasher.digest()).decode("ascii")
        sig_cleaned = signature.strip()

        if runtime.settings.require_signature:
            if not sig_cleaned:
                raise AppHttpError(
                    422,
                    "SIGNATURE_REQUIRED",
                    "请提供由开发机私钥生成的 Ed25519 签名（可执行 python scripts/sign_release.py 生成）",
                )
            assert runtime.public_key is not None
            if not verify_release_signature(runtime.public_key, version, total_size, sha512_b64, sig_cleaned):
                raise AppHttpError(422, "INVALID_SIGNATURE", "Ed25519 签名校验失败，请确认与安装包和公钥匹配")
        elif sig_cleaned and runtime.public_key is not None:
            if not verify_release_signature(runtime.public_key, version, total_size, sha512_b64, sig_cleaned):
                raise AppHttpError(422, "INVALID_SIGNATURE", "提供的 Ed25519 签名无效")

        version_dir = runtime.settings.storage_dir / version
        version_dir.mkdir(parents=True, exist_ok=True)
        stored_name = f"installer-{version}-{secrets.token_hex(6)}.exe"
        final_path = version_dir / stored_name
        stored_rel_path = f"{version}/{stored_name}"

        tmp_path.replace(final_path)

        status = "published" if publish_now else "draft"
        try:
            saved, old_stored_path = runtime.repo.create_or_replace_draft(
                version=version,
                channel=ch,
                status=status,
                platform=plat,
                file_name=original_name,
                stored_path=stored_rel_path,
                size=total_size,
                sha512=sha512_b64,
                signature=sig_cleaned,
                release_notes=release_notes.strip(),
                force_update=bool(force_update),
                min_supported_version=min_ver,
                replace_draft=bool(replace_draft),
            )
        except FileExistsError as exc:
            _safe_unlink(final_path)
            _cleanup_empty_dir(version_dir, runtime.settings.storage_dir)
            final_path = None
            raise AppHttpError(409, "VERSION_ALREADY_EXISTS", str(exc)) from exc

        if old_stored_path:
            old_file = runtime.resolve_stored_file(old_stored_path)
            _safe_unlink(old_file)

        return ok_response({"release": saved})
    except Exception:
        _safe_unlink(tmp_path)
        if final_path is not None:
            _safe_unlink(final_path)
        raise
    finally:
        await file.close()


@router.patch("/releases/{version}", dependencies=[Depends(require_admin)])
def patch_release(
    version: str,
    payload: ReleaseUpdateRequest,
    runtime: AppRuntime = Depends(get_runtime),
) -> dict:
    ver = version.strip()
    if not is_valid_version(ver):
        raise AppHttpError(400, "INVALID_VERSION", f"版本号格式无效：{version}")

    updated = runtime.repo.update_release(
        ver,
        channel=payload.channel,
        status=payload.status,
        release_notes=payload.releaseNotes,
        force_update=payload.forceUpdate,
        min_supported_version=payload.minSupportedVersion,
    )
    if updated is None:
        raise AppHttpError(404, "RELEASE_NOT_FOUND", f"未找到版本 {ver}")
    return ok_response({"release": updated})


@router.delete("/releases/{version}", dependencies=[Depends(require_admin)])
def remove_release(
    version: str,
    force: bool = Query(default=False),
    runtime: AppRuntime = Depends(get_runtime),
) -> dict:
    ver = version.strip()
    if not is_valid_version(ver):
        raise AppHttpError(400, "INVALID_VERSION", f"版本号格式无效：{version}")

    existing = runtime.repo.get_release(ver)
    if existing is None:
        raise AppHttpError(404, "RELEASE_NOT_FOUND", f"未找到版本 {ver}")

    if (
        not force
        and existing["status"] == "published"
        and existing["channel"] == "stable"
        and runtime.repo.count_published_in_channel("stable", existing["platform"]) <= 1
    ):
        raise AppHttpError(
            409,
            "LAST_PUBLISHED_RELEASE",
            "这是最后一个已发布的稳定版本，直接删除会导致客户端找不到可用版本；如需强制删除请传入 force=true",
        )

    deleted = runtime.repo.delete_release(ver)
    if deleted is not None:
        file_path = runtime.resolve_stored_file(deleted["storedPath"])
        _safe_unlink(file_path)
        _cleanup_empty_dir(file_path.parent, runtime.settings.storage_dir)

    return ok_response({"deletedVersion": ver})


@router.get("/stats", dependencies=[Depends(require_admin)])
def get_admin_stats(
    days: int = Query(default=7, ge=1, le=90),
    runtime: AppRuntime = Depends(get_runtime),
) -> dict:
    return ok_response(runtime.repo.get_stats(days=days))
