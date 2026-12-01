#!/usr/bin/env python3
"""Generate Ed25519 signing keypair and random auth tokens for AIO DataCenter Update Server.

Run this on the developer's build machine (NOT on the VPS):
- Keep the generated private key (`ed25519_private.pem`) ONLY on the build machine.
- Copy `ED25519_PUBLIC_KEY`, `UPDATE_CLIENT_KEY`, and `ADMIN_TOKEN` into the VPS `.env`.
- Embed `ED25519_PUBLIC_KEY` and `UPDATE_CLIENT_KEY` into the Electron client build.
"""
from __future__ import annotations

import argparse
import base64
import os
import secrets
import sys
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def main() -> int:
    parser = argparse.ArgumentParser(description="生成 AIO DataCenter 更新后台所需的密钥与令牌")
    parser.add_argument(
        "--out-dir",
        default=str(Path(__file__).resolve().parent.parent / "keys"),
        help="私钥保存目录（仅保留在开发机，默认 updater-server/keys）",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="若目标私钥文件已存在，强制覆盖（注意：换密钥后旧客户端将不认新签名）",
    )
    args = parser.parse_args()

    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    priv_path = out_dir / "ed25519_private.pem"
    pub_path = out_dir / "ed25519_public.b64"

    if priv_path.exists() and not args.force:
        print(f"[中止] 私钥已存在：{priv_path}", file=sys.stderr)
        print("如需重新生成请显式传入 --force（警告：更换密钥后旧版客户端将无法验证新签名）。", file=sys.stderr)
        return 1

    private_key = Ed25519PrivateKey.generate()
    public_key = private_key.public_key()

    priv_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    pub_raw = public_key.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    pub_b64 = base64.b64encode(pub_raw).decode("ascii")

    priv_path.write_bytes(priv_pem)
    try:
        os.chmod(priv_path, 0o600)
    except OSError:
        pass
    pub_path.write_text(pub_b64 + "\n", encoding="utf-8")

    client_key = secrets.token_urlsafe(32)
    admin_token = secrets.token_urlsafe(32)

    print("=== 密钥生成完成 ===")
    print(f"离线签名私钥（仅留开发机，绝不上传 VPS / Git）: {priv_path}")
    print(f"离线签名公钥文件: {pub_path}")
    print()
    print("--- 请粘贴到 VPS 的 .env 文件 ---")
    print(f"UPDATE_CLIENT_KEY={client_key}")
    print(f"ADMIN_TOKEN={admin_token}")
    print(f"ED25519_PUBLIC_KEY={pub_b64}")
    print("REQUIRE_SIGNATURE=true")
    print()
    print("--- 开发机发布脚本建议环境变量 ---")
    print(f"UPDATER_PRIVATE_KEY_PATH={priv_path}")
    print(f"UPDATER_ADMIN_TOKEN={admin_token}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
