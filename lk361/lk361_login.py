import argparse
import getpass
import json
import os
import platform
import queue
import re
import subprocess
import sys
import threading
import traceback
from datetime import datetime
from types import SimpleNamespace
from urllib.parse import urlencode

import requests
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
from playwright.sync_api import sync_playwright


LOGIN_URL = "https://www.lk361.com/account/logon?salerid=&sourceflag="
ERP_API = "https://erpv4.lk361.com/v_stable/api.cc"
COOKIE_REFRESH_SCRIPT = "lk361-login-cookies.py"
DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/147.0.0.0 Safari/537.36"
)

# 数据列表显示的列定义：(字段名, 显示标题, 列宽)
SALES_COLUMNS = [
    ("billcode",        "单据编号",   180),
    ("postdate",        "过账时间",   140),
    ("phone",           "电话",       120),
    ("addr",            "地址",       220),
    ("contactor",       "联系人",      80),
    ("qty",             "数量",        60),
    ("discountmoney",   "销售额",      80),
    ("costmoney",       "成本",        80),
    ("profit",          "利润",        80),
    ("ifsettled",       "状态",        70),
    ("remark",          "备注",        80),
    ("comment",         "商品摘要",   220),
]

SALES_BILL_DETAIL_COLUMNS = [
    ("gcode",       "商品编号", 110),
    ("gfullname",   "商品名称", 220),
    ("spec",        "规格",     120),
    ("qty",         "数量",      70),
    ("mufullname",  "单位",      70),
    ("price",       "单价",      80),
    ("totalmoney",  "金额",      90),
    ("remark",      "备注",     180),
]


class CookieExpiredError(RuntimeError):
    """本地 cookie 已失效或 ERP 接口返回了未登录响应。"""


def validate_ymd(value):
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError as exc:
        raise argparse.ArgumentTypeError("date must be YYYY-MM-DD") from exc
    return value


def parse_args():
    parser = argparse.ArgumentParser(description="LK361 login with browser verification.")
    parser.add_argument("-u", "--username", default="adminyb", help="login username")
    parser.add_argument("-p", "--password", help="login password")
    parser.add_argument("--headless", action="store_true", default=True)
    parser.add_argument("--headed", dest="headless", action="store_false")
    parser.add_argument("--timeout", type=int, default=60)
    parser.add_argument("--cookies-out", default="lk361_cookies.json")
    parser.add_argument("--cookies-in")
    parser.add_argument("--show-secrets", action="store_true")
    parser.add_argument("--sales-date", type=validate_ymd)
    parser.add_argument("--sales-out", default="lk361_sales_orders.json")
    parser.add_argument("--sales-page", type=int)
    parser.add_argument("--sales-page-size", type=int, default=50)
    parser.add_argument("--sales-bill-types", default="-1")
    parser.add_argument("--sales-billcode", help="query one sales bill detail by bill code")
    parser.add_argument("--sales-bill-date", type=validate_ymd, help="date for --sales-billcode; defaults to date parsed from bill code")
    parser.add_argument("--sales-bill-detail-out", default="lk361_sales_bill_detail.json")
    parser.add_argument("--ui", action="store_true")
    return parser.parse_args()


def browser_login(username, password, headless=True, timeout=60):
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=headless,
            args=["--disable-blink-features=AutomationControlled"],
        )
        context = browser.new_context(
            user_agent=DEFAULT_USER_AGENT,
            viewport={"width": 1366, "height": 768},
            locale="zh-CN",
            timezone_id="Asia/Shanghai",
        )
        context.add_init_script("Object.defineProperty(navigator, 'webdriver', {get: () => undefined})")
        page = context.new_page()
        auth_request = {}

        def capture_auth_request(request):
            if "/account/auth" not in request.url:
                return
            post_data = request.post_data or ""
            auth_request.update({
                "url": request.url,
                "method": request.method,
                "headers": dict(request.headers),
                "post_data": post_data,
            })

        page.on("request", capture_auth_request)
        page.goto(LOGIN_URL, wait_until="domcontentloaded")
        try:
            page.locator("input.cancel").click(timeout=3000)
        except PlaywrightTimeoutError:
            pass

        page.locator("#username").fill(username)
        page.locator("#pwd").fill(password)
        page.locator("#btn_login").click()

        try:
            page.wait_for_url(
                "https://erpv4.lk361.com/**",
                wait_until="domcontentloaded",
                timeout=timeout * 1000,
            )
        except PlaywrightTimeoutError as exc:
            error_text = ""
            try:
                error_text = " ".join(
                    text.strip()
                    for text in page.locator(".login-error").all_inner_texts()
                    if text.strip()
                )
            except Exception:
                pass
            current_url = page.url
            browser.close()
            detail = f" Login error: {error_text}" if error_text else ""
            headless_hint = (
                " Headless login may be blocked by captcha/manual verification; "
                "run with --headed or uncheck headless to refresh cookies manually."
                if headless else ""
            )
            raise RuntimeError(
                f"login did not reach ERP page within {timeout}s. current_url={current_url}.{detail}{headless_hint}"
            ) from exc

        page.wait_for_load_state("domcontentloaded")
        page.wait_for_timeout(3000)
        cookies = context.cookies()
        final_url = page.url
        browser.close()
        return final_url, cookies, auth_request

def session_from_cookies(cookies):
    session = requests.Session()
    session.headers.update({
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept": "*/*",
        "X-Requested-With": "XMLHttpRequest",
    })
    for cookie in cookies:
        session.cookies.set(
            cookie["name"], cookie["value"],
            domain=cookie.get("domain"), path=cookie.get("path", "/"),
        )
    return session


def load_cookies(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def get_cookie_value(cookies, name, domain_contains=None):
    for cookie in cookies:
        if cookie.get("name") != name:
            continue
        if domain_contains and domain_contains not in cookie.get("domain", ""):
            continue
        return cookie.get("value")
    return None


def parse_erp_json(response):
    try:
        payload = response.json()
    except ValueError as exc:
        body_head = response.text[:200].strip().lower()
        if response.url.lower().find("account/logon") >= 0 or "<html" in body_head:
            raise CookieExpiredError("本地 cookie 已过期，ERP 返回了登录页") from exc
        raise
    if payload.get("type") == "normal":
        return payload.get("data")
    msg = payload.get("msg") or "ERP API returned an error"
    if is_cookie_expired_message(msg):
        raise CookieExpiredError(f"本地 cookie 已过期：{msg}")
    raise RuntimeError(f"{msg} reqid={payload.get('reqid', '')}".strip())


def is_cookie_expired_message(message):
    lowered = str(message).lower()
    expired_keywords = (
        "login", "logon", "session", "cookie", "tok",
        "未登录", "登录", "登陆", "超时", "过期", "失效", "请重新",
    )
    return any(keyword in lowered for keyword in expired_keywords)


def call_erp_api(session, tok, session_id, method, postdata=None, pagetype="crmoa"):
    query = {
        "___method": method,
        "pagetype": pagetype,
        "from": "allinoneclient",
        "platform": "pc",
        "s": session_id,
        "tok": tok,
    }
    url = f"{ERP_API}?{urlencode(query)}"
    response = session.post(
        url,
        data={"__postdata": json.dumps(postdata or {}, ensure_ascii=False, separators=(",", ":"))},
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "Referer": "https://erpv4.lk361.com/indexvip.html",
        },
        timeout=30,
    )
    response.raise_for_status()
    return response


def build_sales_history_postdata(sales_date, page=0, page_size=50, bill_types="-1"):
    selected_bill_types = {item.strip() for item in str(bill_types).split(",") if item.strip()}
    include_all = not selected_bill_types or "-1" in selected_bill_types
    return {
        "reportparam": {
            "orders": "", "parid": 0, "pagetype": "erp",
            "displaytype": "tree", "pagerow": page_size, "pagenumber": page,
        },
        "conditionparam": {
            "begindate": sales_date, "enddate": sales_date,
            "dfullname": "", "cfullname": "", "sinoutfullname": "",
            "ifsettled": "-1", "fromsys": "-1", "billcode": "",
            "indexcontactor": "", "orderbillcode": "", "remark": "",
            "billtypes": bill_types, "ifred": "false", "pageid": "sale_history",
            "bill601": include_all or "601" in selected_bill_types,
            "bill602": include_all or "602" in selected_bill_types,
            "bill603": include_all or "603" in selected_bill_types,
            "bill607": include_all or "607" in selected_bill_types,
            "billtype": "2002", "couid": "", "coufullname": "",
        },
    }


def fetch_sales_history_page(session, tok, session_id, sales_date, page=0, page_size=50, bill_types="-1"):
    response = call_erp_api(
        session=session, tok=tok, session_id=session_id,
        method="cc.erp.bll.report.reportmanager.getdatalist",
        postdata=build_sales_history_postdata(sales_date, page, page_size, bill_types),
        pagetype="erp",
    )
    return parse_erp_json(response)


def fetch_sales_history(session, tok, session_id, sales_date, page=None, page_size=50, bill_types="-1"):
    if page is not None:
        return fetch_sales_history_page(session, tok, session_id, sales_date, page, page_size, bill_types)

    first_page = fetch_sales_history_page(session, tok, session_id, sales_date, 0, page_size, bill_types)
    if not isinstance(first_page, dict):
        return first_page

    datasource = first_page.get("datasource")
    row_count = first_page.get("rowcount")
    if not isinstance(datasource, list) or not isinstance(row_count, int):
        return first_page

    all_rows = list(datasource)
    next_page = 1
    while len(all_rows) < row_count:
        page_data = fetch_sales_history_page(session, tok, session_id, sales_date, next_page, page_size, bill_types)
        rows = page_data.get("datasource") if isinstance(page_data, dict) else None
        if not rows:
            break
        all_rows.extend(rows)
        next_page += 1

    first_page["datasource"] = all_rows
    return first_page


def infer_sales_bill_date(billcode):
    match = re.search(r"-(\d{8})-", billcode or "")
    if not match:
        return None
    raw_date = match.group(1)
    return f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:]}"


def infer_sales_bill_types(billcode, default="-1"):
    prefix = (billcode or "").strip().upper().split("-", 1)[0]
    prefix_bill_types = {
        "XSCKD": "601",
        "XSTHD": "602",
    }
    return prefix_bill_types.get(prefix, default)


def find_sales_bill_by_code(session, tok, session_id, billcode, sales_date=None, page_size=20, bill_types="-1"):
    sales_date = sales_date or infer_sales_bill_date(billcode)
    if not sales_date:
        raise ValueError("sales_date is required when it cannot be parsed from billcode")

    postdata = build_sales_history_postdata(sales_date, page=0, page_size=page_size, bill_types=bill_types)
    postdata["conditionparam"]["billcode"] = billcode
    response = call_erp_api(
        session=session, tok=tok, session_id=session_id,
        method="cc.erp.bll.report.reportmanager.getdatalist",
        postdata=postdata,
        pagetype="erp",
    )
    data = parse_erp_json(response)
    rows = data.get("datasource") if isinstance(data, dict) else None
    if not rows:
        raise RuntimeError(f"未找到销售单号：{billcode}")

    exact_rows = [row for row in rows if str(row.get("billcode", "")).strip() == billcode]
    return exact_rows[0] if exact_rows else rows[0]


def fetch_sales_bill_detail(session, tok, session_id, billid, billtype):
    response = call_erp_api(
        session=session, tok=tok, session_id=session_id,
        method="cc.erp.bll.bill.billbllmanager.getfulldata",
        postdata={"billid": billid, "billtype": billtype},
        pagetype="erp",
    )
    return parse_erp_json(response)


def fetch_sales_bill_detail_by_code(
    session, tok, session_id, billcode, sales_date=None, page_size=20, bill_types="-1",
):
    bill_row = find_sales_bill_by_code(
        session=session, tok=tok, session_id=session_id,
        billcode=billcode, sales_date=sales_date,
        page_size=page_size, bill_types=bill_types,
    )
    detail = fetch_sales_bill_detail(
        session=session, tok=tok, session_id=session_id,
        billid=bill_row["billid"], billtype=bill_row["billtype"],
    )
    if isinstance(detail, dict):
        detail["_query_bill_row"] = bill_row
    return detail


def build_stock_query_postdata(options, page=0):
    stock_code = (getattr(options, "stock_code", "") or "").strip()
    stock_gcode = (getattr(options, "stock_gcode", "") or "").strip()
    keywords = stock_code or stock_gcode or (getattr(options, "stock_keywords", "") or "").strip()
    return {
        "reportparam": {
            "orders": "",
            "parid": int(getattr(options, "stock_category_id", 0) or 0),
            "pagetype": "erp",
            "displaytype": "tree",
            "pagerow": int(getattr(options, "stock_page_size", 50) or 50),
            "pagenumber": page,
        },
        "conditionparam": {
            "sid": getattr(options, "stock_warehouse_id", "") or "",
            "sfullname": getattr(options, "stock_warehouse_name", "") or "",
            "gfullname": stock_code,
            "dfullname1": "",
            "did1": "",
            "showtree": bool(getattr(options, "stock_show_tree", False)),
            "showqtytype": "-1",
            "isexchange": "-1",
            "showstop": getattr(options, "stock_show_stop", "2") or "2",
            "shownotused": str(bool(getattr(options, "stock_show_unused", False))).lower(),
            "brandid": getattr(options, "stock_brand_id", "") or "",
            "keywords": keywords,
            "showstopstatus": "0",
            "brandname": getattr(options, "stock_brand_name", "") or "",
            "showcansaleqtytype": "-1",
            "showrealqtyqtytype": "-1",
            "pagetype": "erp",
            "pageid": "stock_select",
            "billtype": "2501",
            "usedeal1": 0,
            "usedeal2": 0,
            "usedeal3": 0,
        },
    }


def filter_stock_exact_code(stock_data, options):
    if not getattr(options, "stock_exact_code", False) or not isinstance(stock_data, dict):
        return stock_data
    datasource = stock_data.get("datasource")
    if not isinstance(datasource, list):
        return stock_data

    stock_code = (getattr(options, "stock_code", "") or "").strip()
    stock_gcode = (getattr(options, "stock_gcode", "") or "").strip()
    if not stock_code and not stock_gcode:
        return stock_data

    filtered_rows = [
        row for row in datasource
        if (stock_code and str(row.get("gfullname", "")).strip() == stock_code)
        or (stock_gcode and str(row.get("gcode", "")).strip() == stock_gcode)
        or (stock_gcode and str(row.get("gid", "")).strip() == stock_gcode)
    ]
    stock_data["datasource"] = filtered_rows
    stock_data["rowcount"] = len(filtered_rows)
    return stock_data


def fetch_stock_query_page(session, tok, session_id, options, page=0):
    response = call_erp_api(
        session=session, tok=tok, session_id=session_id,
        method="cc.erp.bll.report.reportmanager.getdatalist",
        postdata=build_stock_query_postdata(options, page),
        pagetype="erp",
    )
    return parse_erp_json(response)


def fetch_stock_query(session, tok, session_id, options):
    page = int(getattr(options, "stock_page", 0) or 0)
    first_page = fetch_stock_query_page(session, tok, session_id, options, page)
    if not getattr(options, "stock_fetch_all", False) or not isinstance(first_page, dict):
        return filter_stock_exact_code(first_page, options)

    datasource = first_page.get("datasource")
    row_count = first_page.get("rowcount")
    if not isinstance(datasource, list) or not isinstance(row_count, int):
        return first_page

    all_rows = list(datasource)
    next_page = page + 1
    while len(all_rows) < row_count:
        page_data = fetch_stock_query_page(session, tok, session_id, options, next_page)
        rows = page_data.get("datasource") if isinstance(page_data, dict) else None
        if not rows:
            break
        all_rows.extend(rows)
        next_page += 1

    first_page["datasource"] = all_rows
    return filter_stock_exact_code(first_page, options)


def get_erp_session_from_cookies(cookies):
    tok = get_cookie_value(cookies, "tok", "erpv4.lk361.com") or get_cookie_value(cookies, "tok")
    session_id = get_cookie_value(cookies, "s", "erpv4.lk361.com") or get_cookie_value(cookies, "s")
    if not tok or not session_id:
        raise CookieExpiredError("本地 cookie 文件里没有找到 erpv4.lk361.com 的 tok/s，请重新登录")
    return session_from_cookies(cookies), tok, session_id


def refresh_cookies_with_script(args, cookies_path):
    script_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), COOKIE_REFRESH_SCRIPT)
    if not os.path.exists(script_path):
        raise RuntimeError(f"找不到 cookie 刷新脚本：{script_path}")
    print("cookie_expired=true", file=sys.stderr)
    command = [
        sys.executable, script_path,
        "--username", args.username,
        "--timeout", str(args.timeout),
        "--cookies-out", cookies_path,
    ]
    if args.password:
        command.extend(["--password", args.password])
    if args.headless:
        command.append("--headless")
    result = subprocess.run(command, check=False)
    if result.returncode != 0:
        raise RuntimeError(f"{COOKIE_REFRESH_SCRIPT} 执行失败，退出码：{result.returncode}")


def load_or_refresh_cookie_session(args, cookies, final_url):
    session, tok, session_id = get_erp_session_from_cookies(cookies)
    try:
        login_status = fetch_login_status(session, tok, session_id)
        return final_url, cookies, session, tok, session_id, login_status
    except (CookieExpiredError, requests.RequestException) as exc:
        if not args.cookies_in:
            raise
        print(f"cookie_refresh_reason={exc}", file=sys.stderr)
        refresh_cookies_with_script(args, args.cookies_in)
        refreshed_cookies = load_cookies(args.cookies_in)
        refreshed_session, refreshed_tok, refreshed_session_id = get_erp_session_from_cookies(refreshed_cookies)
        login_status = fetch_login_status(refreshed_session, refreshed_tok, refreshed_session_id)
        return (
            "<refreshed from cookies>",
            refreshed_cookies, refreshed_session,
            refreshed_tok, refreshed_session_id, login_status,
        )


def fetch_login_status(session, tok, session_id):
    response = call_erp_api(
        session=session, tok=tok, session_id=session_id,
        method="CC.ERP.BLL.API.MessageServer.GetLoginStatusForDesktop",
        postdata={}, pagetype="crmoa",
    )
    return parse_erp_json(response)


def save_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def refresh_cookies_direct(username, password, headless, timeout, cookies_path, log):
    if not password:
        raise RuntimeError("cookie 已过期，请在 UI 里输入密码后重试")
    if headless:
        log("正在重新获取cookie...(headless)")
    else:
        log("正在打开浏览器重新登录，请按页面提示完成人机验证...")
    final_url, cookies, _auth_request = browser_login(username, password, headless, timeout)
    save_json(cookies_path, cookies)
    log(f"cookie 已刷新并保存到 {cookies_path}")
    return final_url, cookies


def export_sales_data_from_options(options, log=print):
    sales_date = validate_ymd(options.sales_date)
    cookies_path = options.cookies_in or options.cookies_out or "lk361_cookies.json"
    final_url = "<loaded from cookies>"

    if os.path.exists(cookies_path):
        log(f"读取 cookie：{cookies_path}")
        cookies = load_cookies(cookies_path)
    else:
        log(f"未找到 cookie 文件：{cookies_path}")
        final_url, cookies = refresh_cookies_direct(
            options.username, options.password, options.headless,
            options.timeout, cookies_path, log,
        )

    try:
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        fetch_login_status(session, tok, session_id)
    except (CookieExpiredError, requests.RequestException) as exc:
        log(f"cookie 不可用：{exc}")
        final_url, cookies = refresh_cookies_direct(
            options.username, options.password, options.headless,
            options.timeout, cookies_path, log,
        )
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        fetch_login_status(session, tok, session_id)

    log("登录状态校验成功")

    try:
        log(f"开始抓取销售数据：{sales_date}")
        sales_data = fetch_sales_history(
            session=session, tok=tok, session_id=session_id,
            sales_date=sales_date, page=options.sales_page,
            page_size=options.sales_page_size, bill_types=options.sales_bill_types,
        )
    except CookieExpiredError as exc:
        log(f"抓取时 cookie 过期：{exc}")
        _final_url, cookies = refresh_cookies_direct(
            options.username, options.password, options.headless,
            options.timeout, cookies_path, log,
        )
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        sales_data = fetch_sales_history(
            session=session, tok=tok, session_id=session_id,
            sales_date=sales_date, page=options.sales_page,
            page_size=options.sales_page_size, bill_types=options.sales_bill_types,
        )

    save_json(options.sales_out, sales_data)
    datasource = sales_data.get("datasource") if isinstance(sales_data, dict) else None
    rows = len(datasource) if isinstance(datasource, list) else 0
    row_count = sales_data.get("rowcount") if isinstance(sales_data, dict) else None
    log(f"sales_date={sales_date}  rows={rows}" + (f"  rowcount={row_count}" if row_count else ""))
    log(f"sales_saved={options.sales_out}")
    return sales_data


def export_sales_bill_detail_from_options(options, log=print):
    billcode = (getattr(options, "sales_billcode", "") or "").strip()
    if not billcode:
        raise ValueError("请输入销售单号")

    cookies_path = options.cookies_in or options.cookies_out or "lk361_cookies.json"
    sales_date = (
        (getattr(options, "sales_bill_date", "") or "").strip()
        or infer_sales_bill_date(billcode)
        or (getattr(options, "sales_date", "") or "").strip()
    )
    if sales_date:
        validate_ymd(sales_date)

    if os.path.exists(cookies_path):
        log(f"读取 cookie：{cookies_path}")
        cookies = load_cookies(cookies_path)
    else:
        log(f"未找到 cookie 文件：{cookies_path}")
        _final_url, cookies = refresh_cookies_direct(
            options.username, options.password, options.headless,
            options.timeout, cookies_path, log,
        )

    try:
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        fetch_login_status(session, tok, session_id)
    except (CookieExpiredError, requests.RequestException) as exc:
        log(f"cookie 不可用：{exc}")
        _final_url, cookies = refresh_cookies_direct(
            options.username, options.password, options.headless,
            options.timeout, cookies_path, log,
        )
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        fetch_login_status(session, tok, session_id)

    log("登录状态校验成功")
    log(f"开始查询销售单详情：{billcode}")

    try:
        detail_data = fetch_sales_bill_detail_by_code(
            session=session, tok=tok, session_id=session_id,
            billcode=billcode, sales_date=sales_date,
            page_size=int(getattr(options, "sales_page_size", 50) or 50),
            bill_types=infer_sales_bill_types(billcode),
        )
    except CookieExpiredError as exc:
        log(f"查询销售单详情时 cookie 过期：{exc}")
        _final_url, cookies = refresh_cookies_direct(
            options.username, options.password, options.headless,
            options.timeout, cookies_path, log,
        )
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        detail_data = fetch_sales_bill_detail_by_code(
            session=session, tok=tok, session_id=session_id,
            billcode=billcode, sales_date=sales_date,
            page_size=int(getattr(options, "sales_page_size", 50) or 50),
            bill_types=infer_sales_bill_types(billcode),
        )

    save_json(options.sales_bill_detail_out, detail_data)
    header = detail_data.get("header") if isinstance(detail_data, dict) else None
    body0 = detail_data.get("body0") if isinstance(detail_data, dict) else None
    rows = body0.get("datasource") if isinstance(body0, dict) else None
    if isinstance(header, dict):
        log(f"sales_billid={header.get('billid')}  billtype={header.get('billtype')}")
    if isinstance(rows, list):
        log(f"sales_bill_detail_rows={len(rows)}")
    log(f"sales_bill_detail_saved={options.sales_bill_detail_out}")
    return detail_data


# ─────────────────────────────────────────────────────────────────────────────
#  中文字体加载
# ─────────────────────────────────────────────────────────────────────────────

def export_stock_data_from_options(options, log=print):
    cookies_path = options.cookies_in or options.cookies_out or "lk361_cookies.json"

    if os.path.exists(cookies_path):
        log(f"读取 cookie：{cookies_path}")
        cookies = load_cookies(cookies_path)
    else:
        log(f"未找到 cookie 文件：{cookies_path}")
        _final_url, cookies = refresh_cookies_direct(
            options.username, options.password, options.headless,
            options.timeout, cookies_path, log,
        )

    try:
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        fetch_login_status(session, tok, session_id)
    except (CookieExpiredError, requests.RequestException) as exc:
        log(f"cookie 不可用：{exc}")
        _final_url, cookies = refresh_cookies_direct(
            options.username, options.password, options.headless,
            options.timeout, cookies_path, log,
        )
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        fetch_login_status(session, tok, session_id)

    stock_code = (getattr(options, "stock_code", "") or "").strip()
    log("登录状态校验成功")
    log("开始查询库存" + (f"：{stock_code}" if stock_code else ""))

    try:
        stock_data = fetch_stock_query(session, tok, session_id, options)
    except CookieExpiredError as exc:
        log(f"查询库存时 cookie 过期：{exc}")
        _final_url, cookies = refresh_cookies_direct(
            options.username, options.password, options.headless,
            options.timeout, cookies_path, log,
        )
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        stock_data = fetch_stock_query(session, tok, session_id, options)

    save_json(options.stock_out, stock_data)
    datasource = stock_data.get("datasource") if isinstance(stock_data, dict) else None
    rows = len(datasource) if isinstance(datasource, list) else 0
    row_count = stock_data.get("rowcount") if isinstance(stock_data, dict) else None
    sumdata = stock_data.get("sumdatasource") if isinstance(stock_data, dict) else None
    log(f"stock_rows={rows}" + (f"  rowcount={row_count}" if row_count is not None else ""))
    if isinstance(sumdata, dict):
        log(
            "stock_qty={qty}  cansaleqty={cansaleqty}  costmoney={costmoney}".format(
                qty=sumdata.get("qty", 0),
                cansaleqty=sumdata.get("cansaleqty", 0),
                costmoney=sumdata.get("costmoney", 0),
            )
        )
    log(f"stock_saved={options.stock_out}")
    return stock_data


def _load_chinese_font(dpg):
    """尝试加载系统中文字体，解决 Dear PyGui 中文乱码问题。"""
    system = platform.system()
    candidates = []
    if system == "Windows":
        candidates = [
            r"C:\Windows\Fonts\msyh.ttc",
            r"C:\Windows\Fonts\msjh.ttc",
            r"C:\Windows\Fonts\simhei.ttf",
            r"C:\Windows\Fonts\simsun.ttc",
        ]
    elif system == "Darwin":
        candidates = [
            "/System/Library/Fonts/STHeiti Light.ttc",
            "/System/Library/Fonts/PingFang.ttc",
            "/Library/Fonts/Arial Unicode MS.ttf",
        ]
    else:
        candidates = [
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
            "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
            "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
            "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
        ]

    font_path = next((p for p in candidates if os.path.exists(p)), None)
    if not font_path:
        print("[警告] 未找到中文字体，UI 中文可能显示乱码。")
        return

    with dpg.font_registry():
        font = dpg.add_font(font_path, 16, tag="cn_font")
        dpg.add_font_range_hint(dpg.mvFontRangeHint_Chinese_Full, parent="cn_font")
        dpg.bind_font("cn_font")


# ─────────────────────────────────────────────────────────────────────────────
#  销售数据解析工具函数
# ─────────────────────────────────────────────────────────────────────────────

def parse_sales_json(path):
    """读取销售 JSON 文件，返回 (datasource, sumdatasource, error_msg)。"""
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception as exc:
        return None, None, f"读取文件失败：{exc}"
    datasource = data.get("datasource")
    sumdatasource = data.get("sumdatasource")
    if not isinstance(datasource, list):
        return None, None, "JSON 格式错误：缺少 datasource 列表"
    return datasource, sumdatasource, None


def format_cell(row, key):
    """将单元格原始值转为显示字符串。"""
    val = row.get(key, "")
    if val is None or val == "":
        return ""
    if key == "postdate":
        try:
            return str(val)[11:16]
        except Exception:
            return str(val)
    if key in ("discountmoney", "costmoney", "profit"):
        try:
            return f"{float(val):,.2f}"
        except Exception:
            pass
    if key == "qty":
        try:
            v = float(val)
            return str(int(v)) if v == int(v) else str(v)
        except Exception:
            pass
    if key == "comment":
        s = str(val)
        return s[:28] + "…" if len(s) > 28 else s
    return str(val)


# ─────────────────────────────────────────────────────────────────────────────
#  UI 主函数
# ─────────────────────────────────────────────────────────────────────────────

def run_ui(initial_args):
    try:
        import dearpygui.dearpygui as dpg
    except ImportError as exc:
        raise RuntimeError("未安装 dearpygui，请先运行：pip install dearpygui") from exc

    event_queue = queue.Queue()
    worker_state = {"thread": None}
    loaded_rows_state = {"rows": [], "sum": None}

    # ── 日志 ─────────────────────────────────────────────────────────────────
    def enqueue_log(message):
        timestamp = datetime.now().strftime("%H:%M:%S")
        event_queue.put(("log", f"[{timestamp}] {message}"))

    def log_append(msg):
        current = dpg.get_value("log_box")
        dpg.set_value("log_box", f"{current}\n{msg}" if current else msg)

    # ── 数据展示 ─────────────────────────────────────────────────────────────
    def render_table(rows, sumdatasource=None):
        """重新渲染数据表格。"""
        if dpg.does_item_exist("sales_table"):
            dpg.delete_item("sales_table")

        row_count = len(rows)
        total_sales = sum(r.get("discountmoney", 0) or 0 for r in rows)
        total_cost = sum(r.get("costmoney", 0) or 0 for r in rows)
        total_profit = sum(r.get("profit", 0) or 0 for r in rows)
        profit_rate = (total_profit / total_sales * 100) if total_sales else 0

        summary = (
            f"共 {row_count} 笔  |  "
            f"销售额 ¥{total_sales:,.2f}  |  "
            f"成本 ¥{total_cost:,.2f}  |  "
            f"利润 ¥{total_profit:,.2f}  |  "
            f"利润率 {profit_rate:.1f}%"
        )
        dpg.set_value("summary_text", summary)

        with dpg.table(
            tag="sales_table",
            parent="table_container",
            header_row=True,
            borders_innerH=True,
            borders_outerH=True,
            borders_innerV=True,
            borders_outerV=True,
            scrollX=True,
            scrollY=True,
            freeze_rows=1,
            resizable=True,
            height=320,
            policy=dpg.mvTable_SizingFixedFit,
        ):
            for _field, title, width in SALES_COLUMNS:
                dpg.add_table_column(label=title, width=width, width_fixed=True)

            for row in rows:
                profit = row.get("profit", 0) or 0
                with dpg.table_row():
                    for field, _title, _w in SALES_COLUMNS:
                        cell_text = format_cell(row, field)
                        if field == "profit":
                            color = (100, 220, 120) if profit >= 0 else (220, 80, 80)
                            dpg.add_text(cell_text, color=color)
                        else:
                            dpg.add_text(cell_text)

    def load_and_display_json(path):
        """解析指定 JSON 文件并刷新表格。"""
        if not path or not os.path.exists(path):
            dpg.set_value("summary_text", f"文件不存在：{path}")
            return
        rows, sumdatasource, err = parse_sales_json(path)
        if err:
            dpg.set_value("summary_text", err)
            log_append(f"[解析失败] {err}")
            return
        loaded_rows_state["rows"] = rows
        loaded_rows_state["sum"] = sumdatasource
        dpg.set_value("data_filter", "")
        render_table(rows, sumdatasource)
        log_append(f"[数据加载] {path}  共 {len(rows)} 笔记录")

    def on_load_json_clicked():
        path = dpg.get_value("json_path").strip()
        load_and_display_json(path)

    def get_sales_bill_detail_rows(data):
        if not isinstance(data, dict):
            return []
        body0 = data.get("body0")
        datasource = body0.get("datasource") if isinstance(body0, dict) else None
        return datasource if isinstance(datasource, list) else []

    def get_sales_bill_detail_header(data):
        if not isinstance(data, dict):
            return {}
        header = data.get("header")
        return header if isinstance(header, dict) else {}

    def render_sales_bill_detail_header(header):
        contactor = format_cell(header, "contactor")
        phone = format_cell(header, "phone")
        addr = format_cell(header, "addr")
        remark = format_cell(header, "remark")
        totalmoney = format_cell(header, "totalmoney")
        dpg.set_value("sales_bill_detail_header_contactor", contactor or "-")
        dpg.set_value("sales_bill_detail_header_phone", phone or "-")
        dpg.set_value("sales_bill_detail_header_addr", addr or "-")
        dpg.set_value("sales_bill_detail_header_remark", remark or "-")
        dpg.set_value("sales_bill_detail_header_totalmoney", totalmoney or "-")

    def render_sales_bill_detail_table(rows):
        if dpg.does_item_exist("sales_bill_detail_table_container"):
            dpg.delete_item("sales_bill_detail_table_container", children_only=True)
        with dpg.group(parent="sales_bill_detail_table_container"):
            if not rows:
                dpg.add_text("暂无销售单详情数据", color=(140, 140, 140))
                return
            with dpg.table(
                header_row=True,
                borders_innerH=True,
                borders_outerH=True,
                borders_innerV=True,
                borders_outerV=True,
                scrollX=True,
                scrollY=True,
                freeze_rows=1,
                resizable=True,
                height=320,
                policy=dpg.mvTable_SizingFixedFit,
            ):
                for _field, title, width in SALES_BILL_DETAIL_COLUMNS:
                    dpg.add_table_column(label=title, width=width, width_fixed=True)
                for row in rows:
                    with dpg.table_row():
                        for field, _title, _width in SALES_BILL_DETAIL_COLUMNS:
                            dpg.add_text(format_cell(row, field))

    def load_and_display_sales_bill_detail_json(path):
        if not path or not os.path.exists(path):
            dpg.set_value("sales_bill_detail_summary", f"文件不存在：{path}")
            return
        try:
            data = load_cookies(path)
        except Exception as exc:
            dpg.set_value("sales_bill_detail_summary", f"解析失败：{exc}")
            log_append(f"[销售单详情解析失败] {exc}")
            return
        rows = get_sales_bill_detail_rows(data)
        header = get_sales_bill_detail_header(data)
        render_sales_bill_detail_header(header)
        render_sales_bill_detail_table(rows)
        dpg.set_value("sales_bill_detail_summary", f"明细 {len(rows)} 行")
        log_append(f"[销售单详情加载] {path}  共 {len(rows)} 行明细")

    def on_stock_query_clicked():
        enqueue_log("库存查询功能界面已预留，具体查询逻辑尚未接入。")

    def on_filter_changed(sender, app_data):
        keyword = str(app_data).strip().lower()
        rows = loaded_rows_state["rows"]
        if not keyword:
            render_table(rows, loaded_rows_state["sum"])
            return
        filtered = [
            row for row in rows
            if keyword in " ".join(str(v) for v in row.values()).lower()
        ]
        render_table(filtered)

    # ── 抓取任务 ─────────────────────────────────────────────────────────────
    def make_options():
        sales_date = dpg.get_value("sales_date").strip()
        sales_out = dpg.get_value("sales_out").strip() or f"lk361_sales_{sales_date}.json"
        cookies_path = dpg.get_value("cookies_path").strip() or "lk361_cookies.json"
        return SimpleNamespace(
            username=dpg.get_value("username").strip() or "adminyb",
            password=dpg.get_value("password"),
            headless=dpg.get_value("headless"),
            timeout=int(dpg.get_value("timeout")),
            cookies_in=cookies_path,
            cookies_out=cookies_path,
            sales_date=sales_date,
            sales_out=sales_out,
            sales_page=None,
            sales_page_size=int(dpg.get_value("sales_page_size")),
            sales_bill_types=dpg.get_value("sales_bill_types").strip() or "-1",
        )

    def make_stock_options():
        cookies_path = dpg.get_value("cookies_path").strip() or "lk361_cookies.json"
        stock_out = dpg.get_value("stock_out").strip() or "lk361_stock.json"
        return SimpleNamespace(
            username=dpg.get_value("username").strip() or "adminyb",
            password=dpg.get_value("password"),
            headless=dpg.get_value("headless"),
            timeout=int(dpg.get_value("timeout")),
            cookies_in=cookies_path,
            cookies_out=cookies_path,
            stock_code=dpg.get_value("stock_code").strip(),
            stock_gcode="",
            stock_keywords="",
            stock_exact_code=dpg.get_value("stock_exact_code"),
            stock_fetch_all=dpg.get_value("stock_fetch_all"),
            stock_page=0,
            stock_page_size=int(dpg.get_value("stock_page_size")),
            stock_category_id=0,
            stock_warehouse_id="",
            stock_warehouse_name="",
            stock_show_tree=False,
            stock_show_unused=False,
            stock_show_stop="2",
            stock_brand_id="",
            stock_brand_name="",
            stock_out=stock_out,
        )

    def make_sales_bill_detail_options():
        cookies_path = dpg.get_value("cookies_path").strip() or "lk361_cookies.json"
        billcode = dpg.get_value("sales_billcode").strip()
        detail_out = dpg.get_value("sales_bill_detail_out").strip()
        if not detail_out and billcode:
            safe_billcode = re.sub(r"[^0-9A-Za-z_.-]+", "_", billcode)
            detail_out = f"lk361_bill_detail_{safe_billcode}.json"
        return SimpleNamespace(
            username=dpg.get_value("username").strip() or "adminyb",
            password=dpg.get_value("password"),
            headless=dpg.get_value("headless"),
            timeout=int(dpg.get_value("timeout")),
            cookies_in=cookies_path,
            cookies_out=cookies_path,
            sales_date=dpg.get_value("sales_date").strip(),
            sales_billcode=billcode,
            sales_bill_date=dpg.get_value("sales_bill_date").strip(),
            sales_bill_detail_out=detail_out or "lk361_sales_bill_detail.json",
            sales_page_size=int(dpg.get_value("sales_page_size")),
            sales_bill_types=infer_sales_bill_types(billcode),
        )

    def worker(options):
        try:
            export_sales_data_from_options(options, log=enqueue_log)
            event_queue.put(("done", "✔ 抓取完成"))
            event_queue.put(("autoload", options.sales_out))
        except Exception:
            event_queue.put(("log", traceback.format_exc()))
            event_queue.put(("done", "✘ 抓取失败"))

    def stock_worker(options):
        try:
            export_stock_data_from_options(options, log=enqueue_log)
            event_queue.put(("stock_done", "库存查询完成"))
        except Exception:
            event_queue.put(("log", traceback.format_exc()))
            event_queue.put(("stock_done", "库存查询失败"))

    def sales_bill_detail_worker(options):
        try:
            export_sales_bill_detail_from_options(options, log=enqueue_log)
            event_queue.put(("sales_bill_detail_done", "销售单详情查询完成"))
            event_queue.put(("sales_bill_detail_autoload", options.sales_bill_detail_out))
        except Exception:
            event_queue.put(("log", traceback.format_exc()))
            event_queue.put(("sales_bill_detail_done", "销售单详情查询失败"))

    def start_fetch():
        if worker_state["thread"] and worker_state["thread"].is_alive():
            enqueue_log("已有任务正在运行，请等待完成后再试")
            return
        try:
            options = make_options()
            validate_ymd(options.sales_date)
        except Exception as exc:
            enqueue_log(f"参数错误：{exc}")
            return
        dpg.set_value("sales_out", options.sales_out)
        dpg.set_value("json_path", options.sales_out)
        dpg.configure_item("start_button", enabled=False)
        dpg.set_value("status_text", "⏳ 运行中...")
        enqueue_log(f"任务启动，日期：{options.sales_date}")
        thread = threading.Thread(target=worker, args=(options,), daemon=True)
        worker_state["thread"] = thread
        thread.start()

    def on_sales_bill_detail_clicked():
        if worker_state["thread"] and worker_state["thread"].is_alive():
            enqueue_log("已有任务正在运行，请等待完成后再试")
            return
        try:
            options = make_sales_bill_detail_options()
        except Exception as exc:
            enqueue_log(f"销售单详情参数错误：{exc}")
            return
        if not options.sales_billcode:
            enqueue_log("请输入销售单号后再查询详情")
            return
        if options.sales_bill_date:
            try:
                validate_ymd(options.sales_bill_date)
            except Exception as exc:
                enqueue_log(f"销售单日期格式错误：{exc}")
                return
        dpg.set_value("sales_bill_detail_billtype_hint", options.sales_bill_types)
        dpg.set_value("sales_bill_detail_out", options.sales_bill_detail_out)
        dpg.configure_item("sales_bill_detail_button", enabled=False)
        dpg.set_value("status_text", "销售单详情查询中...")
        enqueue_log(f"销售单详情查询启动：{options.sales_billcode}  billtype={options.sales_bill_types}")
        thread = threading.Thread(target=sales_bill_detail_worker, args=(options,), daemon=True)
        worker_state["thread"] = thread
        thread.start()

    def on_stock_query_clicked():
        if worker_state["thread"] and worker_state["thread"].is_alive():
            enqueue_log("已有任务正在运行，请等待完成后再试")
            return
        try:
            options = make_stock_options()
        except Exception as exc:
            enqueue_log(f"库存查询参数错误：{exc}")
            return
        if not options.stock_code:
            enqueue_log("请输入商品编号后再查询库存")
            return
        dpg.set_value("stock_out", options.stock_out)
        dpg.configure_item("stock_query_button", enabled=False)
        dpg.set_value("status_text", "库存查询中...")
        enqueue_log(f"库存查询启动：{options.stock_code}")
        thread = threading.Thread(target=stock_worker, args=(options,), daemon=True)
        worker_state["thread"] = thread
        thread.start()

    def process_events():
        while True:
            try:
                event_type, payload = event_queue.get_nowait()
            except queue.Empty:
                break
            if event_type == "log":
                log_append(payload)
            elif event_type == "done":
                dpg.set_value("status_text", payload)
                dpg.configure_item("start_button", enabled=True)
            elif event_type == "stock_done":
                dpg.set_value("status_text", payload)
                dpg.configure_item("stock_query_button", enabled=True)
            elif event_type == "sales_bill_detail_done":
                dpg.set_value("status_text", payload)
                dpg.configure_item("sales_bill_detail_button", enabled=True)
            elif event_type == "sales_bill_detail_autoload":
                load_and_display_sales_bill_detail_json(payload)
            elif event_type == "autoload":
                load_and_display_json(payload)

    # ── 初始默认值 ────────────────────────────────────────────────────────────
    default_date = initial_args.sales_date or datetime.now().strftime("%Y-%m-%d")
    default_cookies = initial_args.cookies_in or initial_args.cookies_out
    default_sales_out = initial_args.sales_out
    if default_sales_out == "lk361_sales_orders.json":
        default_sales_out = f"lk361_sales_{default_date}.json"
    default_json_path = default_sales_out
    default_sales_bill_detail_out = initial_args.sales_bill_detail_out
    default_stock_out = "lk361_stock.json"

    WIN_W, WIN_H = 980, 880
    FIELD_W = 280
    WIDE_W = 700

    dpg.create_context()
    _load_chinese_font(dpg)
    dpg.create_viewport(title="LK361_Auto v1", width=WIN_W, height=WIN_H)

    with dpg.window(label="LK361 数据抓取工具", tag="main_window",
                    width=WIN_W - 16, height=WIN_H - 40, no_scrollbar=False):

        # ══ 标题 + 状态 ══════════════════════════════════════════════════════
        dpg.add_text("LK361 销售数据抓取工具")
        with dpg.group(horizontal=True):
            dpg.add_text("状态：")
            dpg.add_text("待命", tag="status_text", color=(100, 220, 100))
        dpg.add_separator()
        with dpg.tab_bar(tag="main_tabs"):
            with dpg.tab(label="账号设置", tag="account_tab"):
                dpg.add_spacer(height=6)
                dpg.add_text("账号设置", color=(220, 200, 80))
                dpg.add_separator()
                dpg.add_spacer(height=4)
                with dpg.group(horizontal=True):
                    dpg.add_text("用户名  ")
                    dpg.add_input_text(tag="username", default_value=initial_args.username, width=FIELD_W)
                    dpg.add_spacer(width=16)
                    dpg.add_text("密码  ")
                    dpg.add_input_text(tag="password", password=True, width=FIELD_W)
                dpg.add_spacer(height=8)
                with dpg.group(horizontal=True):
                    dpg.add_text("超时秒数  ")
                    dpg.add_input_int(tag="timeout", default_value=initial_args.timeout,
                                      min_value=10, width=100)
                    dpg.add_spacer(width=16)
                    dpg.add_checkbox(label="无头浏览器（不弹出窗口，有验证码时不建议勾选）",
                                     tag="headless", default_value=initial_args.headless)
                dpg.add_spacer(height=8)
                with dpg.group(horizontal=True):
                    dpg.add_text("Cookie 文件  ")
                    dpg.add_input_text(tag="cookies_path", default_value=default_cookies,
                                       width=WIDE_W - 90)

            with dpg.tab(label="抓取销售数据", tag="sales_tab"):
                dpg.add_spacer(height=6)
                dpg.add_text("抓取设置", color=(220, 200, 80))
                dpg.add_separator()
                dpg.add_spacer(height=4)
                with dpg.group(horizontal=True):
                    dpg.add_text("抓取日期  ")
                    dpg.add_input_text(tag="sales_date", default_value=default_date,
                                       width=160, hint="YYYY-MM-DD")
                    dpg.add_spacer(width=16)
                    dpg.add_text("单据类型  ")
                    dpg.add_input_text(tag="sales_bill_types",
                                       default_value=initial_args.sales_bill_types,
                                       width=120, hint="-1=全部")
                    dpg.add_spacer(width=16)
                    dpg.add_text("每页数量  ")
                    dpg.add_input_int(tag="sales_page_size",
                                      default_value=initial_args.sales_page_size,
                                      min_value=1, width=100)
                with dpg.group(horizontal=True):
                    dpg.add_text("输出文件  ")
                    dpg.add_input_text(tag="sales_out", default_value=default_sales_out,
                                       width=WIDE_W - 120)
                    dpg.add_spacer(width=8)
                    dpg.add_button(label="开始抓取", tag="start_button",
                                   callback=start_fetch, width=100, height=24)

                dpg.add_spacer(height=10)
                dpg.add_text("销售数据查看", color=(220, 200, 80))
                dpg.add_separator()
                dpg.add_spacer(height=4)
                with dpg.group(horizontal=True):
                    dpg.add_text("JSON 文件  ")
                    dpg.add_input_text(tag="json_path", default_value=default_json_path,
                                       width=WIDE_W - 120,
                                       hint="输入销售 JSON 文件路径，或完成抓取后自动填入")
                    dpg.add_spacer(width=8)
                    dpg.add_button(label="加载数据", callback=on_load_json_clicked,
                                   width=100, height=24)
                dpg.add_spacer(height=4)
                with dpg.group(horizontal=True):
                    dpg.add_text("关键词筛选  ")
                    dpg.add_input_text(tag="data_filter", width=320,
                                       hint="联系人 / 单号 / 商品名称 ...",
                                       callback=on_filter_changed)
                    dpg.add_spacer(width=12)
                    dpg.add_text("", tag="summary_text", color=(120, 190, 255))
                dpg.add_spacer(height=6)
                with dpg.group(tag="table_container"):
                    dpg.add_text("点击“加载数据”或完成抓取后自动显示",
                                 color=(140, 140, 140))

            with dpg.tab(label="销售单详情", tag="sales_bill_detail_tab"):
                dpg.add_spacer(height=6)
                dpg.add_text("销售单详情查询", color=(220, 200, 80))
                dpg.add_separator()
                dpg.add_spacer(height=4)
                with dpg.group(horizontal=True):
                    dpg.add_text("销售单号  ")
                    dpg.add_input_text(tag="sales_billcode",
                                       default_value=initial_args.sales_billcode or "",
                                       width=260,
                                       hint="例如 XSCKD-20260709-0015")
                    dpg.add_spacer(width=16)
                    dpg.add_text("单据日期  ")
                    dpg.add_input_text(tag="sales_bill_date",
                                       default_value=initial_args.sales_bill_date or "",
                                       width=160,
                                       hint="可留空")
                    dpg.add_spacer(width=16)
                    dpg.add_text("识别类型：")
                    dpg.add_text("-", tag="sales_bill_detail_billtype_hint", color=(120, 190, 255))
                dpg.add_spacer(height=6)
                with dpg.group(horizontal=True):
                    dpg.add_text("详情输出  ")
                    dpg.add_input_text(tag="sales_bill_detail_out",
                                       default_value=default_sales_bill_detail_out,
                                       width=WIDE_W - 120)
                    dpg.add_spacer(width=8)
                    dpg.add_button(label="查询详情", tag="sales_bill_detail_button",
                                   callback=on_sales_bill_detail_clicked,
                                   width=100, height=24)
                dpg.add_spacer(height=8)
                dpg.add_text("", tag="sales_bill_detail_summary", color=(120, 190, 255))
                dpg.add_spacer(height=4)
                with dpg.group(horizontal=True):
                    dpg.add_text("联系人：")
                    dpg.add_text("-", tag="sales_bill_detail_header_contactor", color=(220, 220, 220))
                    dpg.add_spacer(width=18)
                    dpg.add_text("电话：")
                    dpg.add_text("-", tag="sales_bill_detail_header_phone", color=(220, 220, 220))
                    dpg.add_spacer(width=18)
                    dpg.add_text("总金额：")
                    dpg.add_text("-", tag="sales_bill_detail_header_totalmoney", color=(220, 220, 220))
                dpg.add_spacer(height=3)
                with dpg.group(horizontal=True):
                    dpg.add_text("地址：")
                    dpg.add_text("-", tag="sales_bill_detail_header_addr", color=(220, 220, 220), wrap=WIDE_W + 120)
                dpg.add_spacer(height=3)
                with dpg.group(horizontal=True):
                    dpg.add_text("备注：")
                    dpg.add_text("-", tag="sales_bill_detail_header_remark", color=(220, 220, 220), wrap=WIDE_W + 120)
                dpg.add_spacer(height=4)
                with dpg.group(tag="sales_bill_detail_table_container"):
                    dpg.add_text("查询销售单详情后自动显示明细",
                                 color=(140, 140, 140))

            with dpg.tab(label="库存查询", tag="stock_tab"):
                dpg.add_spacer(height=6)
                dpg.add_text("库存查询设置", color=(220, 200, 80))
                dpg.add_separator()
                dpg.add_spacer(height=4)
                with dpg.group(horizontal=True):
                    dpg.add_text("商品编号  ")
                    dpg.add_input_text(tag="stock_code", width=220,
                                       hint="gfullname，例如 5302/5301")
                    dpg.add_spacer(width=16)
                    dpg.add_checkbox(label="精确匹配", tag="stock_exact_code",
                                     default_value=True)
                    dpg.add_spacer(width=16)
                    dpg.add_checkbox(label="查询全部分页", tag="stock_fetch_all",
                                     default_value=False)
                with dpg.group(horizontal=True):
                    dpg.add_text("每页数量  ")
                    dpg.add_input_int(tag="stock_page_size", default_value=50,
                                      min_value=1, width=100)
                    dpg.add_spacer(width=16)
                    dpg.add_text("库存输出  ")
                    dpg.add_input_text(tag="stock_out", default_value=default_stock_out,
                                       width=420)
                    dpg.add_spacer(width=8)
                    dpg.add_button(label="查询库存", tag="stock_query_button",
                                   callback=on_stock_query_clicked,
                                   width=100, height=24)

        dpg.add_spacer(height=8)
        dpg.add_separator()
        dpg.add_spacer(height=4)
        with dpg.group(horizontal=True):
            dpg.add_text("日志")
            dpg.add_spacer(width=10)
            dpg.add_button(label="清空日志",
                           callback=lambda: dpg.set_value("log_box", ""),
                           width=100, height=24)
        dpg.add_input_text(tag="log_box", multiline=True, readonly=True,
                           width=WIDE_W + 180, height=110)

    dpg.setup_dearpygui()
    dpg.show_viewport()
    dpg.set_primary_window("main_window", True)

    # 若输出文件已存在则自动预加载
    if os.path.exists(default_json_path):
        load_and_display_json(default_json_path)

    while dpg.is_dearpygui_running():
        process_events()
        dpg.render_dearpygui_frame()
    dpg.destroy_context()


# ─────────────────────────────────────────────────────────────────────────────
#  命令行入口
# ─────────────────────────────────────────────────────────────────────────────

def main():
    args = parse_args()
    if args.ui:
        run_ui(args)
        return

    auth_request = {}
    if args.cookies_in:
        final_url = "<loaded from cookies>"
        cookies = load_cookies(args.cookies_in)
    else:
        password = args.password or getpass.getpass("Password: ")
        final_url, cookies, auth_request = browser_login(
            username=args.username, password=password,
            headless=args.headless, timeout=args.timeout,
        )
        with open(args.cookies_out, "w", encoding="utf-8") as f:
            json.dump(cookies, f, ensure_ascii=False, indent=2)

    final_url, cookies, session, tok, session_id, login_status = load_or_refresh_cookie_session(
        args=args, cookies=cookies, final_url=final_url,
    )

    print("login_ok=true")
    print(f"final_url={final_url}")
    if args.cookies_in:
        print(f"cookies_loaded={args.cookies_in}")
    else:
        print(f"cookies_saved={args.cookies_out}")
    if args.show_secrets:
        print(f"tok={tok}")
        print(f"s={session_id}")
    else:
        print("tok=<saved in cookies file>")
        print("s=<saved in cookies file>")
    if auth_request:
        post_data = auth_request.get("post_data", "")
        has_yidun = "vcode=" in post_data and "captchaid=" in post_data
        print(f"captured_auth_request=true")
        print(f"captured_yidun_fields={str(has_yidun).lower()}")
    print("login_status_response_head:")
    print(json.dumps(login_status, ensure_ascii=False)[:1000])

    if args.sales_date:
        try:
            sales_data = fetch_sales_history(
                session=session, tok=tok, session_id=session_id,
                sales_date=args.sales_date, page=args.sales_page,
                page_size=args.sales_page_size, bill_types=args.sales_bill_types,
            )
        except CookieExpiredError as exc:
            if not args.cookies_in:
                raise
            print(f"cookie_refresh_reason={exc}", file=sys.stderr)
            refresh_cookies_with_script(args, args.cookies_in)
            cookies = load_cookies(args.cookies_in)
            session, tok, session_id = get_erp_session_from_cookies(cookies)
            sales_data = fetch_sales_history(
                session=session, tok=tok, session_id=session_id,
                sales_date=args.sales_date, page=args.sales_page,
                page_size=args.sales_page_size, bill_types=args.sales_bill_types,
            )
        with open(args.sales_out, "w", encoding="utf-8") as f:
            json.dump(sales_data, f, ensure_ascii=False, indent=2)
        datasource = sales_data.get("datasource") if isinstance(sales_data, dict) else None
        rows = len(datasource) if isinstance(datasource, list) else 0
        row_count = sales_data.get("rowcount") if isinstance(sales_data, dict) else None
        print(f"sales_date={args.sales_date}")
        print(f"sales_rows={rows}")
        if row_count is not None:
            print(f"sales_rowcount={row_count}")
        print(f"sales_saved={args.sales_out}")

    if args.sales_billcode:
        sales_date = args.sales_bill_date or infer_sales_bill_date(args.sales_billcode) or args.sales_date
        try:
            detail_data = fetch_sales_bill_detail_by_code(
                session=session, tok=tok, session_id=session_id,
                billcode=args.sales_billcode, sales_date=sales_date,
                page_size=args.sales_page_size,
                bill_types=infer_sales_bill_types(args.sales_billcode, args.sales_bill_types),
            )
        except CookieExpiredError as exc:
            if not args.cookies_in:
                raise
            print(f"cookie_refresh_reason={exc}", file=sys.stderr)
            refresh_cookies_with_script(args, args.cookies_in)
            cookies = load_cookies(args.cookies_in)
            session, tok, session_id = get_erp_session_from_cookies(cookies)
            detail_data = fetch_sales_bill_detail_by_code(
                session=session, tok=tok, session_id=session_id,
                billcode=args.sales_billcode, sales_date=sales_date,
                page_size=args.sales_page_size,
                bill_types=infer_sales_bill_types(args.sales_billcode, args.sales_bill_types),
            )
        with open(args.sales_bill_detail_out, "w", encoding="utf-8") as f:
            json.dump(detail_data, f, ensure_ascii=False, indent=2)
        header = detail_data.get("header") if isinstance(detail_data, dict) else None
        body0 = detail_data.get("body0") if isinstance(detail_data, dict) else None
        rows = body0.get("datasource") if isinstance(body0, dict) else None
        print(f"sales_billcode={args.sales_billcode}")
        if isinstance(header, dict):
            print(f"sales_billid={header.get('billid')}")
            print(f"sales_billtype={header.get('billtype')}")
        if isinstance(rows, list):
            print(f"sales_bill_detail_rows={len(rows)}")
        print(f"sales_bill_detail_saved={args.sales_bill_detail_out}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)









