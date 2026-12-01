"""Windows NSIS installer PE version-resource reader.

Matches backend/clientUpdate.ts byte-for-byte:
- Checks MZ magic bytes at file start.
- Scans the first 4 MiB for UTF-16LE `Key\\0` aligned to a 4-byte boundary.
- Reads UTF-16LE `ProductName` and `ProductVersion`.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from .semver import is_valid_version

VERSION_SCAN_BYTES = 4 * 1024 * 1024


class InstallerValidationError(ValueError):
    """Raised when an uploaded file is not a valid AIO DataCenter installer."""


@dataclass(frozen=True)
class InstallerInfo:
    product_name: str
    version: str


def _read_version_string(buffer: bytes, key: str) -> str:
    needle = f"{key}\x00".encode("utf-16le")
    start = buffer.find(needle)
    if start < 0:
        return ""
    value_start = start + len(needle)
    rem = value_start % 4
    if rem:
        value_start += 4 - rem
    end = value_start
    buf_len = len(buffer)
    while end + 1 < buf_len and (buffer[end] != 0 or buffer[end + 1] != 0):
        end += 2
    return buffer[value_start:end].decode("utf-16le", errors="ignore").strip()


def read_installer_info(file_path: Path) -> InstallerInfo:
    with file_path.open("rb") as fh:
        buffer = fh.read(VERSION_SCAN_BYTES)
    if len(buffer) < 2 or buffer[:2] != b"MZ":
        raise InstallerValidationError("不是有效的 Windows 安装程序（.exe）")
    return InstallerInfo(
        product_name=_read_version_string(buffer, "ProductName"),
        version=_read_version_string(buffer, "ProductVersion"),
    )


def assert_installer(file_path: Path, expected_product_name: str = "AIO DataCenter") -> InstallerInfo:
    info = read_installer_info(file_path)
    if info.product_name != expected_product_name:
        detected = f"（识别为「{info.product_name}」）" if info.product_name else ""
        raise InstallerValidationError(f"这不是 {expected_product_name} 的安装包{detected}")
    if not is_valid_version(info.version):
        raise InstallerValidationError(f"无法识别有效的安装包版本号（读到：{info.version!r}）")
    return info
