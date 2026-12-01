#!/usr/bin/env python3
"""Inspect an AIO DataCenter Windows Setup.exe and produce its offline Ed25519 signature."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.pe_parser import InstallerValidationError, assert_installer  # noqa: E402
from app.security import load_ed25519_private_key, sign_release_payload  # noqa: E402


def compute_sha512_base64(file_path: Path) -> tuple[int, str]:
    hasher = hashlib.sha512()
    total = 0
    with file_path.open("rb") as fh:
        while True:
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            total += len(chunk)
            hasher.update(chunk)
    return total, base64.b64encode(hasher.digest()).decode("ascii")


def main() -> int:
    parser = argparse.ArgumentParser(description="校验安装包 PE 版本并生成 Ed25519 离线签名")
    parser.add_argument("file", help="安装包路径（如 release/0.4.39/AIO DataCenter-Windows-0.4.39-Setup.exe）")
    parser.add_argument(
        "--key",
        default=os.environ.get("UPDATER_PRIVATE_KEY_PATH", str(ROOT_DIR / "keys" / "ed25519_private.pem")),
        help="Ed25519 私钥文件路径（默认读取 UPDATER_PRIVATE_KEY_PATH 或 updater-server/keys/ed25519_private.pem）",
    )
    parser.add_argument("--product-name", default="AIO DataCenter", help="期望的 PE ProductName")
    parser.add_argument("--json", action="store_true", help="以 JSON 格式输出")
    args = parser.parse_args()

    file_path = Path(args.file).resolve()
    if not file_path.is_file():
        print(f"[错误] 找不到安装包文件：{file_path}", file=sys.stderr)
        return 1

    key_path = Path(args.key).resolve()
    if not key_path.is_file():
        print(f"[错误] 找不到私钥文件：{key_path}（请先运行 python scripts/gen_keys.py）", file=sys.stderr)
        return 1

    try:
        info = assert_installer(file_path, args.product_name)
    except InstallerValidationError as exc:
        print(f"[校验失败] {exc}", file=sys.stderr)
        return 1

    size, sha512 = compute_sha512_base64(file_path)
    private_key = load_ed25519_private_key(key_path.read_text(encoding="utf-8"))
    signature = sign_release_payload(private_key, info.version, size, sha512)

    result = {
        "fileName": file_path.name,
        "productName": info.product_name,
        "version": info.version,
        "size": size,
        "sha512": sha512,
        "signature": signature,
    }
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(f"文件:     {file_path.name}")
        print(f"产品名:   {info.product_name}")
        print(f"版本号:   {info.version}")
        print(f"大小:     {size} bytes ({size / 1024 / 1024:.2f} MB)")
        print(f"SHA-512:  {sha512}")
        print(f"签名:     {signature}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
