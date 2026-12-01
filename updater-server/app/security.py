"""Security utilities: Ed25519 signing/verification, auth tokens, sessions, rate limit."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import threading
import time
from collections import deque
from typing import TYPE_CHECKING

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

if TYPE_CHECKING:
    from fastapi import Request

ADMIN_SESSION_COOKIE = "aio_updater_session"


def build_signature_payload(version: str, size: int, sha512: str) -> bytes:
    """Canonical payload signed by the developer's offline Ed25519 private key.

    Both the Python server and the Electron client verify this exact UTF-8 byte sequence.
    """
    return f"AIO-UPDATE-V1\n{version}\n{size}\n{sha512}".encode("utf-8")


def load_ed25519_public_key(raw: str) -> Ed25519PublicKey:
    text = raw.strip()
    if not text:
        raise ValueError("Ed25519 公钥为空")
    if "BEGIN PUBLIC KEY" in text:
        key = serialization.load_pem_public_key(text.encode("utf-8"))
        if not isinstance(key, Ed25519PublicKey):
            raise ValueError("提供的 PEM 不是 Ed25519 公钥")
        return key
    data = base64.b64decode(text, validate=True)
    if len(data) == 32:
        return Ed25519PublicKey.from_public_bytes(data)
    key = serialization.load_der_public_key(data)
    if not isinstance(key, Ed25519PublicKey):
        raise ValueError("提供的密钥不是 Ed25519 公钥")
    return key


def load_ed25519_private_key(raw: str) -> Ed25519PrivateKey:
    text = raw.strip()
    if not text:
        raise ValueError("Ed25519 私钥为空")
    if "BEGIN PRIVATE KEY" in text:
        key = serialization.load_pem_private_key(text.encode("utf-8"), password=None)
        if not isinstance(key, Ed25519PrivateKey):
            raise ValueError("提供的 PEM 不是 Ed25519 私钥")
        return key
    data = base64.b64decode(text, validate=True)
    if len(data) == 32:
        return Ed25519PrivateKey.from_private_bytes(data)
    key = serialization.load_der_private_key(data, password=None)
    if not isinstance(key, Ed25519PrivateKey):
        raise ValueError("提供的密钥不是 Ed25519 私钥")
    return key


def sign_release_payload(private_key: Ed25519PrivateKey, version: str, size: int, sha512: str) -> str:
    sig = private_key.sign(build_signature_payload(version, size, sha512))
    return base64.b64encode(sig).decode("ascii")


def verify_release_signature(
    public_key: Ed25519PublicKey,
    version: str,
    size: int,
    sha512: str,
    signature_b64: str,
) -> bool:
    cleaned = signature_b64.strip()
    if not cleaned:
        return False
    try:
        signature = base64.b64decode(cleaned, validate=True)
    except Exception:
        return False
    if len(signature) != 64:
        return False
    try:
        public_key.verify(signature, build_signature_payload(version, size, sha512))
        return True
    except InvalidSignature:
        return False


def constant_time_equals(a: str, b: str) -> bool:
    if not a or not b:
        return False
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def hash_client_id(raw: str) -> str:
    cleaned = raw.strip()
    if not cleaned:
        return "anonymous"
    return hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:16]


def extract_client_ip(request: "Request", trust_proxy_headers: bool) -> str:
    peer = request.client.host if request.client else ""
    if trust_proxy_headers and peer in ("127.0.0.1", "::1", "localhost"):
        real_ip = request.headers.get("x-real-ip", "").strip()
        if real_ip:
            return real_ip[:64]
        forwarded = request.headers.get("x-forwarded-for", "").strip()
        if forwarded:
            return forwarded.split(",")[0].strip()[:64]
    return peer[:64] or "unknown"


class AdminSessionManager:
    """Stateless HMAC-signed session cookie bound to the configured ADMIN_TOKEN."""

    def __init__(self, admin_token: str, ttl_hours: int = 24) -> None:
        self._ttl_seconds = max(300, ttl_hours * 3600)
        self._key = (
            hmac.new(
                b"aio-updater-admin-session-v1",
                admin_token.encode("utf-8"),
                hashlib.sha256,
            ).digest()
            if admin_token
            else b""
        )

    @property
    def enabled(self) -> bool:
        return bool(self._key)

    @property
    def ttl_seconds(self) -> int:
        return self._ttl_seconds

    def create_token(self) -> str:
        if not self._key:
            raise RuntimeError("ADMIN_TOKEN 未配置")
        expires = int(time.time()) + self._ttl_seconds
        nonce = secrets.token_urlsafe(18)
        body = f"{expires}.{nonce}"
        mac = hmac.new(self._key, body.encode("ascii"), hashlib.sha256).hexdigest()
        return f"{body}.{mac}"

    def verify_token(self, token: str | None) -> bool:
        if not self._key or not token:
            return False
        parts = token.strip().split(".")
        if len(parts) != 3:
            return False
        exp_str, nonce, mac = parts
        if not exp_str.isdigit() or not nonce or len(mac) != 64:
            return False
        if int(exp_str) < int(time.time()):
            return False
        body = f"{exp_str}.{nonce}"
        expected = hmac.new(self._key, body.encode("ascii"), hashlib.sha256).hexdigest()
        return hmac.compare_digest(mac, expected)


class LoginRateLimiter:
    """Per-IP sliding-window brute-force guard for admin login."""

    def __init__(self, max_attempts: int = 10, window_seconds: int = 300) -> None:
        self._max_attempts = max_attempts
        self._window = window_seconds
        self._lock = threading.Lock()
        self._attempts: dict[str, deque[float]] = {}

    def check(self, key: str) -> tuple[bool, int]:
        now = time.monotonic()
        with self._lock:
            q = self._attempts.get(key)
            if not q:
                return True, 0
            self._prune(q, now)
            if len(q) >= self._max_attempts:
                retry_after = max(1, int(self._window - (now - q[0])))
                return False, retry_after
            return True, 0

    def record_failure(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._attempts.setdefault(key, deque())
            self._prune(q, now)
            q.append(now)
            # Keep memory bounded even under IP-spray scans
            if len(self._attempts) > 4096:
                stale = [k for k, v in self._attempts.items() if not v or now - v[-1] > self._window]
                for k in stale:
                    del self._attempts[k]

    def reset(self, key: str) -> None:
        with self._lock:
            self._attempts.pop(key, None)

    def _prune(self, q: deque[float], now: float) -> None:
        while q and now - q[0] > self._window:
            q.popleft()
