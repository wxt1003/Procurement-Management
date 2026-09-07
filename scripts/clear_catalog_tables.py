#!/usr/bin/env python3
"""
Clear catalog tables in the procurement SQLite database.

Only supports the goods and suppliers catalogs. This script does not clear
purchase records or other business data.

Examples:
  python scripts/clear_catalog_tables.py --table goods --dry-run
  python scripts/clear_catalog_tables.py --table suppliers --confirm
  python scripts/clear_catalog_tables.py --table both --confirm
"""

from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path


TABLES = {
    "goods": ["goods", "goods_units", "goods_specs", "goods_spec_profiles"],
    "suppliers": ["suppliers", "supplier_types"],
}


def table_count(conn: sqlite3.Connection, table: str) -> int:
    return int(conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])


def reset_sequence(conn: sqlite3.Connection, table: str) -> None:
    conn.execute("DELETE FROM sqlite_sequence WHERE name = ?", (table,))


def selected_tables(selection: str) -> list[str]:
    if selection == "both":
        return [*TABLES["goods"], *TABLES["suppliers"]]
    return TABLES[selection]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Clear goods and/or suppliers catalog tables.")
    parser.add_argument("--db", default="procurement.db", help="Path to SQLite database. Default: procurement.db")
    parser.add_argument(
        "--table",
        choices=["goods", "suppliers", "both"],
        required=True,
        help="Catalog table group to clear.",
    )
    parser.add_argument("--confirm", action="store_true", help="Actually delete rows.")
    parser.add_argument("--dry-run", action="store_true", help="Show what would be deleted without deleting.")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    db_path = Path(args.db)
    if not db_path.exists():
        print(f"Database file not found: {db_path}", file=sys.stderr)
        return 2

    if args.confirm and args.dry_run:
        print("Use either --confirm or --dry-run, not both.", file=sys.stderr)
        return 2
    if not args.confirm and not args.dry_run:
        print("Refusing to delete without --confirm. Use --dry-run to preview.", file=sys.stderr)
        return 2

    tables = selected_tables(args.table)
    conn = sqlite3.connect(db_path)
    try:
        counts = {table: table_count(conn, table) for table in tables}
        print(f"Database: {db_path}")
        print(f"Selection: {args.table}")
        for table, count in counts.items():
            print(f"  {table}: {count} row(s)")

        if args.dry_run:
            print("Dry run only. No rows deleted.")
            return 0

        with conn:
            conn.execute("PRAGMA foreign_keys = OFF")
            for table in tables:
                conn.execute(f"DELETE FROM {table}")
                reset_sequence(conn, table)
            conn.execute("PRAGMA foreign_keys = ON")

        print("Clear complete.")
        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
