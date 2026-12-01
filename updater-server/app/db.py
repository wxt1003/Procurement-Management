"""SQLite storage layer for releases and client update observability."""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from .semver import compare_versions, is_valid_version, parse_version

VALID_CHANNELS = ("stable", "beta")
VALID_STATUSES = ("draft", "published", "yanked")
VALID_PLATFORMS = ("win-x64",)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


class ReleaseRepository:
    def __init__(self, db_path: Path) -> None:
        self._db_path = db_path

    def init(self) -> None:
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS releases (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    version TEXT NOT NULL UNIQUE,
                    channel TEXT NOT NULL DEFAULT 'stable',
                    status TEXT NOT NULL DEFAULT 'draft',
                    platform TEXT NOT NULL DEFAULT 'win-x64',
                    file_name TEXT NOT NULL,
                    stored_path TEXT NOT NULL,
                    size INTEGER NOT NULL,
                    sha512 TEXT NOT NULL,
                    signature TEXT NOT NULL DEFAULT '',
                    release_notes TEXT NOT NULL DEFAULT '',
                    force_update INTEGER NOT NULL DEFAULT 0,
                    min_supported_version TEXT NOT NULL DEFAULT '',
                    download_count INTEGER NOT NULL DEFAULT 0,
                    published_at TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_releases_channel_status
                    ON releases (platform, channel, status);

                CREATE TABLE IF NOT EXISTS update_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    client_hash TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'unknown',
                    current_version TEXT NOT NULL DEFAULT '',
                    target_version TEXT NOT NULL DEFAULT '',
                    channel TEXT NOT NULL DEFAULT 'stable',
                    event_type TEXT NOT NULL,
                    ip_address TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_events_created_at
                    ON update_events (created_at);

                CREATE INDEX IF NOT EXISTS idx_events_client_created
                    ON update_events (client_hash, created_at);
                """
            )

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self._db_path, timeout=10.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.execute("PRAGMA synchronous = NORMAL;")
            conn.execute("PRAGMA busy_timeout = 5000;")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": int(row["id"]),
            "version": str(row["version"]),
            "channel": str(row["channel"]),
            "status": str(row["status"]),
            "platform": str(row["platform"]),
            "fileName": str(row["file_name"]),
            "storedPath": str(row["stored_path"]),
            "size": int(row["size"]),
            "sha512": str(row["sha512"]),
            "signature": str(row["signature"]),
            "releaseNotes": str(row["release_notes"]),
            "forceUpdate": bool(row["force_update"]),
            "minSupportedVersion": str(row["min_supported_version"]),
            "downloadCount": int(row["download_count"]),
            "publishedAt": row["published_at"],
            "createdAt": str(row["created_at"]),
            "updatedAt": str(row["updated_at"]),
        }

    def list_releases(
        self,
        *,
        channel: str | None = None,
        status: str | None = None,
        platform: str | None = None,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if channel:
            clauses.append("channel = ?")
            params.append(channel)
        if status:
            clauses.append("status = ?")
            params.append(status)
        if platform:
            clauses.append("platform = ?")
            params.append(platform)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._connect() as conn:
            rows = conn.execute(f"SELECT * FROM releases {where}", params).fetchall()
        items = [self._row_to_dict(r) for r in rows]
        items.sort(key=lambda item: parse_version(item["version"]), reverse=True)
        return items

    def list_published_for_channel(self, channel: str = "stable", platform: str = "win-x64") -> list[dict[str, Any]]:
        """Return published releases eligible for a channel, newest semver first.

        - stable channel sees only 'stable' releases.
        - beta channel sees both 'beta' and 'stable' releases so testers never fall behind stable.
        """
        channels = ("stable",) if channel == "stable" else ("stable", "beta")
        placeholders = ",".join("?" for _ in channels)
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM releases WHERE platform = ? AND status = 'published' AND channel IN ({placeholders})",
                [platform, *channels],
            ).fetchall()
        items = [self._row_to_dict(r) for r in rows]
        items.sort(key=lambda item: parse_version(item["version"]), reverse=True)
        return items

    def get_release(self, version: str, platform: str = "win-x64") -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM releases WHERE version = ? AND platform = ?",
                (version.strip(), platform),
            ).fetchone()
        return self._row_to_dict(row) if row else None

    def create_or_replace_draft(
        self,
        *,
        version: str,
        channel: str,
        status: str,
        platform: str,
        file_name: str,
        stored_path: str,
        size: int,
        sha512: str,
        signature: str,
        release_notes: str,
        force_update: bool,
        min_supported_version: str,
        replace_draft: bool = False,
    ) -> tuple[dict[str, Any], str | None]:
        """Insert a new release or replace an existing draft.

        Returns (saved_release, old_stored_path_to_cleanup).
        Raises FileExistsError if version already exists and cannot be replaced.
        """
        now = utc_now_iso()
        published_at = now if status == "published" else None
        old_stored_path: str | None = None

        with self._connect() as conn:
            existing = conn.execute(
                "SELECT id, status, stored_path FROM releases WHERE version = ?",
                (version,),
            ).fetchone()
            if existing is not None:
                if existing["status"] == "draft" and replace_draft:
                    old_stored_path = str(existing["stored_path"])
                    conn.execute(
                        """
                        UPDATE releases
                           SET channel = ?,
                               status = ?,
                               platform = ?,
                               file_name = ?,
                               stored_path = ?,
                               size = ?,
                               sha512 = ?,
                               signature = ?,
                               release_notes = ?,
                               force_update = ?,
                               min_supported_version = ?,
                               published_at = COALESCE(published_at, ?),
                               updated_at = ?
                         WHERE id = ?
                        """,
                        (
                            channel,
                            status,
                            platform,
                            file_name,
                            stored_path,
                            size,
                            sha512,
                            signature,
                            release_notes,
                            1 if force_update else 0,
                            min_supported_version,
                            published_at,
                            now,
                            existing["id"],
                        ),
                    )
                else:
                    raise FileExistsError(
                        f"版本 {version} 已存在（当前状态：{existing['status']}），不能直接覆盖"
                    )
            else:
                conn.execute(
                    """
                    INSERT INTO releases (
                        version, channel, status, platform, file_name, stored_path,
                        size, sha512, signature, release_notes, force_update,
                        min_supported_version, download_count, published_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
                    """,
                    (
                        version,
                        channel,
                        status,
                        platform,
                        file_name,
                        stored_path,
                        size,
                        sha512,
                        signature,
                        release_notes,
                        1 if force_update else 0,
                        min_supported_version,
                        published_at,
                        now,
                        now,
                    ),
                )
            saved = conn.execute("SELECT * FROM releases WHERE version = ?", (version,)).fetchone()
        assert saved is not None
        return self._row_to_dict(saved), old_stored_path

    def update_release(
        self,
        version: str,
        *,
        channel: str | None = None,
        status: str | None = None,
        release_notes: str | None = None,
        force_update: bool | None = None,
        min_supported_version: str | None = None,
    ) -> dict[str, Any] | None:
        now = utc_now_iso()
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM releases WHERE version = ?", (version,)).fetchone()
            if row is None:
                return None
            new_channel = channel if channel is not None else str(row["channel"])
            new_status = status if status is not None else str(row["status"])
            new_notes = release_notes if release_notes is not None else str(row["release_notes"])
            new_force = (1 if force_update else 0) if force_update is not None else int(row["force_update"])
            new_min = (
                min_supported_version
                if min_supported_version is not None
                else str(row["min_supported_version"])
            )
            published_at = row["published_at"]
            if new_status == "published" and not published_at:
                published_at = now

            conn.execute(
                """
                UPDATE releases
                   SET channel = ?,
                       status = ?,
                       release_notes = ?,
                       force_update = ?,
                       min_supported_version = ?,
                       published_at = ?,
                       updated_at = ?
                 WHERE id = ?
                """,
                (new_channel, new_status, new_notes, new_force, new_min, published_at, now, row["id"]),
            )
            updated = conn.execute("SELECT * FROM releases WHERE id = ?", (row["id"],)).fetchone()
        return self._row_to_dict(updated) if updated else None

    def delete_release(self, version: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM releases WHERE version = ?", (version,)).fetchone()
            if row is None:
                return None
            item = self._row_to_dict(row)
            conn.execute("DELETE FROM releases WHERE id = ?", (row["id"],))
        return item

    def count_published_in_channel(self, channel: str, platform: str = "win-x64") -> int:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM releases WHERE channel = ? AND platform = ? AND status = 'published'",
                (channel, platform),
            ).fetchone()
        return int(row["cnt"]) if row else 0

    def increment_download_count(self, version: str) -> None:
        with self._connect() as conn:
            conn.execute(
                "UPDATE releases SET download_count = download_count + 1 WHERE version = ?",
                (version,),
            )

    def record_event(
        self,
        *,
        client_hash: str,
        role: str,
        current_version: str,
        target_version: str,
        channel: str,
        event_type: str,
        ip_address: str,
    ) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO update_events (
                    client_hash, role, current_version, target_version,
                    channel, event_type, ip_address, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    client_hash,
                    role,
                    current_version,
                    target_version,
                    channel,
                    event_type,
                    ip_address,
                    utc_now_iso(),
                ),
            )

    def prune_old_events(self, retention_days: int) -> int:
        cutoff = (
            datetime.now(timezone.utc) - timedelta(days=max(1, retention_days))
        ).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM update_events WHERE created_at < ?", (cutoff,))
            return cur.rowcount

    def get_stats(self, days: int = 7) -> dict[str, Any]:
        since = (
            datetime.now(timezone.utc) - timedelta(days=max(1, days))
        ).replace(microsecond=0).isoformat().replace("+00:00", "Z")

        all_releases = self.list_releases()
        latest_stable = next(
            (r for r in all_releases if r["status"] == "published" and r["channel"] == "stable"),
            None,
        )
        latest_beta = next(
            (r for r in all_releases if r["status"] == "published" and r["channel"] == "beta"),
            None,
        )
        total_downloads = sum(r["downloadCount"] for r in all_releases)

        with self._connect() as conn:
            # Latest check/download event per unique device within the lookback window
            device_rows = conn.execute(
                """
                SELECT e.client_hash, e.role, e.current_version, e.channel, e.ip_address, e.created_at
                  FROM update_events e
                  INNER JOIN (
                      SELECT client_hash, MAX(id) AS max_id
                        FROM update_events
                       WHERE created_at >= ?
                         AND client_hash != 'anonymous'
                       GROUP BY client_hash
                  ) latest ON latest.max_id = e.id
                 ORDER BY e.created_at DESC
                """,
                (since,),
            ).fetchall()

            recent_rows = conn.execute(
                """
                SELECT id, client_hash, role, current_version, target_version,
                       channel, event_type, ip_address, created_at
                  FROM update_events
                 ORDER BY id DESC
                 LIMIT 50
                """
            ).fetchall()

        version_dist: dict[str, dict[str, int]] = {}
        active_devices: list[dict[str, Any]] = []
        for row in device_rows:
            ver = str(row["current_version"]) or "unknown"
            role = str(row["role"]) or "unknown"
            bucket = version_dist.setdefault(ver, {"total": 0, "host": 0, "remote": 0, "other": 0})
            bucket["total"] += 1
            if role == "host":
                bucket["host"] += 1
            elif role == "remote":
                bucket["remote"] += 1
            else:
                bucket["other"] += 1
            active_devices.append(
                {
                    "clientHash": str(row["client_hash"]),
                    "role": role,
                    "currentVersion": ver,
                    "channel": str(row["channel"]),
                    "ipAddress": str(row["ip_address"]),
                    "lastSeenAt": str(row["created_at"]),
                }
            )

        def _sort_ver_key(ver: str) -> tuple[int, tuple[int, int, int], str]:
            if is_valid_version(ver):
                return (1, parse_version(ver), ver)
            return (0, (0, 0, 0), ver)

        distribution = [
            {"version": ver, **counts}
            for ver, counts in sorted(version_dist.items(), key=lambda kv: _sort_ver_key(kv[0]), reverse=True)
        ]

        recent_events = [
            {
                "id": int(r["id"]),
                "clientHash": str(r["client_hash"]),
                "role": str(r["role"]),
                "currentVersion": str(r["current_version"]),
                "targetVersion": str(r["target_version"]),
                "channel": str(r["channel"]),
                "eventType": str(r["event_type"]),
                "ipAddress": str(r["ip_address"]),
                "createdAt": str(r["created_at"]),
            }
            for r in recent_rows
        ]

        return {
            "latestStableVersion": latest_stable["version"] if latest_stable else None,
            "latestBetaVersion": latest_beta["version"] if latest_beta else None,
            "releaseCount": len(all_releases),
            "publishedCount": sum(1 for r in all_releases if r["status"] == "published"),
            "totalDownloads": total_downloads,
            "activeDeviceCount": len(active_devices),
            "lookbackDays": days,
            "versionDistribution": distribution,
            "activeDevices": active_devices,
            "recentEvents": recent_events,
        }


def evaluate_update_policy(
    published_desc: list[dict[str, Any]],
    current_version: str | None,
) -> tuple[dict[str, Any] | None, bool, bool]:
    """Compute (latest_release, has_update, force_update).

    A client must force-update if:
    1. `latest` itself has `forceUpdate == True`, OR
    2. `current_version < latest.minSupportedVersion`, OR
    3. Any intermediate published release strictly newer than `current_version`
       had `forceUpdate == True` or a `minSupportedVersion > current_version`
       (so skipping a mandatory release never bypasses the mandatory upgrade).
    """
    if not published_desc:
        return None, False, False

    latest = published_desc[0]
    if not current_version or not is_valid_version(current_version):
        return latest, True, bool(latest["forceUpdate"])

    if compare_versions(latest["version"], current_version) <= 0:
        return latest, False, False

    force = False
    for rel in published_desc:
        if compare_versions(rel["version"], current_version) <= 0:
            break
        if rel["forceUpdate"]:
            force = True
            break
        min_ver = rel["minSupportedVersion"]
        if min_ver and is_valid_version(min_ver) and compare_versions(current_version, min_ver) < 0:
            force = True
            break

    return latest, True, force
