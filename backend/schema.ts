export const CURRENT_SCHEMA_VERSION = 20260621

export const DEFAULT_PAYMENT_METHODS = ['微信', '支付宝', '现金', '农业银行'] as const

export interface ColumnMigration {
  table: string
  column: string
  definition: string
}

export const CREATE_API_TABLES_SQL = `    CREATE TABLE IF NOT EXISTS payment_methods (
      name TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS operation_logs (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      datetime TEXT    NOT NULL,
      content  TEXT    NOT NULL,
      category TEXT    NOT NULL DEFAULT 'other'
    );

    CREATE TABLE IF NOT EXISTS supplier_types (
      name TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS goods_units (
      name TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS goods_specs (
      name TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      name    TEXT    NOT NULL,
      type    TEXT    NOT NULL DEFAULT '生产厂家',
      address TEXT    NOT NULL DEFAULT '',
      phone   TEXT    NOT NULL DEFAULT '',
      remark  TEXT    NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS goods (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      code        TEXT    NOT NULL,
      spec        TEXT    NOT NULL DEFAULT '',
      spec_unit   TEXT    NOT NULL DEFAULT '',
      unit        TEXT    NOT NULL DEFAULT '',
      supplier_id INTEGER NOT NULL DEFAULT 0,
      price       REAL    NOT NULL DEFAULT 0,
      remark      TEXT    NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS purchase_records (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      date          TEXT    NOT NULL,
      goods_id      INTEGER NOT NULL DEFAULT 0,
      code          TEXT    NOT NULL DEFAULT '',
      spec          TEXT    NOT NULL DEFAULT '',
      unit          TEXT    NOT NULL DEFAULT '',
      qty           REAL    NOT NULL DEFAULT 0,
      supplier_id   INTEGER NOT NULL DEFAULT 0,
      supplier_name TEXT    NOT NULL DEFAULT '',
      price         REAL    NOT NULL DEFAULT 0,
      subtotal      REAL    NOT NULL DEFAULT 0,
      stock_status  INTEGER NOT NULL DEFAULT 0,
      pay_status    INTEGER NOT NULL DEFAULT 0,
      pay_amount    REAL,
      pay_date      TEXT,
      pay_method    TEXT DEFAULT NULL,
      address       TEXT    NOT NULL DEFAULT '',
      remark        TEXT    NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS account_entries (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      date           TEXT NOT NULL,
      direction      TEXT NOT NULL DEFAULT 'EXPENSE',
      entry_type     TEXT NOT NULL DEFAULT '费用',
      subject        TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT '',
      deposit_id     INTEGER,
      amount         REAL NOT NULL DEFAULT 0,
      remark         TEXT NOT NULL DEFAULT '',
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deposit_records (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      date            TEXT NOT NULL,
      order_no        TEXT NOT NULL,
      deposit_amount  REAL NOT NULL DEFAULT 0,
      payment_method  TEXT NOT NULL DEFAULT '',
      address         TEXT NOT NULL DEFAULT '',
      contact         TEXT NOT NULL DEFAULT '',
      contact_phone   TEXT NOT NULL DEFAULT '',
      remark          TEXT NOT NULL DEFAULT '',
      status          TEXT NOT NULL DEFAULT 'PENDING_DEDUCTION',
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL,
      deleted_at      TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS todo_tasks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status      TEXT NOT NULL DEFAULT 'TODO',
      priority    TEXT NOT NULL DEFAULT 'MEDIUM',
      assignee    TEXT NOT NULL DEFAULT '',
      due_date    TEXT,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL,
      completed_at TEXT,
      deleted_at  TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS attendance_employees (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_no TEXT NOT NULL DEFAULT '',
      name        TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL,
      deleted_at  TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS attendance_records (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      date        TEXT NOT NULL,
      status      TEXT NOT NULL,
      updated_at  TEXT NOT NULL,
      UNIQUE(employee_id, date),
      FOREIGN KEY (employee_id) REFERENCES attendance_employees(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS debt_customers (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      type       TEXT    NOT NULL DEFAULT 'INDIVIDUAL',
      name       TEXT    NOT NULL,
      phone      TEXT    NOT NULL DEFAULT '',
      remark     TEXT    NOT NULL DEFAULT '',
      status     TEXT    NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS debt_ledgers (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id     INTEGER NOT NULL,
      address         TEXT    NOT NULL,
      recipient       TEXT    NOT NULL DEFAULT '',
      recipient_phone TEXT    NOT NULL DEFAULT '',
      status          TEXT    NOT NULL DEFAULT 'ACTIVE',
      created_at      TEXT    NOT NULL,
      remark          TEXT    NOT NULL DEFAULT '',
      FOREIGN KEY (customer_id) REFERENCES debt_customers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS debt_transactions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_id  INTEGER NOT NULL,
      type       TEXT    NOT NULL,
      amount     REAL    NOT NULL DEFAULT 0,
      date       TEXT    NOT NULL,
      order_no   TEXT,
      method     TEXT,
      deposit_order_no TEXT,
      remark     TEXT    NOT NULL DEFAULT '',
      balance    REAL    NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL,
      deleted_at TEXT    NOT NULL DEFAULT '',
      FOREIGN KEY (ledger_id) REFERENCES debt_ledgers(id) ON DELETE CASCADE
    );
  
`

export const COLUMN_MIGRATIONS: ColumnMigration[] = [
  { table: 'operation_logs', column: 'category', definition: "TEXT NOT NULL DEFAULT 'other'" },
  { table: 'purchase_records', column: 'pay_method', definition: 'TEXT DEFAULT NULL' },
  { table: 'purchase_records', column: 'address', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_records', column: 'remark', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'account_entries', column: 'entry_type', definition: "TEXT NOT NULL DEFAULT '费用'" },
  { table: 'account_entries', column: 'updated_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'account_entries', column: 'deposit_id', definition: 'INTEGER' },
  { table: 'deposit_records', column: 'status', definition: "TEXT NOT NULL DEFAULT 'PENDING_DEDUCTION'" },
  { table: 'deposit_records', column: 'deleted_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'todo_tasks', column: 'completed_at', definition: 'TEXT' },
  { table: 'todo_tasks', column: 'deleted_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'attendance_employees', column: 'employee_no', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'attendance_employees', column: 'deleted_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_customers', column: 'status', definition: "TEXT NOT NULL DEFAULT 'ACTIVE'" },
  { table: 'debt_ledgers', column: 'recipient', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_ledgers', column: 'recipient_phone', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_ledgers', column: 'status', definition: "TEXT NOT NULL DEFAULT 'ACTIVE'" },
  { table: 'debt_ledgers', column: 'remark', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'balance', definition: 'REAL NOT NULL DEFAULT 0' },
  { table: 'debt_transactions', column: 'created_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'deleted_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'deposit_order_no', definition: 'TEXT DEFAULT NULL' },
  { table: 'goods', column: 'spec_unit', definition: "TEXT NOT NULL DEFAULT ''" },
]

export const CREATE_API_INDEXES_SQL = `    CREATE INDEX IF NOT EXISTS idx_logs_datetime ON operation_logs(datetime);
    CREATE INDEX IF NOT EXISTS idx_logs_category ON operation_logs(category);
    CREATE INDEX IF NOT EXISTS idx_logs_datetime_id ON operation_logs(datetime DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_logs_category_datetime_id ON operation_logs(category, datetime DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers(name);
    CREATE INDEX IF NOT EXISTS idx_suppliers_type ON suppliers(type);
    CREATE INDEX IF NOT EXISTS idx_goods_code ON goods(code);
    CREATE INDEX IF NOT EXISTS idx_goods_spec ON goods(spec);
    CREATE INDEX IF NOT EXISTS idx_goods_supplier_id ON goods(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_goods_id_desc ON goods(id DESC);
    CREATE INDEX IF NOT EXISTS idx_goods_supplier_id_id ON goods(supplier_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_goods_spec_id ON goods(spec, id DESC);
    CREATE INDEX IF NOT EXISTS idx_purchase_date_id ON purchase_records(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_purchase_supplier ON purchase_records(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_purchase_stock ON purchase_records(stock_status);
    CREATE INDEX IF NOT EXISTS idx_purchase_pay ON purchase_records(pay_status);
    CREATE INDEX IF NOT EXISTS idx_purchase_qty ON purchase_records(qty);
    CREATE INDEX IF NOT EXISTS idx_account_entries_date_id ON account_entries(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_account_entries_method ON account_entries(payment_method);
    CREATE INDEX IF NOT EXISTS idx_account_entries_direction ON account_entries(direction);
    CREATE INDEX IF NOT EXISTS idx_deposit_records_order_no ON deposit_records(order_no);
    CREATE INDEX IF NOT EXISTS idx_deposit_records_date_id ON deposit_records(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_deposit_records_deleted_at ON deposit_records(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_status_sort ON todo_tasks(status, sort_order, id);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_priority ON todo_tasks(priority);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_due_date ON todo_tasks(due_date);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_deleted_at ON todo_tasks(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_attendance_employees_deleted_at ON attendance_employees(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_attendance_records_date ON attendance_records(date);
    CREATE INDEX IF NOT EXISTS idx_attendance_records_employee_date ON attendance_records(employee_id, date);
    CREATE INDEX IF NOT EXISTS idx_debt_customers_name ON debt_customers(name);
    CREATE INDEX IF NOT EXISTS idx_debt_ledgers_customer ON debt_ledgers(customer_id);
    CREATE INDEX IF NOT EXISTS idx_debt_ledgers_status ON debt_ledgers(status);
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_ledger ON debt_transactions(ledger_id);
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_date ON debt_transactions(date);
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_deleted_at ON debt_transactions(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_deposit_order_no ON debt_transactions(deposit_order_no);
  
`
