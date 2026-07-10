#!/usr/bin/env python3
"""
Clear debt-related data from the procurement SQLite database.

By default this clears the debt management tables only:
  - debt_transactions
  - debt_ledgers
  - debt_customers

It does not clear purchase records, goods, suppliers, deposits, payment
methods, or ordinary account entries unless explicitly requested.

Examples:
  python scripts/clear_debt_tables.py --dry-run
  python scripts/clear_debt_tables.py --yes
  python scripts/clear_debt_tables.py --pur-only --yes
  python scripts/clear_debt_tables.py --include-account-debt --yes
"""

from __future__ import annotations

import argparse
import shutil
import sqlite3
import sys
from datetime import datetime
from pathlib import Path


DEBT_TABLES = ["debt_transactions", "debt_ledgers", "debt_customers"]
ACCOUNT_DEBT_ENTRY_TYPE = "欠款入账"


def table_exists(conn: sqlite3.Connection, table: str) -> bool:
    row = conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table,),
    ).fetchone()
    return row is not None


def table_count(conn: sqlite3.Connection, table: str) -> int:
    if not table_exists(conn, table):
        return 0
    return int(conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])


def scalar_count(conn: sqlite3.Connection, sql: str, params: tuple[object, ...] = ()) -> int:
    return int(conn.execute(sql, params).fetchone()[0])


def reset_sequence(conn: sqlite3.Connection, table: str) -> None:
    if table_exists(conn, "sqlite_sequence"):
        conn.execute("DELETE FROM sqlite_sequence WHERE name = ?", (table,))


def backup_database(db_path: Path, backup_dir: Path) -> Path:
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_path = backup_dir / f"{db_path.stem}.debt-cleanup-backup-{stamp}{db_path.suffix}"

    source = sqlite3.connect(db_path)
    target = sqlite3.connect(backup_path)
    try:
        source.backup(target)
    finally:
        target.close()
        source.close()

    return backup_path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Clear debt-related data from procurement.db.")
    parser.add_argument("--db", default="procurement.db", help="Path to SQLite database. Default: procurement.db")
    parser.add_argument("--dry-run", action="store_true", help="Preview affected rows without deleting.")
    parser.add_argument("--yes", action="store_true", help="Actually delete rows.")
    parser.add_argument(
        "--pur-only",
        action="store_true",
        help="Only delete auto-created purchase debt transactions whose order_no starts with PUR-.",
    )
    parser.add_argument(
        "--include-account-debt",
        action="store_true",
        help="Also delete account_entries rows whose entry_type is the debt collection type.",
    )
    parser.add_argument(
        "--no-backup",
        action="store_true",
        help="Do not create a backup before deleting. Not recommended.",
    )
    parser.add_argument(
        "--backup-dir",
        default="backups",
        help="Directory for SQLite backup files. Default: backups",
    )
    return parser.parse_args()


def validate_args(args: argparse.Namespace) -> int:
    if args.yes and args.dry_run:
        print("Use either --yes or --dry-run, not both.", file=sys.stderr)
        return 2
    if not args.yes and not args.dry_run:
        print("Refusing to delete without --yes. Use --dry-run to preview.", file=sys.stderr)
        return 2
    return 0


def preview(conn: sqlite3.Connection, pur_only: bool, include_account_debt: bool) -> None:
    print("Affected rows:")
    if pur_only:
        pur_count = scalar_count(
            conn,
            "SELECT COUNT(*) FROM debt_transactions WHERE order_no LIKE 'PUR-%' AND COALESCE(deleted_at, '') = ''",
        )
        print(f"  debt_transactions PUR-* active rows: {pur_count}")
        return

    for table in DEBT_TABLES:
        print(f"  {table}: {table_count(conn, table)}")

    if include_account_debt:
        account_count = scalar_count(
            conn,
            "SELECT COUNT(*) FROM account_entries WHERE entry_type = ?",
            (ACCOUNT_DEBT_ENTRY_TYPE,),
        )
        print(f"  account_entries ({ACCOUNT_DEBT_ENTRY_TYPE}): {account_count}")


def clear_pur_only(conn: sqlite3.Connection) -> None:
    ledger_ids = [
        int(row[0])
        for row in conn.execute(
            "SELECT DISTINCT ledger_id FROM debt_transactions WHERE order_no LIKE 'PUR-%'"
        ).fetchall()
    ]

    conn.execute("DELETE FROM debt_transactions WHERE order_no LIKE 'PUR-%'")

    for ledger_id in ledger_ids:
        rows = conn.execute(
            """
            SELECT id, type, amount
            FROM debt_transactions
            WHERE ledger_id = ? AND COALESCE(deleted_at, '') = ''
            ORDER BY date ASC, id ASC
            """,
            (ledger_id,),
        ).fetchall()
        balance = 0.0
        for tx_id, tx_type, amount in rows:
            balance += float(amount or 0) if tx_type == "DEBT" else -float(amount or 0)
            conn.execute("UPDATE debt_transactions SET balance = ? WHERE id = ?", (round(balance, 2), tx_id))


def clear_all_debt(conn: sqlite3.Connection, include_account_debt: bool) -> None:
    conn.execute("PRAGMA foreign_keys = OFF")
    conn.execute("DELETE FROM debt_transactions")
    conn.execute("DELETE FROM debt_ledgers")
    conn.execute("DELETE FROM debt_customers")
    for table in DEBT_TABLES:
        reset_sequence(conn, table)

    if include_account_debt:
        conn.execute("DELETE FROM account_entries WHERE entry_type = ?", (ACCOUNT_DEBT_ENTRY_TYPE,))

    conn.execute("PRAGMA foreign_keys = ON")


def main() -> int:
    args = parse_args()
    code = validate_args(args)
    if code:
        return code

    db_path = Path(args.db)
    if not db_path.exists():
        print(f"Database file not found: {db_path}", file=sys.stderr)
        return 2

    conn = sqlite3.connect(db_path)
    try:
        conn.execute("PRAGMA busy_timeout = 5000")
        print(f"Database: {db_path.resolve()}")
        preview(conn, args.pur_only, args.include_account_debt)

        if args.dry_run:
            print("Dry run only. No rows deleted.")
            return 0

        if not args.no_backup:
            backup_path = backup_database(db_path, Path(args.backup_dir))
            print(f"Backup created: {backup_path.resolve()}")

        with conn:
            if args.pur_only:
                clear_pur_only(conn)
            else:
                clear_all_debt(conn, args.include_account_debt)

        print("Debt cleanup complete.")
        return 0
    except sqlite3.OperationalError as exc:
        print(f"SQLite error: {exc}", file=sys.stderr)
        print("Close the app if the database is locked, then run the script again.", file=sys.stderr)
        return 1
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
