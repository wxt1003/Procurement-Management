"""Pydantic schemas and API response helpers."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from .semver import is_valid_version

ChannelType = Literal["stable", "beta"]
StatusType = Literal["draft", "published", "yanked"]


def ok_response(data: Any = None) -> dict[str, Any]:
    return {"ok": True, "data": data}


def error_response(code: str, message: str, details: Any = None) -> dict[str, Any]:
    err: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        err["details"] = details
    return {"ok": False, "error": err}


class AdminLoginRequest(BaseModel):
    token: str = Field(..., min_length=1, max_length=256)


class ReleaseUpdateRequest(BaseModel):
    channel: ChannelType | None = None
    status: StatusType | None = None
    releaseNotes: str | None = Field(default=None, max_length=20000)
    forceUpdate: bool | None = None
    minSupportedVersion: str | None = Field(default=None, max_length=32)

    @field_validator("minSupportedVersion")
    @classmethod
    def _validate_min_version(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if cleaned == "":
            return ""
        if not is_valid_version(cleaned):
            raise ValueError("最低支持版本号格式无效，应为 x.y.z（如 0.4.38）")
        return cleaned


def serialize_public_release(release: dict[str, Any]) -> dict[str, Any]:
    version = release["version"]
    return {
        "version": version,
        "channel": release["channel"],
        "platform": release["platform"],
        "fileName": release["fileName"],
        "size": release["size"],
        "sha512": release["sha512"],
        "signature": release["signature"],
        "releaseNotes": release["releaseNotes"],
        "forceUpdate": release["forceUpdate"],
        "minSupportedVersion": release["minSupportedVersion"] or None,
        "publishedAt": release["publishedAt"],
        "downloadPath": f"/api/v1/releases/{version}/download",
    }
