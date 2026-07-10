import argparse
import getpass
import importlib.util
import json
import os
import sys


def load_lk361_login_module():
    """从同目录加载 lk361_login.py，复用里面的浏览器登录逻辑。"""
    script_dir = os.path.dirname(os.path.abspath(__file__))
    module_path = os.path.join(script_dir, "lk361_login.py")
    spec = importlib.util.spec_from_file_location("lk361_login", module_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"无法加载 {module_path}")

    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def parse_args():
    """解析刷新 cookie 所需参数，默认覆盖写入 lk361_cookies.json。"""
    parser = argparse.ArgumentParser(description="Refresh LK361 cookies with browser login.")
    parser.add_argument("-u", "--username", default="adminyb", help="login username")
    parser.add_argument("-p", "--password", help="login password")
    parser.add_argument(
        "--headless",
        action="store_true",
        default=True,
        help="run Chromium headless; not recommended when captcha appears",
    )
    parser.add_argument(
        "--headed",
        dest="headless",
        action="store_false",
        help="show Chromium window for captcha or manual verification",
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
        help="path to save refreshed browser cookies",
    )
    return parser.parse_args()


def main():
    """重新登录 LK361，并把最新 cookie 写入本地文件。"""
    args = parse_args()
    login_module = load_lk361_login_module()
    password = args.password or getpass.getpass("Password: ")

    final_url, cookies, _auth_request = login_module.browser_login(
        username=args.username,
        password=password,
        headless=args.headless,
        timeout=args.timeout,
    )

    with open(args.cookies_out, "w", encoding="utf-8") as f:
        json.dump(cookies, f, ensure_ascii=False, indent=2)

    print("cookies_refreshed=true")
    print(f"final_url={final_url}")
    print(f"cookies_saved={args.cookies_out}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
