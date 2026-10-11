"""
lk361（来肯云商）历史数据备份：把已过账单据（含明细）和基础档案存进本地 SQLite。

lk361 到期后无法登录，这里趁还能用把数据整体搬下来，供新系统查询。

  python lk361_backup.py               # 全量：登录 → 档案 → 单据头 → 明细（可中断，重跑只补缺的）
  python lk361_backup.py --daily       # 每日增量：只拉本地最近单据日期 ~ 今天的新单，刷新库存，写日志
  python lk361_backup.py --daily --since 2026-10-07   # 增量从指定日期开始拉
  python lk361_backup.py --workers 6   # 明细并发数，默认 4
  python lk361_backup.py --verify      # 只核对：库里的单据数和 lk361 上的是否一致
  python lk361_backup.py --show XSCKD-20261009-0004   # 打印某张单的完整原始数据
  python lk361_backup.py --build-goods # 只重建整理后的商品表 lk_goods（不联网）
  python lk361_viewer.py               # 打开浏览器查看备份的数据

账号密码：环境变量 LK361_USERNAME / LK361_PASSWORD，或同目录 lk361_config.json
（{"username": "...", "password": "..."}，已在 .gitignore 里）；都没有就在命令行里提示输入。

接口（2026-10-09 探明，全部是 POST https://erpv4.lk361.com/v_stable/api.cc?___method=…，
参数放在表单字段 __postdata 里，登录态靠 cookie 里的 s / tok）：
· 单据头：reportmanager.getdatalist，pageid=bill_posted（「报表 → 单据中心 → 经营历程」），
  billtypes=-1 是全部类型；ifred=true 才包含红冲单和被红冲的原单。每页 5000 条也只要 1 秒。
· 明细：billbllmanager.getfulldata(billid, billtype)，返回 header + body0（换货单另有 body1 = 换入）。约 0.3 秒一张。
· 档案：customer / supplier / goods / store 各自的 getlist；showstop="0" 才包含已停用的。
登录页有网易易盾无感验证，只能用浏览器过；登录后还会弹「账户将于 N 天后到期」，点「继续使用」才进得去。

库结构：常用字段拆成列（方便按单号、客户、日期、商品查），每张单 getfulldata 的完整返回 zlib 压缩后
另存一份（lk_bill_raw），保证 lk361 上能看到的字段一个不丢。
明细里 pattern 是色号（如 DX24），origin 待确认（像库位或批号），两个都原样保留。
"""
import argparse
import getpass
import json
import os
import re
import sqlite3
import sys
import threading
import time
import zlib
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime
from pathlib import Path
from urllib.parse import urlencode

import requests

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
LOGIN_URL = "https://www.lk361.com/account/logon?companyid=118348"
ERP_HOST = "https://erpv4.lk361.com"
ERP_API = f"{ERP_HOST}/v_stable/api.cc"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
)
FIRST_YEAR = 2018  # 账套最早的单据是 2018-07

BILL_TYPE_NAMES = {
    501: "采购入库单", 502: "采购退货单", 601: "销售出库单", 602: "销售退货单", 603: "销售换货单",
    705: "报损单", 706: "报溢单", 707: "成本调价单", 802: "付款单",
}

# 档案：kind → (接口, 主键字段, 编号字段)
MASTER_SOURCES = {
    "customer": ("cc.erp.bll.bas.customer.getlist", "did", "dcode"),
    "supplier": ("cc.erp.bll.bas.supplier.getlist", "did", "dcode"),
    "goods": ("cc.erp.bll.bas.goods.getlist", "gid", "gcode"),
    "store": ("cc.erp.bll.bas.store.getlist", "sid", "scode"),
}


def master_postdata(kind, page, page_size):
    """各档案列表的查询条件，照抄前端发的请求；showstop="0" = 含已停用"""
    report = {"orders": "", "parid": 0, "pagetype": "erp", "displaytype": "tree", "pagerow": page_size, "pagenumber": page}
    if kind == "customer":
        cond = {
            "showtree": False, "showstop": "0", "pnode": "00000", "root": "00001", "bastype": "customer",
            "keywords": "", "fromtype": "0", "rid": 0, "showline": True, "sourceavable": True,
            "showstopstatus": "2", "showhzstatus": "-1", "customertype": "-1", "shownull": 0,
        }
    elif kind == "supplier":
        cond = {
            "showtree": False, "showstop": "0", "pnode": "00000", "root": "00002", "bastype": "supplier",
            "keywords": "", "showline": True, "showstopstatus": "2", "showhzstatus": "-1", "suppliertype": "-1",
        }
    elif kind == "goods":
        cond = {
            "shelfstatus": "-1", "goodslevel": "-1", "gtagstatus": "0", "showtree": False, "showstop": "0",
            "pnode": "00000", "root": "00000", "bastype": "goods", "keywords": "", "showline": True, "level": 0,
            "showstopstatus": "2", "isusecoupon": "-1",
        }
    else:
        cond = {"showtree": True, "showstop": False, "pnode": "00000", "root": "00000", "bastype": "store", "keywords": "", "showline": False}
    return {"reportparam": report, "conditionparam": cond}


def bill_list_postdata(begin, end, page, page_size):
    """「经营历程」：全部类型的已过账单据；ifred=True 才列出红冲单和被红冲的原单"""
    return {
        "reportparam": {"orders": "", "parid": 0, "pagetype": "erp", "displaytype": "tree", "pagerow": page_size, "pagenumber": page},
        "conditionparam": {
            "begindate": begin, "enddate": end, "billtypes": "-1", "ifred": True, "pageid": "bill_posted",
            "pagetype": "erp", "billtype": "2704", "usedeal1": 0, "usedeal2": 0, "usedeal3": 0,
        },
    }


# ───────────────────────── 登录与接口 ─────────────────────────

class LoginExpired(RuntimeError):
    """cookie 失效：接口返回了登录页或「请重新登录」"""


def load_credentials():
    username = os.environ.get("LK361_USERNAME")
    password = os.environ.get("LK361_PASSWORD")
    config_path = os.path.join(SCRIPT_DIR, "lk361_config.json")
    if (not username or not password) and os.path.exists(config_path):
        with open(config_path, encoding="utf-8") as f:
            config = json.load(f)
        username = username or config.get("username")
        password = password or config.get("password")
    username = username or input("lk361 账号: ").strip()
    password = password or getpass.getpass("lk361 密码: ")
    return username, password


def launch_browser(p, headed=False):
    """优先用 Playwright 自带的 Chromium；升级后没下载浏览器时改用系统装的 Edge / Chrome"""
    options = {"headless": not headed, "args": ["--disable-blink-features=AutomationControlled"]}
    errors = []
    for channel in (None, "msedge", "chrome"):
        try:
            return p.chromium.launch(**options, **({"channel": channel} if channel else {}))
        except Exception as exc:  # 浏览器不存在时换下一个
            errors.append(f"{channel or 'chromium'}: {str(exc).splitlines()[0]}")
    raise RuntimeError("找不到可用的浏览器：" + "；".join(errors))


def browser_login(username, password, headed=False):
    """用浏览器登录（过易盾验证 + 跳过到期弹窗），返回 cookie 列表"""
    from playwright.sync_api import TimeoutError as PlaywrightTimeout
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = launch_browser(p, headed)
        context = browser.new_context(
            user_agent=USER_AGENT, viewport={"width": 1600, "height": 900}, locale="zh-CN", timezone_id="Asia/Shanghai",
        )
        context.add_init_script("Object.defineProperty(navigator, 'webdriver', {get: () => undefined})")
        page = context.new_page()
        try:
            page.goto(LOGIN_URL, wait_until="domcontentloaded")
            try:
                page.locator("input.cancel").click(timeout=2000)
            except PlaywrightTimeout:
                pass
            page.locator("#username").fill(username)
            page.locator("#pwd").fill(password)
            page.locator("#btn_login").click()
            # 快到期时会弹「您的账户将于 N 天后到期」，点「继续使用」才会跳进 ERP
            try:
                page.locator(".continuePrice_wrapper a.btnClose").click(timeout=15000)
            except PlaywrightTimeout:
                pass
            try:
                page.wait_for_url(f"{ERP_HOST}/**", timeout=60000)
            except PlaywrightTimeout as exc:
                errors = " ".join(t.strip() for t in page.locator(".login-error").all_inner_texts() if t.strip())
                raise RuntimeError(f"登录没进到系统（{errors or '可能被验证码拦下，试试加 --headed 手动过一次'}）") from exc
            page.wait_for_timeout(3000)
            return context.cookies()
        finally:
            browser.close()


class Lk361Client:
    """接口客户端。每个线程一个 requests.Session；cookie 失效时加锁重登一次，其他线程等它"""

    def __init__(self, cookies_path, username, password, headed=False):
        self.cookies_path = cookies_path
        self.username = username
        self.password = password
        self.headed = headed
        self.lock = threading.Lock()
        self.local = threading.local()
        self.generation = 0
        self.cookies = []
        if os.path.exists(cookies_path):
            with open(cookies_path, encoding="utf-8") as f:
                self.cookies = json.load(f)
        if not self.cookies or not self._ping():
            self.relogin(self.generation)

    def _cookie(self, name):
        values = [c["value"] for c in self.cookies if c["name"] == name and "erpv4" in c.get("domain", "")]
        values += [c["value"] for c in self.cookies if c["name"] == name]
        return values[0] if values else None

    def _session(self):
        if getattr(self.local, "generation", None) != self.generation:
            session = requests.Session()
            session.headers.update({"User-Agent": USER_AGENT, "Accept": "*/*", "X-Requested-With": "XMLHttpRequest"})
            for c in self.cookies:
                session.cookies.set(c["name"], c["value"], domain=c.get("domain"), path=c.get("path", "/"))
            self.local.session = session
            self.local.generation = self.generation
        return self.local.session

    def _ping(self):
        try:
            self.call("CC.ERP.BLL.API.MessageServer.GetLoginStatusForDesktop", {}, pagetype="crmoa", retry_login=False)
            return True
        except (LoginExpired, requests.RequestException):
            return False

    def relogin(self, seen_generation):
        with self.lock:
            if self.generation != seen_generation:
                return  # 别的线程已经重登过了
            print("正在登录 lk361…", flush=True)
            self.cookies = browser_login(self.username, self.password, self.headed)
            with open(self.cookies_path, "w", encoding="utf-8") as f:
                json.dump(self.cookies, f, ensure_ascii=False)
            self.generation += 1
            print("登录成功", flush=True)

    def call(self, method, postdata, pagetype="erp", retry_login=True, attempts=4):
        for attempt in range(attempts):
            generation = self.generation
            query = {
                "___method": method, "pagetype": pagetype, "from": "allinoneclient", "platform": "pc",
                "s": self._cookie("s") or "", "tok": self._cookie("tok") or "",
            }
            try:
                response = self._session().post(
                    f"{ERP_API}?{urlencode(query)}",
                    data={"__postdata": json.dumps(postdata, ensure_ascii=False, separators=(",", ":"))},
                    headers={"Content-Type": "application/x-www-form-urlencoded", "Referer": f"{ERP_HOST}/indexvip.html"},
                    timeout=60,
                )
                response.raise_for_status()
                try:
                    payload = response.json()
                except ValueError:
                    raise LoginExpired("接口返回了登录页")
                if payload.get("type") == "normal":
                    return payload.get("data")
                message = str(payload.get("msg") or "")
                if any(k in message for k in ("登录", "登陆", "过期", "失效", "重新")) or "login" in message.lower():
                    raise LoginExpired(message)
                raise RuntimeError(f"{method}: {message or '接口返回错误'}")
            except LoginExpired:
                if not retry_login or attempt == attempts - 1:
                    raise
                self.relogin(generation)
            except requests.RequestException:
                if attempt == attempts - 1:
                    raise
                time.sleep(2 * (attempt + 1))
        raise RuntimeError("unreachable")

    def fetch_all(self, method, build_postdata, page_size=5000):
        """翻页拉完一个列表，返回 (行, 接口报的总数)"""
        rows, page = [], 0
        while True:
            data = self.call(method, build_postdata(page, page_size)) or {}
            batch = data.get("datasource") or []
            rows.extend(batch)
            total = data.get("rowcount")
            page += 1
            if not batch or (isinstance(total, int) and len(rows) >= total):
                return rows, total if isinstance(total, int) else len(rows)


# ───────────────────────── 数据库 ─────────────────────────

SCHEMA = """
CREATE TABLE IF NOT EXISTS lk_bill (
  billid          INTEGER PRIMARY KEY,
  billtype        INTEGER NOT NULL,
  billname        TEXT,
  billcode        TEXT,
  billdate        TEXT,      -- 单据日期 YYYY-MM-DD
  postdate        TEXT,      -- 过账时间
  ifred           INTEGER,   -- 0 正常 / 1 已被红冲的原单 / 2 红冲单
  statusname      TEXT,
  partner_id      INTEGER,   -- 往来单位（客户 / 供应商）
  partner_code    TEXT,
  partner_name    TEXT,
  store_out       TEXT,      -- 出库仓库
  store_in        TEXT,      -- 入库仓库
  employee        TEXT,      -- 经手人（部门 / 职员）
  creator         TEXT,
  contactor       TEXT,      -- 收货联系人
  phone           TEXT,
  addr            TEXT,      -- 送货地址
  remark          TEXT,
  summary         TEXT,      -- lk361 自动生成的摘要
  qty_in          REAL,
  qty_out         REAL,
  total_money     REAL,      -- 折前金额
  discount_money  REAL,      -- 折后金额
  amount          REAL,      -- 含税金额（单据金额）
  settled_text    TEXT,
  order_billcode  TEXT,
  line_count      INTEGER,
  list_json       TEXT NOT NULL,   -- 「经营历程」列表里的这一行
  detail_at       TEXT,            -- 明细拉取时间；NULL = 还没拉
  detail_error    TEXT
);
CREATE INDEX IF NOT EXISTS ix_lk_bill_code ON lk_bill(billcode);
CREATE INDEX IF NOT EXISTS ix_lk_bill_date ON lk_bill(billdate);
CREATE INDEX IF NOT EXISTS ix_lk_bill_partner ON lk_bill(partner_name);
CREATE INDEX IF NOT EXISTS ix_lk_bill_type ON lk_bill(billtype, billdate);

CREATE TABLE IF NOT EXISTS lk_bill_line (
  billid          INTEGER NOT NULL,
  body            TEXT NOT NULL,   -- body0；换货单的换入在 body1
  line_no         INTEGER NOT NULL,
  billdetailid    INTEGER,
  gid             INTEGER,
  gcode           TEXT,
  goods_name      TEXT,
  spec            TEXT,
  brand           TEXT,
  pattern         TEXT,            -- 色号
  origin          TEXT,
  store           TEXT,
  unit            TEXT,
  qty             REAL,
  price           REAL,
  discount        REAL,            -- 折扣（100 = 不打折）
  discount_price  REAL,
  taxed_price     REAL,
  total_money     REAL,
  taxed_money     REAL,            -- 行金额
  cost_price      REAL,
  cost_money      REAL,
  remark          TEXT,
  PRIMARY KEY (billid, body, line_no)
);
CREATE INDEX IF NOT EXISTS ix_lk_line_goods ON lk_bill_line(gcode);
CREATE INDEX IF NOT EXISTS ix_lk_line_name ON lk_bill_line(goods_name);

-- getfulldata 的完整返回（zlib 压缩的 JSON），用 --show 单号 查看
CREATE TABLE IF NOT EXISTS lk_bill_raw (
  billid  INTEGER PRIMARY KEY,
  data    BLOB NOT NULL
);

-- 档案：kind = customer / supplier / goods / store
CREATE TABLE IF NOT EXISTS lk_master (
  kind     TEXT NOT NULL,
  id       INTEGER NOT NULL,
  code     TEXT,
  name     TEXT,
  json     TEXT NOT NULL,
  PRIMARY KEY (kind, id)
);

CREATE TABLE IF NOT EXISTS lk_meta (key TEXT PRIMARY KEY, value TEXT);

-- 每日增量（--daily）的记录：一次运行一行；同时追加到 lk361_sync.log
CREATE TABLE IF NOT EXISTS lk_sync_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at     TEXT NOT NULL,
  finished_at    TEXT,
  date_from      TEXT,      -- 这次拉的单据日期范围
  date_to        TEXT,
  new_bills      INTEGER,
  detail_failed  INTEGER,   -- 新单里明细没拉下来的（下次运行会补）
  stock_changed  INTEGER    -- 库存有变动的商品数
);
-- 这次新增的单据，详情 JOIN lk_bill
CREATE TABLE IF NOT EXISTS lk_sync_bill (
  sync_id  INTEGER NOT NULL,
  billid   INTEGER NOT NULL,
  PRIMARY KEY (sync_id, billid)
);
-- 这次库存变动的商品：old/new 是 lk361 商品档案里的结存，bill_qty 是这次新单据按出入库方向合计的数量
CREATE TABLE IF NOT EXISTS lk_sync_stock (
  sync_id   INTEGER NOT NULL,
  gid       INTEGER NOT NULL,
  code      TEXT,
  name      TEXT,
  spec      TEXT,
  old_qty   REAL,
  new_qty   REAL,
  diff      REAL,
  bill_qty  REAL,
  PRIMARY KEY (sync_id, gid)
);

CREATE VIEW IF NOT EXISTS v_lk_line AS
SELECT b.billcode, b.billname, b.billdate, b.ifred, b.partner_name, b.contactor, b.phone, b.addr,
       l.body, l.line_no, l.gcode, l.goods_name, l.spec, l.brand, l.pattern, l.origin, l.store,
       l.qty, l.unit, l.taxed_price, l.taxed_money, l.cost_money, l.remark, b.billid
FROM lk_bill_line l JOIN lk_bill b ON b.billid = l.billid;
"""


def open_db(path):
    # uri=True：ATTACH 新系统数据库时要用只读 URI
    db = sqlite3.connect(Path(path).resolve().as_uri(), uri=True)
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=NORMAL")
    db.executescript(SCHEMA)
    return db


def day(value):
    return (value or "")[:10] or None


def compact(row):
    """去掉空值，档案的 json 列不存几百个空字段"""
    return {k: v for k, v in row.items() if v not in ("", None, [], {})}


def save_masters(db, client):
    for kind, (method, id_field, code_field) in MASTER_SOURCES.items():
        rows, total = client.fetch_all(method, lambda page, size, k=kind: master_postdata(k, page, size), page_size=2000)
        db.executemany(
            "INSERT OR REPLACE INTO lk_master(kind, id, code, name, json) VALUES (?, ?, ?, ?, ?)",
            [(kind, r.get(id_field), r.get(code_field), r.get("fullname"), json.dumps(compact(r), ensure_ascii=False)) for r in rows],
        )
        db.commit()
        print(f"档案 {kind}: {len(rows)} / {total}", flush=True)


def save_bill_list(db, client):
    """按年拉「经营历程」，新单插入、已有的更新列表字段（ifred 会因为后来被红冲而变）"""
    total_rows = 0
    for year in range(FIRST_YEAR, date.today().year + 1):
        begin, end = f"{year}-01-01", f"{year}-12-31"
        rows, total = client.fetch_all(
            "cc.erp.bll.report.reportmanager.getdatalist", lambda page, size: bill_list_postdata(begin, end, page, size),
        )
        if len(rows) != total:
            raise RuntimeError(f"{year} 年单据头没拉全：{len(rows)} / {total}")
        upsert_bills(db, rows)
        db.commit()
        total_rows += len(rows)
        print(f"单据头 {year}: {len(rows)} 张", flush=True)
    db.execute("INSERT OR REPLACE INTO lk_meta VALUES ('list_total', ?)", (str(total_rows),))
    db.execute("INSERT OR REPLACE INTO lk_meta VALUES ('list_at', ?)", (datetime.now().isoformat(timespec="seconds"),))
    db.commit()
    return total_rows


def upsert_bills(db, rows):
    db.executemany(
        """INSERT INTO lk_bill(billid, billtype, billname, billcode, billdate, postdate, ifred, statusname,
                               partner_name, employee, remark, summary, amount, settled_text, order_billcode, list_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(billid) DO UPDATE SET ifred = excluded.ifred, statusname = excluded.statusname,
             settled_text = excluded.settled_text, list_json = excluded.list_json""",
        [(
            r["billid"], r["billtype"], r.get("billname") or BILL_TYPE_NAMES.get(r["billtype"]), r.get("billcode"),
            day(r.get("billdate")), r.get("postdate"), r.get("ifred"), r.get("statusname"),
            r.get("dfullname"), r.get("bfullname"), r.get("remark"), r.get("comment"), r.get("taxedmoney"),
            r.get("ifsettled"), r.get("orderbillcode"), json.dumps(r, ensure_ascii=False),
        ) for r in rows],
    )


def line_values(billid, body, line_no, r):
    return (
        billid, body, line_no, r.get("billdetailid"), r.get("gid"), r.get("gcode"), r.get("gfullname"), r.get("spec"),
        r.get("brandfullname"), r.get("pattern"), r.get("origin"), r.get("sfullname"), r.get("mufullname") or r.get("bufullname"),
        r.get("qty"), r.get("price"), r.get("discount"), r.get("discountprice"), r.get("taxedprice"),
        r.get("totalmoney"), r.get("taxedmoney"), r.get("costprice"), r.get("costmoney"), r.get("remark"),
    )


def save_detail(db, billid, detail):
    header = detail.get("header") or {}
    bodies = sorted(k for k in detail if k.startswith("body") and isinstance(detail[k], dict))
    lines = []
    for body in bodies:
        for i, r in enumerate(detail[body].get("datasource") or []):
            lines.append(line_values(billid, body, i, r))
    db.execute("DELETE FROM lk_bill_line WHERE billid = ?", (billid,))
    db.executemany(f"INSERT INTO lk_bill_line VALUES ({', '.join('?' * 23)})", lines)
    db.execute(
        "INSERT OR REPLACE INTO lk_bill_raw VALUES (?, ?)",
        (billid, zlib.compress(json.dumps(detail, ensure_ascii=False).encode("utf-8"), 6)),
    )
    db.execute(
        """UPDATE lk_bill SET partner_id = ?, partner_code = ?, partner_name = COALESCE(?, partner_name),
             store_out = ?, store_in = ?, creator = ?, contactor = ?, phone = ?, addr = ?,
             qty_in = ?, qty_out = ?, total_money = ?, discount_money = ?, amount = COALESCE(?, amount),
             line_count = ?, detail_at = ?, detail_error = NULL
           WHERE billid = ?""",
        (
            header.get("did"), header.get("dcode"), header.get("dfullname") or None,
            header.get("soutfullname") or None, header.get("sinfullname") or None, header.get("creatorfullname"),
            header.get("contactor") or None, header.get("phone") or None, header.get("addr") or header.get("address_d") or None,
            header.get("inqty"), header.get("outqty"), header.get("totalmoney"), header.get("discountmoney"), header.get("taxedmoney"),
            len(lines), datetime.now().isoformat(timespec="seconds"), billid,
        ),
    )


def save_details(db, client, workers, limit=None):
    pending = db.execute(
        "SELECT billid, billtype FROM lk_bill WHERE detail_at IS NULL ORDER BY billdate DESC, billid DESC"
        + (f" LIMIT {int(limit)}" if limit else "")
    ).fetchall()
    if not pending:
        print("明细：全部已拉取", flush=True)
        return
    print(f"明细：待拉取 {len(pending)} 张，{workers} 路并发", flush=True)

    def fetch(billid, billtype):
        return billid, client.call("cc.erp.bll.bill.billbllmanager.getfulldata", {"billid": billid, "billtype": billtype})

    started, done, failed = time.time(), 0, 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(fetch, billid, billtype): billid for billid, billtype in pending}
        for future in as_completed(futures):
            billid = futures[future]
            try:
                _, detail = future.result()
                save_detail(db, billid, detail or {})
            except LoginExpired:
                raise
            except Exception as exc:  # 单张失败记下来，重跑时再拉
                failed += 1
                db.execute("UPDATE lk_bill SET detail_error = ? WHERE billid = ?", (str(exc)[:500], billid))
            done += 1
            if done % 200 == 0 or done == len(pending):
                db.commit()
                elapsed = time.time() - started
                eta = elapsed / done * (len(pending) - done)
                print(f"  明细 {done}/{len(pending)}  失败 {failed}  已用 {elapsed/60:.1f} 分  预计还要 {eta/60:.1f} 分", flush=True)
    db.commit()


# ───────────────────────── 整理商品 ─────────────────────────

GOODS_SCHEMA = """
DROP TABLE IF EXISTS lk_goods;
CREATE TABLE lk_goods (
  gid             INTEGER PRIMARY KEY,  -- lk361 商品 ID，lk_bill_line.gid 指向它
  -- ① lk361 原值
  lk_code         TEXT,     -- 货号 18.7.26.1（lk361 的商品编码，唯一；不是我们说的编号）
  fullname        TEXT,     -- 商品全名 = 编号
  briefname       TEXT,
  category_path   TEXT,     -- 大规格地砖/800*800/凯尔、外调…
  category        TEXT,     -- 分类路径第一段
  spec            TEXT,
  base_unit       TEXT,
  unit_rate_text  TEXT,     -- 1件=3片;
  brand           TEXT,     -- lk361 的品牌字段
  origin          TEXT,     -- 库位/品牌 混写的原值
  memo            TEXT,
  is_stopped      INTEGER,
  stock_qty       REAL,     -- lk361 当前结存
  created_at      TEXT,
  modified_at     TEXT,
  -- ② 规整后（列名对齐新系统 goods / goods_spec_profiles）
  code            TEXT,     -- 编号：全名去首尾空格
  spec_norm       TEXT,     -- 规格统一成 600*1200
  pack_unit       TEXT,     -- 件 / 箱 → goods_spec_profiles.base_unit
  pack_qty        REAL,     -- 3      → goods_spec_profiles.sub_per_base
  location        TEXT,     -- origin / 品牌字段里的 字母+数字（多个用逗号）
  maker           TEXT,     -- 品牌：origin 里的中文（按用户定的规则）
  brand_cn        TEXT,     -- lk361 品牌字段里的中文：进货商和品牌混着写（用户确认），不能直接当供货商
  origin_unparsed TEXT,     -- 既不是库位也不是中文的部分（SOAR、5…），待人工清理
  location_conflict INTEGER, -- origin 和品牌字段写的库位不一样
  -- ③ 从单据算出（只算正常单，红冲的原单和红冲单都不计）
  colors          TEXT,     -- 单据明细里出现过的色号，最近用过的在前
  color_count     INTEGER,
  first_in_date   TEXT,
  last_in_date    TEXT,
  last_in_price   REAL,
  last_sale_date  TEXT,
  last_sale_price REAL,
  sale_qty        REAL,     -- 销售出库 − 销售退货
  bill_count      INTEGER,
  last_bill_date  TEXT,     -- 最近一次任意业务（导入范围按它和结存圈）
  -- ④ 新系统里同编号的商品数（只读查 procurement.db；0 = 新系统没有）
  new_same_code   INTEGER,
  new_same_spec   INTEGER,  -- 编号 + 规格都相同的
  -- ⑤ 候选供货商（待人工确认，导入时不会自动采用）：品牌字段中文 / origin 品牌 / 缩写，
  --    和新系统供货商的「名称」「品牌」完全相同才列为候选。品牌字段进货商、品牌混写，所以只能当线索
  suggest_supplier_id   INTEGER,  -- 只对上一家时才填
  suggest_supplier_name TEXT,
  suggest_by            TEXT,     -- 对上的那个词，如「君悦」
  suggest_source        TEXT,     -- 从哪对上的：brand_field 品牌字段 / origin_brand origin 里的品牌 / abbr 缩写
  suggest_candidates    TEXT,     -- 对上多家时列出全部，留给人工选
  -- 待清理的问题，逗号分隔：dup_code / origin_unparsed / location_conflict / no_spec / unused / brief_differs
  issues          TEXT
);
CREATE INDEX ix_lk_goods_code ON lk_goods(code);
CREATE INDEX ix_lk_goods_category ON lk_goods(category);

-- 对照表：lk361 商品 → 新系统商品。重建 lk_goods 不动它，人工改过的对应关系会保留
CREATE TABLE IF NOT EXISTS lk_goods_map (
  gid         INTEGER PRIMARY KEY,
  goods_id    INTEGER,          -- procurement.db goods.id；NULL = 还没对上
  status      TEXT NOT NULL,    -- auto / manual / ambiguous / create / skip
  candidates  TEXT,
  note        TEXT,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_lk_line_gid ON lk_bill_line(gid);
"""

LOCATION_RE = re.compile(r"^[A-Za-z]+\d+[A-Za-z0-9-]*$")
CHINESE_RE = re.compile(r"[一-鿿]")
PACK_RE = re.compile(r"1\s*([^=\s;]+)\s*=\s*(\d+(?:\.\d+)?)\s*([^;\s]+)")


def parse_origin(origin):
    """origin = 库位 / 品牌 混写，顺序不固定、可能缺一个：字母+数字是库位，带中文的是品牌，其余留给人工"""
    locations, makers, unparsed = [], [], []
    # 「C7君悦」「君悦C7」这种没写斜杠的，在 字母数字 和 中文 的交界处断开
    text = re.sub(r"(?<=[A-Za-z0-9])(?=[一-鿿])|(?<=[一-鿿])(?=[A-Za-z])", "/", origin or "")
    for token in re.split(r"[/\s]+", text):
        token = token.strip()
        if not token:
            continue
        if LOCATION_RE.match(token):
            locations.append(token.upper())
        elif CHINESE_RE.search(token):
            makers.append(token)
        else:
            unparsed.append(token)
    return ",".join(locations) or None, "/".join(makers) or None, "/".join(unparsed) or None


def norm_spec(spec):
    text = re.sub(r"\s+", "", spec or "")
    return re.sub(r"[×xX＊]", "*", text) or None


def suggest_suppliers(db):
    """给 lk361 商品找候选供货商（db 已 ATTACH 新系统为 app）。只是线索，导入前要人工确认"""
    index = {}
    for sid, name, brands in db.execute("SELECT id, name, brands FROM app.suppliers"):
        try:
            words = json.loads(brands or "[]")
        except ValueError:
            words = []
        for word in [name, *words]:
            key = str(word or "").strip().lower()
            if key:
                index.setdefault(key, {})[sid] = name
    updates = []
    for gid, brand_cn, maker, unparsed in db.execute("SELECT gid, brand_cn, maker, origin_unparsed FROM lk_goods"):
        # 先用品牌字段的中文（多半是经销商），再用 origin 里的品牌，最后试 SOAR / MG 这类缩写
        source = None
        for source, words in (
            ("brand_field", (brand_cn or "").split("/")),
            ("origin_brand", (maker or "").split("/")),
            ("abbr", (unparsed or "").split("/")),
        ):
            hits, by = {}, []
            for word in words:
                found = index.get(word.strip().lower())
                if found:
                    hits.update(found)
                    by.append(word.strip())
            if hits:
                break
        if not hits:
            continue
        names = "、".join(sorted(hits.values()))
        if len(hits) == 1:
            (sid, name), = hits.items()
            updates.append((sid, name, "/".join(by), source, None, gid))
        else:
            updates.append((None, None, "/".join(by), source, names, gid))
    db.executemany(
        """UPDATE lk_goods SET suggest_supplier_id = ?, suggest_supplier_name = ?, suggest_by = ?, suggest_source = ?,
             suggest_candidates = ? WHERE gid = ?""",
        updates,
    )
    db.commit()


def build_goods(db, procurement_db=None):
    """从 lk_master 的商品档案 + 已拉的单据明细生成 lk_goods；可以反复重建"""
    db.executescript(GOODS_SCHEMA)
    rows = [json.loads(j) for (j,) in db.execute("SELECT json FROM lk_master WHERE kind = 'goods'")]
    values = []
    for r in rows:
        # 品牌字段里也常混着库位（E8/新粤），和 origin 同一规则拆；库位取两边的并集，品牌优先用 origin 里的
        loc_o, maker_o, unparsed_o = parse_origin(r.get("origin"))
        loc_b, maker_b, unparsed_b = parse_origin(r.get("brandfullname"))
        locs = list(dict.fromkeys((loc_o or "").split(",") + (loc_b or "").split(",")))
        location = ",".join(x for x in locs if x) or None
        maker = maker_o
        unparsed = "/".join(dict.fromkeys(x for part in (unparsed_o, unparsed_b) if part for x in part.split("/"))) or None
        location_conflict = bool(loc_o and loc_b and loc_o != loc_b)
        pack = PACK_RE.search(r.get("fqtyrate") or "")
        path = r.get("nodefullname") or ""
        values.append((
            r["gid"], r.get("code"), r.get("fullname"), r.get("briefname"), path or None, path.split("/")[0] or None,
            r.get("spec"), r.get("ufullname"), r.get("fqtyrate"), r.get("brandfullname"), r.get("origin"), r.get("memo"),
            1 if r.get("flag") == 1 else 0, r.get("qty"), r.get("createtime"), r.get("modifytime"),
            (r.get("fullname") or "").strip() or None, norm_spec(r.get("spec")),
            pack.group(1) if pack else None, float(pack.group(2)) if pack else None,
            location, maker, maker_b, unparsed, 1 if location_conflict else 0,
        ))
    db.executemany(
        f"""INSERT INTO lk_goods(gid, lk_code, fullname, briefname, category_path, category, spec, base_unit, unit_rate_text,
              brand, origin, memo, is_stopped, stock_qty, created_at, modified_at, code, spec_norm, pack_unit, pack_qty,
              location, maker, brand_cn, origin_unparsed, location_conflict) VALUES ({', '.join('?' * 25)})""",
        values,
    )

    # 单据统计：只算 ifred = 0 的正常单
    db.executescript("""
    DROP TABLE IF EXISTS temp.gl;
    CREATE TEMP TABLE gl AS
      SELECT l.gid, l.pattern, l.qty, l.taxed_price, b.billtype, b.billdate, b.billid
      FROM lk_bill_line l JOIN lk_bill b ON b.billid = l.billid
      WHERE b.ifred = 0 AND l.gid IS NOT NULL;
    UPDATE lk_goods SET
      first_in_date = s.first_in, last_in_date = s.last_in, last_sale_date = s.last_sale,
      sale_qty = s.sale_qty, bill_count = s.bills, last_bill_date = s.last_bill
    FROM (
      SELECT gid,
        MIN(CASE WHEN billtype = 501 THEN billdate END) AS first_in,
        MAX(CASE WHEN billtype = 501 THEN billdate END) AS last_in,
        MAX(CASE WHEN billtype = 601 THEN billdate END) AS last_sale,
        ROUND(SUM(CASE billtype WHEN 601 THEN qty WHEN 602 THEN -qty ELSE 0 END), 4) AS sale_qty,
        COUNT(DISTINCT billid) AS bills,
        MAX(billdate) AS last_bill
      FROM gl GROUP BY gid
    ) s WHERE s.gid = lk_goods.gid;
    UPDATE lk_goods SET last_in_price = p.price FROM (
      SELECT gid, taxed_price AS price, ROW_NUMBER() OVER (PARTITION BY gid ORDER BY billdate DESC, billid DESC) AS rn
      FROM gl WHERE billtype = 501
    ) p WHERE p.rn = 1 AND p.gid = lk_goods.gid;
    UPDATE lk_goods SET last_sale_price = p.price FROM (
      SELECT gid, taxed_price AS price, ROW_NUMBER() OVER (PARTITION BY gid ORDER BY billdate DESC, billid DESC) AS rn
      FROM gl WHERE billtype = 601
    ) p WHERE p.rn = 1 AND p.gid = lk_goods.gid;
    UPDATE lk_goods SET colors = c.colors, color_count = c.n FROM (
      SELECT gid, GROUP_CONCAT(pattern, ',') AS colors, COUNT(*) AS n FROM (
        SELECT gid, TRIM(pattern) AS pattern, MAX(billdate) AS last FROM gl
        WHERE TRIM(COALESCE(pattern, '')) <> '' GROUP BY gid, TRIM(pattern) ORDER BY gid, last DESC
      ) GROUP BY gid
    ) c WHERE c.gid = lk_goods.gid;
    DROP TABLE temp.gl;
    """)

    # 新系统里同编号的商品（只读）
    if procurement_db and os.path.exists(procurement_db):
        db.execute("ATTACH DATABASE ? AS app", (Path(procurement_db).resolve().as_uri() + "?mode=ro",))
        db.executescript("""
        UPDATE lk_goods SET
          new_same_code = (SELECT COUNT(*) FROM app.goods g WHERE TRIM(g.code) = lk_goods.code),
          new_same_spec = (SELECT COUNT(*) FROM app.goods g WHERE TRIM(g.code) = lk_goods.code
                             AND REPLACE(REPLACE(REPLACE(g.spec, ' ', ''), '×', '*'), 'x', '*') = lk_goods.spec_norm);
        """)
        db.commit()
        suggest_suppliers(db)
        db.execute("DETACH DATABASE app")

    db.executescript("""
    UPDATE lk_goods SET issues = NULLIF(TRIM(
         CASE WHEN (SELECT COUNT(*) FROM lk_goods g2 WHERE g2.code = lk_goods.code
                      AND COALESCE(g2.spec_norm, '') = COALESCE(lk_goods.spec_norm, '')) > 1 THEN 'dup_code,' ELSE '' END
      || CASE WHEN origin_unparsed IS NOT NULL THEN 'origin_unparsed,' ELSE '' END
      || CASE WHEN location_conflict = 1 THEN 'location_conflict,' ELSE '' END
      || CASE WHEN spec_norm IS NULL THEN 'no_spec,' ELSE '' END
      || CASE WHEN COALESCE(bill_count, 0) = 0 THEN 'unused,' ELSE '' END
      || CASE WHEN briefname IS NOT NULL AND briefname <> fullname THEN 'brief_differs,' ELSE '' END
    , ','), '');
    """)
    db.commit()
    count = db.execute("SELECT COUNT(*) FROM lk_goods").fetchone()[0]
    print(f"商品整理：{count} 个 → lk_goods", flush=True)


def verify(db, client):
    """核对：lk361 上每年的单据数 = 库里的单据数；每张单都拉到了明细"""
    ok = True
    for year in range(FIRST_YEAR, date.today().year + 1):
        data = client.call("cc.erp.bll.report.reportmanager.getdatalist", bill_list_postdata(f"{year}-01-01", f"{year}-12-31", 0, 1))
        remote = data.get("rowcount", 0)
        local = db.execute("SELECT COUNT(*) FROM lk_bill WHERE billdate BETWEEN ? AND ?", (f"{year}-01-01", f"{year}-12-31")).fetchone()[0]
        mark = "✓" if remote == local else "✗"
        ok &= remote == local
        print(f"  {mark} {year}: lk361 {remote} 张 / 本地 {local} 张")
    missing = db.execute("SELECT COUNT(*) FROM lk_bill WHERE detail_at IS NULL").fetchone()[0]
    no_lines = db.execute(
        "SELECT billname, COUNT(*) FROM lk_bill WHERE detail_at IS NOT NULL AND line_count = 0 GROUP BY billname"
    ).fetchall()
    print(f"  {'✓' if missing == 0 else '✗'} 还没拉明细的单据：{missing} 张")
    if no_lines:
        print(f"  · 没有明细行的单据（付款单等本来就没有商品行）：{no_lines}")
    print("  按类型：")
    for name, count, lines in db.execute(
        "SELECT billname, COUNT(*), SUM(line_count) FROM lk_bill GROUP BY billname ORDER BY COUNT(*) DESC"
    ):
        print(f"    {name}: {count} 张，{lines or 0} 行")
    for kind, count in db.execute("SELECT kind, COUNT(*) FROM lk_master GROUP BY kind"):
        print(f"    档案 {kind}: {count}")
    print("核对通过" if ok and missing == 0 else "核对未通过：重跑一次脚本补齐")
    return ok and missing == 0


# ───────────────────────── 每日增量 ─────────────────────────

def goods_stock(db):
    """商品档案里的 lk361 当前结存 {gid: qty}"""
    return dict(db.execute("SELECT id, json_extract(json, '$.qty') FROM lk_master WHERE kind = 'goods'"))


def daily_sync(db, client, workers, procurement_db, log_path, since=None):
    """只拉 本地最近单据日期 ~ 今天 的单据（含明细），重拉档案刷新库存，变动记进 lk_sync_* 和日志文件。
    不核对以往数据。起点那天也重拉，因为上次运行之后那天可能又开了单"""
    started = datetime.now()
    since = since or db.execute("SELECT MAX(billdate) FROM lk_bill").fetchone()[0]
    if not since:
        raise SystemExit("本地还没有单据，先不带 --daily 跑一次全量")
    today = date.today().isoformat()
    print(f"增量更新：{since} ~ {today}", flush=True)

    old_stock = goods_stock(db)
    rows, total = client.fetch_all(
        "cc.erp.bll.report.reportmanager.getdatalist", lambda page, size: bill_list_postdata(since, today, page, size),
    )
    if len(rows) != total:
        raise RuntimeError(f"单据头没拉全：{len(rows)} / {total}")
    known = {billid for (billid,) in db.execute("SELECT billid FROM lk_bill WHERE billdate >= ?", (since,))}
    new_ids = [r["billid"] for r in rows if r["billid"] not in known]
    upsert_bills(db, rows)
    db.execute("INSERT OR REPLACE INTO lk_meta VALUES ('list_at', ?)", (datetime.now().isoformat(timespec="seconds"),))
    db.commit()
    print(f"单据头：{since} 起共 {len(rows)} 张，新增 {len(new_ids)} 张", flush=True)

    save_details(db, client, workers)
    save_masters(db, client)  # 商品档案带 lk361 的当前结存，库存以它为准
    new_stock = goods_stock(db)

    sync_id = db.execute(
        "INSERT INTO lk_sync_log(started_at, date_from, date_to) VALUES (?, ?, ?)",
        (started.isoformat(timespec="seconds"), since, today),
    ).lastrowid
    db.executemany("INSERT INTO lk_sync_bill VALUES (?, ?)", [(sync_id, b) for b in new_ids])

    # 新单据按出入库方向合计的数量（红冲单 qty 本身是负数，正好抵掉原单）；换货单 body0 换出、body1 换入
    bill_qty = dict(db.execute(
        """SELECT l.gid, ROUND(SUM(l.qty * CASE
             WHEN b.billtype IN (501, 602, 706) THEN 1
             WHEN b.billtype IN (502, 601, 705) THEN -1
             WHEN b.billtype = 603 THEN CASE l.body WHEN 'body1' THEN 1 ELSE -1 END
             ELSE 0 END), 4)
           FROM lk_bill_line l JOIN lk_bill b ON b.billid = l.billid
           JOIN lk_sync_bill s ON s.billid = l.billid AND s.sync_id = ?
           WHERE l.gid IS NOT NULL GROUP BY l.gid""",
        (sync_id,),
    ))
    names = {gid: (code, name, spec) for gid, code, name, spec in db.execute(
        "SELECT id, json_extract(json, '$.code'), name, json_extract(json, '$.spec') FROM lk_master WHERE kind = 'goods'")}
    changes = []
    for gid in sorted(set(old_stock) | set(new_stock)):
        old, new = old_stock.get(gid), new_stock.get(gid)
        diff = round((new or 0) - (old or 0), 4)
        if diff:
            code, name, spec = names.get(gid, (None, None, None))
            changes.append((sync_id, gid, code, name, spec, old, new, diff, bill_qty.get(gid)))
    db.executemany(f"INSERT INTO lk_sync_stock VALUES ({', '.join('?' * 9)})", changes)

    failed = db.execute(
        "SELECT COUNT(*) FROM lk_bill b JOIN lk_sync_bill s ON s.billid = b.billid AND s.sync_id = ? WHERE b.detail_at IS NULL",
        (sync_id,),
    ).fetchone()[0]
    db.execute(
        "UPDATE lk_sync_log SET finished_at = ?, new_bills = ?, detail_failed = ?, stock_changed = ? WHERE id = ?",
        (datetime.now().isoformat(timespec="seconds"), len(new_ids), failed, len(changes), sync_id),
    )
    db.commit()

    build_goods(db, procurement_db)  # lk_goods.stock_qty / 最近售价等跟着更新
    write_sync_log(db, sync_id, log_path)
    print(f"完成，用时 {(datetime.now() - started).total_seconds() / 60:.1f} 分钟。日志：{log_path}")


def write_sync_log(db, sync_id, log_path):
    """把这次增量追加到文本日志，同时打印出来"""
    started, date_from, date_to, new_bills, failed, stock_changed = db.execute(
        "SELECT started_at, date_from, date_to, new_bills, detail_failed, stock_changed FROM lk_sync_log WHERE id = ?",
        (sync_id,),
    ).fetchone()
    bills = db.execute(
        """SELECT b.billcode, b.billdate, b.billname, b.ifred, b.partner_name, b.amount, b.line_count
           FROM lk_bill b JOIN lk_sync_bill s ON s.billid = b.billid AND s.sync_id = ?
           ORDER BY b.billdate, b.postdate, b.billcode""",
        (sync_id,),
    ).fetchall()
    by_type = {}
    for bill in bills:
        by_type[bill[2]] = by_type.get(bill[2], 0) + 1
    out = [f"===== {started.replace('T', ' ')}  增量 {date_from} ~ {date_to} ====="]
    out.append(f"新增单据 {new_bills} 张" + (f"（{'，'.join(f'{k} {v}' for k, v in by_type.items())}）" if by_type else "")
               + (f"，{failed} 张明细没拉到，下次运行会补" if failed else ""))
    red = {1: " [已红冲]", 2: " [红冲单]"}
    for code, billdate, name, ifred, partner, amount, lines in bills:
        out.append(f"  {code}  {billdate}  {name}{red.get(ifred, '')}  {partner or '-'}  金额 {amount or 0:g}  {lines or 0} 行")
    out.append(f"库存变动 {stock_changed} 个商品（原 → 新，括号里是本次新单据合计；对不上的标 *，多半是补录了以前日期的单或盘点调整）：")
    for code, name, spec, old, new, diff, bill_qty in db.execute(
        "SELECT code, name, spec, old_qty, new_qty, diff, bill_qty FROM lk_sync_stock WHERE sync_id = ? ORDER BY name, code",
        (sync_id,),
    ):
        mark = "" if bill_qty is not None and round(bill_qty - diff, 4) == 0 else " *"
        out.append(f"  {name or '-'}  {spec or ''}  [{code or '-'}]  {old or 0:g} → {new or 0:g}  ({diff:+g} / 单据 {bill_qty or 0:+g}){mark}")
    text = "\n".join(out) + "\n\n"
    with open(log_path, "a", encoding="utf-8") as f:
        f.write(text)
    print(text, end="")


def show(db, billcode):
    rows = db.execute("SELECT r.data FROM lk_bill b JOIN lk_bill_raw r ON r.billid = b.billid WHERE b.billcode = ?", (billcode,)).fetchall()
    if not rows:
        print(f"没找到 {billcode}（或者明细还没拉）")
        return
    for (data,) in rows:  # 红冲的原单和红冲单单号相同，会有两张
        print(json.dumps(json.loads(zlib.decompress(data)), ensure_ascii=False, indent=1))


def main():
    parser = argparse.ArgumentParser(description="备份 lk361 的单据与档案到本地 SQLite")
    parser.add_argument("--db", default=os.path.join(SCRIPT_DIR, "lk361_archive.db"))
    parser.add_argument("--cookies", default=os.path.join(SCRIPT_DIR, "lk361_cookies.json"))
    parser.add_argument("--workers", type=int, default=4, help="明细并发数（默认 4，别开太大以免被封）")
    parser.add_argument("--limit", type=int, help="这次最多拉多少张明细（试跑用）")
    parser.add_argument("--headed", action="store_true", help="显示浏览器窗口（验证码过不去时手动过）")
    parser.add_argument("--skip-list", action="store_true", help="不重新拉单据头，只补明细")
    parser.add_argument("--daily", action="store_true", help="每日增量：只拉本地最近单据日期之后的新单并刷新库存")
    parser.add_argument("--since", metavar="YYYY-MM-DD", help="配合 --daily：从这天开始拉（默认本地最近的单据日期）")
    parser.add_argument("--sync-log", default=os.path.join(SCRIPT_DIR, "lk361_sync.log"), help="增量日志文件")
    parser.add_argument("--verify", action="store_true", help="只核对数量")
    parser.add_argument("--show", metavar="单号", help="打印某张单的完整原始数据")
    parser.add_argument("--build-goods", action="store_true", help="只重建 lk_goods（不联网）")
    parser.add_argument("--procurement-db", default=os.path.join(SCRIPT_DIR, "..", "procurement.db"),
                        help="新系统数据库，只读，用来统计同编号商品")
    args = parser.parse_args()

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    db = open_db(args.db)
    if args.show:
        show(db, args.show)
        return
    if args.build_goods:
        build_goods(db, args.procurement_db)
        return

    username, password = load_credentials()
    client = Lk361Client(args.cookies, username, password, args.headed)
    if args.verify:
        sys.exit(0 if verify(db, client) else 1)
    if args.daily:
        daily_sync(db, client, args.workers, args.procurement_db, args.sync_log, args.since)
        return

    started = time.time()
    if not args.skip_list:
        save_masters(db, client)
        save_bill_list(db, client)
    save_details(db, client, args.workers, args.limit)
    build_goods(db, args.procurement_db)
    print(f"完成，用时 {(time.time() - started) / 60:.1f} 分钟。数据库：{args.db}")
    if not args.limit:
        verify(db, client)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\n已中断；重新运行会从断点继续")
        sys.exit(130)
