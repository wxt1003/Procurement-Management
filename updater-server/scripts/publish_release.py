#!/usr/bin/env python3
"""One-command CLI publisher: verify PE -> hash SHA-512 -> Ed25519 sign -> upload to VPS."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import httpx

ROOT_DIR = Path(__file__).resolve().parent.parent
WORKSPACE_DIR = ROOT_DIR.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.pe_parser import InstallerValidationError, assert_installer  # noqa: E402
from app.security import load_ed25519_private_key, sign_release_payload  # noqa: E402
from app.semver import is_valid_version  # noqa: E402


def load_publish_env(env_path: Path) -> None:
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


def detect_default_installer() -> Path | None:
    pkg_json = WORKSPACE_DIR / "package.json"
    if not pkg_json.is_file():
        return None
    try:
        pkg = json.loads(pkg_json.read_text(encoding="utf-8"))
        version = str(pkg.get("version", "")).strip()
    except Exception:
        return None
    if not version:
        return None
    candidate = WORKSPACE_DIR / "release" / version / f"AIO DataCenter-Windows-{version}-Setup.exe"
    if candidate.is_file():
        return candidate
    release_dir = WORKSPACE_DIR / "release" / version
    if release_dir.is_dir():
        exes = sorted(release_dir.glob("*-Setup.exe"))
        if exes:
            return exes[0]
    return None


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


def extract_notes_for_version(notes_file: Path, version: str) -> str:
    """Extract release notes matching `version：x.y.z` / `version: x.y.z` from release/update.txt,
    or return the whole file if it doesn't use version headers.
    """
    text = notes_file.read_text(encoding="utf-8").strip()
    if not text:
        return ""
    header_re = re.compile(r"^\s*version\s*[:：]\s*(\d+\.\d+\.\d+)\s*$", re.IGNORECASE)
    sections: dict[str, list[str]] = {}
    current_ver: str | None = None
    for line in text.splitlines():
        match = header_re.match(line)
        if match:
            current_ver = match.group(1)
            sections.setdefault(current_ver, [])
        elif current_ver is not None:
            sections[current_ver].append(line)
    if not sections:
        return text
    if version in sections:
        return "\n".join(sections[version]).strip()
    return ""


def main() -> int:
    load_publish_env(ROOT_DIR / "keys" / "publish.env")

    parser = argparse.ArgumentParser(description="一键签名并上传 AIO DataCenter 安装包到 VPS 更新后台")
    parser.add_argument(
        "--file",
        default="",
        help="安装包 .exe 文件路径（省略时自动按根目录 package.json 版本查找 release/<version>/*-Setup.exe）",
    )
    parser.add_argument(
        "--server",
        default=os.environ.get("UPDATER_SERVER_URL", "").strip(),
        help="VPS 更新后台地址（默认读 keys/publish.env 或 UPDATER_SERVER_URL）",
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("UPDATER_ADMIN_TOKEN", "").strip(),
        help="管理员令牌 ADMIN_TOKEN（默认读 keys/publish.env 或 UPDATER_ADMIN_TOKEN）",
    )
    parser.add_argument(
        "--key",
        default=os.environ.get("UPDATER_PRIVATE_KEY_PATH", str(ROOT_DIR / "keys" / "ed25519_private.pem")),
        help="开发机 Ed25519 私钥路径（可选 --no-sign 跳过签名）",
    )
    parser.add_argument("--no-sign", action="store_true", help="不签名（仅当服务端 REQUIRE_SIGNATURE=false 时可用）")
    parser.add_argument("--channel", choices=["stable", "beta"], default="stable", help="发布通道，默认 stable")
    parser.add_argument("--notes", default="", help="直接传入更新说明文本")
    parser.add_argument("--notes-file", default="", help="从文件读取更新说明（省略时若存在 release/update.txt 自动匹配）")
    parser.add_argument("--force-update", action="store_true", help="标记为强制升级")
    parser.add_argument("--min-version", default="", help="最低兼容版本号（如 0.4.38）")
    parser.add_argument("--draft", action="store_true", help="仅上传为草稿，不立即发布")
    parser.add_argument("--replace-draft", action="store_true", help="若同版本草稿已存在则覆盖")
    parser.add_argument("--interactive", action="store_true", help="交互式确认发布选项（供 publish.bat 双击使用）")
    parser.add_argument("--dry-run", action="store_true", help="仅校验并签名，不实际上传到服务器")
    parser.add_argument("--product-name", default="AIO DataCenter", help="期望的 PE ProductName")
    parser.add_argument("--timeout", type=int, default=600, help="上传超时秒数（默认 600）")
    args = parser.parse_args()

    if args.interactive:
        print("===============================================")
        print("  AIO DataCenter 一键签名并发布到 VPS 更新后台")
        print("===============================================")
        print()

    if args.file:
        file_path = Path(args.file).resolve()
    else:
        detected = detect_default_installer()
        if detected is None:
            print("[错误] 未指定 --file，且未在 release/<package.json版本>/ 找到安装包，请先执行 npm run build", file=sys.stderr)
            return 1
        file_path = detected
        print(f"[自动定位] {file_path}")

    if not file_path.is_file():
        print(f"[错误] 找不到安装包：{file_path}", file=sys.stderr)
        return 1
    if not args.server:
        print("[错误] 请通过 --server 或环境变量 UPDATER_SERVER_URL 指定更新服务器地址", file=sys.stderr)
        return 1
    if not args.token:
        print("[错误] 请通过 --token 或环境变量 UPDATER_ADMIN_TOKEN 指定 ADMIN_TOKEN", file=sys.stderr)
        return 1
    if args.min_version and not is_valid_version(args.min_version):
        print(f"[错误] --min-version 格式无效：{args.min_version}", file=sys.stderr)
        return 1

    try:
        info = assert_installer(file_path, args.product_name)
    except InstallerValidationError as exc:
        print(f"[校验失败] {exc}", file=sys.stderr)
        return 1

    if args.interactive:
        print(f"目标版本：v{info.version}（{file_path.name}）")
        print(f"目标后台：{args.server}")
        print()
        if not args.force_update:
            ans = input("是否标记为【强制升级】？(y/N，默认回车为否): ").strip().lower()
            if ans == "y":
                args.force_update = True
        if not args.draft:
            ans = input("是否仅上传为【草稿】？(y/N，默认回车为直接发布): ").strip().lower()
            if ans == "y":
                args.draft = True
                args.replace_draft = True
        if not args.notes:
            default_notes = WORKSPACE_DIR / "release" / "update.txt"
            auto_notes = extract_notes_for_version(default_notes, info.version) if default_notes.is_file() else ""
            if auto_notes:
                print(f"已从 release/update.txt 读取到 v{info.version} 更新说明。")
            else:
                manual_notes = input("更新说明（可选，直接回车跳过，稍后也可在后台编辑）: ").strip()
                if manual_notes:
                    args.notes = manual_notes
        print()

    print(f"[1/3] 安装包校验通过：{info.product_name} v{info.version}")
    size, sha512 = compute_sha512_base64(file_path)
    print(f"      大小：{size / 1024 / 1024:.2f} MB | SHA-512：{sha512[:20]}…")

    signature = ""
    if not args.no_sign:
        key_path = Path(args.key).resolve()
        if not key_path.is_file():
            print(f"[错误] 找不到私钥文件：{key_path}", file=sys.stderr)
            return 1
        private_key = load_ed25519_private_key(key_path.read_text(encoding="utf-8"))
        signature = sign_release_payload(private_key, info.version, size, sha512)
        print(f"[2/3] Ed25519 离线签名完成：{signature[:20]}…")
    else:
        print("[2/3] 已跳过签名（--no-sign）")

    notes = args.notes.strip()
    notes_file_raw = args.notes_file.strip()
    if not notes and not notes_file_raw:
        default_notes = WORKSPACE_DIR / "release" / "update.txt"
        if default_notes.is_file():
            notes_file_raw = str(default_notes)
    if not notes and notes_file_raw:
        notes_path = Path(notes_file_raw).resolve()
        if not notes_path.is_file():
            print(f"[错误] 找不到更新日志文件：{notes_path}", file=sys.stderr)
            return 1
        notes = extract_notes_for_version(notes_path, info.version)
        if notes:
            print(f"      已自动提取 v{info.version} 更新日志（{len(notes)} 字符）")
        else:
            print(f"      [提示] 未在 {notes_path.name} 中找到 version：{info.version} 段落，将留空")

    url = args.server.rstrip("/") + "/api/admin/releases"
    if args.dry_run:
        print(f"[预演模式] 目标地址：{url} | 通道：{args.channel} | 强制升级：{args.force_update} | 立即发布：{not args.draft}")
        print("✓ 预演检查通过（未实际上传）")
        return 0
    print(f"[3/3] 正在上传到 {url} …")

    form_data = {
        "channel": args.channel,
        "release_notes": notes,
        "signature": signature,
        "force_update": "true" if args.force_update else "false",
        "min_supported_version": args.min_version.strip(),
        "publish_now": "false" if args.draft else "true",
        "replace_draft": "true" if args.replace_draft else "false",
        "expected_version": info.version,
    }

    with file_path.open("rb") as fh:
        files = {"file": (file_path.name, fh, "application/octet-stream")}
        with httpx.Client(timeout=httpx.Timeout(args.timeout, connect=15.0)) as client:
            resp = client.post(
                url,
                headers={"Authorization": f"Bearer {args.token}"},
                data=form_data,
                files=files,
            )

    try:
        body = resp.json()
    except Exception:
        body = None

    if resp.is_success and isinstance(body, dict) and body.get("ok"):
        rel = body["data"]["release"]
        print(
            f"✓ 发布成功：v{rel['version']} [{rel['channel']} / {rel['status']}] "
            f"{'(强制升级)' if rel['forceUpdate'] else ''}"
        )
        print(f"  管理后台：{args.server.rstrip('/')}/admin")
        return 0

    err_msg = (
        body.get("error", {}).get("message")
        if isinstance(body, dict)
        else resp.text[:300]
    )
    print(f"[上传失败 HTTP {resp.status_code}] {err_msg}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
