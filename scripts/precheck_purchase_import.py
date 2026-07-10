#!/usr/bin/env python3
"""
Precheck purchase import Excel rows against the current procurement database.

This script does not write purchase records. It reads an Excel file, matches each
row to existing goods and suppliers, then writes a precheck result workbook.

Usage:
  python scripts/precheck_purchase_import.py input.xlsx
  python scripts/precheck_purchase_import.py input.xlsx --db procurement.db --output precheck.xlsx

Required Python package:
  pip install openpyxl
"""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

try:
    from openpyxl import Workbook, load_workbook
    from openpyxl.styles import Font, PatternFill
except ImportError:
    print("Missing dependency: openpyxl. Install with: pip install openpyxl", file=sys.stderr)
    raise


HEADER_ALIASES = {
    "date": {"日期", "进货日期", "date"},
    "code": {"商品编号", "编号", "货号", "code", "商品编码"},
    "spec": {"规格", "型号", "spec"},
    "unit": {"单位", "unit"},
    "qty": {"数量", "qty", "入库数量"},
    "price": {"单价", "价格", "price"},
    "supplier_name": {"供货商", "供应商", "供货商名称", "供应商名称", "supplier", "supplierName"},
    "address": {"地址", "送货地址", "address"},
    "remark": {"备注", "remark"},
}

OUTPUT_HEADERS = [
    "预检状态",
    "问题",
    "匹配goods_id",
    "匹配supplier_id",
    "数据库商品编号",
    "数据库规格",
    "数据库单位",
    "数据库供货商",
    "日期",
    "商品编号",
    "规格",
    "单位",
    "数量",
    "单价",
    "供货商",
    "地址",
    "备注",
]


@dataclass
class GoodsRow:
    id: int
    code: str
    spec: str
    unit: str
    supplier_id: int
    supplier_name: str
    price: float


def clean(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def number_or_none(value: Any) -> float | None:
    if value is None or clean(value) == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def normalize_header(value: Any) -> str:
    return clean(value).replace(" ", "").replace("_", "").lower()


def find_header_map(header_row: list[Any]) -> dict[str, int]:
    normalized = [normalize_header(value) for value in header_row]
    result: dict[str, int] = {}
    for field, aliases in HEADER_ALIASES.items():
        alias_keys = {normalize_header(alias) for alias in aliases}
        for idx, header in enumerate(normalized):
            if header in alias_keys:
                result[field] = idx
                break
    return result


def get_cell(row: tuple[Any, ...], header_map: dict[str, int], field: str) -> Any:
    idx = header_map.get(field)
    if idx is None or idx >= len(row):
        return None
    return row[idx]


def load_goods(conn: sqlite3.Connection) -> list[GoodsRow]:
    rows = conn.execute(
        """
        SELECT
          g.id,
          g.code,
          g.spec,
          g.unit,
          g.supplier_id,
          COALESCE(s.name, '') AS supplier_name,
          g.price
        FROM goods g
        LEFT JOIN suppliers s ON s.id = g.supplier_id
        """
    ).fetchall()
    return [
        GoodsRow(
            id=int(row["id"]),
            code=clean(row["code"]),
            spec=clean(row["spec"]),
            unit=clean(row["unit"]),
            supplier_id=int(row["supplier_id"] or 0),
            supplier_name=clean(row["supplier_name"]),
            price=float(row["price"] or 0),
        )
        for row in rows
    ]


def load_suppliers(conn: sqlite3.Connection) -> dict[str, int]:
    rows = conn.execute("SELECT id, name FROM suppliers").fetchall()
    return {clean(row["name"]): int(row["id"]) for row in rows if clean(row["name"])}


def match_goods(goods: list[GoodsRow], code: str, spec: str, supplier_name: str) -> list[GoodsRow]:
    matched = [item for item in goods if item.code == code]
    if spec:
        matched = [item for item in matched if item.spec == spec]
    if supplier_name:
        matched = [item for item in matched if item.supplier_name == supplier_name]
    return matched


def precheck_row(
    row: tuple[Any, ...],
    header_map: dict[str, int],
    goods: list[GoodsRow],
    suppliers: dict[str, int],
) -> list[Any]:
    date = get_cell(row, header_map, "date")
    code = clean(get_cell(row, header_map, "code"))
    spec = clean(get_cell(row, header_map, "spec"))
    unit = clean(get_cell(row, header_map, "unit"))
    qty_raw = get_cell(row, header_map, "qty")
    price_raw = get_cell(row, header_map, "price")
    supplier_name = clean(get_cell(row, header_map, "supplier_name"))
    address = clean(get_cell(row, header_map, "address"))
    remark = clean(get_cell(row, header_map, "remark"))

    qty = number_or_none(qty_raw)
    price = number_or_none(price_raw)
    issues: list[str] = []

    if not clean(date):
        issues.append("缺少日期")
    if not code:
        issues.append("缺少商品编号")
    if qty is None:
        issues.append("数量不是有效数字")
    if price is None:
        issues.append("单价不是有效数字")

    matched_goods: list[GoodsRow] = []
    matched: GoodsRow | None = None
    supplier_id = 0

    if code:
        matched_goods = match_goods(goods, code, spec, supplier_name)
        if not matched_goods:
            broad = [item for item in goods if item.code == code]
            if not broad:
                issues.append("商品不存在")
            else:
                if spec and not any(item.spec == spec for item in broad):
                    issues.append("规格不匹配")
                if supplier_name and not any(item.supplier_name == supplier_name for item in broad):
                    issues.append("供货商与商品档案不匹配")
                if not spec and len({item.spec for item in broad}) > 1:
                    issues.append("商品编号不唯一，需提供规格")
                elif not supplier_name and len({item.supplier_name for item in broad}) > 1:
                    issues.append("商品编号不唯一，需提供供货商")
                else:
                    issues.append("商品无法唯一匹配")
        elif len(matched_goods) > 1:
            issues.append("商品匹配多条")
        else:
            matched = matched_goods[0]
            supplier_id = matched.supplier_id

    if supplier_name:
        known_supplier_id = suppliers.get(supplier_name, 0)
        if not known_supplier_id:
            issues.append("供货商不存在")
        elif matched and matched.supplier_id and matched.supplier_id != known_supplier_id:
            issues.append("供货商与商品绑定供货商不一致")
    elif matched and not matched.supplier_id:
        issues.append("商品未绑定供货商，Excel也未提供供货商")

    status = "OK" if not issues else "FAIL"
    matched_code = matched.code if matched else ""
    matched_spec = matched.spec if matched else ""
    matched_unit = matched.unit if matched else ""
    matched_supplier = matched.supplier_name if matched else ""

    return [
        status,
        "；".join(issues),
        matched.id if matched else "",
        supplier_id if supplier_id else "",
        matched_code,
        matched_spec,
        matched_unit,
        matched_supplier,
        date,
        code,
        spec,
        unit,
        qty_raw,
        price_raw,
        supplier_name,
        address,
        remark,
    ]


def write_result(output_path: Path, rows: list[list[Any]]) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "预检结果"
    ws.append(OUTPUT_HEADERS)

    ok_fill = PatternFill("solid", fgColor="E8F5E9")
    fail_fill = PatternFill("solid", fgColor="FFEBEE")
    header_fill = PatternFill("solid", fgColor="EAF0F7")
    for cell in ws[1]:
        cell.font = Font(bold=True)
        cell.fill = header_fill

    for result_row in rows:
        ws.append(result_row)
        fill = ok_fill if result_row[0] == "OK" else fail_fill
        for cell in ws[ws.max_row]:
            cell.fill = fill

    for column in ws.columns:
        max_len = max(len(clean(cell.value)) for cell in column)
        ws.column_dimensions[column[0].column_letter].width = min(max(max_len + 2, 10), 42)

    ws.freeze_panes = "A2"
    wb.save(output_path)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Precheck purchase import Excel rows.")
    parser.add_argument("excel", help="Path to the Excel file to precheck.")
    parser.add_argument("--db", default="procurement.db", help="Path to SQLite database. Default: procurement.db")
    parser.add_argument("--sheet", default=None, help="Worksheet name. Default: active sheet")
    parser.add_argument("--output", default=None, help="Output xlsx path. Default: <input>_precheck.xlsx")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    excel_path = Path(args.excel)
    db_path = Path(args.db)
    if not excel_path.exists():
        print(f"Excel file not found: {excel_path}", file=sys.stderr)
        return 2
    if not db_path.exists():
        print(f"Database file not found: {db_path}", file=sys.stderr)
        return 2

    output_path = Path(args.output) if args.output else excel_path.with_name(f"{excel_path.stem}_precheck.xlsx")

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
      goods = load_goods(conn)
      suppliers = load_suppliers(conn)
    finally:
      conn.close()

    wb = load_workbook(excel_path, data_only=True)
    ws = wb[args.sheet] if args.sheet else wb.active
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        print("Excel sheet is empty.", file=sys.stderr)
        return 2

    header_map = find_header_map(list(rows[0]))
    missing_headers = [field for field in ("date", "code", "qty", "price") if field not in header_map]
    if missing_headers:
        print(f"Missing required columns: {', '.join(missing_headers)}", file=sys.stderr)
        print("Supported headers include: 日期, 商品编号, 规格, 数量, 单价, 供货商, 地址, 备注", file=sys.stderr)
        return 2

    result_rows = [
        precheck_row(row, header_map, goods, suppliers)
        for row in rows[1:]
        if any(clean(value) for value in row)
    ]
    write_result(output_path, result_rows)

    ok_count = sum(1 for row in result_rows if row[0] == "OK")
    fail_count = len(result_rows) - ok_count
    print(f"Precheck complete: {ok_count} OK, {fail_count} FAIL")
    print(f"Output: {output_path}")
    return 1 if fail_count else 0


if __name__ == "__main__":
    raise SystemExit(main())
