"""End-to-end automated test suite for the AIO DataCenter Python Update Server."""
from __future__ import annotations

import base64
import hashlib
import os
import sys
import tempfile
import unittest
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

SERVER_ROOT = Path(__file__).resolve().parent.parent
WORKSPACE_ROOT = SERVER_ROOT.parent
if str(SERVER_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVER_ROOT))

from app.config import Settings  # noqa: E402
from app.factory import create_app  # noqa: E402
from app.pe_parser import InstallerValidationError, assert_installer  # noqa: E402
from app.security import sign_release_payload  # noqa: E402
from scripts.publish_release import extract_notes_for_version  # noqa: E402


def make_fake_installer(product_name: str, version: str, payload_size: int = 16384, seed_byte: int = 0x5A) -> bytes:
    """Create a synthetic Windows MZ binary with UTF-16LE PE version strings matching NSIS headers."""
    parts = [b"MZ", b"\x00" * 62]
    length = 64
    for key, val in (("ProductName", product_name), ("ProductVersion", version)):
        key_buf = f"{key}\x00".encode("utf-16le")
        parts.append(key_buf)
        length += len(key_buf)
        pad = (4 - (length % 4)) % 4
        if pad:
            parts.append(b"\x00" * pad)
            length += pad
        val_buf = f"{val}\x00".encode("utf-16le")
        parts.append(val_buf)
        length += len(val_buf)
    parts.append(bytes([seed_byte]) * payload_size)
    return b"".join(parts)


def sha512_b64(data: bytes) -> str:
    return base64.b64encode(hashlib.sha512(data).digest()).decode("ascii")


class UpdaterServerTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="aio-updater-test-")
        self.root = Path(self._tmp.name)
        self.priv_key = Ed25519PrivateKey.generate()
        self.pub_b64 = base64.b64encode(
            self.priv_key.public_key().public_bytes(
                encoding=serialization.Encoding.Raw,
                format=serialization.PublicFormat.Raw,
            )
        ).decode("ascii")

        self.admin_token = "TestAdminToken_2026_Secret"
        self.client_key = "TestClientKey_2026_Public"

        self.settings = Settings(
            data_dir=self.root / "data",
            storage_dir=self.root / "storage" / "releases",
            update_client_key=self.client_key,
            admin_token=self.admin_token,
            ed25519_public_key=self.pub_b64,
            require_signature=True,
            use_x_accel_redirect=False,
            cookie_secure="false",
        )
        self.app = create_app(self.settings)
        self.client = TestClient(self.app)
        self.admin_headers = {"Authorization": f"Bearer {self.admin_token}"}
        self.client_headers = {"X-Update-Key": self.client_key}

    def tearDown(self) -> None:
        self.client.close()
        self._tmp.cleanup()

    def _upload(
        self,
        version: str,
        *,
        channel: str = "stable",
        notes: str = "",
        force_update: bool = False,
        min_supported_version: str = "",
        publish_now: bool = True,
        replace_draft: bool = False,
        product_name: str = "AIO DataCenter",
        signature_override: str | None = None,
        seed_byte: int = 0x5A,
    ):
        raw = make_fake_installer(product_name, version, seed_byte=seed_byte)
        digest = sha512_b64(raw)
        sig = (
            signature_override
            if signature_override is not None
            else sign_release_payload(self.priv_key, version, len(raw), digest)
        )
        resp = self.client.post(
            "/api/admin/releases",
            headers=self.admin_headers,
            data={
                "channel": channel,
                "release_notes": notes,
                "signature": sig,
                "force_update": "true" if force_update else "false",
                "min_supported_version": min_supported_version,
                "publish_now": "true" if publish_now else "false",
                "replace_draft": "true" if replace_draft else "false",
            },
            files={"file": (f"AIO DataCenter-Windows-{version}-Setup.exe", raw, "application/octet-stream")},
        )
        return resp, raw, digest, sig

    def test_pe_parser_and_real_release_binary(self) -> None:
        # Synthetic invalid files
        bad_txt = self.root / "not_exe.exe"
        bad_txt.write_bytes(b"hello world")
        with self.assertRaises(InstallerValidationError):
            assert_installer(bad_txt)

        wrong_app = self.root / "other.exe"
        wrong_app.write_bytes(make_fake_installer("Other App", "1.0.0"))
        with self.assertRaises(InstallerValidationError):
            assert_installer(wrong_app)

        # Real built binary from workspace (if present)
        real_exe = WORKSPACE_ROOT / "release" / "0.4.38" / "AIO DataCenter-Windows-0.4.38-Setup.exe"
        if real_exe.is_file():
            info = assert_installer(real_exe, "AIO DataCenter")
            self.assertEqual(info.product_name, "AIO DataCenter")
            self.assertEqual(info.version, "0.4.38")

    def test_auth_security_and_csrf_guards(self) -> None:
        # Health is open
        r = self.client.get("/api/v1/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["data"]["status"], "ok")
        self.assertEqual(r.headers.get("x-frame-options"), "DENY")
        self.assertEqual(r.headers.get("x-content-type-options"), "nosniff")

        # Client key enforced on public release APIs
        self.assertEqual(self.client.get("/api/v1/releases/latest").status_code, 401)
        self.assertEqual(
            self.client.get("/api/v1/releases/latest", headers={"X-Update-Key": "wrong"}).status_code,
            401,
        )
        self.assertEqual(
            self.client.get("/api/v1/releases/latest", headers=self.client_headers).status_code,
            200,
        )

        # Admin endpoints reject unauthenticated calls
        self.assertEqual(self.client.get("/api/admin/releases").status_code, 401)

        # Admin HTML page loads with CSP
        ui = self.client.get("/admin")
        self.assertEqual(ui.status_code, 200)
        self.assertIn("Content-Security-Policy", ui.headers)
        self.assertIn("AIO DataCenter 更新后台", ui.text)

        # Cookie login flow + CSRF guard on mutations
        bad_login = self.client.post("/api/admin/login", json={"token": "bad-token"})
        self.assertEqual(bad_login.status_code, 401)

        good_login = self.client.post("/api/admin/login", json={"token": self.admin_token})
        self.assertEqual(good_login.status_code, 200)
        self.assertTrue(good_login.json()["data"]["authenticated"])

        # Cookie-authenticated GET works
        self.assertEqual(self.client.get("/api/admin/releases").status_code, 200)
        # Cookie-authenticated PATCH without X-Requested-With fails CSRF guard
        no_csrf = self.client.patch("/api/admin/releases/0.4.39", json={"forceUpdate": True})
        self.assertEqual(no_csrf.status_code, 403)
        self.assertEqual(no_csrf.json()["error"]["code"], "CSRF_CHECK_FAILED")

        # Rate limit after repeated failures
        anon = TestClient(self.app)
        try:
            for _ in range(10):
                res = anon.post("/api/admin/login", json={"token": "wrong"})
                self.assertEqual(res.status_code, 401)
            blocked = anon.post("/api/admin/login", json={"token": self.admin_token})
            self.assertEqual(blocked.status_code, 429)
            self.assertEqual(blocked.json()["error"]["code"], "TOO_MANY_REQUESTS")
        finally:
            anon.close()

    def test_signature_validation_and_draft_replacement(self) -> None:
        # Missing signature -> rejected
        r, _, _, _ = self._upload("0.4.39", signature_override="")
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()["error"]["code"], "SIGNATURE_REQUIRED")

        # Tampered signature -> rejected
        other_key = Ed25519PrivateKey.generate()
        bad_sig = sign_release_payload(other_key, "0.4.39", 100, "abc")
        r, _, _, _ = self._upload("0.4.39", signature_override=bad_sig)
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()["error"]["code"], "INVALID_SIGNATURE")

        # Valid draft upload -> hidden from public API
        r, _, _, _ = self._upload("0.4.39", publish_now=False, seed_byte=0x11)
        self.assertEqual(r.status_code, 200)
        first_path = self.settings.storage_dir / r.json()["data"]["release"]["storedPath"]
        self.assertTrue(first_path.is_file())

        latest = self.client.get("/api/v1/releases/latest", headers=self.client_headers).json()["data"]
        self.assertIsNone(latest["latest"])
        self.assertFalse(latest["hasUpdate"])
        self.assertEqual(
            self.client.get("/api/v1/releases/0.4.39", headers=self.client_headers).status_code,
            404,
        )

        # Uploading same draft without replace_draft -> 409
        dup, _, _, _ = self._upload("0.4.39", publish_now=False, replace_draft=False, seed_byte=0x22)
        self.assertEqual(dup.status_code, 409)

        # With replace_draft=True -> replaces and removes old file
        rep, _, new_digest, _ = self._upload("0.4.39", publish_now=True, replace_draft=True, seed_byte=0x22)
        self.assertEqual(rep.status_code, 200)
        self.assertEqual(rep.json()["data"]["release"]["sha512"], new_digest)
        self.assertFalse(first_path.exists())

    def test_semver_sorting_force_update_and_yank_rollback(self) -> None:
        # Upload out of order to test true semver sort (0.4.10 > 0.4.9)
        for ver, ch, force, notes in (
            ("0.4.9", "stable", False, "基础版"),
            ("0.4.10", "stable", True, "必升安全修复"),
            ("0.4.11", "stable", False, "常规 UI 优化"),
            ("0.5.0", "beta", False, "测试版"),
        ):
            r, _, _, _ = self._upload(ver, channel=ch, force_update=force, notes=notes)
            self.assertEqual(r.status_code, 200)

        # Host on 0.4.8 skips mandatory 0.4.10 -> MUST forceUpdate=True when jumping to 0.4.11
        res = self.client.get(
            "/api/v1/releases/latest",
            params={"channel": "stable", "current": "0.4.8", "role": "host", "clientId": "host-store-1"},
            headers=self.client_headers,
        ).json()["data"]
        self.assertTrue(res["hasUpdate"])
        self.assertTrue(res["forceUpdate"])
        self.assertTrue(res["installOnExit"])
        self.assertEqual(res["latest"]["version"], "0.4.11")

        # Host on 0.4.10 upgrading to 0.4.11 -> not forced
        res2 = self.client.get(
            "/api/v1/releases/latest",
            params={"channel": "stable", "current": "0.4.10", "role": "host", "clientId": "host-store-2"},
            headers=self.client_headers,
        ).json()["data"]
        self.assertTrue(res2["hasUpdate"])
        self.assertFalse(res2["forceUpdate"])

        # Host already on 0.4.11 -> up to date
        res3 = self.client.get(
            "/api/v1/releases/latest",
            params={"channel": "stable", "current": "0.4.11", "role": "host", "clientId": "host-store-3"},
            headers=self.client_headers,
        ).json()["data"]
        self.assertFalse(res3["hasUpdate"])
        self.assertFalse(res3["forceUpdate"])

        # Beta channel sees 0.5.0
        beta_res = self.client.get(
            "/api/v1/releases/latest",
            params={"channel": "beta", "current": "0.4.11", "role": "host"},
            headers=self.client_headers,
        ).json()["data"]
        self.assertTrue(beta_res["hasUpdate"])
        self.assertEqual(beta_res["latest"]["version"], "0.5.0")

        # minSupportedVersion rule on 0.4.11 forces 0.4.10 to upgrade
        patch = self.client.patch(
            "/api/admin/releases/0.4.11",
            headers=self.admin_headers,
            json={"minSupportedVersion": "0.4.11"},
        )
        self.assertEqual(patch.status_code, 200)
        res_min = self.client.get(
            "/api/v1/releases/latest",
            params={"channel": "stable", "current": "0.4.10", "role": "host"},
            headers=self.client_headers,
        ).json()["data"]
        self.assertTrue(res_min["forceUpdate"])

        # Remote client fetches exact host version 0.4.10 even when 0.4.11 is latest
        exact = self.client.get(
            "/api/v1/releases/0.4.10",
            params={"current": "0.4.9", "role": "remote", "clientId": "pc-cashier-1"},
            headers=self.client_headers,
        )
        self.assertEqual(exact.status_code, 200)
        self.assertEqual(exact.json()["data"]["release"]["version"], "0.4.10")

        # Yank 0.4.11 -> latest rolls back to 0.4.10, exact 0.4.11 returns 410
        yank = self.client.patch(
            "/api/admin/releases/0.4.11",
            headers=self.admin_headers,
            json={"status": "yanked"},
        )
        self.assertEqual(yank.status_code, 200)
        after_yank = self.client.get(
            "/api/v1/releases/latest",
            params={"channel": "stable", "current": "0.4.9"},
            headers=self.client_headers,
        ).json()["data"]
        self.assertEqual(after_yank["latest"]["version"], "0.4.10")

        yanked_meta = self.client.get("/api/v1/releases/0.4.11", headers=self.client_headers)
        self.assertEqual(yanked_meta.status_code, 410)
        self.assertEqual(yanked_meta.json()["error"]["code"], "RELEASE_YANKED")
        yanked_dl = self.client.get("/api/v1/releases/0.4.11/download", headers=self.client_headers)
        self.assertEqual(yanked_dl.status_code, 410)

        # Stats reflects active host & remote devices
        stats = self.client.get("/api/admin/stats", headers=self.admin_headers).json()["data"]
        self.assertEqual(stats["latestStableVersion"], "0.4.10")
        self.assertEqual(stats["latestBetaVersion"], "0.5.0")
        self.assertGreaterEqual(stats["activeDeviceCount"], 4)

    def test_range_download_head_and_x_accel_redirect(self) -> None:
        r, raw, digest, sig = self._upload("0.4.39", notes="range test")
        self.assertEqual(r.status_code, 200)

        # HEAD does not increment downloadCount
        head = self.client.head("/api/v1/releases/0.4.39/download", headers=self.client_headers)
        self.assertEqual(head.status_code, 200)
        self.assertEqual(head.headers["accept-ranges"], "bytes")
        self.assertEqual(int(head.headers["content-length"]), len(raw))
        self.assertEqual(head.headers["x-update-sha512"], digest)
        self.assertEqual(head.headers["x-update-signature"], sig)

        # Full GET
        full = self.client.get("/api/v1/releases/0.4.39/download", headers=self.client_headers)
        self.assertEqual(full.status_code, 200)
        self.assertEqual(full.content, raw)

        # Range resume: two halves reassembled match byte-for-byte
        split = 4096
        part1 = self.client.get(
            "/api/v1/releases/0.4.39/download",
            headers={**self.client_headers, "Range": f"bytes=0-{split - 1}"},
        )
        self.assertEqual(part1.status_code, 206)
        self.assertEqual(part1.headers["content-range"], f"bytes 0-{split - 1}/{len(raw)}")

        part2 = self.client.get(
            "/api/v1/releases/0.4.39/download",
            headers={**self.client_headers, "Range": f"bytes={split}-"},
        )
        self.assertEqual(part2.status_code, 206)
        self.assertEqual(part2.headers["content-range"], f"bytes {split}-{len(raw) - 1}/{len(raw)}")
        self.assertEqual(part1.content + part2.content, raw)

        # Unsatisfiable range -> 416
        bad_range = self.client.get(
            "/api/v1/releases/0.4.39/download",
            headers={**self.client_headers, "Range": f"bytes={len(raw) + 10}-"},
        )
        self.assertEqual(bad_range.status_code, 416)

        # Count only increments on offset=0 GETs (full + part1 = 2; HEAD and part2 did not inflate)
        rel = self.client.get("/api/admin/releases", headers=self.admin_headers).json()["data"]["releases"][0]
        self.assertEqual(rel["downloadCount"], 2)

        # Last published stable release delete safeguard
        refused = self.client.delete("/api/admin/releases/0.4.39", headers=self.admin_headers)
        self.assertEqual(refused.status_code, 409)
        self.assertEqual(refused.json()["error"]["code"], "LAST_PUBLISHED_RELEASE")

        # X-Accel-Redirect mode (Nginx zero-copy)
        nginx_settings = Settings(
            data_dir=self.settings.data_dir,
            storage_dir=self.settings.storage_dir,
            update_client_key=self.client_key,
            admin_token=self.admin_token,
            ed25519_public_key=self.pub_b64,
            require_signature=True,
            use_x_accel_redirect=True,
            x_accel_prefix="/internal-releases",
        )
        nginx_client = TestClient(create_app(nginx_settings))
        try:
            accel = nginx_client.get("/api/v1/releases/0.4.39/download", headers=self.client_headers)
            self.assertEqual(accel.status_code, 200)
            self.assertEqual(accel.content, b"")
            self.assertTrue(accel.headers["x-accel-redirect"].startswith("/internal-releases/0.4.39/"))
        finally:
            nginx_client.close()

        # Force delete cleans DB and disk
        stored_file = self.settings.storage_dir / rel["storedPath"]
        self.assertTrue(stored_file.is_file())
        deleted = self.client.delete("/api/admin/releases/0.4.39?force=true", headers=self.admin_headers)
        self.assertEqual(deleted.status_code, 200)
        self.assertFalse(stored_file.exists())

    def test_extract_notes_from_update_txt_format(self) -> None:
        notes_path = self.root / "update.txt"
        notes_path.write_text(
            "version：0.4.38\n1. 修复打印\n2. 优化速度\n\nversion: 0.4.39\n1. 切换到 VPS 更新\n",
            encoding="utf-8",
        )
        self.assertEqual(extract_notes_for_version(notes_path, "0.4.38"), "1. 修复打印\n2. 优化速度")
        self.assertEqual(extract_notes_for_version(notes_path, "0.4.39"), "1. 切换到 VPS 更新")
        self.assertEqual(extract_notes_for_version(notes_path, "0.4.40"), "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
