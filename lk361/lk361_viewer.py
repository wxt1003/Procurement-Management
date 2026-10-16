"""
lk361 备份数据查看器：python lk361_viewer.py，自动打开 http://127.0.0.1:8361

打开 lk361_archive.db（备份脚本同时在跑也不影响），只写预备商品整理表 lk_prep；新系统 procurement.db 只读。四个页签：
· 概况：备份进度、各类单据数、商品待清理问题的数量（点一下跳到商品页筛出来）；
· 商品：lk_goods，看编号 / 规格 / 包装 / 库位 / 品牌拆分结果、单据里出现过的色号、最近进价售价、新系统有没有同编号；
· 单据：按单号 / 客户 / 联系人 / 电话 / 地址 / 商品编号搜，点开看明细；
· 预备商品：lk361 有结存的商品，补齐新系统必填字段、合并同款，准备导入（逻辑在 lk361_prep.py）。
页面只有一个文件 lk361_viewer.html，不依赖外网。
"""
import argparse
import json
import os
import sqlite3
import threading
import webbrowser
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import lk361_prep as prep

SCRIPT_DIR = Path(__file__).resolve().parent
PAGE = SCRIPT_DIR / "lk361_viewer.html"

ISSUES = {
    "dup_code": "编号+规格重复",
    "origin_unparsed": "库位/品牌无法识别",
    "location_conflict": "库位写法不一致",
    "no_spec": "没有规格",
    "unused": "没有单据",
    "brief_differs": "简名与全名不同",
}
BILL_TYPES = {
    501: "采购入库单", 502: "采购退货单", 601: "销售出库单", 602: "销售退货单", 603: "销售换货单",
    705: "报损单", 706: "报溢单", 707: "成本调价单", 802: "付款单",
}
GOODS_SORTS = {
    "recent": "COALESCE(last_sale_date, last_in_date, '') DESC, gid DESC",
    "bills": "COALESCE(bill_count, 0) DESC, gid DESC",
    "code": "code COLLATE NOCASE, spec_norm",
    "created": "created_at DESC",
    # lk 结存：没有结存记录的（NULL）都排最后；从低到高时负库存排最前
    "stock_desc": "stock_qty IS NULL, stock_qty DESC, gid DESC",
    "stock_asc": "stock_qty IS NULL, stock_qty ASC, gid DESC",
}


# 建议导入范围：lk361 现在有结存，或这段时间内有过任何业务
SCOPES = {"1y": ("近 1 年", 1), "2y": ("近 2 年", 2), "3y": ("近 3 年", 3)}


def scope_cutoff(key):
    years = SCOPES[key][1]
    today = date.today()
    try:
        return today.replace(year=today.year - years).isoformat()
    except ValueError:  # 2 月 29 日
        return today.replace(year=today.year - years, day=28).isoformat()


SCOPE_SQL = "(COALESCE(stock_qty, 0) <> 0 OR last_bill_date >= ?)"


def connect(db_path):
    db = sqlite3.connect(Path(db_path).resolve().as_uri(), uri=True, check_same_thread=False)
    db.row_factory = sqlite3.Row
    return db


def rows(cur):
    return [dict(r) for r in cur.fetchall()]


def page_args(q, default_size=50):
    page = max(1, int(q.get("page", 1)))
    size = min(500, max(10, int(q.get("size", default_size))))
    return page, size, (page - 1) * size


def overview(db, _q):
    one = lambda sql, *a: db.execute(sql, a).fetchone()[0]
    total = one("SELECT COUNT(*) FROM lk_bill")
    fetched = one("SELECT COUNT(*) FROM lk_bill WHERE detail_at IS NOT NULL")
    issues = {
        key: one("SELECT COUNT(*) FROM lk_goods WHERE ',' || issues || ',' LIKE ?", f"%,{key},%")
        for key in ISSUES
    }
    return {
        "bills": {"total": total, "fetched": fetched, "errors": one("SELECT COUNT(*) FROM lk_bill WHERE detail_error IS NOT NULL")},
        "listAt": (db.execute("SELECT value FROM lk_meta WHERE key = 'list_at'").fetchone() or [None])[0],
        "billTypes": rows(db.execute(
            """SELECT billtype, billname, COUNT(*) AS count, SUM(ifred = 0) AS normal,
                      MIN(billdate) AS first, MAX(billdate) AS last, SUM(detail_at IS NOT NULL) AS fetched
               FROM lk_bill GROUP BY billtype ORDER BY count DESC""")),
        "years": rows(db.execute("SELECT SUBSTR(billdate, 1, 4) AS year, COUNT(*) AS count FROM lk_bill GROUP BY year ORDER BY year")),
        "goods": {
            "total": one("SELECT COUNT(*) FROM lk_goods"),
            "used": one("SELECT COUNT(*) FROM lk_goods WHERE bill_count > 0"),
            "stopped": one("SELECT COUNT(*) FROM lk_goods WHERE is_stopped = 1"),
            "withLocation": one("SELECT COUNT(*) FROM lk_goods WHERE location IS NOT NULL"),
            "withMaker": one("SELECT COUNT(*) FROM lk_goods WHERE maker IS NOT NULL"),
            "withBrandCn": one("SELECT COUNT(*) FROM lk_goods WHERE brand_cn IS NOT NULL"),
            "makerDiffers": one("SELECT COUNT(*) FROM lk_goods WHERE maker IS NOT NULL AND brand_cn IS NOT NULL AND maker <> brand_cn"),
            "withPack": one("SELECT COUNT(*) FROM lk_goods WHERE pack_qty IS NOT NULL"),
            "withColors": one("SELECT COUNT(*) FROM lk_goods WHERE color_count > 0"),
            "newSameCode": one("SELECT COUNT(*) FROM lk_goods WHERE new_same_code > 0"),
            "newSameSpec": one("SELECT COUNT(*) FROM lk_goods WHERE new_same_spec > 0"),
        },
        "issues": [{"key": k, "label": v, "count": issues[k]} for k, v in ISSUES.items()],
        "categories": rows(db.execute(
            "SELECT COALESCE(category, '（未分类）') AS name, COUNT(*) AS count, SUM(bill_count > 0) AS used FROM lk_goods GROUP BY category ORDER BY count DESC")),
        "masters": rows(db.execute("SELECT kind, COUNT(*) AS count FROM lk_master GROUP BY kind")),
        "detailFrom": db.execute("SELECT MIN(billdate) FROM lk_bill WHERE detail_at IS NOT NULL").fetchone()[0],
        "detailGapTo": db.execute("SELECT MAX(billdate) FROM lk_bill WHERE detail_at IS NULL").fetchone()[0],
        "scopes": [
            {"key": key, "label": label, "cutoff": scope_cutoff(key), **dict(db.execute(
                f"""SELECT COUNT(*) AS total,
                          SUM(new_same_spec > 0) AS existing,
                          SUM(COALESCE(new_same_spec, 0) = 0 AND suggest_supplier_id IS NOT NULL) AS newWithSupplier,
                          SUM(COALESCE(new_same_spec, 0) = 0 AND suggest_supplier_id IS NULL) AS newNoSupplier,
                          SUM(COALESCE(stock_qty, 0) <> 0) AS withStock
                   FROM lk_goods WHERE {SCOPE_SQL}""", (scope_cutoff(key),)).fetchone())}
            for key, (label, _) in SCOPES.items()
        ],
        "suggest": {
            "single": one("SELECT COUNT(*) FROM lk_goods WHERE suggest_supplier_id IS NOT NULL"),
            "multi": one("SELECT COUNT(*) FROM lk_goods WHERE suggest_candidates IS NOT NULL"),
            "top": rows(db.execute(
                """SELECT suggest_supplier_name AS name, COUNT(*) AS count,
                          SUM(suggest_source = 'brand_field') AS byBrandField,
                          SUM(suggest_source = 'origin_brand') AS byOrigin,
                          SUM(suggest_source = 'abbr') AS byAbbr
                   FROM lk_goods WHERE suggest_supplier_id IS NOT NULL
                   GROUP BY suggest_supplier_name ORDER BY count DESC LIMIT 12""")),
        },
    }


def goods_list(db, q):
    page, size, offset = page_args(q)
    where, args = [], []
    if q.get("q"):
        kw = f"%{q['q'].strip()}%"
        where.append("(code LIKE ? OR lk_code LIKE ? OR briefname LIKE ? OR spec LIKE ? OR brand LIKE ? OR origin LIKE ? OR maker LIKE ? OR brand_cn LIKE ? OR location LIKE ? OR colors LIKE ?)")
        args += [kw] * 10
    if q.get("category"):
        if q["category"] == "（未分类）":
            where.append("category IS NULL")
        else:
            where.append("category = ?")
            args.append(q["category"])
    if q.get("issue"):
        where.append("',' || issues || ',' LIKE ?")
        args.append(f"%,{q['issue']},%")
    if q.get("used") == "1":
        where.append("bill_count > 0")
    elif q.get("used") == "0":
        where.append("COALESCE(bill_count, 0) = 0")
    stock_sql = {
        "nonzero": "COALESCE(stock_qty, 0) <> 0", "positive": "stock_qty > 0",
        "negative": "stock_qty < 0", "zero": "COALESCE(stock_qty, 0) = 0",
    }.get(q.get("stock"))
    if stock_sql:
        where.append(stock_sql)
    if q.get("match") == "spec":
        where.append("new_same_spec > 0")
    elif q.get("match") == "code":
        where.append("new_same_code > 0 AND COALESCE(new_same_spec, 0) = 0")
    elif q.get("match") == "none":
        where.append("COALESCE(new_same_code, 0) = 0")
    if q.get("brand") == "differs":
        where.append("maker IS NOT NULL AND brand_cn IS NOT NULL AND maker <> brand_cn")
    if q.get("stopped") == "1":
        where.append("is_stopped = 1")
    if q.get("scope") in SCOPES:
        where.append(SCOPE_SQL)
        args.append(scope_cutoff(q["scope"]))
    if q.get("supplier") == "single":
        where.append("suggest_supplier_id IS NOT NULL")
    elif q.get("supplier") == "multi":
        where.append("suggest_candidates IS NOT NULL")
    elif q.get("supplier") in ("brand_field", "origin_brand", "abbr"):
        where.append("suggest_supplier_id IS NOT NULL AND suggest_source = ?")
        args.append(q["supplier"])
    elif q.get("supplier") == "none":
        where.append("suggest_supplier_id IS NULL AND suggest_candidates IS NULL")
    elif q.get("supplier"):
        where.append("suggest_supplier_name = ?")
        args.append(q["supplier"])
    # 导入时要新建的：新系统没有同编号同规格
    if q.get("action") == "existing":
        where.append("new_same_spec > 0")
    elif q.get("action") == "create":
        where.append("COALESCE(new_same_spec, 0) = 0")
    sql_where = f"WHERE {' AND '.join(where)}" if where else ""
    order = GOODS_SORTS.get(q.get("sort"), GOODS_SORTS["recent"])
    total = db.execute(f"SELECT COUNT(*) FROM lk_goods {sql_where}", args).fetchone()[0]
    data = rows(db.execute(f"SELECT * FROM lk_goods {sql_where} ORDER BY {order} LIMIT ? OFFSET ?", args + [size, offset]))
    return {"total": total, "page": page, "size": size, "rows": data}


def goods_detail(db, gid):
    goods = db.execute("SELECT * FROM lk_goods WHERE gid = ?", (gid,)).fetchone()
    raw = db.execute("SELECT json FROM lk_master WHERE kind = 'goods' AND id = ?", (gid,)).fetchone()
    colors = rows(db.execute(
        """SELECT TRIM(l.pattern) AS color, COUNT(*) AS lines, MAX(b.billdate) AS last,
                  ROUND(SUM(CASE b.billtype WHEN 501 THEN l.qty WHEN 502 THEN -l.qty ELSE 0 END), 2) AS in_qty,
                  ROUND(SUM(CASE b.billtype WHEN 601 THEN l.qty WHEN 602 THEN -l.qty ELSE 0 END), 2) AS sale_qty
           FROM lk_bill_line l JOIN lk_bill b ON b.billid = l.billid
           WHERE l.gid = ? AND b.ifred = 0 GROUP BY TRIM(l.pattern) ORDER BY last DESC""", (gid,)))
    lines = rows(db.execute(
        """SELECT b.billid, b.billcode, b.billname, b.billdate, b.ifred, b.partner_name, b.contactor, b.addr,
                  l.pattern, l.origin, l.qty, l.unit, l.taxed_price, l.taxed_money, l.remark
           FROM lk_bill_line l JOIN lk_bill b ON b.billid = l.billid
           WHERE l.gid = ? ORDER BY b.billdate DESC, b.billid DESC LIMIT 200""", (gid,)))
    return {"goods": dict(goods) if goods else None, "raw": json.loads(raw[0]) if raw else None, "colors": colors, "lines": lines}


def bill_list(db, q):
    page, size, offset = page_args(q)
    where, args = [], []
    if q.get("q"):
        kw = f"%{q['q'].strip()}%"
        where.append("""(billcode LIKE ? OR partner_name LIKE ? OR contactor LIKE ? OR phone LIKE ? OR addr LIKE ?
                         OR remark LIKE ? OR summary LIKE ?
                         OR billid IN (SELECT billid FROM lk_bill_line WHERE goods_name LIKE ? OR gcode LIKE ? OR pattern LIKE ?))""")
        args += [kw] * 10
    if q.get("type"):
        where.append("billtype = ?")
        args.append(int(q["type"]))
    if q.get("from"):
        where.append("billdate >= ?")
        args.append(q["from"])
    if q.get("to"):
        where.append("billdate <= ?")
        args.append(q["to"])
    if q.get("red") == "0":
        where.append("ifred = 0")
    elif q.get("red") == "1":
        where.append("ifred <> 0")
    if q.get("detail") == "0":
        where.append("detail_at IS NULL")
    sql_where = f"WHERE {' AND '.join(where)}" if where else ""
    total = db.execute(f"SELECT COUNT(*) FROM lk_bill {sql_where}", args).fetchone()[0]
    data = rows(db.execute(
        f"""SELECT billid, billtype, billname, billcode, billdate, ifred, partner_name, contactor, phone, addr, employee,
                   amount, qty_out, qty_in, line_count, remark, summary, detail_at IS NOT NULL AS fetched
            FROM lk_bill {sql_where} ORDER BY billdate DESC, billid DESC LIMIT ? OFFSET ?""", args + [size, offset]))
    return {"total": total, "page": page, "size": size, "rows": data}


def bill_detail(db, billid):
    bill = db.execute("SELECT * FROM lk_bill WHERE billid = ?", (billid,)).fetchone()
    if not bill:
        return {"bill": None}
    bill = dict(bill)
    bill.pop("list_json", None)
    lines = rows(db.execute(
        """SELECT l.*, g.code AS goods_code, g.category FROM lk_bill_line l LEFT JOIN lk_goods g ON g.gid = l.gid
           WHERE l.billid = ? ORDER BY l.body, l.line_no""", (billid,)))
    # 红冲的原单和红冲单单号相同，互相带出来
    pair = rows(db.execute(
        "SELECT billid, billcode, ifred, billdate FROM lk_bill WHERE billcode = ? AND billid <> ?", (bill["billcode"], billid)))
    return {"bill": bill, "lines": lines, "pair": pair}


ROUTES = {
    "/api/overview": overview,
    "/api/goods": goods_list,
    "/api/bills": bill_list,
}


POST_ROUTES = {
    "/api/prep/init": lambda db, body: prep.init_prep(db),
    "/api/prep/update": lambda db, body: prep.update_prep(db, body.get("gids") or [], body.get("fields") or {}),
    "/api/prep/merge": lambda db, body: prep.merge_prep(db, body.get("gids") or [], body.get("code")),
    "/api/prep/unmerge": lambda db, body: prep.unmerge_prep(db, body.get("gids") or []),
    "/api/prep/rename-supplier": lambda db, body: prep.rename_supplier(db, body.get("names") or [], body.get("target")),
}


class Handler(BaseHTTPRequestHandler):
    db = None
    app = None  # 新系统数据库（只读），预备商品的下拉字典和「并入已有商品」用
    lock = threading.Lock()

    def log_message(self, *_args):
        pass

    def send(self, status, body, content_type):
        payload = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        url = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if url.path in ("/", "/index.html"):
                return self.send(200, PAGE.read_text(encoding="utf-8"), "text/html; charset=utf-8")
            with self.lock:
                if url.path in ROUTES:
                    data = ROUTES[url.path](self.db, q)
                elif url.path == "/api/prep":
                    if q.get("idle") in SCOPES:
                        q["idle_cutoff"] = scope_cutoff(q["idle"])
                    data = prep.list_prep(self.db, q, self.app)
                elif url.path == "/api/prep/dicts":
                    data = prep.dicts(self.app)
                elif url.path == "/api/prep/suppliers":
                    data = prep.supplier_names(self.db, self.app)
                elif url.path == "/api/prep/suggest":
                    data = prep.suggest_groups(self.db)
                elif url.path.startswith("/api/goods/"):
                    data = goods_detail(self.db, int(url.path.rsplit("/", 1)[1]))
                elif url.path.startswith("/api/bills/"):
                    data = bill_detail(self.db, int(url.path.rsplit("/", 1)[1]))
                else:
                    return self.send(404, "not found", "text/plain; charset=utf-8")
            self.send(200, json.dumps(data, ensure_ascii=False), "application/json; charset=utf-8")
        except Exception as exc:  # 查看器出错直接把原因给页面
            self.send(500, json.dumps({"error": str(exc)}, ensure_ascii=False), "application/json; charset=utf-8")

    def do_POST(self):
        url = urlparse(self.path)
        try:
            length = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(length) or b"{}")
            if url.path not in POST_ROUTES:
                return self.send(404, "not found", "text/plain; charset=utf-8")
            with self.lock:
                data = POST_ROUTES[url.path](self.db, body)
            self.send(200, json.dumps(data, ensure_ascii=False), "application/json; charset=utf-8")
        except Exception as exc:
            self.send(400, json.dumps({"error": str(exc)}, ensure_ascii=False), "application/json; charset=utf-8")


def main():
    parser = argparse.ArgumentParser(description="lk361 备份数据查看器")
    parser.add_argument("--db", default=str(SCRIPT_DIR / "lk361_archive.db"))
    parser.add_argument("--port", type=int, default=8361)
    parser.add_argument("--procurement-db", default=str(SCRIPT_DIR.parent / "procurement.db"), help="新系统数据库（只读）")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    if not os.path.exists(args.db):
        raise SystemExit(f"找不到 {args.db}，先运行 lk361_backup.py")

    Handler.db = connect(args.db)
    prep.ensure(Handler.db)
    Handler.app = prep.open_app(args.procurement_db)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = f"http://127.0.0.1:{args.port}/"
    print(f"lk361 查看器：{url}（Ctrl+C 退出）", flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
