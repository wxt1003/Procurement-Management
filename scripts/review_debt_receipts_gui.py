# -*- coding: utf-8 -*-
"""A standalone receipt reviewer for upgraded procurement databases (Python 3.8+)."""

from __future__ import annotations

from collections import defaultdict
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from queue import Empty, Queue
import sqlite3
from threading import Thread
from time import monotonic


SCHEMA_VERSION = "20261121"
LINKED_SOURCE = "LINKED_DEBT_RECEIPT"
NON_CASH_WORDS = ("定金", "抹零", "优惠", "减免", "折让")


class ReviewError(Exception):
    pass


@dataclass(frozen=True)
class Receipt:
    id: int
    version: int
    ledger_id: int
    date: str
    cents: int
    method: str
    remark: str
    address: str
    account_key: str
    source_type: str
    ignored: bool
    walk_in: bool

    @property
    def financial_key(self):
        return self.ledger_id, self.date, self.cents, self.method


@dataclass(frozen=True)
class ReviewItem:
    account: Receipt
    candidates: tuple[Receipt, ...]
    reason: str = ""


@dataclass(frozen=True)
class ReviewPlan:
    path: Path
    generation: str
    ready: tuple[ReviewItem, ...]
    manual: tuple[ReviewItem, ...]


def open_database(path: Path, mode: str):
    db = sqlite3.connect(
        f"{path.as_uri()}?mode={mode}", uri=True, timeout=2, isolation_level=None
    )
    db.row_factory = sqlite3.Row
    return db


def cash_method_sql(column: str):
    return " AND ".join(f"COALESCE({column}, '') NOT LIKE '%{word}%'" for word in NON_CASH_WORDS)


# Keep these cash and confirmed-link predicates in sync with the application's debt.ts.
ACCOUNT_CASH = (
    "a.entry_type = '欠款入账' AND a.direction = 'INCOME' AND a.amount_cents > 0 AND "
    + cash_method_sql("a.payment_method")
)
LEDGER_CASH = f"""
    t.type = 'PAYMENT' AND COALESCE(t.deleted_at, '') = '' AND t.amount_cents > 0
    AND t.deposit_id IS NULL AND COALESCE(t.deposit_order_no, '') = ''
    AND {cash_method_sql("t.method")}
    AND NOT (COALESCE(t.source_type, '') = 'ACCOUNT_ENTRY'
      AND (substr(COALESCE(t.source_key, ''), -8) = ':deposit'
        OR substr(COALESCE(t.source_key, ''), -9) = ':writeoff'))
"""
FINANCIAL_MATCH = """
    a.debt_ledger_id = t.ledger_id AND a.amount_cents = t.amount_cents AND a.date = t.date
    AND TRIM(COALESCE(a.payment_method, '')) = TRIM(COALESCE(t.method, ''))
"""
ACCOUNT_KEY = f"""
    COALESCE(CASE WHEN t.source_type = '{LINKED_SOURCE}' THEN t.source_key ELSE t.receipt_review_key END, '')
"""


def read_plan(db: sqlite3.Connection, path: Path) -> ReviewPlan:
    if not db.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_settings'"
    ).fetchone():
        raise ReviewError("所选文件不是门店业务账套。请选择采购管理系统使用的业务数据库。")
    settings = dict(db.execute(
        "SELECT key, value FROM app_settings WHERE key IN ('schema_version', 'database_generation')"
    ))
    version = settings.get("schema_version", "")
    if version != SCHEMA_VERSION:
        raise ReviewError(f"账套版本为 {version or '未知'}，此工具适用于 {SCHEMA_VERSION}。请选择对应版本的门店账套。")

    accounts = [
        Receipt(**row) for row in db.execute(f"""
            SELECT a.id, a.version, a.debt_ledger_id AS ledger_id, a.date, a.amount_cents AS cents,
                   TRIM(a.payment_method) AS method, a.remark, l.address,
                   a.sync_key AS account_key, '' AS source_type,
                   a.payment_reminder_ignored_at <> '' AS ignored, c.is_walk_in AS walk_in
            FROM account_entries a
            JOIN debt_ledgers l ON l.id = a.debt_ledger_id
            JOIN debt_customers c ON c.id = l.customer_id
            WHERE {ACCOUNT_CASH} AND a.sync_key <> ''
              AND NOT EXISTS (
                SELECT 1 FROM debt_transactions t
                WHERE t.source_type = '{LINKED_SOURCE}' AND t.source_key = a.sync_key
                  AND {LEDGER_CASH} AND {FINANCIAL_MATCH}
              )
            ORDER BY a.date, a.id
        """)
    ]
    payments = [
        Receipt(**row) for row in db.execute(f"""
            SELECT t.id, t.version, t.ledger_id, t.date, t.amount_cents AS cents,
                   TRIM(COALESCE(t.method, '')) AS method, t.remark, COALESCE(l.address, '') AS address,
                   {ACCOUNT_KEY} AS account_key, COALESCE(t.source_type, '') AS source_type,
                   (t.reviewed_at <> '' OR t.reviewed_by <> '' OR t.review_note <> '') AS ignored,
                   0 AS walk_in
            FROM debt_transactions t
            LEFT JOIN debt_ledgers l ON l.id = t.ledger_id
            WHERE {LEDGER_CASH}
              AND NOT (COALESCE(t.source_type, '') = '{LINKED_SOURCE}' AND EXISTS (
                SELECT 1 FROM account_entries a WHERE a.sync_key = t.source_key
                  AND {ACCOUNT_CASH} AND {FINANCIAL_MATCH}
              ))
            ORDER BY t.id
        """)
    ]
    reserved = {
        row[0] for row in db.execute(
            "SELECT source_key FROM debt_transactions WHERE source_type = ? AND source_key <> ''",
            (LINKED_SOURCE,),
        )
    }
    account_counts = defaultdict(int)
    for account in accounts:
        account_counts[account.financial_key] += 1
    by_key = defaultdict(list)
    by_fields = defaultdict(list)
    for payment in payments:
        by_key[payment.account_key].append(payment)
        by_fields[payment.financial_key].append(payment)

    ready, manual = [], []
    for account in accounts:
        previous = by_key.get(account.account_key, [])
        if account.ignored and not previous:
            continue
        exact = by_fields.get(account.financial_key, [])
        reason = review_reason(account, previous, exact, account_counts[account.financial_key], reserved)
        if reason:
            candidates = tuple({row.id: row for row in previous + exact}.values())
            manual.append(ReviewItem(account, candidates, reason))
        else:
            ready.append(ReviewItem(account, tuple(exact)))
    return ReviewPlan(path, settings.get("database_generation", ""), tuple(ready), tuple(manual))


def review_reason(account, previous, exact, same_account_count, reserved):
    if account.walk_in:
        return "散客账本"
    if account.ignored:
        return "每日流水已有忽略记录"
    if not account.method:
        return "付款方式为空"
    if account.account_key in reserved:
        return "流水标识已有标准关联"
    if not exact:
        return "历史关联的字段有差异" if previous else "未找到字段完全一致的账本收款"
    if len(exact) != 1 or same_account_count != 1:
        return "同日同额同付款方式存在多笔"
    payment = exact[0]
    if (payment.source_type or (payment.account_key and payment.account_key != account.account_key)
            or any(row.id != payment.id for row in previous)):
        return "历史来源有冲突"
    if payment.ignored:
        return "账本收款已有人工复核或忽略记录"
    if (not payment.account_key and payment.remark.strip() and account.remark.strip()
            and payment.remark.strip() != account.remark.strip()):
        return "两边备注有差异，缺少历史关联"
    return ""


def preview(path: Path) -> ReviewPlan:
    path = path.resolve(strict=True)
    with closing(open_database(path, "ro")) as db:
        db.execute("BEGIN")
        return read_plan(db, path)


def create_backup(db: sqlite3.Connection, source: Path) -> Path:
    directory = source.parent / "backups"
    directory.mkdir(exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    destination = directory / f"before-receipt-review-{source.stem}-{stamp}.db"
    destination.touch(exist_ok=False)
    started = monotonic()

    def progress(status, _remaining, _total):
        # Older supported Python versions do not export SQLITE_BUSY and SQLITE_LOCKED.
        if status in (5, 6) and monotonic() - started > 3:
            raise ReviewError("账套仍在使用。请关闭应用和后台服务后重试。")

    try:
        with closing(open_database(destination, "rw")) as copy:
            db.backup(copy, pages=256, progress=progress, sleep=0.05)
    except Exception:
        destination.unlink()
        raise
    return destination


def apply_plan(plan: ReviewPlan):
    if not plan.ready:
        raise ReviewError("当前没有可批量关联的收款。")
    with closing(open_database(plan.path, "rw")) as db:
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("BEGIN")
        if read_plan(db, plan.path) != plan:
            raise ReviewError("待复核数据已变化，请重新预览。")
        db.commit()

        backup_version = db.execute("PRAGMA data_version").fetchone()[0]
        backup_path = create_backup(db, plan.path)
        db.execute("PRAGMA locking_mode = EXCLUSIVE")
        db.execute("BEGIN EXCLUSIVE")
        try:
            if (db.execute("PRAGMA data_version").fetchone()[0] != backup_version
                    or read_plan(db, plan.path) != plan):
                raise ReviewError("备份期间账套出现变更，请关闭应用和后台服务，再重新预览。")
            timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            for item in plan.ready:
                account, payment = item.account, item.candidates[0]
                ledger = db.execute("""
                    UPDATE debt_transactions
                    SET source_type = ?, source_key = ?, receipt_review_key = '', version = version + 1
                    WHERE id = ? AND version = ? AND COALESCE(deleted_at, '') = ''
                """, (LINKED_SOURCE, account.account_key, payment.id, payment.version))
                daily = db.execute("""
                    UPDATE account_entries SET version = version + 1, updated_at = ?
                    WHERE id = ? AND version = ? AND sync_key = ?
                """, (timestamp, account.id, account.version, account.account_key))
                if ledger.rowcount != 1 or daily.rowcount != 1:
                    raise ReviewError("一笔收款已变更，整批关联已撤回。请重新预览。")
                db.execute("""
                    INSERT INTO account_day_revisions(date, revision) VALUES (?, 1)
                    ON CONFLICT(date) DO UPDATE SET revision = revision + 1
                """, (account.date,))
                db.execute("""
                    INSERT INTO operation_logs(datetime, content, category, operator_name)
                    VALUES (?, ?, 'other', '收款批量复核')
                """, (timestamp, f"核对历史资金流水与账本收款：ID {payment.id}"))
            remaining = read_plan(db, plan.path)
            db.commit()
        except Exception:
            db.rollback()
            raise
    return backup_path, remaining


def money(cents):
    return f"¥{cents // 100:,}.{cents % 100:02d}"


def difference_text(account, payment):
    fields = ("地址账本", "日期", "金额", "付款方式")
    return "、".join(field for field, left, right in zip(fields, account.financial_key, payment.financial_key)
                    if left != right) or "财务字段一致"


def launch():
    try:
        import tkinter as tk
        from tkinter import filedialog, messagebox, ttk
    except ImportError as error:
        raise SystemExit("此工具使用 Python 自带的 Tkinter。请在 Windows Python 安装选项中启用 Tcl/Tk。") from error

    class ReviewWindow:
        def __init__(self, root):
            self.root = root
            root.title("收款批量复核")
            root.geometry("1000x650")
            root.minsize(760, 500)
            root.protocol("WM_DELETE_WINDOW", self.close)
            self.path = tk.StringVar()
            self.summary = tk.StringVar(value="选择采购管理系统的门店账套进行只读预览。")
            self.status = tk.StringVar(value="等待选择账套")
            self.plan = None
            self.busy = False
            self.results = Queue()
            self.rows = {}

            body = ttk.Frame(root, padding=16)
            body.pack(fill="both", expand=True)
            body.columnconfigure(0, weight=1)
            body.rowconfigure(3, weight=1)
            ttk.Label(body, text="收款批量复核", font=("Microsoft YaHei UI", 17, "bold")).grid(sticky="w", pady=(0, 12))
            file_row = ttk.Frame(body)
            file_row.grid(row=1, sticky="ew")
            file_row.columnconfigure(0, weight=1)
            ttk.Entry(file_row, textvariable=self.path, state="readonly").grid(row=0, column=0, sticky="ew")
            self.choose_button = ttk.Button(file_row, text="选择账套…", command=self.choose)
            self.choose_button.grid(row=0, column=1, padx=(8, 0))
            self.preview_button = ttk.Button(file_row, text="重新预览", command=self.refresh, state="disabled")
            self.preview_button.grid(row=0, column=2, padx=(8, 0))
            ttk.Label(body, textvariable=self.summary).grid(row=2, sticky="w", pady=(12, 8))

            self.tabs = ttk.Notebook(body)
            self.tabs.grid(row=3, sticky="nsew")
            self.ready_tree = self.add_tab("可批量关联")
            self.manual_tree = self.add_tab("待人工核对")
            details = ttk.LabelFrame(body, text="收款明细", padding=(8, 5))
            details.grid(row=4, sticky="ew", pady=8)
            details.columnconfigure(0, weight=1)
            self.details = tk.Text(details, height=5, wrap="word", state="disabled", font=("Microsoft YaHei UI", 9))
            self.details.grid(row=0, column=0, sticky="ew")
            detail_scroll = ttk.Scrollbar(details, command=self.details.yview)
            detail_scroll.grid(row=0, column=1, sticky="ns")
            self.details.configure(yscrollcommand=detail_scroll.set)
            self.show_details("选择一条记录查看每日流水和账本收款。")

            footer = ttk.Frame(body)
            footer.grid(row=5, sticky="ew")
            footer.columnconfigure(0, weight=1)
            ttk.Label(footer, textvariable=self.status, wraplength=560).grid(row=0, column=0, sticky="w")
            self.apply_button = ttk.Button(footer, text="执行批量关联", command=self.confirm, state="disabled")
            self.apply_button.grid(row=0, column=1, padx=(8, 0), sticky="e")

        def add_tab(self, label):
            frame = ttk.Frame(self.tabs)
            self.tabs.add(frame, text=label)
            columns = ("address", "date", "amount", "method", "reason")
            tree = ttk.Treeview(frame, columns=columns, show="headings", selectmode="browse")
            for key, title, width in zip(columns, ("地址账本", "流水日期", "金额", "付款方式", "核对结果"),
                                         (200, 100, 95, 100, 300)):
                tree.heading(key, text=title)
                tree.column(key, width=width, minwidth=65, stretch=key in ("address", "reason"))
            tree.pack(side="left", fill="both", expand=True)
            scroll = ttk.Scrollbar(frame, command=tree.yview)
            scroll.pack(side="right", fill="y")
            tree.configure(yscrollcommand=scroll.set)
            tree.bind("<<TreeviewSelect>>", lambda _event: self.select_row(tree))
            return tree

        def show_details(self, text):
            self.details.configure(state="normal")
            self.details.delete("1.0", "end")
            self.details.insert("1.0", text)
            self.details.configure(state="disabled")

        def select_row(self, tree):
            selected = tree.selection()
            if not selected or (tree, selected[0]) not in self.rows:
                return
            item = self.rows[(tree, selected[0])]
            a = item.account
            lines = [f"每日流水 #{a.id} · {a.address} · {a.date} · {money(a.cents)} · {a.method or '未填付款方式'}"]
            if a.remark:
                lines.append(f"每日流水备注 · {a.remark}")
            for p in item.candidates:
                lines.append(f"账本收款 #{p.id} · {p.address} · {p.date} · {money(p.cents)} · "
                             f"{p.method or '未填付款方式'} · {difference_text(a, p)}")
                if p.remark:
                    lines.append(f"账本收款备注 · {p.remark}")
            if item.reason:
                lines.append(f"核对说明 · {item.reason}")
            self.show_details("\n".join(lines))

        def choose(self):
            filename = filedialog.askopenfilename(
                title="选择门店业务账套",
                filetypes=[("SQLite 账套", ("*.db", "*.sqlite", "*.sqlite3")), ("所有文件", "*.*")],
                parent=self.root,
            )
            if filename:
                self.path.set(filename)
                self.refresh()

        def refresh(self):
            if not self.path.get() or self.busy:
                return
            selected = Path(self.path.get())
            self.display_plan(None)
            self.run_task(lambda: preview(selected), self.preview_done, "正在只读预览…")

        def confirm(self):
            plan = self.plan
            if self.busy or plan is None or not plan.ready:
                return
            if messagebox.askyesno(
                "确认批量关联",
                f"账套：{plan.path}\n\n将关联 {len(plan.ready)} 笔现有收款，并在账套旁生成备份。"
                "\n请先关闭连接这个账套的采购管理系统和后台服务。\n\n现在执行吗？",
                default="no", parent=self.root,
            ):
                self.run_task(lambda: apply_plan(plan), self.apply_done, "正在备份并校验账套，请稍候…")

        def display_plan(self, plan):
            self.plan = plan
            self.rows.clear()
            for tree, items in ((self.ready_tree, plan.ready if plan else ()),
                                (self.manual_tree, plan.manual if plan else ())):
                tree.delete(*tree.get_children())
                for item in items:
                    a = item.account
                    iid = tree.insert("", "end", values=(a.address, a.date, money(a.cents), a.method,
                                                        item.reason or "唯一对应，字段一致"))
                    self.rows[(tree, iid)] = item
            if plan:
                self.tabs.tab(self.ready_tree.master, text=f"可批量关联 ({len(plan.ready)})")
                self.tabs.tab(self.manual_tree.master, text=f"待人工核对 ({len(plan.manual)})")
                self.summary.set(f"待核对 {len(plan.ready) + len(plan.manual)} 笔  ·  可批量关联 {len(plan.ready)} 笔  ·  需人工核对 {len(plan.manual)} 笔")
                self.tabs.select(self.ready_tree.master if plan.ready else self.manual_tree.master)
            else:
                self.tabs.tab(self.ready_tree.master, text="可批量关联")
                self.tabs.tab(self.manual_tree.master, text="待人工核对")
                self.summary.set("正在读取账套…")
            self.show_details("选择一条记录查看每日流水和账本收款。")

        def set_busy(self, busy):
            self.busy = busy
            self.choose_button.configure(state="disabled" if busy else "normal")
            self.preview_button.configure(state="normal" if not busy and self.path.get() else "disabled")
            self.apply_button.configure(state="normal" if not busy and self.plan and self.plan.ready else "disabled")

        def run_task(self, task, done, status):
            self.status.set(status)
            self.set_busy(True)

            def worker():
                try:
                    self.results.put((task(), None))
                except Exception as error:
                    self.results.put((None, error))

            Thread(target=worker).start()
            self.root.after(80, self.poll, done)

        def poll(self, done):
            try:
                result, error = self.results.get_nowait()
            except Empty:
                self.root.after(80, self.poll, done)
                return
            if error is None:
                done(result)
            else:
                self.display_plan(None)
                self.summary.set("请重新预览账套。")
                self.status.set("操作中止")
                if isinstance(error, sqlite3.Error) and any(
                    word in str(error).lower() for word in ("locked", "busy")
                ):
                    error = ReviewError("账套仍在使用。请关闭采购管理系统和后台服务后重试。")
                messagebox.showerror("收款批量复核", str(error), parent=self.root)
            self.set_busy(False)

        def preview_done(self, plan):
            self.path.set(str(plan.path))
            self.display_plan(plan)
            self.status.set("预览完成")

        def apply_done(self, result):
            backup_path, remaining = result
            count = len(self.plan.ready)
            self.display_plan(remaining)
            self.status.set(f"已关联 {count} 笔 · 备份：{backup_path}")
            messagebox.showinfo("批量关联完成",
                                f"已关联 {count} 笔，剩余 {len(remaining.manual)} 笔待人工核对。\n\n备份：{backup_path}",
                                parent=self.root)

        def close(self):
            if not self.busy:
                self.root.destroy()

    root = tk.Tk()
    ReviewWindow(root)
    root.mainloop()


if __name__ == "__main__":
    launch()
