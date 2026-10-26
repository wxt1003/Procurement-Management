"""
把 lk361 备份库（lk361_archive.db）导出成新系统用的只读历史库，供「老系统单据」查询页使用。

    python lk361/lk361_history_export.py                     # 输出到 procurement.db 旁边的 procurement.lk361.db
    python lk361/lk361_history_export.py --out 路径.db       # 指定输出位置（其他门店库：<门店库名>.lk361.db）

· 只读备份库，不改它；输出文件先写到 .tmp 再整体替换，导出中途失败不会留下半个库。
· 只留查询要用的：单据头、明细、商品。原始压缩数据、预备商品表都不带。
· 商品带 lk_goods 的档案和统计（分类、包装、库位、品牌、结存、色号、最近进价 / 售价…），
  「老系统单据 → 商品」页签用；单据里没出现过的商品也带上（2026-10-24）。meta 里 goods_catalog = 1 表示带了。
  也不带导入时的商品对照（lk_goods_map）：新系统库重建后 id 对不上，新老商品按编号文字对。
· 电话只留数字（多个号码之间用空格隔开），地址去掉空白，后端按这两列匹配开单页的收货电话 / 地址。
· 新系统后端按「门店库文件名 + .lk361.db」找这个文件，没有就当这个门店没有老系统数据。
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SCHEMA = """
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE bill (
  id INTEGER PRIMARY KEY,          -- lk361 billid
  type INTEGER NOT NULL,           -- 501 进货 502 进货退货 601 出库 602 退货 603 换货 705 报损 706 报溢 707 成本调价 802 付款
  code TEXT NOT NULL,
  date TEXT NOT NULL,              -- YYYY-MM-DD
  post_time TEXT NOT NULL DEFAULT '',
  red INTEGER NOT NULL DEFAULT 0,  -- 0 正常 1 已被红冲的原单 2 红冲单（负数）
  partner TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  phone_digits TEXT NOT NULL DEFAULT '',
  addr TEXT NOT NULL DEFAULT '',
  addr_norm TEXT NOT NULL DEFAULT '',
  remark TEXT NOT NULL DEFAULT '',
  employee TEXT NOT NULL DEFAULT '',
  creator TEXT NOT NULL DEFAULT '',
  store TEXT NOT NULL DEFAULT '',
  settled TEXT NOT NULL DEFAULT '',
  qty REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  goods_summary TEXT NOT NULL DEFAULT '',
  line_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE line (
  bill_id INTEGER NOT NULL,
  body INTEGER NOT NULL,           -- 0 主明细（换货单为换出）1 换货单的换入
  line_no INTEGER NOT NULL,
  gid INTEGER,
  name TEXT NOT NULL DEFAULT '',   -- lk361 的「编号」
  gcode TEXT NOT NULL DEFAULT '',  -- lk361 的「货号」
  spec TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '',
  pattern TEXT NOT NULL DEFAULT '',-- 色号
  unit TEXT NOT NULL DEFAULT '',
  qty REAL NOT NULL DEFAULT 0,
  price REAL,
  discount REAL,
  money REAL,
  cost REAL,
  cost_money REAL,
  remark TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (bill_id, body, line_no)
);
CREATE TABLE goods (
  gid INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',   -- 编号（单据上最新的写法，没有单据的取档案）
  gcode TEXT NOT NULL DEFAULT '',  -- 货号
  spec TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '',  -- 单据上的品牌字段（进货商、品牌混写）
  unit TEXT NOT NULL DEFAULT '',
  -- 以下来自 lk_goods（档案 + 备份时算好的统计）
  brief TEXT NOT NULL DEFAULT '',  -- 简名
  category TEXT NOT NULL DEFAULT '',
  pack_unit TEXT NOT NULL DEFAULT '',
  pack_qty REAL,                   -- 1 pack_unit = pack_qty unit
  location TEXT NOT NULL DEFAULT '',
  maker TEXT NOT NULL DEFAULT '',  -- origin 里的中文品牌
  memo TEXT NOT NULL DEFAULT '',
  stopped INTEGER NOT NULL DEFAULT 0,
  stock_qty REAL,                  -- lk361 结存（档案拉取时）
  created_at TEXT NOT NULL DEFAULT '',
  colors TEXT NOT NULL DEFAULT '', -- 单据里出现过的色号，逗号隔开
  first_in_date TEXT NOT NULL DEFAULT '',
  last_in_date TEXT NOT NULL DEFAULT '',
  last_in_price REAL,
  last_sale_date TEXT NOT NULL DEFAULT '',
  last_sale_price REAL,
  sale_qty REAL,                   -- 净销量（出库 − 退货）
  bill_count INTEGER NOT NULL DEFAULT 0,
  last_bill_date TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_bill_date ON bill(date DESC, post_time DESC);
CREATE INDEX idx_bill_type ON bill(type, date DESC);
CREATE INDEX idx_bill_partner ON bill(partner);
CREATE INDEX idx_bill_code ON bill(code);            -- 地址账本对账单按欠款流水的单号查明细
CREATE INDEX idx_line_gid ON line(gid);
CREATE INDEX idx_goods_name ON goods(name COLLATE NOCASE);
"""


def digits(text: str | None) -> str:
    """电话只留数字；几个号码之间留一个空格，免得拼在一起误匹配"""
    return ' '.join(re.findall(r'\d+', text or ''))


def norm_addr(text: str | None) -> str:
    return re.sub(r'\s+', '', text or '')


def export(archive: Path, out: Path) -> dict:
    src = sqlite3.connect(f'{archive.as_uri()}?mode=ro', uri=True)
    tmp = out.with_name(out.name + '.tmp')
    if tmp.exists():
        tmp.unlink()
    dst = sqlite3.connect(tmp)
    dst.executescript(SCHEMA)

    bills = src.execute("""
      SELECT billid, billtype, billcode, billdate, postdate, ifred, partner_name, contactor, phone, addr,
             remark, employee, creator, COALESCE(store_out, store_in, ''), settled_text,
             qty_in, qty_out, total_money
      FROM lk_bill WHERE detail_at IS NOT NULL
    """).fetchall()
    lines_by_bill: dict[int, list] = {}
    for row in src.execute("""
      SELECT billid, body, line_no, gid, goods_name, gcode, spec, brand, pattern, unit, qty, price, discount,
             total_money, cost_price, cost_money, remark
      FROM lk_bill_line ORDER BY billid, body, line_no
    """):
        lines_by_bill.setdefault(row[0], []).append(row)

    goods: dict[int, tuple] = {}
    for b in bills:
        (bid, btype, code, date, post, red, partner, contact, phone, addr,
         remark, employee, creator, store, settled, qty_in, qty_out, total) = b
        lines = lines_by_bill.get(bid, [])
        main = [l for l in lines if l[1] == 'body0']
        names = [l[4] or '' for l in main]
        summary = '、'.join(names[:2]) + (f' 等 {len(names)} 项' if len(names) > 2 else '')
        qty = (qty_out or 0) if btype in (601, 502) else (qty_in or 0)
        if not qty:
            qty = (qty_in or 0) or (qty_out or 0)
        dst.execute('INSERT INTO bill VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (
            bid, btype, code or '', (date or '')[:10], post or '', red or 0, partner or '', contact or '',
            phone or '', digits(phone), addr or '', norm_addr(addr), remark or '', employee or '', creator or '',
            store or '', settled or '', qty, total or 0, summary, len(main),
        ))
        for l in lines:
            (_, body, line_no, gid, name, gcode, spec, brand, pattern, unit, lqty, price, discount,
             money, cost, cost_money, lremark) = l
            dst.execute('INSERT INTO line VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (
                bid, 1 if body == 'body1' else 0, line_no, gid, name or '', gcode or '', spec or '', brand or '',
                pattern or '', unit or '', lqty or 0, price, discount, money, cost, cost_money, lremark or '',
            ))
            # 商品信息取最新一张单上的写法
            if gid is not None and (gid not in goods or goods[gid][0] < (date or '')):
                goods[gid] = ((date or ''), name or '', gcode or '', spec or '', brand or '', unit or '')

    # 档案：单据里没出现过的商品也要（查结存、查档案）；编号 / 规格 / 品牌 / 单位以单据上最新的写法为准
    catalog = 0
    for g in src.execute("""
      SELECT gid, code, lk_code, COALESCE(spec_norm, spec), brand, base_unit, briefname, category, pack_unit, pack_qty,
             location, maker, memo, is_stopped, stock_qty, created_at, colors, first_in_date, last_in_date, last_in_price,
             last_sale_date, last_sale_price, sale_qty, bill_count, last_bill_date
      FROM lk_goods
    """):
        (gid, code, lk_code, spec, brand, unit, brief, category, pack_unit, pack_qty, location, maker, memo, stopped,
         stock_qty, created_at, colors, first_in, last_in, last_in_price, last_sale, last_sale_price, sale_qty,
         bill_count, last_bill) = g
        name, gcode, lspec, lbrand, lunit = goods.pop(gid, ('', code, lk_code, spec, brand, unit))[1:]
        dst.execute('INSERT INTO goods VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (
            gid, name or code or '', gcode or lk_code or '', lspec or spec or '', lbrand or brand or '', lunit or unit or '',
            brief if brief and brief != code else '', category or '', pack_unit or '', pack_qty, location or '', maker or '',
            memo or '', 1 if stopped else 0, stock_qty, (created_at or '')[:10], colors or '', first_in or '', last_in or '',
            last_in_price, last_sale or '', last_sale_price, sale_qty, bill_count or 0, last_bill or '',
        ))
        catalog += 1
    # 单据里有、档案里已经没有的（老系统删了档案）：只有单据上的几项
    dst.executemany('INSERT INTO goods (gid, name, gcode, spec, brand, unit) VALUES (?,?,?,?,?,?)',
                    [(gid, *v[1:]) for gid, v in goods.items()])

    first, last = dst.execute('SELECT MIN(date), MAX(date) FROM bill').fetchone()
    stats = {
        'source': 'lk361（来肯云商）',
        'exported_at': dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
        'bill_count': str(len(bills)),
        'line_count': str(sum(len(v) for v in lines_by_bill.values())),
        'first_date': first or '',
        'last_date': last or '',
        'goods_catalog': '1',
        'goods_count': str(catalog + len(goods)),
    }
    dst.executemany('INSERT INTO meta VALUES (?,?)', stats.items())
    dst.commit()
    dst.execute('VACUUM')
    dst.close()
    src.close()
    try:
        os.replace(tmp, out)
    except PermissionError:
        # 进销存开着时它占着老单据库，Windows 上换不掉：删掉临时文件，提示先关程序
        tmp.unlink(missing_ok=True)
        raise SystemExit(f'替换 {out} 失败：文件被占用。先关掉进销存程序（AIO DataCenter）再运行一次')
    return stats


def main() -> None:
    parser = argparse.ArgumentParser(description='导出 lk361 老系统单据只读库')
    parser.add_argument('--archive', default=str(ROOT / 'lk361' / 'lk361_archive.db'))
    parser.add_argument('--out', default=str(ROOT / 'procurement.lk361.db'))
    args = parser.parse_args()
    # PowerShell 不展开 %APPDATA%：原样传进来时这里展开
    out = Path(os.path.expandvars(args.out)).resolve()
    stats = export(Path(args.archive).resolve(), out)
    size = out.stat().st_size / 1024 / 1024
    print(f"已导出 {stats['bill_count']} 张单据 / {stats['line_count']} 行明细"
          f"（{stats['first_date']} ～ {stats['last_date']}）→ {out}（{size:.1f} MB）")


if __name__ == '__main__':
    main()
