"""Strict x.y.z semantic version parsing and comparison."""
from __future__ import annotations

import re

VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")


def is_valid_version(version: str) -> bool:
    return bool(VERSION_RE.fullmatch(version.strip()))


def parse_version(version: str) -> tuple[int, int, int]:
    cleaned = version.strip()
    if not VERSION_RE.fullmatch(cleaned):
        raise ValueError(f"无效的版本号格式：{version!r}（需要 x.y.z）")
    major, minor, patch = cleaned.split(".")
    return int(major), int(minor), int(patch)


def compare_versions(a: str, b: str) -> int:
    """Compare x.y.z versions; return >0 if a > b, <0 if a < b, 0 if equal."""
    pa = parse_version(a)
    pb = parse_version(b)
    if pa > pb:
        return 1
    if pa < pb:
        return -1
    return 0
