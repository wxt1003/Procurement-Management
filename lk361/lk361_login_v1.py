import argparse
import getpass
import json
import os
import platform
import queue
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


class CookieExpiredError(RuntimeError):
    """本地 cookie 已失效或 ERP 接口返回了未登录响应。"""


def validate_ymd(value):
    """校验命令行传入的日期，避免把错误格式提交给 ERP 接口。"""
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError as exc:
        raise argparse.ArgumentTypeError("date must be YYYY-MM-DD") from exc
    return value


def parse_args():
    """解析命令行参数，支持浏览器登录、读取 cookie 和按日期拉取销售数据。"""
    parser = argparse.ArgumentParser(description="LK361 login with browser verification.")
    parser.add_argument("-u", "--username", default="adminyb", help="login username")
    parser.add_argument("-p", "--password", help="login password")
    parser.add_argument(
        "--headless",
        action="store_true",
        help="run Chromium headless; not recommended when captcha appears",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=60,
        help="seconds to wait for login success",
    )
    parser.add_argument(
        "--cookies-out",
        default="lk361_cookies.json",
        help="path to save browser cookies",
    )
    parser.add_argument(
        "--cookies-in",
        help="path to existing browser cookies; skips browser login when set",
    )
    parser.add_argument(
        "--show-secrets",
        action="store_true",
        help="print tok/s values to stdout",
    )
    parser.add_argument(
        "--sales-date",
        type=validate_ymd,
        help="fetch sales order/history data for a date, format YYYY-MM-DD",
    )
    parser.add_argument(
        "--sales-out",
        default="lk361_sales_orders.json",
        help="path to save sales order/history JSON when --sales-date is set",
    )
    parser.add_argument(
        "--sales-page",
        type=int,
        help="zero-based sales data page number; omit to fetch all pages",
    )
    parser.add_argument(
        "--sales-page-size",
        type=int,
        default=50,
        help="sales data page size",
    )
    parser.add_argument(
        "--sales-bill-types",
        default="-1",
        help="sales bill type filter: -1 all, 601 sales outbound, 602 return, 603 exchange, 607 retail",
    )
    parser.add_argument(
        "--ui",
        action="store_true",
        help="open Dear PyGui UI for entering sales date/password and viewing logs",
    )
    return parser.parse_args()


def browser_login(username, password, headless=False, timeout=60):
    """打开浏览器完成人机验证登录，并返回 ERP 页面最终 URL、cookie 和登录请求摘要。"""
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=headless)
        context = browser.new_context(user_agent=DEFAULT_USER_AGENT)
        page = context.new_page()

        auth_request = {}

        def capture_auth_request(request):
            # 记录登录请求，方便排查是否带上了易盾验证码字段。
            if "/account/auth" not in request.url:
                return
            post_data = request.post_data or ""
            auth_request.update(
                {
                    "url": request.url,
                    "method": request.method,
                    "headers": dict(request.headers),
                    "post_data": post_data,
                }
            )

        page.on("request", capture_auth_request)

        page.goto(LOGIN_URL, wait_until="domcontentloaded")

        # 有些环境会弹出"切换到手机版"提示，登录前先尝试关闭。
        try:
            page.locator("input.cancel").click(timeout=3000)
        except PlaywrightTimeoutError:
            pass

        page.locator("#username").fill(username)
        page.locator("#pwd").fill(password)
        page.locator("#btn_login").click()

        try:
            page.wait_for_url("https://erpv4.lk361.com/**", timeout=timeout * 1000)
        except PlaywrightTimeoutError as exc:
            error_text = ""
            try:
                error_text = page.locator(".login-error").inner_text(timeout=1000).strip()
            except PlaywrightTimeoutError:
                pass
            browser.close()
            detail = f" Login error: {error_text}" if error_text else ""
            raise RuntimeError(f"login did not reach ERP page within {timeout}s.{detail}") from exc

        page.wait_for_load_state("domcontentloaded")
        page.wait_for_timeout(3000)

        cookies = context.cookies()
        final_url = page.url
        browser.close()
        return final_url, cookies, auth_request


def session_from_cookies(cookies):
    """把 Playwright 导出的 cookie 列表装载到 requests.Session。"""
    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": DEFAULT_USER_AGENT,
            "Accept": "*/*",
            "X-Requested-With": "XMLHttpRequest",
        }
    )
    for cookie in cookies:
        session.cookies.set(
            cookie["name"],
            cookie["value"],
            domain=cookie.get("domain"),
            path=cookie.get("path", "/"),
        )
    return session


def load_cookies(path):
    """从本地 JSON 文件读取浏览器 cookie。"""
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def get_cookie_value(cookies, name, domain_contains=None):
    """按名称和可选域名片段查找 cookie 值。"""
    for cookie in cookies:
        if cookie.get("name") != name:
            continue
        if domain_contains and domain_contains not in cookie.get("domain", ""):
            continue
        return cookie.get("value")
    return None


def parse_erp_json(response):
    """解析 ERP JSON 响应，并把未登录/过期响应归一化为 CookieExpiredError。"""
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
    """根据 ERP 常见错误文本判断是否属于登录态失效。"""
    lowered = str(message).lower()
    expired_keywords = (
        "login",
        "logon",
        "session",
        "cookie",
        "tok",
        "未登录",
        "登录",
        "登陆",
        "超时",
        "过期",
        "失效",
        "请重新",
    )
    return any(keyword in lowered for keyword in expired_keywords)


def call_erp_api(session, tok, session_id, method, postdata=None, pagetype="crmoa"):
    """按 LK361 ERP 接口约定拼接查询参数并发送 POST 请求。"""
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
    """构造销售历史报表接口需要的筛选条件。"""
    selected_bill_types = {item.strip() for item in str(bill_types).split(",") if item.strip()}
    include_all = not selected_bill_types or "-1" in selected_bill_types

    return {
        "reportparam": {
            "orders": "",
            "parid": 0,
            "pagetype": "erp",
            "displaytype": "tree",
            "pagerow": page_size,
            "pagenumber": page,
        },
        "conditionparam": {
            "begindate": sales_date,
            "enddate": sales_date,
            "dfullname": "",
            "cfullname": "",
            "sinoutfullname": "",
            "ifsettled": "-1",
            "fromsys": "-1",
            "billcode": "",
            "indexcontactor": "",
            "orderbillcode": "",
            "remark": "",
            "billtypes": bill_types,
            "ifred": "false",
            "pageid": "sale_history",
            "bill601": include_all or "601" in selected_bill_types,
            "bill602": include_all or "602" in selected_bill_types,
            "bill603": include_all or "603" in selected_bill_types,
            "bill607": include_all or "607" in selected_bill_types,
            "billtype": "2002",
            "couid": "",
            "coufullname": "",
        },
    }


def fetch_sales_history_page(session, tok, session_id, sales_date, page=0, page_size=50, bill_types="-1"):
    """拉取销售历史单页数据。"""
    response = call_erp_api(
        session=session,
        tok=tok,
        session_id=session_id,
        method="cc.erp.bll.report.reportmanager.getdatalist",
        postdata=build_sales_history_postdata(
            sales_date=sales_date,
            page=page,
            page_size=page_size,
            bill_types=bill_types,
        ),
        pagetype="erp",
    )
    return parse_erp_json(response)


def fetch_sales_history(session, tok, session_id, sales_date, page=None, page_size=50, bill_types="-1"):
    """拉取销售历史数据；未指定页码时自动翻页合并所有行。"""
    if page is not None:
        return fetch_sales_history_page(
            session=session,
            tok=tok,
            session_id=session_id,
            sales_date=sales_date,
            page=page,
            page_size=page_size,
            bill_types=bill_types,
        )

    first_page = fetch_sales_history_page(
        session=session,
        tok=tok,
        session_id=session_id,
        sales_date=sales_date,
        page=0,
        page_size=page_size,
        bill_types=bill_types,
    )
    if not isinstance(first_page, dict):
        return first_page

    datasource = first_page.get("datasource")
    row_count = first_page.get("rowcount")
    if not isinstance(datasource, list) or not isinstance(row_count, int):
        return first_page

    all_rows = list(datasource)
    next_page = 1
    while len(all_rows) < row_count:
        page_data = fetch_sales_history_page(
            session=session,
            tok=tok,
            session_id=session_id,
            sales_date=sales_date,
            page=next_page,
            page_size=page_size,
            bill_types=bill_types,
        )
        rows = page_data.get("datasource") if isinstance(page_data, dict) else None
        if not rows:
            break
        all_rows.extend(rows)
        next_page += 1

    first_page["datasource"] = all_rows
    return first_page


def get_erp_session_from_cookies(cookies):
    """从 cookie 中提取 tok/s，并创建可直接调用 ERP 接口的 session。"""
    tok = get_cookie_value(cookies, "tok", "erpv4.lk361.com") or get_cookie_value(cookies, "tok")
    session_id = get_cookie_value(cookies, "s", "erpv4.lk361.com") or get_cookie_value(cookies, "s")
    if not tok or not session_id:
        raise CookieExpiredError("本地 cookie 文件里没有找到 erpv4.lk361.com 的 tok/s，请重新登录")
    return session_from_cookies(cookies), tok, session_id


def refresh_cookies_with_script(args, cookies_path):
    """调用辅助脚本重新登录并刷新本地 cookie 文件。"""
    script_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), COOKIE_REFRESH_SCRIPT)
    if not os.path.exists(script_path):
        raise RuntimeError(f"找不到 cookie 刷新脚本：{script_path}")

    print("cookie_expired=true", file=sys.stderr)
    print(f"本地 cookie 已过期，正在调用 {COOKIE_REFRESH_SCRIPT} 重新获取 cookie...", file=sys.stderr)
    command = [
        sys.executable,
        script_path,
        "--username",
        args.username,
        "--timeout",
        str(args.timeout),
        "--cookies-out",
        cookies_path,
    ]
    if args.password:
        command.extend(["--password", args.password])
    if args.headless:
        command.append("--headless")
    result = subprocess.run(
        command,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(f"{COOKIE_REFRESH_SCRIPT} 执行失败，退出码：{result.returncode}")


def load_or_refresh_cookie_session(args, cookies, final_url):
    """校验 cookie 可用性；过期时自动刷新并重试一次登录状态接口。"""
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
            refreshed_cookies,
            refreshed_session,
            refreshed_tok,
            refreshed_session_id,
            login_status,
        )


def fetch_login_status(session, tok, session_id):
    """调用 ERP 登录状态接口，用于确认当前 cookie 是否仍然有效。"""
    response = call_erp_api(
        session=session,
        tok=tok,
        session_id=session_id,
        method="CC.ERP.BLL.API.MessageServer.GetLoginStatusForDesktop",
        postdata={},
        pagetype="crmoa",
    )
    return parse_erp_json(response)


def save_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def refresh_cookies_direct(username, password, headless, timeout, cookies_path, log):
    if not password:
        raise RuntimeError("cookie 已过期，请在 UI 里输入密码后重试")
    log("正在打开浏览器重新登录，请按页面提示完成人机验证...")
    final_url, cookies, _auth_request = browser_login(
        username=username,
        password=password,
        headless=headless,
        timeout=timeout,
    )
    save_json(cookies_path, cookies)
    log(f"cookie 已刷新并保存到 {cookies_path}")
    return final_url, cookies


def export_sales_data_from_options(options, log=print):
    sales_date = validate_ymd(options.sales_date)
    cookies_path = options.cookies_in or options.cookies_out
    if not cookies_path:
        cookies_path = "lk361_cookies.json"

    final_url = "<loaded from cookies>"
    if os.path.exists(cookies_path):
        log(f"读取 cookie：{cookies_path}")
        cookies = load_cookies(cookies_path)
    else:
        log(f"未找到 cookie 文件：{cookies_path}")
        final_url, cookies = refresh_cookies_direct(
            username=options.username,
            password=options.password,
            headless=options.headless,
            timeout=options.timeout,
            cookies_path=cookies_path,
            log=log,
        )

    try:
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        login_status = fetch_login_status(session, tok, session_id)
    except (CookieExpiredError, requests.RequestException) as exc:
        log(f"cookie 不可用：{exc}")
        final_url, cookies = refresh_cookies_direct(
            username=options.username,
            password=options.password,
            headless=options.headless,
            timeout=options.timeout,
            cookies_path=cookies_path,
            log=log,
        )
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        login_status = fetch_login_status(session, tok, session_id)

    log("登录状态校验成功")
    log(f"final_url={final_url}")
    log("login_status_response_head:")
    log(json.dumps(login_status, ensure_ascii=False)[:1000])

    try:
        log(f"开始抓取销售数据：{sales_date}")
        sales_data = fetch_sales_history(
            session=session,
            tok=tok,
            session_id=session_id,
            sales_date=sales_date,
            page=options.sales_page,
            page_size=options.sales_page_size,
            bill_types=options.sales_bill_types,
        )
    except CookieExpiredError as exc:
        log(f"抓取时 cookie 过期：{exc}")
        _final_url, cookies = refresh_cookies_direct(
            username=options.username,
            password=options.password,
            headless=options.headless,
            timeout=options.timeout,
            cookies_path=cookies_path,
            log=log,
        )
        session, tok, session_id = get_erp_session_from_cookies(cookies)
        sales_data = fetch_sales_history(
            session=session,
            tok=tok,
            session_id=session_id,
            sales_date=sales_date,
            page=options.sales_page,
            page_size=options.sales_page_size,
            bill_types=options.sales_bill_types,
        )

    save_json(options.sales_out, sales_data)
    row_count = sales_data.get("rowcount") if isinstance(sales_data, dict) else None
    datasource = sales_data.get("datasource") if isinstance(sales_data, dict) else None
    rows = len(datasource) if isinstance(datasource, list) else 0
    log(f"sales_date={sales_date}")
    log(f"sales_rows={rows}")
    if row_count is not None:
        log(f"sales_rowcount={row_count}")
    log(f"sales_saved={options.sales_out}")
    return sales_data


def _load_chinese_font(dpg):
    """尝试加载系统中文字体，解决 Dear PyGui 中文乱码问题。"""
    system = platform.system()
    candidates = []
    if system == "Windows":
        candidates = [
            r"C:\Windows\Fonts\msyh.ttc",       # 微软雅黑
            r"C:\Windows\Fonts\msjh.ttc",        # 微软正黑（繁体）
            r"C:\Windows\Fonts\simhei.ttf",      # 黑体
            r"C:\Windows\Fonts\simsun.ttc",      # 宋体
        ]
    elif system == "Darwin":
        candidates = [
            "/System/Library/Fonts/STHeiti Light.ttc",
            "/System/Library/Fonts/PingFang.ttc",
            "/Library/Fonts/Arial Unicode MS.ttf",
        ]
    else:  # Linux
        candidates = [
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
            "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
            "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
            "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
        ]

    font_path = next((p for p in candidates if os.path.exists(p)), None)
    if not font_path:
        print("[警告] 未找到中文字体，UI 中文可能显示乱码。可手动在 _load_chinese_font() 中指定字体路径。")
        return

    with dpg.font_registry():
        font = dpg.add_font(font_path, 16, tag="cn_font")
        dpg.add_font_range_hint(dpg.mvFontRangeHint_Chinese_Full, parent="cn_font")
        dpg.bind_font("cn_font")


def run_ui(initial_args):
    try:
        import dearpygui.dearpygui as dpg
    except ImportError as exc:
        raise RuntimeError("未安装 dearpygui，请先运行：pip install dearpygui") from exc

    event_queue = queue.Queue()
    worker_state = {"thread": None}

    def enqueue_log(message):
        timestamp = datetime.now().strftime("%H:%M:%S")
        event_queue.put(("log", f"[{timestamp}] {message}"))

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

    def worker(options):
        try:
            export_sales_data_from_options(options, log=enqueue_log)
            event_queue.put(("done", "✔ 抓取完成"))
        except Exception:
            event_queue.put(("log", traceback.format_exc()))
            event_queue.put(("done", "✘ 抓取失败"))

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
        dpg.configure_item("start_button", enabled=False)
        dpg.set_value("status_text", "⏳ 运行中...")
        enqueue_log(f"任务启动，日期：{options.sales_date}")
        thread = threading.Thread(target=worker, args=(options,), daemon=True)
        worker_state["thread"] = thread
        thread.start()

    def clear_log():
        dpg.set_value("log_box", "")

    def process_events():
        while True:
            try:
                event_type, payload = event_queue.get_nowait()
            except queue.Empty:
                break
            if event_type == "log":
                current = dpg.get_value("log_box")
                dpg.set_value("log_box", f"{current}\n{payload}" if current else payload)
            elif event_type == "done":
                dpg.set_value("status_text", payload)
                dpg.configure_item("start_button", enabled=True)

    default_date = initial_args.sales_date or datetime.now().strftime("%Y-%m-%d")
    default_cookies = initial_args.cookies_in or initial_args.cookies_out
    default_sales_out = initial_args.sales_out
    if default_sales_out == "lk361_sales_orders.json":
        default_sales_out = f"lk361_sales_{default_date}.json"

    WIN_W, WIN_H = 800, 660
    FIELD_W = 300
    WIDE_W = 680

    dpg.create_context()

    # ── 加载中文字体（解决乱码）──────────────────────────────────────
    _load_chinese_font(dpg)
    # ──────────────────────────────────────────────────────────────────

    dpg.create_viewport(title="LK361_auto", width=WIN_W, height=WIN_H)

    with dpg.window(label="LK361 数据抓取工具", tag="main_window", width=WIN_W - 16, height=WIN_H - 40):

        # ── 标题栏 ──────────────────────────────────────────────────
        dpg.add_text("LK361 销售数据抓取")
        dpg.add_separator()
        dpg.add_spacer(height=4)

        # ── 状态行 ──────────────────────────────────────────────────
        with dpg.group(horizontal=True):
            dpg.add_text("状态：")
            dpg.add_text("待命", tag="status_text", color=(100, 220, 100))

        dpg.add_spacer(height=8)

        # ── 账号设置区 ──────────────────────────────────────────────
        dpg.add_text("【账号设置】", color=(180, 180, 60))
        dpg.add_separator()
        dpg.add_spacer(height=4)

        with dpg.group(horizontal=True):
            dpg.add_text("用户名  ")
            dpg.add_input_text(tag="username", default_value=initial_args.username, width=FIELD_W)
            dpg.add_spacer(width=20)
            dpg.add_text("密  码  ")
            dpg.add_input_text(tag="password", password=True, width=FIELD_W)

        dpg.add_spacer(height=8)

        # ── 抓取设置区 ──────────────────────────────────────────────
        dpg.add_text("【抓取设置】", color=(180, 180, 60))
        dpg.add_separator()
        dpg.add_spacer(height=4)

        with dpg.group(horizontal=True):
            dpg.add_text("抓取日期  ")
            dpg.add_input_text(tag="sales_date", default_value=default_date, width=160,
                               hint="YYYY-MM-DD")
            dpg.add_spacer(width=20)
            dpg.add_text("单据类型  ")
            dpg.add_input_text(tag="sales_bill_types",
                               default_value=initial_args.sales_bill_types, width=120,
                               hint="-1=全部 601 602 603 607")

        with dpg.group(horizontal=True):
            dpg.add_text("超时秒数  ")
            dpg.add_input_int(tag="timeout", default_value=initial_args.timeout,
                              min_value=10, width=120)
            dpg.add_spacer(width=20)
            dpg.add_text("每页数量  ")
            dpg.add_input_int(tag="sales_page_size",
                              default_value=initial_args.sales_page_size,
                              min_value=1, width=120)

        dpg.add_spacer(height=4)
        dpg.add_checkbox(label="无头浏览器（不弹出浏览器窗口，验证码场景不建议勾选）",
                         tag="headless", default_value=initial_args.headless)

        dpg.add_spacer(height=8)

        # ── 文件路径区 ──────────────────────────────────────────────
        dpg.add_text("【文件路径】", color=(180, 180, 60))
        dpg.add_separator()
        dpg.add_spacer(height=4)

        with dpg.group(horizontal=True):
            dpg.add_text("Cookie 文件  ")
            dpg.add_input_text(tag="cookies_path", default_value=default_cookies, width=WIDE_W - 100)

        with dpg.group(horizontal=True):
            dpg.add_text("输出文件    ")
            dpg.add_input_text(tag="sales_out", default_value=default_sales_out, width=WIDE_W - 100)

        dpg.add_spacer(height=12)

        # ── 操作按钮 ─────────────────────────────────────────────────
        with dpg.group(horizontal=True):
            dpg.add_button(label="  开始抓取  ", tag="start_button",
                           callback=start_fetch, width=120, height=30)
            dpg.add_spacer(width=12)
            dpg.add_button(label="  清空日志  ", callback=clear_log,
                           width=120, height=30)

        dpg.add_spacer(height=8)
        dpg.add_separator()

        # ── 日志区 ───────────────────────────────────────────────────
        dpg.add_text("【运行日志】", color=(180, 180, 60))
        dpg.add_spacer(height=4)
        dpg.add_input_text(
            tag="log_box",
            multiline=True,
            readonly=True,
            width=WIDE_W + 20,
            height=200,
        )

    dpg.setup_dearpygui()
    dpg.show_viewport()
    dpg.set_primary_window("main_window", True)
    while dpg.is_dearpygui_running():
        process_events()
        dpg.render_dearpygui_frame()
    dpg.destroy_context()


def main():
    """命令行入口：登录/加载 cookie，校验登录态，并按需导出销售数据。"""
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
            username=args.username,
            password=password,
            headless=args.headless,
            timeout=args.timeout,
        )

        with open(args.cookies_out, "w", encoding="utf-8") as f:
            json.dump(cookies, f, ensure_ascii=False, indent=2)

    final_url, cookies, session, tok, session_id, login_status = load_or_refresh_cookie_session(
        args=args,
        cookies=cookies,
        final_url=final_url,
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
                session=session,
                tok=tok,
                session_id=session_id,
                sales_date=args.sales_date,
                page=args.sales_page,
                page_size=args.sales_page_size,
                bill_types=args.sales_bill_types,
            )
        except CookieExpiredError as exc:
            if not args.cookies_in:
                raise
            print(f"cookie_refresh_reason={exc}", file=sys.stderr)
            refresh_cookies_with_script(args, args.cookies_in)
            cookies = load_cookies(args.cookies_in)
            session, tok, session_id = get_erp_session_from_cookies(cookies)
            sales_data = fetch_sales_history(
                session=session,
                tok=tok,
                session_id=session_id,
                sales_date=args.sales_date,
                page=args.sales_page,
                page_size=args.sales_page_size,
                bill_types=args.sales_bill_types,
            )
        with open(args.sales_out, "w", encoding="utf-8") as f:
            json.dump(sales_data, f, ensure_ascii=False, indent=2)
        row_count = sales_data.get("rowcount") if isinstance(sales_data, dict) else None
        datasource = sales_data.get("datasource") if isinstance(sales_data, dict) else None
        rows = len(datasource) if isinstance(datasource, list) else 0
        print(f"sales_date={args.sales_date}")
        print(f"sales_rows={rows}")
        if row_count is not None:
            print(f"sales_rowcount={row_count}")
        print(f"sales_saved={args.sales_out}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
