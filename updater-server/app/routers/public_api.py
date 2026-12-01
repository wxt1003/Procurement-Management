"""Public client update API (/api/v1/*) consumed directly by Electron hosts and remote clients."""
from __future__ import annotations

import re
from pathlib import Path
from typing import AsyncIterator

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import StreamingResponse

from ..db import VALID_CHANNELS, VALID_PLATFORMS, evaluate_update_policy
from ..models import ok_response, serialize_public_release
from ..security import constant_time_equals, extract_client_ip, hash_client_id
from ..semver import is_valid_version
from ..state import AppHttpError, AppRuntime, get_runtime

router = APIRouter(prefix="/api/v1", tags=["public"])

DOWNLOAD_CHUNK_SIZE = 256 * 1024  # 256 KiB
_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


def require_client_key(request: Request, runtime: AppRuntime = Depends(get_runtime)) -> None:
    expected = runtime.settings.update_client_key
    if not expected:
        return
    provided = request.headers.get("x-update-key", "").strip()
    if not constant_time_equals(provided, expected):
        raise AppHttpError(401, "INVALID_UPDATE_KEY", "更新访问密钥缺失或无效")


def _normalize_role(raw: str | None) -> str:
    value = (raw or "").strip().lower()
    if value in ("host", "remote"):
        return value
    return "unknown"


def _parse_single_range(range_header: str, file_size: int) -> tuple[int, int] | None | str:
    """Parse HTTP Range header.

    Returns:
      - None: ignore Range (e.g., unsupported multi-range or empty header) -> send 200
      - "unsatisfiable": return 416 Range Not Satisfiable
      - (start, end): inclusive byte range -> return 206 Partial Content
    """
    value = range_header.strip()
    if not value or "," in value:
        return None
    match = _RANGE_RE.fullmatch(value)
    if not match:
        return None
    start_str, end_str = match.group(1), match.group(2)
    if file_size <= 0:
        return "unsatisfiable"
    if start_str == "" and end_str == "":
        return "unsatisfiable"
    if start_str == "":
        # Suffix range: bytes=-N
        suffix = int(end_str)
        if suffix <= 0:
            return "unsatisfiable"
        start = max(0, file_size - suffix)
        end = file_size - 1
        return start, end
    start = int(start_str)
    if start >= file_size:
        return "unsatisfiable"
    if end_str == "":
        end = file_size - 1
    else:
        end = min(int(end_str), file_size - 1)
    if end < start:
        return "unsatisfiable"
    return start, end


async def _iter_file_range(file_path: Path, start: int, length: int) -> AsyncIterator[bytes]:
    remaining = length
    with file_path.open("rb") as fh:
        fh.seek(start)
        while remaining > 0:
            chunk = fh.read(min(DOWNLOAD_CHUNK_SIZE, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def _record_event_safely(
    runtime: AppRuntime,
    *,
    request: Request,
    client_id: str | None,
    role: str | None,
    current_version: str | None,
    target_version: str,
    channel: str,
    event_type: str,
) -> None:
    try:
        runtime.repo.record_event(
            client_hash=hash_client_id(client_id or request.headers.get("x-client-id", "")),
            role=_normalize_role(role or request.headers.get("x-client-role")),
            current_version=(current_version or request.headers.get("x-client-version") or "").strip()[:32],
            target_version=target_version[:32],
            channel=channel[:16],
            event_type=event_type,
            ip_address=extract_client_ip(request, runtime.settings.trust_proxy_headers),
        )
    except Exception:
        # Observability must never interrupt actual update checks or downloads.
        pass


@router.get("/health")
def health_check() -> dict:
    return ok_response({"status": "ok", "service": "aio-updater"})


@router.get("/releases/latest", dependencies=[Depends(require_client_key)])
def get_latest_release(
    request: Request,
    channel: str = Query(default="stable"),
    platform: str = Query(default="win-x64"),
    current: str | None = Query(default=None),
    role: str | None = Query(default=None),
    clientId: str | None = Query(default=None),
    runtime: AppRuntime = Depends(get_runtime),
) -> dict:
    ch = channel.strip().lower()
    if ch not in VALID_CHANNELS:
        raise AppHttpError(400, "INVALID_CHANNEL", f"不支持的更新通道：{channel}")
    plat = platform.strip().lower()
    if plat not in VALID_PLATFORMS:
        raise AppHttpError(400, "INVALID_PLATFORM", f"不支持的平台：{platform}")
    cur = (current or "").strip()
    if cur and not is_valid_version(cur):
        raise AppHttpError(400, "INVALID_VERSION", f"当前版本号格式无效：{current}")

    published = runtime.repo.list_published_for_channel(ch, plat)
    latest, has_update, force_update = evaluate_update_policy(published, cur or None)

    _record_event_safely(
        runtime,
        request=request,
        client_id=clientId,
        role=role,
        current_version=cur,
        target_version=latest["version"] if (latest and has_update) else "",
        channel=ch,
        event_type="check",
    )

    return ok_response(
        {
            "hasUpdate": has_update,
            "forceUpdate": force_update,
            # 主机检测到新版本可在退出软件时自动执行升级；强更由前端据此拦截登录/提示
            "installOnExit": has_update,
            "channel": ch,
            "currentVersion": cur or None,
            "latest": serialize_public_release(latest) if latest else None,
        }
    )


@router.get("/releases/{version}", dependencies=[Depends(require_client_key)])
def get_exact_release(
    version: str,
    request: Request,
    platform: str = Query(default="win-x64"),
    current: str | None = Query(default=None),
    role: str | None = Query(default=None),
    clientId: str | None = Query(default=None),
    runtime: AppRuntime = Depends(get_runtime),
) -> dict:
    """Query exact release metadata (used by remote clients syncing strictly to their host version)."""
    ver = version.strip()
    if not is_valid_version(ver):
        raise AppHttpError(400, "INVALID_VERSION", f"版本号格式无效：{version}")
    plat = platform.strip().lower()
    if plat not in VALID_PLATFORMS:
        raise AppHttpError(400, "INVALID_PLATFORM", f"不支持的平台：{platform}")

    release = runtime.repo.get_release(ver, plat)
    if release is None or release["status"] == "draft":
        raise AppHttpError(404, "RELEASE_NOT_FOUND", f"未找到版本 {ver} 的安装包")
    if release["status"] == "yanked":
        raise AppHttpError(410, "RELEASE_YANKED", f"版本 {ver} 已被撤回，请联系管理员升级主机版本")

    _record_event_safely(
        runtime,
        request=request,
        client_id=clientId,
        role=role,
        current_version=current,
        target_version=ver,
        channel=release["channel"],
        event_type="check",
    )

    return ok_response({"release": serialize_public_release(release)})


@router.api_route(
    "/releases/{version}/download",
    methods=["GET", "HEAD"],
    dependencies=[Depends(require_client_key)],
)
def download_release(
    version: str,
    request: Request,
    platform: str = Query(default="win-x64"),
    current: str | None = Query(default=None),
    role: str | None = Query(default=None),
    clientId: str | None = Query(default=None),
    runtime: AppRuntime = Depends(get_runtime),
) -> Response:
    ver = version.strip()
    if not is_valid_version(ver):
        raise AppHttpError(400, "INVALID_VERSION", f"版本号格式无效：{version}")
    plat = platform.strip().lower()
    if plat not in VALID_PLATFORMS:
        raise AppHttpError(400, "INVALID_PLATFORM", f"不支持的平台：{platform}")

    release = runtime.repo.get_release(ver, plat)
    if release is None or release["status"] == "draft":
        raise AppHttpError(404, "RELEASE_NOT_FOUND", f"未找到版本 {ver} 的安装包")
    if release["status"] == "yanked":
        raise AppHttpError(410, "RELEASE_YANKED", f"版本 {ver} 已被撤回，无法下载")

    file_path = runtime.resolve_stored_file(release["storedPath"])
    if not file_path.is_file():
        raise AppHttpError(404, "RELEASE_FILE_MISSING", f"版本 {ver} 的安装包文件不存在")

    file_size = file_path.stat().st_size
    if file_size != release["size"]:
        raise AppHttpError(500, "RELEASE_FILE_CORRUPTED", f"版本 {ver} 的服务端安装包校验异常")

    safe_ascii_name = f"AIO-DataCenter-Windows-{ver}-Setup.exe"
    base_headers = {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": f'attachment; filename="{safe_ascii_name}"',
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "X-Update-Version": ver,
        "X-Update-Sha512": release["sha512"],
    }
    if release["signature"]:
        base_headers["X-Update-Signature"] = release["signature"]

    range_header = request.headers.get("range", "")
    parsed_range = _parse_single_range(range_header, file_size) if range_header else None
    is_initial_get = request.method == "GET" and (
        parsed_range is None or (isinstance(parsed_range, tuple) and parsed_range[0] == 0)
    )

    if is_initial_get:
        try:
            runtime.repo.increment_download_count(ver)
        except Exception:
            pass
        _record_event_safely(
            runtime,
            request=request,
            client_id=clientId,
            role=role,
            current_version=current,
            target_version=ver,
            channel=release["channel"],
            event_type="download",
        )

    # Production mode behind Nginx: zero-copy sendfile + native Range handling
    if runtime.settings.use_x_accel_redirect:
        rel_url_path = release["storedPath"].replace("\\", "/").lstrip("/")
        base_headers["X-Accel-Redirect"] = f"{runtime.settings.x_accel_prefix}/{rel_url_path}"
        return Response(status_code=200, headers=base_headers)

    # Direct streaming mode (local dev / direct uvicorn) with full HTTP Range support
    if parsed_range == "unsatisfiable":
        return Response(
            status_code=416,
            headers={**base_headers, "Content-Range": f"bytes */{file_size}"},
        )

    if isinstance(parsed_range, tuple):
        start, end = parsed_range
        content_length = end - start + 1
        headers = {
            **base_headers,
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Content-Length": str(content_length),
        }
        if request.method == "HEAD":
            return Response(status_code=206, headers=headers)
        return StreamingResponse(
            _iter_file_range(file_path, start, content_length),
            status_code=206,
            headers=headers,
            media_type="application/octet-stream",
        )

    headers = {**base_headers, "Content-Length": str(file_size)}
    if request.method == "HEAD":
        return Response(status_code=200, headers=headers)
    return StreamingResponse(
        _iter_file_range(file_path, 0, file_size),
        status_code=200,
        headers=headers,
        media_type="application/octet-stream",
    )
