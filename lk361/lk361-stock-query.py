import argparse
import importlib.util
import json
import os
import sys
from types import SimpleNamespace


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
LOGIN_MODULE_PATH = os.path.join(SCRIPT_DIR, "lk361_login.py")


def load_lk361_login_module():
    spec = importlib.util.spec_from_file_location("lk361_login", LOGIN_MODULE_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {LOGIN_MODULE_PATH}")

    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def parse_args():
    parser = argparse.ArgumentParser(description="Query LK361 stock inventory.")
    parser.add_argument("--cookies-in", default="lk361_cookies.json")
    parser.add_argument("--cookies-out", default="lk361_cookies.json")
    parser.add_argument("--username", default="adminyb")
    parser.add_argument("--password")
    parser.add_argument("--headless", action="store_true", default=True)
    parser.add_argument("--headed", dest="headless", action="store_false")
    parser.add_argument("--timeout", type=int, default=60)
    parser.add_argument("-k", "--keywords", default="", help="goods name/code/barcode/spec/model")
    parser.add_argument(
        "--code",
        "--gfullname",
        dest="code",
        default="",
        help="real goods code/model number, maps to gfullname",
    )
    parser.add_argument("--gcode", default="", help="internal goods code/id field")
    parser.add_argument(
        "--exact-code",
        action="store_true",
        help="keep only rows whose gfullname exactly matches --code",
    )
    parser.add_argument("--warehouse-id", default="", help="warehouse id, maps to sid")
    parser.add_argument("--warehouse-name", default="", help="warehouse name, maps to sfullname")
    parser.add_argument("--category-id", default="0", help="goods tree parent id")
    parser.add_argument("--brand-id", default="")
    parser.add_argument("--brand-name", default="")
    parser.add_argument("--page", type=int, default=0)
    parser.add_argument("--page-size", type=int, default=50)
    parser.add_argument("--all", action="store_true", help="fetch all pages")
    parser.add_argument("--show-tree", action="store_true")
    parser.add_argument("--show-unused", action="store_true", help="include goods without stock/business data")
    parser.add_argument("--show-stop", default="2", help="2 means enabled goods in captured request")
    parser.add_argument("--out", default="lk361_stock.json")
    return parser.parse_args()


def get_query_keywords(args):
    return args.code.strip() or args.gcode.strip() or args.keywords.strip()


def build_stock_postdata(args, page):
    return {
        "reportparam": {
            "orders": "",
            "parid": int(args.category_id or 0),
            "pagetype": "erp",
            "displaytype": "tree",
            "pagerow": args.page_size,
            "pagenumber": page,
        },
        "conditionparam": {
            "sid": args.warehouse_id,
            "sfullname": args.warehouse_name,
            "gfullname": args.code.strip(),
            "dfullname1": "",
            "did1": "",
            "showtree": bool(args.show_tree),
            "showqtytype": "-1",
            "isexchange": "-1",
            "showstop": args.show_stop,
            "shownotused": str(bool(args.show_unused)).lower(),
            "brandid": args.brand_id,
            "keywords": get_query_keywords(args),
            "showstopstatus": "0",
            "brandname": args.brand_name,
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


def filter_exact_code(stock_data, args):
    if not isinstance(stock_data, dict):
        return stock_data

    datasource = stock_data.get("datasource")
    if not isinstance(datasource, list):
        return stock_data

    code_text = str(args.code).strip()
    gcode_text = str(args.gcode).strip()
    if not code_text and not gcode_text:
        return stock_data

    filtered_rows = [
        row for row in datasource
        if (code_text and str(row.get("gfullname", "")).strip() == code_text)
        or (gcode_text and str(row.get("gcode", "")).strip() == gcode_text)
        or (gcode_text and str(row.get("gid", "")).strip() == gcode_text)
    ]
    stock_data["datasource"] = filtered_rows
    stock_data["rowcount"] = len(filtered_rows)
    return stock_data


def fetch_stock_page(login_module, session, tok, session_id, args, page):
    response = login_module.call_erp_api(
        session=session,
        tok=tok,
        session_id=session_id,
        method="cc.erp.bll.report.reportmanager.getdatalist",
        postdata=build_stock_postdata(args, page),
        pagetype="erp",
    )
    return login_module.parse_erp_json(response)


def fetch_stock(login_module, session, tok, session_id, args):
    first_page = fetch_stock_page(login_module, session, tok, session_id, args, args.page)
    if not args.all or not isinstance(first_page, dict):
        return filter_exact_code(first_page, args) if args.exact_code else first_page

    datasource = first_page.get("datasource")
    row_count = first_page.get("rowcount")
    if not isinstance(datasource, list) or not isinstance(row_count, int):
        return first_page

    all_rows = list(datasource)
    next_page = args.page + 1
    while len(all_rows) < row_count:
        page_data = fetch_stock_page(login_module, session, tok, session_id, args, next_page)
        rows = page_data.get("datasource") if isinstance(page_data, dict) else None
        if not rows:
            break
        all_rows.extend(rows)
        next_page += 1

    first_page["datasource"] = all_rows
    if args.exact_code:
        filter_exact_code(first_page, args)
    return first_page


def get_session(login_module, args):
    if os.path.exists(args.cookies_in):
        cookies = login_module.load_cookies(args.cookies_in)
    else:
        cookies = []

    refresh_args = SimpleNamespace(
        username=args.username,
        password=args.password,
        headless=args.headless,
        timeout=args.timeout,
        cookies_in=args.cookies_in,
        cookies_out=args.cookies_out,
    )

    if not cookies:
        if not args.password:
            raise RuntimeError("cookie file not found; pass --password to login and create it")
        final_url, cookies = login_module.refresh_cookies_direct(
            args.username, args.password, args.headless, args.timeout, args.cookies_in, print
        )
    else:
        final_url = "<loaded from cookies>"

    try:
        final_url, cookies, session, tok, session_id, _login_status = (
            login_module.load_or_refresh_cookie_session(refresh_args, cookies, final_url)
        )
    except login_module.CookieExpiredError:
        if not args.password:
            raise
        login_module.refresh_cookies_with_script(refresh_args, args.cookies_in)
        cookies = login_module.load_cookies(args.cookies_in)
        session, tok, session_id = login_module.get_erp_session_from_cookies(cookies)

    return session, tok, session_id


def main():
    args = parse_args()
    login_module = load_lk361_login_module()
    session, tok, session_id = get_session(login_module, args)
    stock_data = fetch_stock(login_module, session, tok, session_id, args)

    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(stock_data, f, ensure_ascii=False, indent=2)

    datasource = stock_data.get("datasource") if isinstance(stock_data, dict) else None
    rows = len(datasource) if isinstance(datasource, list) else 0
    row_count = stock_data.get("rowcount") if isinstance(stock_data, dict) else None
    sumdata = stock_data.get("sumdatasource") if isinstance(stock_data, dict) else None

    print("stock_query_ok=true")
    if args.code:
        print(f"stock_code={args.code}")
    if args.gcode:
        print(f"stock_gcode={args.gcode}")
    elif args.keywords:
        print(f"stock_keywords={args.keywords}")
    print(f"stock_rows={rows}")
    if row_count is not None:
        print(f"stock_rowcount={row_count}")
    if isinstance(sumdata, dict):
        print(f"stock_qty={sumdata.get('qty', 0)}")
        print(f"stock_cansaleqty={sumdata.get('cansaleqty', 0)}")
        print(f"stock_costmoney={sumdata.get('costmoney', 0)}")
    print(f"stock_saved={args.out}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
