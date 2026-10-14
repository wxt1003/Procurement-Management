"""
预备商品整理：lk361 有结存的商品，人工补齐新系统商品表需要的字段、合并同款，准备导入新系统。

整理结果存在 lk361_archive.db 的 lk_prep 表，**重建 lk_goods 不会动它**（晚上补拉数据后照常可用）。
方案见 lk361/新旧库存数据处理办法（待定）.txt，用户 2026-10-11 确认的规则：
· 只导结存 > 0 的（负库存单独列出，不导）；
· 新系统必填：编号 / 供货商 / 规格 / 单位 / 参考进价，另有包装换算、品牌、库位；
· 色号要么真实、要么 DF（人工确认，不自动猜）；
· 同一款砖在 lk361 常被建成多个货号（一个货号一个色号），合并成新系统同一个商品的多个批次，
  同色号的结存相加；
· 供货商只给候选（lk361 品牌字段进货商、品牌混写），点了才采用；品牌是人工确认过的，导入时直接挂到供货商名下。

字段分两层：
· 组级（同一合并组共用，改一个整组跟着改）：编号、供货商、规格、单位、包装、品牌、并入的新系统商品；
· 批次级（每个 lk361 货号各自的）：色号、库位、进价（导入时就是这个批次的期初成本）。
"""
import json
import re
from datetime import datetime
from pathlib import Path

PREP_SCHEMA = """
CREATE TABLE IF NOT EXISTS lk_prep (
  gid             INTEGER PRIMARY KEY,   -- lk_goods.gid（一个 lk361 货号 = 新系统一个批次）
  group_key       INTEGER NOT NULL,      -- 合并组：组长的 gid；没合并时等于自己
  -- 组级
  code            TEXT,      -- 新系统外显编号
  supplier_name   TEXT,      -- 新系统供货商名称；不存在的导入预检时问
  spec            TEXT,      -- 规格 800*800
  unit            TEXT,      -- 计量单位 片
  pack_unit       TEXT,      -- 包装：1 [件] = pack_qty 片
  pack_qty        REAL,
  brand           TEXT,      -- 人工确认过的品牌，导入时挂到供货商名下
  target_goods_id INTEGER,   -- 并入新系统已有商品；NULL = 新建
  -- 批次级
  color           TEXT,      -- 真实色号或 DF
  location        TEXT,
  price           REAL,      -- 参考进价 = 这个批次的期初成本（元）
  -- 状态
  status          TEXT NOT NULL DEFAULT 'todo',   -- todo / skip
  note            TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_lk_prep_group ON lk_prep(group_key);
"""

GROUP_FIELDS = ("code", "supplier_name", "spec", "unit", "pack_unit", "pack_qty", "brand", "target_goods_id")
BATCH_FIELDS = ("color", "location", "price", "status", "note")
NUMBER_FIELDS = {"pack_qty", "price", "target_goods_id"}

PROBLEMS = {
    "code": "缺编号",
    "supplier": "缺供货商",
    "spec": "缺规格",
    "unit": "缺单位",
    "price": "缺进价",
    "color": "缺色号",
    "stock_gone": "结存已不大于 0",
}


def now():
    return datetime.now().isoformat(timespec="seconds")


def ensure(db):
    db.executescript(PREP_SCHEMA)


def init_prep(db):
    """把 lk361 结存 > 0、还没进预备表的商品加进来并预填；已有的不动（人工改过的保留）"""
    ensure(db)
    rows = db.execute("""
        SELECT g.gid, g.code, g.spec_norm, g.base_unit, g.pack_unit, g.pack_qty, g.maker, g.location,
               g.colors, g.color_count, g.last_in_price
        FROM lk_goods g LEFT JOIN lk_prep p ON p.gid = g.gid
        WHERE g.stock_qty > 0 AND p.gid IS NULL
    """).fetchall()
    stamp = now()
    values = []
    for gid, code, spec, unit, pack_unit, pack_qty, maker, location, colors, color_count, last_in_price in rows:
        values.append((
            gid, gid, code, spec, unit, pack_unit, pack_qty, maker,
            # 库位写了几个时先取第一个，人工再改
            (location or "").split(",")[0] or None,
            # 单据里只出现过一个色号才预填；没有或多个都留空让人定
            colors if color_count == 1 else None,
            last_in_price if last_in_price and last_in_price > 0 else None,
            stamp, stamp,
        ))
    db.executemany("""
        INSERT INTO lk_prep(gid, group_key, code, spec, unit, pack_unit, pack_qty, brand, location, color, price,
                            created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, values)
    db.commit()
    return {"added": len(values)}


def _problems(row):
    found = []
    if not (row["code"] or "").strip():
        found.append("code")
    if not (row["supplier_name"] or "").strip() and not row["target_goods_id"]:
        found.append("supplier")
    if not (row["spec"] or "").strip() and not row["target_goods_id"]:
        found.append("spec")
    if not (row["unit"] or "").strip() and not row["target_goods_id"]:
        found.append("unit")
    if not row["price"] or row["price"] <= 0:
        found.append("price")
    if not (row["color"] or "").strip():
        found.append("color")
    if (row["stock_qty"] or 0) <= 0:
        found.append("stock_gone")
    return found


PREP_SELECT = """
    SELECT p.*, g.lk_code, g.fullname, g.category, g.stock_qty, g.base_unit AS lk_unit, g.spec_norm AS lk_spec,
           g.unit_rate_text, g.origin, g.origin_unparsed,g.brand AS lk_brand, g.maker AS lk_maker, g.location AS lk_location,
           g.colors AS lk_colors, g.last_in_price, g.last_in_date, g.last_sale_price, g.last_bill_date,
           g.suggest_supplier_name, g.suggest_source, g.suggest_by, g.new_same_spec,
           (SELECT COUNT(*) FROM lk_prep m WHERE m.group_key = p.group_key) AS group_size
    FROM lk_prep p JOIN lk_goods g ON g.gid = p.gid
"""


def list_prep(db, q, app_db=None):
    ensure(db)
    where, args = [], []
    if q.get("q"):
        kw = f"%{q['q'].strip()}%"
        where.append("""(p.code LIKE ? OR g.fullname LIKE ? OR g.lk_code LIKE ? OR p.supplier_name LIKE ? OR p.brand LIKE ?
                         OR p.spec LIKE ? OR p.color LIKE ? OR p.location LIKE ?)""")
        args += [kw] * 8
    if q.get("category"):
        where.append("COALESCE(g.category, '（未分类）') = ?")
        args.append(q["category"])
    if q.get("supplier"):
        where.append("p.supplier_name = ?")
        args.append(q["supplier"])
    if q.get("candidate"):
        where.append("g.suggest_supplier_name = ? AND COALESCE(p.supplier_name, '') = ''")
        args.append(q["candidate"])
    if q.get("idle_cutoff"):
        # 这段时间内没有任何出入库 / 销售单据（含从来没有单据的）
        where.append("COALESCE(g.last_bill_date, '') < ?")
        args.append(q["idle_cutoff"])
    if q.get("group") == "merged":
        where.append("(SELECT COUNT(*) FROM lk_prep m WHERE m.group_key = p.group_key) > 1")
    elif q.get("group"):
        where.append("p.group_key = ?")
        args.append(int(q["group"]))
    if q.get("group_of"):
        # 改完后只刷新这几行：连同它们所在组的成员（组级字段会一起变）
        ids = [int(x) for x in str(q["group_of"]).split(",") if x.strip()] or [0]
        where.append(f"p.group_key IN (SELECT group_key FROM lk_prep WHERE gid IN ({','.join('?' * len(ids))}))")
        args += ids
    sql = PREP_SELECT + (f" WHERE {' AND '.join(where)}" if where else "")
    by_code = "COALESCE(p.code, g.code) COLLATE NOCASE, p.group_key, p.gid"
    stock_order = {"stock_desc": "g.stock_qty DESC, ", "stock_asc": "g.stock_qty ASC, "}.get(q.get("sort"), "")
    sql += f" ORDER BY {stock_order}{by_code}"
    data = [dict(r) for r in db.execute(sql, args).fetchall()]
    for row in data:
        row["problems"] = [] if row["status"] == "skip" else _problems(row)

    # 状态 / 问题筛选在 Python 里做（问题是算出来的）
    status = q.get("status")
    if status == "todo":
        data = [r for r in data if r["status"] != "skip" and r["problems"]]
    elif status == "done":
        data = [r for r in data if r["status"] != "skip" and not r["problems"]]
    elif status == "skip":
        data = [r for r in data if r["status"] == "skip"]
    if q.get("problem"):
        data = [r for r in data if q["problem"] in r["problems"]]

    targets = target_candidates(app_db, data) if app_db else {}
    spec_units = spec_unit_map(app_db) if app_db else {}
    for row in data:
        row["targets"] = targets.get(row["gid"], [])
        row["spec_unit"] = spec_units.get(_norm_spec(row["spec"]), "")
    total = len(data)
    page = max(1, int(q.get("page", 1)))
    size = min(500, max(10, int(q.get("size", 100))))
    return {"total": total, "page": page, "size": size, "rows": data[(page - 1) * size: page * size], "summary": summary(db)}


def summary(db):
    rows = [dict(r) for r in db.execute(PREP_SELECT).fetchall()]
    done = todo = skip = 0
    problems = {key: 0 for key in PROBLEMS}
    for row in rows:
        if row["status"] == "skip":
            skip += 1
            continue
        found = _problems(row)
        if found:
            todo += 1
        else:
            done += 1
        for key in found:
            problems[key] += 1
    negative = db.execute("SELECT COUNT(*) FROM lk_goods WHERE stock_qty < 0").fetchone()[0]
    groups = db.execute("SELECT COUNT(*) FROM (SELECT group_key FROM lk_prep GROUP BY group_key HAVING COUNT(*) > 1)").fetchone()[0]
    not_added = db.execute(
        "SELECT COUNT(*) FROM lk_goods g LEFT JOIN lk_prep p ON p.gid = g.gid WHERE g.stock_qty > 0 AND p.gid IS NULL").fetchone()[0]
    return {
        "total": len(rows), "done": done, "todo": todo, "skip": skip, "negative": negative, "mergedGroups": groups,
        "notAdded": not_added,
        "problems": [{"key": k, "label": v, "count": problems[k]} for k, v in PROBLEMS.items()],
        "candidates": [dict(r) for r in db.execute("""
            SELECT g.suggest_supplier_name AS name, COUNT(*) AS count FROM lk_prep p JOIN lk_goods g ON g.gid = p.gid
            WHERE g.suggest_supplier_name IS NOT NULL AND COALESCE(p.supplier_name, '') = '' AND p.status <> 'skip'
            GROUP BY g.suggest_supplier_name ORDER BY count DESC""").fetchall()],
    }


def _clean(field, value):
    if value is None:
        return None
    if field in NUMBER_FIELDS:
        text = str(value).strip()
        if text == "":
            return None
        number = float(text)
        return int(number) if field == "target_goods_id" else number
    text = str(value).strip()
    if field == "color" and text.lower() == "df":
        return "DF"
    if field == "spec":
        text = re.sub(r"[×xX＊]", "*", re.sub(r"\s+", "", text))
    return text or None


def update_prep(db, gids, fields):
    """批量改。组级字段会改到这些商品所在组的全部成员"""
    ensure(db)
    gids = [int(g) for g in gids]
    if not gids:
        return {"updated": 0}
    stamp = now()
    group_sets = {f: _clean(f, v) for f, v in fields.items() if f in GROUP_FIELDS}
    batch_sets = {f: _clean(f, v) for f, v in fields.items() if f in BATCH_FIELDS}
    marks = ",".join("?" * len(gids))
    if group_sets:
        cols = ", ".join(f"{f} = ?" for f in group_sets)
        db.execute(
            f"UPDATE lk_prep SET {cols}, updated_at = ? WHERE group_key IN (SELECT group_key FROM lk_prep WHERE gid IN ({marks}))",
            [*group_sets.values(), stamp, *gids],
        )
    if batch_sets:
        if "status" in batch_sets and batch_sets["status"] not in ("todo", "skip"):
            raise ValueError("状态只能是 todo / skip")
        cols = ", ".join(f"{f} = ?" for f in batch_sets)
        db.execute(f"UPDATE lk_prep SET {cols}, updated_at = ? WHERE gid IN ({marks})", [*batch_sets.values(), stamp, *gids])
    db.commit()
    return {"updated": len(gids)}


def merge_prep(db, gids, code=None):
    """合并成一组：第一个是组长，组级字段统一成组长的（编号可另给），各自的色号 / 库位 / 进价不动"""
    ensure(db)
    gids = [int(g) for g in gids]
    if len(gids) < 2:
        raise ValueError("至少选两个才能合并")
    # 已经在别的组里的，整组一起并进来
    marks = ",".join("?" * len(gids))
    members = [r[0] for r in db.execute(
        f"SELECT gid FROM lk_prep WHERE group_key IN (SELECT group_key FROM lk_prep WHERE gid IN ({marks}))", gids)]
    leader = db.execute(f"SELECT {', '.join(GROUP_FIELDS)} FROM lk_prep WHERE gid = ?", (gids[0],)).fetchone()
    if leader is None:
        raise ValueError("组长不在预备商品里")
    values = dict(zip(GROUP_FIELDS, leader))
    if code and code.strip():
        values["code"] = code.strip()
    stamp = now()
    marks = ",".join("?" * len(members))
    db.execute(
        f"UPDATE lk_prep SET group_key = ?, {', '.join(f'{f} = ?' for f in GROUP_FIELDS)}, updated_at = ? WHERE gid IN ({marks})",
        [gids[0], *values.values(), stamp, *members],
    )
    db.commit()
    return {"group": gids[0], "members": len(members)}


def unmerge_prep(db, gids):
    """从组里拆出来，各自成组；组长被拆走时剩下的成员换第一个当组长"""
    ensure(db)
    stamp = now()
    for gid in [int(g) for g in gids]:
        row = db.execute("SELECT group_key FROM lk_prep WHERE gid = ?", (gid,)).fetchone()
        if not row or row[0] == gid and db.execute(
                "SELECT COUNT(*) FROM lk_prep WHERE group_key = ?", (gid,)).fetchone()[0] == 1:
            continue
        old = row[0]
        db.execute("UPDATE lk_prep SET group_key = gid, updated_at = ? WHERE gid = ?", (stamp, gid))
        if old == gid:
            rest = [r[0] for r in db.execute(
                "SELECT gid FROM lk_prep WHERE group_key = ? AND gid <> ? ORDER BY gid", (old, gid))]
            if rest:
                db.execute(f"UPDATE lk_prep SET group_key = ? WHERE gid IN ({','.join('?' * len(rest))})", [rest[0], *rest])
    db.commit()
    return {"ok": True}


def suggest_groups(db):
    """合并建议：编号去掉字母后的数字串相同 + 规格相同，且还没合并在一起的。只是建议，人工确认"""
    ensure(db)
    rows = [dict(r) for r in db.execute(PREP_SELECT + " WHERE p.status <> 'skip'").fetchall()]
    buckets = {}
    for row in rows:
        digits = re.sub(r"\D", "", row["code"] or row["fullname"] or "")
        if len(digits) < 3:  # 太短的数字串（如 8、12）撞在一起没意义
            continue
        buckets.setdefault((digits, (row["spec"] or "").strip()), []).append(row)
    result = []
    for (digits, spec), members in buckets.items():
        if len({m["group_key"] for m in members}) < 2:
            continue
        result.append({
            "digits": digits, "spec": spec,
            "members": [{
                "gid": m["gid"], "code": m["code"], "lk_code": m["lk_code"], "color": m["color"], "lk_colors": m["lk_colors"],
                "supplier_name": m["supplier_name"], "brand": m["brand"], "stock_qty": m["stock_qty"],
                "location": m["location"], "group_key": m["group_key"], "category": m["category"],
            } for m in members],
        })
    result.sort(key=lambda g: (-len(g["members"]), g["digits"]))
    return {"groups": result}


# ───────── 新系统字典（只读） ─────────

def open_app(app_path):
    import sqlite3
    if not app_path or not Path(app_path).exists():
        return None
    app = sqlite3.connect(Path(app_path).resolve().as_uri() + "?mode=ro", uri=True, check_same_thread=False)
    app.row_factory = sqlite3.Row
    return app


def dicts(app):
    if app is None:
        return {"suppliers": [], "units": [], "specs": [], "locations": [], "profiles": []}
    suppliers = []
    for r in app.execute("SELECT id, name, brands FROM suppliers ORDER BY name"):
        try:
            brands = json.loads(r["brands"] or "[]")
        except ValueError:
            brands = []
        suppliers.append({"id": r["id"], "name": r["name"], "brands": brands})
    return {
        "suppliers": suppliers,
        "units": [r[0] for r in app.execute("SELECT name FROM goods_units ORDER BY name")],
        "specs": [r[0] for r in app.execute("SELECT name FROM goods_specs ORDER BY name")],
        "locations": [r[0] for r in app.execute("SELECT name FROM storage_locations ORDER BY sort_order, name")],
        "profiles": [dict(r) for r in app.execute(
            "SELECT id, size_text, base_unit, sub_unit, sub_per_base FROM goods_spec_profiles ORDER BY size_text")],
    }


def _norm_spec(spec):
    return re.sub(r"[×xX＊]", "*", re.sub(r"\s+", "", spec or ""))


def spec_unit_map(app):
    """新系统里 规格 → 规格单位（如 mm）。先看规格档案（默认箱规优先），没有再取商品档案里该规格最常用的"""
    result = {}
    for r in app.execute("""
        SELECT spec, spec_unit FROM goods WHERE spec <> '' AND spec_unit <> ''
        GROUP BY spec, spec_unit ORDER BY COUNT(*)"""):
        result[_norm_spec(r["spec"])] = r["spec_unit"]
    for r in app.execute("SELECT size_text, spec_unit FROM goods_spec_profiles WHERE spec_unit <> '' ORDER BY is_default"):
        result[_norm_spec(r["size_text"])] = r["spec_unit"]
    return result


def target_candidates(app, rows):
    """新系统里同编号 + 同规格的已有商品，可选择「并入」而不是新建"""
    result = {}
    for row in rows:
        code = (row["code"] or "").strip()
        if not code:
            continue
        spec = (row["spec"] or "").strip()
        found = app.execute("""
            SELECT g.id, g.code, g.spec, g.unit, s.name AS supplier_name FROM goods g
            LEFT JOIN suppliers s ON s.id = g.supplier_id
            WHERE TRIM(g.code) = ? COLLATE NOCASE
              AND (? = '' OR REPLACE(REPLACE(REPLACE(g.spec, ' ', ''), '×', '*'), 'x', '*') = ?)
        """, (code, spec, spec)).fetchall()
        if found:
            result[row["gid"]] = [dict(r) for r in found]
    return result
