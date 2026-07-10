#!/usr/bin/env python3
"""
Clean a messy purchase Excel before precheck/import.

Rules:
1. Date column accepts dates like 2020.4.9. Blank dates inherit the previous
   valid date. Rows with nonblank invalid dates are removed.
2. Payment status: nonblank -> 已付款, blank -> 未付款.
3. Stock status: nonblank -> 已打单, blank -> 未入库.
4. Price: blank or nonnumeric rows are removed.
5. Quantity: blank or nonnumeric rows are removed.

The script does not overwrite the source file unless --in-place is provided.
"""

from __future__ import annotations

import argparse
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

try:
    from openpyxl import load_workbook
except ImportError:
    print("Missing dependency: openpyxl. Install with: pip install openpyxl", file=sys.stderr)
    raise


DATE_RE = re.compile(r"^\s*(\d{4})\.(\d{1,2})\.(\d{1,2})\s*$")


def clean(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def parse_col(value: str) -> int:
    raw = value.strip().upper()
    if not raw or not raw.isalpha():
        raise argparse.ArgumentTypeError(f"Invalid column: {value}")
    result = 0
    for char in raw:
        result = result * 26 + (ord(char) - ord("A") + 1)
    return result


def parse_purchase_date(value: Any) -> str | None:
    if isinstance(value, datetime):
        return f"{value.year}.{value.month}.{value.day}"
    text = clean(value)
    match = DATE_RE.match(text)
    if not match:
        return None
    year, month, day = map(int, match.groups())
    try:
        datetime(year, month, day)
    except ValueError:
        return None
    return f"{year}.{month}.{day}"


def parse_number(value: Any) -> float | None:
    if value is None or clean(value) == "":
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = clean(value).replace(",", "")
    try:
        return float(text)
    except ValueError:
        return None


def is_empty_row(ws, row_idx: int) -> bool:
    return all(clean(ws.cell(row_idx, col).value) == "" for col in range(1, ws.max_column + 1))


def clean_sheet(
    ws,
    *,
    start_row: int,
    date_col: int,
    pay_status_col: int,
    stock_status_col: int,
    price_col: int,
    qty_col: int,
) -> tuple[int, int]:
    deleted = 0
    kept = 0
    last_date: str | None = None
    rows_to_delete: list[int] = []

    for row_idx in range(start_row, ws.max_row + 1):
        if is_empty_row(ws, row_idx):
            rows_to_delete.append(row_idx)
            continue

        date_cell = ws.cell(row_idx, date_col)
        raw_date = clean(date_cell.value)
        if raw_date:
            parsed_date = parse_purchase_date(date_cell.value)
            if not parsed_date:
                rows_to_delete.append(row_idx)
                continue
            last_date = parsed_date
            date_cell.value = parsed_date
        else:
            if not last_date:
                rows_to_delete.append(row_idx)
                continue
            date_cell.value = last_date

        price = parse_number(ws.cell(row_idx, price_col).value)
        if price is None:
            rows_to_delete.append(row_idx)
            continue
        ws.cell(row_idx, price_col).value = price

        qty = parse_number(ws.cell(row_idx, qty_col).value)
        if qty is None:
            rows_to_delete.append(row_idx)
            continue
        ws.cell(row_idx, qty_col).value = qty

        pay_cell = ws.cell(row_idx, pay_status_col)
        pay_cell.value = "已付款" if clean(pay_cell.value) else "未付款"

        stock_cell = ws.cell(row_idx, stock_status_col)
        stock_cell.value = "已打单" if clean(stock_cell.value) else "未入库"

        kept += 1

    for row_idx in reversed(rows_to_delete):
        ws.delete_rows(row_idx)
        deleted += 1

    return kept, deleted


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Clean messy purchase Excel rows.")
    parser.add_argument("excel", help="Path to source Excel file.")
    parser.add_argument("--sheet", default=None, help="Worksheet name. Default: active sheet.")
    parser.add_argument("--output", default=None, help="Output xlsx path. Default: <input>_cleaned.xlsx")
    parser.add_argument("--in-place", action="store_true", help="Overwrite source file.")
    parser.add_argument("--start-row", type=int, default=1, help="First data row. Default: 1")
    parser.add_argument("--date-col", type=parse_col, default=parse_col("A"), help="Date column. Default: A")
    parser.add_argument("--pay-status-col", type=parse_col, required=True, help="Payment status column, e.g. H")
    parser.add_argument("--stock-status-col", type=parse_col, required=True, help="Stock status column, e.g. G")
    parser.add_argument("--price-col", type=parse_col, required=True, help="Price column, e.g. F")
    parser.add_argument("--qty-col", type=parse_col, required=True, help="Quantity column, e.g. E")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    source = Path(args.excel)
    if not source.exists():
        print(f"Excel file not found: {source}", file=sys.stderr)
        return 2
    if args.in_place and args.output:
        print("Use either --in-place or --output, not both.", file=sys.stderr)
        return 2

    output = source if args.in_place else Path(args.output or source.with_name(f"{source.stem}_cleaned.xlsx"))

    wb = load_workbook(source)
    ws = wb[args.sheet] if args.sheet else wb.active
    kept, deleted = clean_sheet(
        ws,
        start_row=args.start_row,
        date_col=args.date_col,
        pay_status_col=args.pay_status_col,
        stock_status_col=args.stock_status_col,
        price_col=args.price_col,
        qty_col=args.qty_col,
    )
    wb.save(output)
    print(f"Clean complete: kept {kept} row(s), deleted {deleted} row(s)")
    print(f"Output: {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
