export const CURRENT_SCHEMA_VERSION = 20261121

export const DEFAULT_PAYMENT_METHODS = ['微信', '支付宝', '现金', '农业银行'] as const

/** 默认仓库。当前单仓经营，warehouses 表留着是为了让流水从第一天就带仓库维度。 */
export const DEFAULT_WAREHOUSE_NAME = '渝北仓库'

/**
 * 「没有指定色号」的哨兵批次。
 *
 * 色号即批次。库存维度是 (goods_id, color_code, warehouse_id)，而 SQLite 的 UNIQUE
 * 索引里 NULL 互不相等——允许色号为空的话，同一个编号能插进无数条「无色号」结存，
 * 唯一约束形同虚设。用哨兵值把字段变成永远非空，这个坑直接消失。
 *
 * 代价是 DF 成了一个混池：真正没色号的货和图省事没填的货混在一起。这是运营纪律
 * 问题，技术只能提供可见性——库存台账上常驻「DF 池占比」指标就是为此。
 */
export const DEFAULT_COLOR_CODE = 'DF'

export const CREATE_ACCOUNT_ENTRIES_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS account_entries (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      sync_key       TEXT NOT NULL DEFAULT '',
      date           TEXT NOT NULL,
      direction      TEXT NOT NULL DEFAULT 'EXPENSE',
      entry_type     TEXT NOT NULL DEFAULT '费用',
      expense_subtype TEXT NOT NULL DEFAULT '',
      purchase_record_id INTEGER,
      subject        TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT '',
      deposit_id     INTEGER,
      debt_ledger_id INTEGER,
      order_amount_cents INTEGER,
      settlement_deposit_id INTEGER,
      deposit_deduction_cents INTEGER NOT NULL DEFAULT 0,
      write_off_amount_cents INTEGER NOT NULL DEFAULT 0,
      amount_cents   INTEGER NOT NULL DEFAULT 0,
      remark         TEXT NOT NULL DEFAULT '',
      version        INTEGER NOT NULL DEFAULT 1,
      sort_order     INTEGER NOT NULL DEFAULT 0,
      -- 非空即表示「用户确认这笔欠款入账在账本里已经记过了，别再提醒」。
      -- 金额或欠款地址一改，这个判断就不再成立，applyAccountDayRows 会把它清掉。
      payment_reminder_ignored_at TEXT NOT NULL DEFAULT '',
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL,
      FOREIGN KEY (deposit_id) REFERENCES deposit_records(id),
      FOREIGN KEY (settlement_deposit_id) REFERENCES deposit_records(id),
      CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      CHECK (direction IN ('INCOME', 'EXPENSE')),
      CHECK (entry_type IN ('费用', '成本', '销售单', '定金', '欠款入账', '其他')),
      CHECK (typeof(amount_cents) = 'integer'),
      CHECK (order_amount_cents IS NULL OR (typeof(order_amount_cents) = 'integer' AND order_amount_cents > 0)),
      CHECK (typeof(deposit_deduction_cents) = 'integer' AND deposit_deduction_cents >= 0),
      CHECK (typeof(write_off_amount_cents) = 'integer' AND write_off_amount_cents >= 0),
      CHECK (typeof(version) = 'integer' AND version >= 1),
      CHECK (typeof(sort_order) = 'integer' AND sort_order >= 0),
      CHECK ((entry_type = '定金' AND deposit_id IS NOT NULL) OR (entry_type <> '定金' AND deposit_id IS NULL)),
      CHECK (entry_type <> '定金' OR amount_cents > 0),
      CHECK (
        (settlement_deposit_id IS NULL AND deposit_deduction_cents = 0)
        OR (settlement_deposit_id IS NOT NULL AND deposit_deduction_cents > 0)
      ),
      CHECK (entry_type IN ('销售单', '欠款入账') OR (
        order_amount_cents IS NULL AND settlement_deposit_id IS NULL
        AND deposit_deduction_cents = 0 AND write_off_amount_cents = 0
      ))
    );
`

export const CREATE_DEPOSIT_RECORDS_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS deposit_records (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      date            TEXT NOT NULL,
      order_no        TEXT NOT NULL,
      deposit_amount_cents INTEGER NOT NULL,
      payment_method  TEXT NOT NULL,
      address         TEXT NOT NULL DEFAULT '',
      contact         TEXT NOT NULL DEFAULT '',
      contact_phone   TEXT NOT NULL DEFAULT '',
      remark          TEXT NOT NULL DEFAULT '',
      status          TEXT NOT NULL DEFAULT 'PENDING_DEDUCTION',
      origin          TEXT NOT NULL DEFAULT 'MANUAL',
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL,
      deleted_at      TEXT NOT NULL DEFAULT '',
      CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      CHECK (TRIM(order_no) <> ''),
      CHECK (typeof(deposit_amount_cents) = 'integer' AND deposit_amount_cents > 0),
      CHECK (TRIM(payment_method) <> ''),
      CHECK (status IN ('PENDING_DEDUCTION', 'PARTIALLY_DEDUCTED', 'DEDUCTED', 'REFUNDED')),
      CHECK (origin IN ('MANUAL', 'ACCOUNT_ENTRY')),
      CHECK (typeof(version) = 'integer' AND version >= 1)
    );
`

export const CREATE_DEBT_TRANSACTIONS_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS debt_transactions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_id  INTEGER NOT NULL,
      type       TEXT    NOT NULL,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      date       TEXT    NOT NULL,
      order_no   TEXT,
      method     TEXT,
      deposit_order_no TEXT,
      deposit_id INTEGER,
      source_type TEXT NOT NULL DEFAULT '',
      source_key  TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      receipt_review_key TEXT NOT NULL DEFAULT '',
      remark     TEXT    NOT NULL DEFAULT '',
      balance_cents INTEGER NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL,
      deleted_at TEXT    NOT NULL DEFAULT '',
      amended_at TEXT    NOT NULL DEFAULT '',
      reviewed_at TEXT   NOT NULL DEFAULT '',
      reviewed_by TEXT   NOT NULL DEFAULT '',
      review_note TEXT   NOT NULL DEFAULT '',
      write_off_reason TEXT NOT NULL DEFAULT '',
      linked_payment_id INTEGER,
      FOREIGN KEY (ledger_id) REFERENCES debt_ledgers(id) ON DELETE CASCADE,
      FOREIGN KEY (deposit_id) REFERENCES deposit_records(id),
      CHECK (type IN ('DEBT', 'PAYMENT', 'WRITE_OFF')),
      CHECK (typeof(amount_cents) = 'integer'),
      CHECK (typeof(balance_cents) = 'integer'),
      CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      CHECK (deposit_id IS NULL OR type = 'PAYMENT')
    );
`

export interface ColumnMigration {
  table: string
  column: string
  definition: string
}

export const CREATE_ORGANIZATIONS_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS organizations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(name),
      CHECK (TRIM(name) <> ''), CHECK (is_active IN (0, 1))
    );
`

export const CREATE_USERS_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      display_name TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '',
      pushplus_token TEXT NOT NULL DEFAULT '',
      pushplus_channel TEXT NOT NULL DEFAULT 'clawbot',
      pushplus_enabled INTEGER NOT NULL DEFAULT 1,
      password_hash TEXT NOT NULL,
      organization_id INTEGER NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_system_admin INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (organization_id) REFERENCES organizations(id),
      CHECK (TRIM(username) <> ''), CHECK (TRIM(display_name) <> ''),
      CHECK (is_active IN (0, 1)), CHECK (is_system_admin IN (0, 1))
    );
`

export const CREATE_USER_SESSIONS_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS user_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      revoked_at TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      client_address TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
`

/**
 * 业务权限授予。**权限点是行数据，不是表结构**——加一个权限点只是插一行，
 * 不需要迁移、不用抬 schema 版本号。若改用 users 表加布尔列，每加一个权限就是一次迁移。
 *
 * 刻意不做完整 RBAC（角色表、权限矩阵、继承）：角色不是写死的人，而是权限的投影。
 * 审核员 = 任何持有 stock.inbound.approve 的账号，新增用户授予该权限即可，不改代码。
 */
export const CREATE_USER_PERMISSIONS_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS user_permissions (
      user_id        INTEGER NOT NULL,
      permission_key TEXT    NOT NULL,
      granted_at     TEXT    NOT NULL,
      PRIMARY KEY (user_id, permission_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CHECK (TRIM(permission_key) <> '')
    );
`

/*
 * 多门店（2026-10-05）：账号表（组织 = 门店、用户、会话、权限）放共用的账号库 accounts.db，
 * 其余全部是业务表，每个门店一个库文件。单元测试仍把两部分建在同一个文件里（CREATE_API_TABLES_SQL）。
 * 门店库 ATTACH 账号库：业务代码里没写库名的 users / user_permissions 会落到账号库。
 */
export const CREATE_AUTH_TABLES_SQL = `    ${CREATE_ORGANIZATIONS_TABLE_SQL}

    ${CREATE_USERS_TABLE_SQL}

    ${CREATE_USER_SESSIONS_TABLE_SQL}

    ${CREATE_USER_PERMISSIONS_TABLE_SQL}
`

/** 账号库里的表名。门店库里出现同名表（老的合一库）要先挪开，否则会遮住账号库 */
export const AUTH_TABLE_NAMES = ['organizations', 'users', 'user_sessions', 'user_permissions'] as const

/**
 * 库存流水表单独成常量：加流水类型要改 CHECK，SQLite 改不了约束只能重建表
 * （migrations.ts upgradeStockMovementTypes 用它建新表）。
 */
export const CREATE_STOCK_MOVEMENTS_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS stock_movements (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      date           TEXT    NOT NULL,
      type           TEXT    NOT NULL,
      goods_id       INTEGER NOT NULL,
      code           TEXT    NOT NULL DEFAULT '',
      spec           TEXT    NOT NULL DEFAULT '',
      color_code     TEXT    NOT NULL DEFAULT 'DF',
      unit           TEXT    NOT NULL DEFAULT '',
      warehouse_id   INTEGER NOT NULL DEFAULT 1,
      -- 入为正、出为负。一个字段不拆两列：结存就是 SUM(qty)，不用管方向。
      qty            REAL    NOT NULL DEFAULT 0,
      -- 成本从第一天就落库（整数分，遵守全链路整数分底线）。M6 算毛利时
      -- 不用回填历史流水——现在加是零成本，那时候补要动所有已写的接口。
      cost_cents     INTEGER NOT NULL DEFAULT 0,
      source_type    TEXT    NOT NULL DEFAULT '',
      -- 指向来源单据的**明细行**而不是单头：一张单有多行，挂单头没法做行级幂等。
      source_line_id INTEGER NOT NULL DEFAULT 0,
      operator_id    INTEGER NOT NULL DEFAULT 0,
      remark         TEXT    NOT NULL DEFAULT '',
      created_at     TEXT    NOT NULL,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      CHECK (TRIM(color_code) <> ''),
      CHECK (qty <> 0),
      CHECK (typeof(cost_cents) = 'integer'),
      CHECK (type IN (
        'OPENING', 'PURCHASE_IN', 'SALES_OUT', 'SALES_RETURN_IN',
        'PURCHASE_RETURN_OUT', 'COUNT_ADJUST', 'MANUAL_ADJUST',
        'MERGE_OUT', 'MERGE_IN'
      ))
    );
`

export const CREATE_BUSINESS_TABLES_SQL = `
    -- sort_order 决定全系统各处下拉/胶囊的显示顺序，也决定新记录的默认付款方式。
    -- 从 1 开始；0 表示「还没排过序」（加列迁移的默认值），
    -- backfillPaymentMethodSortOrder 会按原有顺序补齐。
    -- is_active = 0 是停用：被记录引用着删不掉、又不想再用的方式，新记录的选项里不再出现，历史记录照旧显示名字。
    CREATE TABLE IF NOT EXISTS payment_methods (
      name       TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active  INTEGER NOT NULL DEFAULT 1
    );

    -- 库位字典，在「设置 → 系统字段管理」维护，入库审核时从这里选。
    -- 与付款方式同构：名字即主键，sort_order 决定下拉顺序。
    CREATE TABLE IF NOT EXISTS storage_locations (
      name       TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL DEFAULT 0,
      CHECK (TRIM(name) <> '')
    );

    -- 销售单据费用名称（运费、搬运费……），在「设置 → 系统字段管理」维护。与库位同构
    CREATE TABLE IF NOT EXISTS sales_fee_names (
      name       TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL DEFAULT 0,
      CHECK (TRIM(name) <> '')
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS account_day_revisions (
      date     TEXT PRIMARY KEY,
      revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
    );

    CREATE TABLE IF NOT EXISTS command_receipts (
      command_id   TEXT PRIMARY KEY,
      command_type TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      result_json  TEXT NOT NULL,
      created_at   TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS data_change_events (
      sequence          INTEGER PRIMARY KEY AUTOINCREMENT,
      topics_json       TEXT NOT NULL,
      affected_dates_json TEXT NOT NULL DEFAULT '[]',
      account_sync_keys_json TEXT NOT NULL DEFAULT '[]',
      deposit_ids_json  TEXT NOT NULL DEFAULT '[]',
      receipt_ledger_ids_json TEXT NOT NULL DEFAULT '[]',
      source_client_id  TEXT NOT NULL DEFAULT '',
      changed_at        TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_request_events (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id          TEXT NOT NULL,
      command_id          TEXT NOT NULL DEFAULT '',
      method              TEXT NOT NULL,
      path                TEXT NOT NULL,
      outcome             TEXT NOT NULL,
      status_code         INTEGER NOT NULL,
      error_code          TEXT NOT NULL DEFAULT '',
      client_id           TEXT NOT NULL DEFAULT '',
      client_version      TEXT NOT NULL DEFAULT '',
      client_address      TEXT NOT NULL DEFAULT '',
      database_generation TEXT NOT NULL DEFAULT '',
      duration_ms         INTEGER NOT NULL DEFAULT 0,
      details_json        TEXT NOT NULL DEFAULT '{}',
      created_at          TEXT NOT NULL,
      CHECK (outcome IN ('SUCCESS', 'VALIDATION_ERROR', 'CONFLICT', 'CLIENT_REJECTED', 'TRANSACTION_ERROR', 'SYNC_RECOVERY')),
      CHECK (status_code >= 0),
      CHECK (duration_ms >= 0)
    );

    CREATE TABLE IF NOT EXISTS api_client_observations (
      client_key      TEXT PRIMARY KEY,
      client_id       TEXT NOT NULL DEFAULT '',
      client_version  TEXT NOT NULL DEFAULT '',
      client_address  TEXT NOT NULL DEFAULT '',
      first_seen_at   TEXT NOT NULL,
      last_seen_at    TEXT NOT NULL,
      request_count   INTEGER NOT NULL DEFAULT 1 CHECK (request_count >= 1)
    );

    CREATE TABLE IF NOT EXISTS operation_logs (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      datetime      TEXT    NOT NULL,
      content       TEXT    NOT NULL,
      category      TEXT    NOT NULL DEFAULT 'other',
      operator_name TEXT    NOT NULL DEFAULT ''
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

    -- 规格实体：一条 = (尺寸, 片/箱, kg/箱) 三元组，同一尺寸可以有多条箱规。
    -- 换算的基准单位固定是「箱」，所以没有 base_unit；面积由尺寸和片数算得，不落库。
    -- 与上面的 goods_specs 字典表并存，等所有写入点切过来后再废弃字典表。
    CREATE TABLE IF NOT EXISTS goods_spec_profiles (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      size_text       TEXT    NOT NULL,
      spec_unit       TEXT    NOT NULL DEFAULT '',
      -- 换算规则是「N 个 sub_unit = 1 个 base_unit = M kg」，单位对由用户自己填：
      -- 瓷砖是 片/箱，腰线可能是 支/盒，配件可能是 个/包。两个单位都必须显式存在这一行上，
      -- 不能靠尺寸推——实测 300*300 下面既有「片」也有「平方」的编号（2026-09-08）。
      sub_unit        TEXT    NOT NULL DEFAULT '',
      base_unit       TEXT    NOT NULL DEFAULT '',
      sub_per_base    REAL    NOT NULL DEFAULT 0,
      weight_per_base REAL    NOT NULL DEFAULT 0,
      is_default      INTEGER NOT NULL DEFAULT 0,
      remark          TEXT    NOT NULL DEFAULT '',
      CHECK (is_default IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      name    TEXT    NOT NULL,
      type    TEXT    NOT NULL DEFAULT '生产厂家',
      contact TEXT    NOT NULL DEFAULT '',
      address TEXT    NOT NULL DEFAULT '',
      phone   TEXT    NOT NULL DEFAULT '',
      brands  TEXT    NOT NULL DEFAULT '[]',
      remark  TEXT    NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS goods (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      code        TEXT    NOT NULL,
      brand       TEXT    NOT NULL DEFAULT '',
      spec        TEXT    NOT NULL DEFAULT '',
      spec_unit   TEXT    NOT NULL DEFAULT '',
      -- 0 = 跟随该尺寸的默认规格（按 spec 文本解析），> 0 = 人工显式绑定，永远覆盖默认
      spec_id     INTEGER NOT NULL DEFAULT 0,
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
      -- 下单当时的规格单位快照，写入时从 goods 反查；不再 JOIN 商品表现取
      spec_unit     TEXT    NOT NULL DEFAULT '',
      -- 色号（批次号）：同一个编号不同色号会有色差，是分辨批次的依据。
      -- 属于这一笔进货的事实，不挂在商品档案上；选填，留空是常态。
      color_code    TEXT    NOT NULL DEFAULT '',
      unit          TEXT    NOT NULL DEFAULT '',
      qty           REAL    NOT NULL DEFAULT 0,
      supplier_id   INTEGER NOT NULL DEFAULT 0,
      supplier_name TEXT    NOT NULL DEFAULT '',
      price         REAL    NOT NULL DEFAULT 0,
      subtotal      REAL    NOT NULL DEFAULT 0,
      -- 上车费等按量收取的行级费用：fee_rate 是每单位单价，fee_unit 是计费单位
      -- （当前恒等于 unit，留给以后规格换算按箱计费用），fee_amount 是落库的金额事实。
      fee_rate      REAL    NOT NULL DEFAULT 0,
      fee_unit      TEXT    NOT NULL DEFAULT '',
      fee_amount    REAL    NOT NULL DEFAULT 0,
      stock_status  INTEGER NOT NULL DEFAULT 0,
      pay_status    INTEGER NOT NULL DEFAULT 0,
      pay_amount    REAL,
      pay_date      TEXT,
      pay_method    TEXT DEFAULT NULL,
      address       TEXT    NOT NULL DEFAULT '',
      remark        TEXT    NOT NULL DEFAULT ''
    );

    -- 备货型采购单头：一次向供货商开单多个编号，分批提货、整单结算。
    -- 明细行仍然存在 purchase_records 中，通过 order_id 挂靠（order_id IS NULL 即直发型）。
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no      TEXT    NOT NULL UNIQUE,
      date          TEXT    NOT NULL,
      supplier_id   INTEGER NOT NULL DEFAULT 0,
      supplier_name TEXT    NOT NULL DEFAULT '',
      pay_status    INTEGER NOT NULL DEFAULT 0,
      pay_amount    REAL    NOT NULL DEFAULT 0,
      pay_date      TEXT,
      pay_method    TEXT    DEFAULT NULL,
      remark        TEXT    NOT NULL DEFAULT '',
      created_at    TEXT    NOT NULL,
      updated_at    TEXT    NOT NULL
    );

    -- 整单收取的费用：送货费、卸车费等，一张单可以有多条。
    -- 单独成表而不是在单头加列，是因为费用名目会一直长；amount 允许负数以覆盖抹零/优惠。
    CREATE TABLE IF NOT EXISTS purchase_order_fees (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      name     TEXT    NOT NULL DEFAULT '',
      amount   REAL    NOT NULL DEFAULT 0,
      remark   TEXT    NOT NULL DEFAULT '',
      FOREIGN KEY (order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE
    );

    -- 采购单整单费用名称（送货费、卸车费……），在「设置 → 系统字段管理」维护。与 sales_fee_names 同构
    CREATE TABLE IF NOT EXISTS purchase_fee_names (
      name       TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL DEFAULT 0,
      CHECK (TRIM(name) <> '')
    );

    -- 提货流水：同一个编号可分多次提货，purchase_records.picked_qty 是这里的汇总冗余。
    CREATE TABLE IF NOT EXISTS purchase_pickups (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      record_id  INTEGER NOT NULL,
      date       TEXT    NOT NULL,
      qty        REAL    NOT NULL DEFAULT 0,
      remark     TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL,
      FOREIGN KEY (record_id) REFERENCES purchase_records(id) ON DELETE CASCADE
    );

    -- ── 进销存：库存内核 ────────────────────────────────────────────────
    -- 当前单仓经营。字段留着是为了让流水从第一天就带仓库维度，
    -- 以后开第二个仓不用改表、不用回填。调拨本期不做。
    CREATE TABLE IF NOT EXISTS warehouses (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      is_active  INTEGER NOT NULL DEFAULT 1,
      created_at TEXT    NOT NULL,
      UNIQUE(name),
      CHECK (TRIM(name) <> ''),
      CHECK (is_default IN (0, 1)),
      CHECK (is_active IN (0, 1))
    );

    -- 库存流水：**唯一真相**。结存表 stock_balances 只是它的汇总冗余，
    -- 报表一律从这里现算，拿冗余做报表等于自欺。
    --
    -- code / spec / unit 是下单当时的快照，不 JOIN 商品表现取——商品档案会改，
    -- 改了不该让历史流水跟着变。同理数量只存录入单位，换算放展示层
    -- （goods_spec_profiles 的规则会变，变了历史库存不能跟着漂）。
    ${CREATE_STOCK_MOVEMENTS_TABLE_SQL}

    -- 编号合并（2026-10-15）：同一个货录成了几个编号时合成一个。一次合并一行，
    -- 被合并编号每个有结存的「色号 × 仓库」一行明细，对应一笔合并调出 + 一笔合并调入
    -- （stock_movements.source_type = goods_merge_out / goods_merge_in，source_line_id = 明细 id）。
    -- 编号、色号都是合并当时的快照：被合并的商品档案合并后就删了。
    CREATE TABLE IF NOT EXISTS goods_merges (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      target_goods_id INTEGER NOT NULL,
      -- 合并后的编号；自定义了新编号时 old_code 是保留档案原来的编号
      target_code     TEXT    NOT NULL,
      old_code        TEXT    NOT NULL DEFAULT '',
      -- 被合并的编号，JSON 数组 [{ id, code, brand }]
      merged_json     TEXT    NOT NULL DEFAULT '[]',
      operator_id     INTEGER NOT NULL DEFAULT 0,
      -- 「合并记录」页签显示用的快照：保留档案以后再被合并 / 改名，记录照样看得懂
      operator_name   TEXT    NOT NULL DEFAULT '',
      spec            TEXT    NOT NULL DEFAULT '',
      unit            TEXT    NOT NULL DEFAULT '',
      supplier_name   TEXT    NOT NULL DEFAULT '',
      created_at      TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS goods_merge_lines (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      merge_id       INTEGER NOT NULL,
      from_goods_id  INTEGER NOT NULL,
      from_code      TEXT    NOT NULL,
      from_color     TEXT    NOT NULL,
      to_color       TEXT    NOT NULL,
      warehouse_id   INTEGER NOT NULL,
      qty            REAL    NOT NULL,
      -- 被合并批次合并时的加权平均入库单位成本（分），合并调入按它记成本；没有成本时 0
      cost_cents     INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (merge_id) REFERENCES goods_merges(id) ON DELETE CASCADE,
      CHECK (qty <> 0),
      CHECK (typeof(cost_cents) = 'integer')
    );

    -- 结存冗余：过账后按 (goods_id, color_code, warehouse_id) 重算并回写。
    -- 回写模式与 purchase_records.picked_qty 一致（purchaseOrder.ts 已在生产验证）。
    CREATE TABLE IF NOT EXISTS stock_balances (
      goods_id     INTEGER NOT NULL,
      color_code   TEXT    NOT NULL DEFAULT 'DF',
      warehouse_id INTEGER NOT NULL DEFAULT 1,
      qty          REAL    NOT NULL DEFAULT 0,
      updated_at   TEXT    NOT NULL,
      PRIMARY KEY (goods_id, color_code, warehouse_id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      CHECK (TRIM(color_code) <> '')
    );

    -- 采购入库单：进货记录经审核过账后生成的**库存事实凭证**。
    --
    -- 为什么独立成表而不是只在进货记录上改个状态位：
    -- · 一张采购单可能分多次到货，每次一张入库单；
    -- · 退货与红冲需要一个明确的冲销对象；
    -- · 「谁在什么时候审的、实收多少、差多少」是单据事实，不该塞进进货记录。
    CREATE TABLE IF NOT EXISTS stock_inbound_orders (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no      TEXT    NOT NULL UNIQUE,
      date          TEXT    NOT NULL,
      supplier_id   INTEGER NOT NULL DEFAULT 0,
      supplier_name TEXT    NOT NULL DEFAULT '',
      warehouse_id  INTEGER NOT NULL DEFAULT 1,
      -- 提交人与审核人必须是不同账号（职责分离），在 db 层校验
      submitted_by  INTEGER NOT NULL DEFAULT 0,
      approved_by   INTEGER NOT NULL DEFAULT 0,
      approved_at   TEXT    NOT NULL DEFAULT '',
      remark        TEXT    NOT NULL DEFAULT '',
      created_at    TEXT    NOT NULL,
      -- IN=采购入库 / RETURN=采购退货（CGTHD，库存扣减）/ REVERSAL=红冲入库单
      doc_type      TEXT    NOT NULL DEFAULT 'IN',
      source_order_id INTEGER NOT NULL DEFAULT 0,
      reversed_by_id INTEGER NOT NULL DEFAULT 0,
      reason        TEXT    NOT NULL DEFAULT '',
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      CHECK (TRIM(order_no) <> '')
    );

    -- 入库明细。ordered_qty 是开单量快照、received_qty 是实收量——
    -- 两者不等时 diff_reason 必填：差异是采购对账与供应商追责的唯一依据，事后补不回来。
    CREATE TABLE IF NOT EXISTS stock_inbound_items (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id     INTEGER NOT NULL,
      -- 来源进货记录。一条进货记录可分多次入库，所以这里不是唯一的
      record_id    INTEGER NOT NULL,
      -- 来源采购单 id（0 = 调货记录）。采购单全量红冲后允许作废并清理 purchase_records，
      -- 入库单和红冲单靠这列直接追回 purchase_orders（单头永不删除）
      purchase_order_id INTEGER NOT NULL DEFAULT 0,
      goods_id     INTEGER NOT NULL,
      code         TEXT    NOT NULL DEFAULT '',
      spec         TEXT    NOT NULL DEFAULT '',
      color_code   TEXT    NOT NULL DEFAULT 'DF',
      unit         TEXT    NOT NULL DEFAULT '',
      ordered_qty  REAL    NOT NULL DEFAULT 0,
      received_qty REAL    NOT NULL DEFAULT 0,
      price        REAL    NOT NULL DEFAULT 0,
      diff_reason  TEXT    NOT NULL DEFAULT '',
      remark       TEXT    NOT NULL DEFAULT '',
      -- 退货行引用的原入库明细行，已退量按它汇总
      source_item_id INTEGER NOT NULL DEFAULT 0,
      -- 入库成本单价。price 是进价（跟供应商对账、采购退货退款都按它），
      -- 这里是进了库存的成本（进价 + 上车费，审核时可改）。NULL = 与进价相同，
      -- 这一列加上之前的老单据都是 NULL，所以不用回填
      cost_price   REAL,
      -- 入库时放到哪个库位（库位字典里的名字），空串 = 没指定。退货/红冲行不填
      location     TEXT    NOT NULL DEFAULT '',
      FOREIGN KEY (order_id) REFERENCES stock_inbound_orders(id) ON DELETE CASCADE,
      CHECK (TRIM(color_code) <> ''),
      CHECK (received_qty > 0),
      -- 实收 ≠ 开单时必须说明原因
      CHECK (received_qty = ordered_qty OR TRIM(diff_reason) <> '')
    );

    -- 费用分摊记录（2026-10-14）：待审核页「费用分摊」点「采用」时存一条，事后查当时怎么算的。
    -- 数字是采用时的计算结果，只读；备注可改。没有任何一行入库的记录可以删。
    -- 金额都是整数分；fees_json = [{ name, amountCents }]
    CREATE TABLE IF NOT EXISTS freight_allocations (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      warehouse_id  INTEGER NOT NULL DEFAULT 0,
      -- weight / box / qty / amount
      basis         TEXT    NOT NULL,
      fees_json     TEXT    NOT NULL DEFAULT '[]',
      pool_cents    INTEGER NOT NULL DEFAULT 0,
      own_cents     INTEGER NOT NULL DEFAULT 0,
      -- 按每单位（到分）× 数量 记进成本的合计，和 pool + own 差的是尾差
      booked_cents  INTEGER NOT NULL DEFAULT 0,
      note          TEXT    NOT NULL DEFAULT '',
      created_by    INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT    NOT NULL,
      CHECK (basis IN ('weight', 'box', 'qty', 'amount'))
    );

    -- 分摊记录的明细，一个编号一行。编号、规格、供货商等是采用时的快照。
    -- 审核入库时（approveInbound）按 record_id 找最新一条还没挂单的行，写上入库单和实际入库单价；
    -- 同一批货采用过两次的，旧记录一直是未入库（2026-10-14 用户定）
    CREATE TABLE IF NOT EXISTS freight_allocation_lines (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      allocation_id      INTEGER NOT NULL,
      record_id          INTEGER NOT NULL,
      code               TEXT    NOT NULL DEFAULT '',
      spec               TEXT    NOT NULL DEFAULT '',
      supplier_name      TEXT    NOT NULL DEFAULT '',
      purchase_order_no  TEXT    NOT NULL DEFAULT '',
      unit               TEXT    NOT NULL DEFAULT '',
      qty                REAL    NOT NULL DEFAULT 0,
      boxes              REAL    NOT NULL DEFAULT 0,
      box_unit           TEXT    NOT NULL DEFAULT '',
      -- 重量（kg），规格没录又没手填的为 NULL
      weight_kg          REAL,
      ratio              REAL    NOT NULL DEFAULT 0,
      share_cents        INTEGER NOT NULL DEFAULT 0,
      own_mode           TEXT    NOT NULL DEFAULT 'none',
      own_value          REAL    NOT NULL DEFAULT 0,
      own_cents          INTEGER NOT NULL DEFAULT 0,
      unit_fee_cents     INTEGER NOT NULL DEFAULT 0,
      -- 分摊算出的入库单价 = 进价 + 上车费 + 每单位分摊
      calc_cost_cents    INTEGER NOT NULL DEFAULT 0,
      -- 审核入库后才有：入库单、实际入库单价（审核时可能手改过）
      inbound_order_id   INTEGER NOT NULL DEFAULT 0,
      inbound_cost_cents INTEGER,
      -- 同记录同一批重新分摊后，已被更新分摊顶掉的旧未挂单行标记为 1，防止分批提货时误捞旧试算
      superseded         INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (allocation_id) REFERENCES freight_allocations(id) ON DELETE CASCADE,
      CHECK (own_mode IN ('none', 'fixed', 'rate'))
    );

    -- 批次的库位分布（2026-10-23 起；之前是 stock_batch_locations，一个批次只记一个库位）：
    -- 同一批货分放几处时各记各的数量，入库选了别的库位不再把整批改过去。
    -- 结存总数仍以 stock_balances 为准，这里各库位之和 ≤ 结存，差额是「未指定库位」的货。
    -- 单独成表而不是加在 stock_balances 上：结存归零时那一行会被删，库位不该跟着丢——
    -- 出完后留最近那一处（qty = 0），同一批补货进来多半还放老地方。逻辑见 db/stockLocation.ts
    CREATE TABLE IF NOT EXISTS stock_location_balances (
      goods_id     INTEGER NOT NULL,
      color_code   TEXT    NOT NULL DEFAULT 'DF',
      warehouse_id INTEGER NOT NULL DEFAULT 1,
      location     TEXT    NOT NULL,
      qty          REAL    NOT NULL DEFAULT 0,
      -- 这一处开始进货的时间：出库按它先进先出，入库没选库位时放进最近的那一处
      since        TEXT    NOT NULL,
      updated_at   TEXT    NOT NULL,
      PRIMARY KEY (goods_id, color_code, warehouse_id, location),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      CHECK (TRIM(location) <> '')
    );

    -- 按库位的流水（2026-10-24）：每笔库存流水在各库位动了多少，出入库流水页按「编号 × 色号 × 库位」分开显示、各算结存。
    -- 一笔出库可能从几处扣，就记几行；各行之和 = 那笔流水的数量。location 空串 = 未指定库位。
    -- movement_id = 0 是台账上手工挪库位（不经单据，不进 stock_movements，也不影响进销存报表），
    -- 一次挪动记两行：来源减、目标加。
    -- 各库位累计 = 当前库位分布（stock_location_balances 加上未指定的部分），写入逻辑见 db/stockLocation.ts
    CREATE TABLE IF NOT EXISTS stock_location_movements (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      movement_id  INTEGER NOT NULL DEFAULT 0,
      date         TEXT    NOT NULL,
      goods_id     INTEGER NOT NULL,
      code         TEXT    NOT NULL DEFAULT '',
      color_code   TEXT    NOT NULL DEFAULT 'DF',
      unit         TEXT    NOT NULL DEFAULT '',
      warehouse_id INTEGER NOT NULL DEFAULT 1,
      location     TEXT    NOT NULL DEFAULT '',
      qty          REAL    NOT NULL,
      operator_id  INTEGER NOT NULL DEFAULT 0,
      remark       TEXT    NOT NULL DEFAULT '',
      created_at   TEXT    NOT NULL,
      CHECK (qty <> 0)
    );
    CREATE INDEX IF NOT EXISTS idx_stock_lm_movement ON stock_location_movements(movement_id);
    CREATE INDEX IF NOT EXISTS idx_stock_lm_cell ON stock_location_movements(goods_id, color_code, warehouse_id, location);

    -- 调货开单追踪池（2026-10-29）：调货是给某个客户定制的，开单数量 = 调货数量。审核入库时标了「追踪」的行
    -- 各进一条（数量 = 实收），销售出库单过账时按「商品 + 这张单该商品的数量合计 + 仓库」对上就划掉（MATCHED）；
    -- 入库满 N 天（预警规则 trackDays）还是 OPEN 的在销售单列表页出横幅，看过可以忽略（IGNORED）。
    -- 入库单红冲 = 货没进来，作废（VOID）。规则见 db/directTrack.ts
    CREATE TABLE IF NOT EXISTS direct_track_pool (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      inbound_item_id  INTEGER NOT NULL,
      record_id        INTEGER NOT NULL DEFAULT 0,
      goods_id         INTEGER NOT NULL,
      code             TEXT    NOT NULL DEFAULT '',
      spec             TEXT    NOT NULL DEFAULT '',
      color_code       TEXT    NOT NULL DEFAULT 'DF',
      unit             TEXT    NOT NULL DEFAULT '',
      qty              REAL    NOT NULL,
      warehouse_id     INTEGER NOT NULL DEFAULT 1,
      supplier_name    TEXT    NOT NULL DEFAULT '',
      -- 进货记录上的送货地址，只给人看，不参与匹配
      address          TEXT    NOT NULL DEFAULT '',
      -- 进货记录的日期；入库日期（审核那一刻）记在 pooled_at，提醒天数从它算
      record_date      TEXT    NOT NULL DEFAULT '',
      pooled_at        TEXT    NOT NULL,
      status           TEXT    NOT NULL DEFAULT 'OPEN',
      matched_order_id INTEGER NOT NULL DEFAULT 0,
      matched_at       TEXT    NOT NULL DEFAULT '',
      -- 忽略 / 作废的人和时间
      closed_by        INTEGER NOT NULL DEFAULT 0,
      closed_at        TEXT    NOT NULL DEFAULT '',
      -- 不再提示（彻底隐藏）的时间；非空后不再显示在「已忽略」页签，也不可恢复
      dismissed_at     TEXT    NOT NULL DEFAULT '',
      CHECK (qty > 0),
      CHECK (status IN ('OPEN', 'MATCHED', 'IGNORED', 'VOID'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_direct_track_item ON direct_track_pool(inbound_item_id);
    CREATE INDEX IF NOT EXISTS idx_direct_track_open ON direct_track_pool(status, goods_id, warehouse_id);

    -- 禁用的批次：「这批不会再到货了」。有一行 = 禁用，删掉 = 启用。
    -- 按 (编号, 色号, 仓库) 一格：A 仓库禁用不影响 B 仓库的同一色号（2026-10-04 用户定）。
    -- 只拦入库（审核时不再列出、撞上了拒绝过账）；剩余库存的销售、退货、盘点照常。
    -- 和库位一样单独成表：结存归零时 stock_balances 那一行会被删，禁用状态不能跟着丢。
    -- 登记的新色号（2026-10-25）：给现有编号先建一个库存为 0 的色号（批次），货没到也能在入库、开单、
    -- 退货、盘点里选到。结存表不留零行、流水数量不能为 0，所以「还没有任何进出的批次」只能记在这里；
    -- 有了进出以后照常按流水算，这行留着当参考进价（销售成本兜底，见 salesCost.ts）。
    -- 库位不在这里：登记时往 stock_location_balances 写一行数量 0 的「记住的库位」，入库不选库位时就放进那儿。
    -- 只有「库存调整」权限能登记；没有任何进出时可改库位、参考进价，可删除（见 stockBatchRegistry.ts）
    CREATE TABLE IF NOT EXISTS stock_batch_registry (
      goods_id       INTEGER NOT NULL,
      color_code     TEXT    NOT NULL,
      warehouse_id   INTEGER NOT NULL,
      -- 参考进价（整数分），默认取这个编号其他批次最近一笔入库成本；NULL = 没有可参考的
      ref_cost_cents INTEGER,
      created_by     INTEGER NOT NULL DEFAULT 0,
      created_at     TEXT    NOT NULL,
      updated_at     TEXT    NOT NULL,
      PRIMARY KEY (goods_id, color_code, warehouse_id),
      FOREIGN KEY (goods_id) REFERENCES goods(id) ON DELETE CASCADE,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      CHECK (TRIM(color_code) <> ''),
      CHECK (ref_cost_cents IS NULL OR (typeof(ref_cost_cents) = 'integer' AND ref_cost_cents >= 0))
    );

    CREATE TABLE IF NOT EXISTS stock_batch_disabled (
      goods_id     INTEGER NOT NULL,
      color_code   TEXT    NOT NULL,
      warehouse_id INTEGER NOT NULL,
      operator_id  INTEGER NOT NULL DEFAULT 0,
      disabled_at  TEXT    NOT NULL,
      PRIMARY KEY (goods_id, color_code, warehouse_id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
    );

    -- ── 售价体系 ────────────────────────────────────────────────────────
    -- 价位字典。档数可增，加一档 = 插一行，不动表结构。
    --
    -- 显示名落在这里而不是 app_settings：后者只能硬编码 price_tier_a_label 之类的
    -- 固定键，档数一变就不够用。开单员看到的是「经销价」而不是「A」。
    CREATE TABLE IF NOT EXISTS price_tiers (
      code       TEXT    PRIMARY KEY,
      label      TEXT    NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active  INTEGER NOT NULL DEFAULT 1,
      created_at TEXT    NOT NULL,
      CHECK (TRIM(code) <> ''),
      CHECK (TRIM(label) <> ''),
      CHECK (is_active IN (0, 1))
    );

    -- 商品在各价位上的售价。
    --
    -- **「没有行」= 该档未维护**，取价时落回成交价链。刻意不用 price = 0 表达未维护：
    -- 0 是个合法价格（赠品、样品、促销），两者混在一起就再也分不开了。
    --
    -- goods.price 是**进价**，与这张表无关，不要混用。
    CREATE TABLE IF NOT EXISTS goods_prices (
      goods_id   INTEGER NOT NULL,
      tier       TEXT    NOT NULL,
      price      REAL    NOT NULL DEFAULT 0,
      updated_at TEXT    NOT NULL,
      PRIMARY KEY (goods_id, tier),
      FOREIGN KEY (goods_id) REFERENCES goods(id) ON DELETE CASCADE,
      FOREIGN KEY (tier) REFERENCES price_tiers(code),
      CHECK (price >= 0)
    );

    -- ── 销售出库单 ──────────────────────────────────────────────────────
    -- 沿用已经跑了 3 个月的 XSCKD-YYYYMMDD-NNNN 号段（退货是 XSTHD，M4 用）。
    --
    -- 挂 debt_ledgers（地址账本）而不是 debt_customers：本业务里「城东工地」比
    -- 「张三」更能唯一标识一笔生意，而且欠款是按地址记的，挂地址账本才对得上。
    -- customer_id 冗余一份，是为了列表页不用每次都 JOIN 两层。
    CREATE TABLE IF NOT EXISTS sales_orders (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      -- 草稿不占单号：号在过账那一刻才分配，保证号段连续无空洞
      order_no       TEXT    NOT NULL DEFAULT '',
      date           TEXT    NOT NULL,
      status         TEXT    NOT NULL DEFAULT 'DRAFT',
      customer_id    INTEGER NOT NULL DEFAULT 0,
      customer_name  TEXT    NOT NULL DEFAULT '',
      ledger_id      INTEGER NOT NULL DEFAULT 0,
      address        TEXT    NOT NULL DEFAULT '',
      recipient      TEXT    NOT NULL DEFAULT '',
      recipient_phone TEXT   NOT NULL DEFAULT '',
      warehouse_id   INTEGER NOT NULL DEFAULT 1,
      -- 金额用整数分（全链路整数分底线）
      total_cents    INTEGER NOT NULL DEFAULT 0,
      total_qty      REAL    NOT NULL DEFAULT 0,
      remark         TEXT    NOT NULL DEFAULT '',
      created_by     INTEGER NOT NULL DEFAULT 0,
      posted_by      INTEGER NOT NULL DEFAULT 0,
      posted_at      TEXT    NOT NULL DEFAULT '',
      created_at     TEXT    NOT NULL,
      updated_at     TEXT    NOT NULL,
      -- OUT=出库 / RETURN=销售退货（XSTHD，库存回补）/ REVERSAL=红冲（原单号 + -R）
      doc_type       TEXT    NOT NULL DEFAULT 'OUT',
      -- 退货与红冲引用的原单。退货不允许凭空开，红冲必须指向被冲的那张
      source_order_id INTEGER NOT NULL DEFAULT 0,
      -- 本单被哪张冲销单红冲了。> 0 = 已红冲，永久只读。
      -- 不用 status 表达是因为 status 的 CHECK 改不动（SQLite 不能 ALTER CHECK），
      -- 而且语义上原单确实仍是「已过账」——它发生过，只是被反向冲掉了
      reversed_by_id INTEGER NOT NULL DEFAULT 0,
      -- 退货原因 / 红冲原因，两者都必填
      reason         TEXT    NOT NULL DEFAULT '',
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      CHECK (status IN ('DRAFT', 'POSTED', 'VOID')),
      CHECK (typeof(total_cents) = 'integer'),
      -- 过账了就必须有单号；草稿允许为空
      CHECK (status <> 'POSTED' OR TRIM(order_no) <> '')
    );

    -- 销售明细。单价来源落在行上（price_source / price_source_note），
    -- 因为「这个价是哪来的」事后查账要用，而取价逻辑会变——不能靠重算还原。
    CREATE TABLE IF NOT EXISTS sales_order_items (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id     INTEGER NOT NULL,
      goods_id     INTEGER NOT NULL,
      code         TEXT    NOT NULL DEFAULT '',
      spec         TEXT    NOT NULL DEFAULT '',
      color_code   TEXT    NOT NULL DEFAULT 'DF',
      unit         TEXT    NOT NULL DEFAULT '',
      qty          REAL    NOT NULL DEFAULT 0,
      price_cents  INTEGER NOT NULL DEFAULT 0,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      -- TIER=按客户价位取 / LAST_CUSTOMER=该客户最近成交价 / LAST_GLOBAL=全局最近价
      -- / MANUAL=手填或手改
      price_source TEXT    NOT NULL DEFAULT 'MANUAL',
      price_source_note TEXT NOT NULL DEFAULT '',
      remark       TEXT    NOT NULL DEFAULT '',
      -- 退货行引用的原单明细行。已退量按它汇总，所以退货必须逐行对得上原单
      source_item_id INTEGER NOT NULL DEFAULT 0,
      -- 库位：开单时选的那一处（出库先从这儿扣 / 退货放回这儿），空串 = 不指定。过账后也不改
      location     TEXT    NOT NULL DEFAULT '',
      -- 过账时库存实际在哪几处动了多少（JSON [{location, qty}]，location 空串 = 未指定库位的货）：
      -- 出库是各处扣了多少（配货照它拿），退货是放回了哪一处。红冲按它把货原样放回 / 扣回。草稿为空串
      picked_locations TEXT NOT NULL DEFAULT '',
      -- 退货行里对不上这个地址新系统出货记录的数量（2026-10-24）：老系统时期卖出的货、超出可退量的部分。
      -- 照常回补库存、照常退款 / 冲欠款，只是不算进这个地址的「已退」——不占新系统出货的可退量、不挡出库单红冲。
      -- 出库单、红冲单恒为 0
      untracked_qty REAL NOT NULL DEFAULT 0,
      FOREIGN KEY (order_id) REFERENCES sales_orders(id) ON DELETE CASCADE,
      CHECK (TRIM(color_code) <> ''),
      CHECK (qty > 0),
      CHECK (typeof(price_cents) = 'integer' AND price_cents >= 0),
      CHECK (typeof(amount_cents) = 'integer'),
      CHECK (price_source IN ('TIER', 'LAST_CUSTOMER', 'LAST_GLOBAL', 'MANUAL'))
      -- 没有唯一约束：同一张单里同一商品（同色号同库位也行）可以开几行（2026-10-25）。
      -- 之前是 (编号, 色号) 唯一，2026-10-23 放宽到 (编号, 色号, 库位)，见 migrations.ts relaxSalesItemUniqueness
    );

    -- 单据费用行（出库单 / 退货单；红冲单照抄原单）。金额可正可负，按单据自己的方向
    -- 计入合计：sales_orders.total_cents = 明细货款 + fee_cents。
    -- name 存名字本身而不是字典 id：字典里用过的名字不允许删，这里也就不会悬空
    CREATE TABLE IF NOT EXISTS sales_order_fees (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id     INTEGER NOT NULL,
      name         TEXT    NOT NULL,
      amount_cents INTEGER NOT NULL,
      sort_order   INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (order_id) REFERENCES sales_orders(id) ON DELETE CASCADE,
      CHECK (TRIM(name) <> ''),
      CHECK (typeof(amount_cents) = 'integer' AND amount_cents <> 0)
    );

    -- 收银台收款明细（出库单 = 收款，退货单 = 退款）：组合支付时一种方式一行，按 seq 排。
    -- 各笔之和 + sales_orders.round_off_cents（抹零）= 单据合计，由 salesPayment.ts 校验。
    -- method 存付款方式名本身（payment_methods.name），用过的方式不允许删
    CREATE TABLE IF NOT EXISTS sales_order_payments (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id     INTEGER NOT NULL,
      seq          INTEGER NOT NULL DEFAULT 0,
      method       TEXT    NOT NULL,
      amount_cents INTEGER NOT NULL,
      FOREIGN KEY (order_id) REFERENCES sales_orders(id) ON DELETE CASCADE,
      CHECK (TRIM(method) <> ''),
      CHECK (typeof(amount_cents) = 'integer' AND amount_cents > 0),
      UNIQUE (order_id, method)
    );

    -- 地址账本 / 销售单据事件（2026-10-09）：地址时间线里「谁做的」靠单据字段补不出来的那几类，
    -- 在操作时记下来。制单、过账、收款、红冲在单头 / 红冲单上本来就有操作人，不重复记；这里只记：
    -- VOID 作废 · DEBT_ADD 新增账本流水（记欠款 / 冲减 / 收款）· DEBT_EDIT 改流水 · DEBT_DELETE 删流水。
    -- 账本流水几类带 debt_tx_id，时间线按它找操作人；流水单号对得上销售单时顺带记 order_id，否则为空。
    -- 只能从上线起记，之前的显示「未记录操作人」
    CREATE TABLE IF NOT EXISTS sales_order_events (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_id    INTEGER NOT NULL DEFAULT 0,
      order_id     INTEGER,
      kind         TEXT    NOT NULL,
      operator_id  INTEGER NOT NULL DEFAULT 0,
      debt_tx_id   INTEGER NOT NULL DEFAULT 0,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT    NOT NULL,
      FOREIGN KEY (order_id) REFERENCES sales_orders(id) ON DELETE CASCADE,
      CHECK (kind IN ('VOID', 'DEBT_ADD', 'DEBT_EDIT', 'DEBT_DELETE')),
      CHECK (typeof(amount_cents) = 'integer')
    );

    -- 退货分摊（**2026-09-30 起停止写入，只读保留**）。
    --
    -- 旧口径：一行退货按「最近的销售单先退」拆到原出库单行上，各按原价退款。
    -- 现在退货不再分摊到出库单：可退量按「地址 × 编号 × 色号」汇总，单价由退货员
    -- 核对（默认取上次出货价）。已有的分摊记录启动时转成 sales_return_sources 快照，
    -- 这张表留着备查，不再参与任何计算。
    CREATE TABLE IF NOT EXISTS sales_return_allocations (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      -- 退货单的明细行
      return_item_id INTEGER NOT NULL,
      -- 被退的原出库单明细行
      source_item_id INTEGER NOT NULL,
      qty            REAL    NOT NULL,
      -- 原单价，逐笔照抄，不重新取价
      price_cents    INTEGER NOT NULL,
      amount_cents   INTEGER NOT NULL,
      FOREIGN KEY (return_item_id) REFERENCES sales_order_items(id) ON DELETE CASCADE,
      FOREIGN KEY (source_item_id) REFERENCES sales_order_items(id),
      CHECK (qty > 0),
      CHECK (typeof(price_cents) = 'integer' AND price_cents >= 0),
      CHECK (typeof(amount_cents) = 'integer'),
      UNIQUE (return_item_id, source_item_id)
    );

    -- 退货行的来源原单快照：建退货单那一刻，这个地址卖出过该「编号 × 色号」的出库单，
    -- seq 越小越近（0 = 最近一张，默认单价就取它）。
    --
    -- **只用于追溯**（退货单上列出来源、出库单上反查「引用本单的退货单」），
    -- 不参与可退量计算——可退量按地址汇总，不落到具体原单。
    CREATE TABLE IF NOT EXISTS sales_return_sources (
      return_item_id  INTEGER NOT NULL,
      source_order_id INTEGER NOT NULL,
      seq             INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (return_item_id, source_order_id),
      FOREIGN KEY (return_item_id) REFERENCES sales_order_items(id) ON DELETE CASCADE,
      FOREIGN KEY (source_order_id) REFERENCES sales_orders(id)
    );

    -- 盘点单：**期初库存的唯一来源**（本项目不迁移外部进销存数据），
    -- 日常也用它处理盘盈盘亏。
    --
    -- 状态流 DRAFT → POSTED / VOID。过账后不可改，错了只能再开一张反向盘点单——
    -- 已影响库存的单据一律不物理删除，这是审计底线。
    CREATE TABLE IF NOT EXISTS stock_count_orders (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no     TEXT    NOT NULL UNIQUE,
      date         TEXT    NOT NULL,
      -- OPENING 走 OPENING 流水（期初建账），ROUTINE 走 COUNT_ADJUST（盘盈亏）
      count_type   TEXT    NOT NULL DEFAULT 'ROUTINE',
      warehouse_id INTEGER NOT NULL DEFAULT 1,
      status       TEXT    NOT NULL DEFAULT 'DRAFT',
      remark       TEXT    NOT NULL DEFAULT '',
      created_by   INTEGER NOT NULL DEFAULT 0,
      posted_by    INTEGER NOT NULL DEFAULT 0,
      posted_at    TEXT    NOT NULL DEFAULT '',
      created_at   TEXT    NOT NULL,
      updated_at   TEXT    NOT NULL,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      CHECK (TRIM(order_no) <> ''),
      CHECK (count_type IN ('OPENING', 'ROUTINE')),
      CHECK (status IN ('DRAFT', 'POSTED', 'VOID'))
    );

    -- 盘点明细。book_qty 是**录入当时的账面数快照**，不是过账时现取的：
    -- 盘点员看到的差异必须和最终落账的差异一致，否则中途有别的单据动了库存，
    -- 过账结果会和他核对过的数字对不上。
    CREATE TABLE IF NOT EXISTS stock_count_items (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id    INTEGER NOT NULL,
      goods_id    INTEGER NOT NULL,
      code        TEXT    NOT NULL DEFAULT '',
      spec        TEXT    NOT NULL DEFAULT '',
      color_code  TEXT    NOT NULL DEFAULT 'DF',
      unit        TEXT    NOT NULL DEFAULT '',
      book_qty    REAL    NOT NULL DEFAULT 0,
      actual_qty  REAL    NOT NULL DEFAULT 0,
      remark      TEXT    NOT NULL DEFAULT '',
      FOREIGN KEY (order_id) REFERENCES stock_count_orders(id) ON DELETE CASCADE,
      CHECK (TRIM(color_code) <> ''),
      -- 同一张盘点单里一个 (编号, 色号) 只能出现一次，否则过账时同一格子会被写两遍
      UNIQUE (order_id, goods_id, color_code)
    );

    ${CREATE_DEPOSIT_RECORDS_TABLE_SQL}

    ${CREATE_ACCOUNT_ENTRIES_TABLE_SQL}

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
      deleted_at  TEXT NOT NULL DEFAULT '',
      -- 创建人（accounts.db 的 users.id）：创建人与被推送负责人可见。0 = 加这一列之前的老待办，只给系统管理员看
      created_by  INTEGER NOT NULL DEFAULT 0,
      -- 推送目标操作员（accounts.db 的 users.id）：0 = 仅自己；> 0 = 推送给该负责人
      assignee_user_id INTEGER NOT NULL DEFAULT 0,
      -- 负责人首次查看/确认推送的时间；空串 = 负责人未读
      assignee_read_at TEXT NOT NULL DEFAULT '',
      -- 后端已通过微信（PushPlus）推送过到期提醒的 due_date 快照；改时间或改派后会重新触发
      due_pushed_for TEXT NOT NULL DEFAULT ''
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

    CREATE TABLE IF NOT EXISTS attendance_salary_configs (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id           INTEGER NOT NULL,
      month                 TEXT NOT NULL,
      monthly_salary        REAL NOT NULL DEFAULT 0,
      entitled_rest_days    REAL NOT NULL DEFAULT 0,
      updated_at            TEXT NOT NULL,
      UNIQUE(employee_id, month),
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

    ${CREATE_DEBT_TRANSACTIONS_TABLE_SQL}

    CREATE TABLE IF NOT EXISTS quotes (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_no        TEXT    NOT NULL UNIQUE,
      status          TEXT    NOT NULL DEFAULT 'DRAFT',
      customer_name   TEXT    NOT NULL DEFAULT '',
      contact         TEXT    NOT NULL DEFAULT '',
      contact_phone   TEXT    NOT NULL DEFAULT '',
      address         TEXT    NOT NULL DEFAULT '',
      customer_remark TEXT    NOT NULL DEFAULT '',
      quote_date      TEXT    NOT NULL,
      valid_until     TEXT    NOT NULL,
      prepared_by     TEXT    NOT NULL DEFAULT '',
      remark          TEXT    NOT NULL DEFAULT '',
      freight_desc    TEXT    NOT NULL DEFAULT '',
      freight_amount  REAL    NOT NULL DEFAULT 0,
      other_desc      TEXT    NOT NULL DEFAULT '',
      other_amount    REAL    NOT NULL DEFAULT 0,
      fee_items       TEXT    NOT NULL DEFAULT '[]',
      item_subtotal   REAL    NOT NULL DEFAULT 0,
      total_amount    REAL    NOT NULL DEFAULT 0,
      pdf_columns     TEXT    NOT NULL DEFAULT '[]',
      created_at      TEXT    NOT NULL,
      updated_at      TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quote_items (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_id      INTEGER NOT NULL,
      sort_order    INTEGER NOT NULL DEFAULT 0,
      area          TEXT    NOT NULL DEFAULT '',
      goods_id      INTEGER NOT NULL,
      brand         TEXT    NOT NULL DEFAULT '',
      model         TEXT    NOT NULL DEFAULT '',
      specification TEXT    NOT NULL DEFAULT '',
      spec_unit     TEXT    NOT NULL DEFAULT '',
      unit          TEXT    NOT NULL DEFAULT '',
      qty           REAL    NOT NULL DEFAULT 0,
      unit_price    REAL    NOT NULL DEFAULT 0,
      remark        TEXT    NOT NULL DEFAULT '',
      amount        REAL    NOT NULL DEFAULT 0,
      FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE,
      FOREIGN KEY (goods_id) REFERENCES goods(id)
    );

    -- ── 数据分析看板：lk361 旧系统的销售汇总 ─────────────────────────
    -- lk361 停用日及以前的销售数字从这里取（同比、趋势），之后取新系统单据。
    -- 只存汇总、不存原始单据：原始存档 468MB，看板用不到明细（2026-10-12 用户定）。
    -- 由 lk361/run-import.mjs sales 整表重写；金额、成本是整数分，取自 lk361 明细的
    -- total_money / cost_money（lk361 自己的成本价，和新系统入库成本口径不完全相同）。
    -- 只有渝北店的库里有数据（lk361 只有渝北仓库）。
    CREATE TABLE IF NOT EXISTS lk361_sales_daily (
      date              TEXT    PRIMARY KEY,
      out_cents         INTEGER NOT NULL DEFAULT 0,
      refund_cents      INTEGER NOT NULL DEFAULT 0,
      out_cost_cents    INTEGER NOT NULL DEFAULT 0,
      refund_cost_cents INTEGER NOT NULL DEFAULT 0,
      -- 加工费、运费、上楼费（lk361 当商品开在明细里）的净额：算进销售额、不算进毛利，
      -- 和新系统的单据费用同一口径
      fee_cents         INTEGER NOT NULL DEFAULT 0,
      out_orders        INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID;

    -- 编号（lk361 的 fullname）× 规格按月汇总，全部年份；净额 = 出库 − 退货。费用行（xx费）不进编号汇总
    CREATE TABLE IF NOT EXISTS lk361_sales_goods_month (
      month          TEXT    NOT NULL,
      code           TEXT    NOT NULL,
      spec           TEXT    NOT NULL DEFAULT '',
      net_cents      INTEGER NOT NULL DEFAULT 0,
      net_cost_cents INTEGER NOT NULL DEFAULT 0,
      net_qty        REAL    NOT NULL DEFAULT 0,
      PRIMARY KEY (month, code, spec)
    ) WITHOUT ROWID;

    -- 同上按天，只留最后 13 个月（「近 30 天畅销编号」这类卡片按天比去年同期用；全量要 9MB）
    CREATE TABLE IF NOT EXISTS lk361_sales_goods_day (
      date           TEXT    NOT NULL,
      code           TEXT    NOT NULL,
      spec           TEXT    NOT NULL DEFAULT '',
      net_cents      INTEGER NOT NULL DEFAULT 0,
      net_cost_cents INTEGER NOT NULL DEFAULT 0,
      net_qty        REAL    NOT NULL DEFAULT 0,
      PRIMARY KEY (date, code, spec)
    ) WITHOUT ROWID;

    -- ── 数据分析看板：AI ─────────────────────────────────────────────
    -- AI 接口配置在 app_settings（ai_settings / ai_api_key，Key 加密存，见 db/aiSettings.ts）。
    -- 调用记录：谁、做什么、用了多少 token、耗时、成败。**不存发送和返回的内容**。
    CREATE TABLE IF NOT EXISTS ai_call_logs (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at    TEXT    NOT NULL,
      user_id       INTEGER NOT NULL DEFAULT 0,
      user_name     TEXT    NOT NULL DEFAULT '',
      -- brief = 经营简报 / ask = 问数据 / test = 测试连接
      purpose       TEXT    NOT NULL,
      model         TEXT    NOT NULL DEFAULT '',
      input_tokens  INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      duration_ms   INTEGER NOT NULL DEFAULT 0,
      ok            INTEGER NOT NULL DEFAULT 1,
      error         TEXT    NOT NULL DEFAULT ''
    );

    -- 经营简报：每天按权限级别各一份（cost = 含毛利，给有「查看成本」权限的人；basic = 不含）。
    -- payload 是当时发给模型的汇总数据，界面上「发送给模型的数据」原样展示；不含客户电话、地址、单据明细。
    CREATE TABLE IF NOT EXISTS ai_briefs (
      date          TEXT    NOT NULL,
      level         TEXT    NOT NULL,
      content       TEXT    NOT NULL,
      payload       TEXT    NOT NULL,
      model         TEXT    NOT NULL DEFAULT '',
      input_tokens  INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT    NOT NULL,
      user_id       INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (date, level),
      CHECK (level IN ('cost', 'basic'))
    );
  
`

/** 账号 + 业务建在同一个文件里：单元测试和老的合一库用 */
export const CREATE_API_TABLES_SQL = `${CREATE_AUTH_TABLES_SQL}
${CREATE_BUSINESS_TABLES_SQL}`

/** 账号库的加列迁移。organizations.db_file：这个门店的库文件（相对数据目录），空 = 默认 stores/store-<id>.db */
export const AUTH_COLUMN_MIGRATIONS: ColumnMigration[] = [
  { table: 'users', column: 'avatar', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'users', column: 'pushplus_token', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'users', column: 'pushplus_channel', definition: "TEXT NOT NULL DEFAULT 'clawbot'" },
  { table: 'users', column: 'pushplus_enabled', definition: 'INTEGER NOT NULL DEFAULT 1' },
  { table: 'organizations', column: 'db_file', definition: "TEXT NOT NULL DEFAULT ''" },
]

export const BUSINESS_COLUMN_MIGRATIONS: ColumnMigration[] = [
  { table: 'operation_logs', column: 'category', definition: "TEXT NOT NULL DEFAULT 'other'" },
  { table: 'operation_logs', column: 'operator_name', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_records', column: 'pay_method', definition: 'TEXT DEFAULT NULL' },
  { table: 'purchase_records', column: 'address', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_records', column: 'remark', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_records', column: 'order_id', definition: 'INTEGER' },
  { table: 'purchase_records', column: 'picked_qty', definition: 'REAL NOT NULL DEFAULT 0' },
  { table: 'suppliers', column: 'brands', definition: "TEXT NOT NULL DEFAULT '[]'" },
  { table: 'suppliers', column: 'contact', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'account_entries', column: 'entry_type', definition: "TEXT NOT NULL DEFAULT '费用'" },
  { table: 'account_entries', column: 'updated_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'account_entries', column: 'deposit_id', definition: 'INTEGER' },
  { table: 'account_entries', column: 'sync_key', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'account_entries', column: 'debt_ledger_id', definition: 'INTEGER' },
  { table: 'account_entries', column: 'settlement_deposit_id', definition: 'INTEGER' },
  { table: 'account_entries', column: 'payment_reminder_ignored_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'deposit_records', column: 'status', definition: "TEXT NOT NULL DEFAULT 'PENDING_DEDUCTION'" },
  { table: 'deposit_records', column: 'origin', definition: "TEXT NOT NULL DEFAULT 'MANUAL'" },
  { table: 'deposit_records', column: 'version', definition: 'INTEGER NOT NULL DEFAULT 1' },
  { table: 'deposit_records', column: 'deleted_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'todo_tasks', column: 'completed_at', definition: 'TEXT' },
  { table: 'todo_tasks', column: 'deleted_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'todo_tasks', column: 'created_by', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'todo_tasks', column: 'assignee_user_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'todo_tasks', column: 'assignee_read_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'todo_tasks', column: 'due_pushed_for', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'attendance_employees', column: 'employee_no', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'attendance_employees', column: 'deleted_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_customers', column: 'status', definition: "TEXT NOT NULL DEFAULT 'ACTIVE'" },
  { table: 'debt_ledgers', column: 'recipient', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_ledgers', column: 'recipient_phone', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_ledgers', column: 'status', definition: "TEXT NOT NULL DEFAULT 'ACTIVE'" },
  { table: 'debt_ledgers', column: 'remark', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'quotes', column: 'customer_remark', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'quotes', column: 'fee_items', definition: "TEXT NOT NULL DEFAULT '[]'" },
  { table: 'quote_items', column: 'remark', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'created_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'deleted_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'deposit_order_no', definition: 'TEXT DEFAULT NULL' },
  { table: 'debt_transactions', column: 'deposit_id', definition: 'INTEGER' },
  { table: 'debt_transactions', column: 'source_type', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'source_key', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'version', definition: 'INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)' },
  { table: 'debt_transactions', column: 'receipt_review_key', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'data_change_events', column: 'receipt_ledger_ids_json', definition: "TEXT NOT NULL DEFAULT '[]'" },
  { table: 'debt_transactions', column: 'amended_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'reviewed_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'reviewed_by', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'review_note', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'debt_transactions', column: 'write_off_reason', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_records', column: 'fee_rate', definition: 'REAL NOT NULL DEFAULT 0' },
  { table: 'purchase_records', column: 'fee_unit', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_records', column: 'fee_amount', definition: 'REAL NOT NULL DEFAULT 0' },
  { table: 'goods', column: 'spec_unit', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'goods', column: 'spec_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'purchase_records', column: 'spec_unit', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_records', column: 'color_code', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'goods', column: 'brand', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'payment_methods', column: 'sort_order', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'payment_methods', column: 'is_active', definition: 'INTEGER NOT NULL DEFAULT 1' },
  // ── M2 采购入库审核流 ────────────────────────────────────────────────
  // 已入库汇总，回写模式与 picked_qty 一致（purchaseOrder.ts 已在生产验证）
  { table: 'purchase_records', column: 'received_qty', definition: 'REAL NOT NULL DEFAULT 0' },
  // 累计短收量：审核时实收少于本次应收的差额（破损/少发），当场结清。
  // 不结清的话备货型的差额会一直挂在「已提 − 已入」里，记录永远到不了已入库。
  // 只供内部计算可入库量，界面不显示——短收明细看入库单详情；钱线下处理
  { table: 'purchase_records', column: 'short_qty', definition: 'REAL NOT NULL DEFAULT 0' },
  // 0草稿 1待审核 2已入库 3已驳回 9历史冻结（切换日之前的存量记录，不进审核流）
  { table: 'purchase_records', column: 'submit_status', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'purchase_records', column: 'submitted_by', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'purchase_records', column: 'submitted_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_records', column: 'reject_reason', definition: "TEXT NOT NULL DEFAULT ''" },
  // 「这批货是哪个客户要的」。address 是字符串线索，绑定后以这个外键为准
  { table: 'purchase_records', column: 'intended_ledger_id', definition: 'INTEGER' },
  // 进货属于哪个仓库（2026-10-05）：录入时取顶栏的当前仓库，只在这个仓库的待审队列里出现、只能入到这个仓库。
  // 备货型记在采购单头上，明细行照抄单头。0 = 这一列上线前的老数据，启动时回填成默认仓库
  { table: 'purchase_records', column: 'warehouse_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'purchase_orders', column: 'warehouse_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  /* 采购单草稿（2026-10-11）：DRAFT = 草稿，OPEN = 已开单。老数据都是已开单。
     草稿明细存在 draft_items（JSON），确认开单时才写进 purchase_records——那张表直发进货、
     入库待审、最近进价等十几处都在直接查，草稿行写进去每处都得加过滤。
     草稿的 order_no 是占位的 DRAFT-<id>（列是 NOT NULL UNIQUE），对外显示为空，开单时换成正式单号 */
  { table: 'purchase_orders', column: 'status', definition: "TEXT NOT NULL DEFAULT 'OPEN'" },
  { table: 'purchase_orders', column: 'draft_items', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_orders', column: 'opened_at', definition: "TEXT NOT NULL DEFAULT ''" },
  /* 采购单作废（2026-10-12）：status = VOID。已开单的采购单不再彻底删除，只能作废（有货入库、已付款的不能作废）。
     作废时明细和提货流水搬进 void_snapshot（JSON，{ items, pickups }），从 purchase_records / purchase_pickups 删掉——
     理由同草稿：那两张表十几处在直接查，作废的行留在里面每处都得加过滤。单号保留，单据还能打开查看 */
  { table: 'purchase_orders', column: 'void_snapshot', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'purchase_orders', column: 'voided_at', definition: "TEXT NOT NULL DEFAULT ''" },
  // 同一次提交（一车）的提货流水同一个值，提货记录按它分组、整批撤销。'' = 这一列上线前的老流水，每条自成一批
  { table: 'purchase_pickups', column: 'batch_key', definition: "TEXT NOT NULL DEFAULT ''" },
  // ── M3 售价体系 ──────────────────────────────────────────────────────
  // 指向 price_tiers.code；NULL = 未指定价位，取价走「最近成交价」链
  { table: 'debt_customers', column: 'price_tier', definition: 'TEXT' },
  // 系统内置的「散客」档案（零散现结客户共用），全库只有一条；不进客户 / 地址账本列表，不记欠款
  { table: 'debt_customers', column: 'is_walk_in', definition: 'INTEGER NOT NULL DEFAULT 0' },

  /* M4 退货 + 红冲。销售与采购两条链复用各自已有的单头/明细表，用 doc_type 区分，
     不另建四张形状雷同的表——退货单和出库单的字段是一样的，分表只会让查询处处 UNION。 */
  { table: 'sales_orders', column: 'doc_type', definition: "TEXT NOT NULL DEFAULT 'OUT'" },
  { table: 'sales_orders', column: 'source_order_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'sales_orders', column: 'reversed_by_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'sales_orders', column: 'reason', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'sales_order_items', column: 'source_item_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // 过账时的整行成本快照（整数分）= 数量 × 批次加权平均入库成本，给毛利用；NULL = 找不到入库成本
  { table: 'sales_order_items', column: 'cost_amount_cents', definition: 'INTEGER' },
  // 单据费用合计（sales_order_fees 汇总），total_cents 已包含它；老单据没有费用，默认 0
  { table: 'sales_orders', column: 'fee_cents', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // 开单时选的库位（2026-10-23 前是出库行过账时的批次库位快照，老单据里留着的就是那个快照）
  { table: 'sales_order_items', column: 'location', definition: "TEXT NOT NULL DEFAULT ''" },
  // 过账时库存实际在哪几处动了多少（JSON），配货位置和红冲放回都看它。老单据为空串
  { table: 'sales_order_items', column: 'picked_locations', definition: "TEXT NOT NULL DEFAULT ''" },
  // 退货行里没有出货记录的数量（老系统时期卖出的货等），不算进地址的「已退」。老单据为 0
  { table: 'sales_order_items', column: 'untracked_qty', definition: 'REAL NOT NULL DEFAULT 0' },
  // 收银台：出库单 = 当场收款的方式，退货单 = 当场退款的方式（payment_methods.name）。
  // 空串 = 未付 / 未退；有值 = 已结清。组合支付时记「组合」，逐笔明细在 sales_order_payments。只是记录，不写每日流水
  { table: 'sales_orders', column: 'payment_method', definition: "TEXT NOT NULL DEFAULT ''" },
  // 收银台的实收 / 实退金额（整数分）= 收款明细之和。没收齐的差额只能显式记成抹零（round_off_cents），
  // 不涉及欠款。没有付款方式时恒为 0。老单据启动时回填为单据合计，见 backfillSalesPaidCents
  { table: 'sales_orders', column: 'paid_cents', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // 付款时间：paid_date = 客户实际付款的日期（补登时可选，过账时默认当天），paid_at / paid_by = 系统登记的时间和人。
  // 草稿期间不填，过账或补登「已付款」时才写；老单据留空（当时没记）
  // 抹零金额（整数分，正数为正常抹零，负数为向上抹零，不设上限）：收款明细之和 + 抹零 = 单据合计。
  // 未付款时恒为 0。老单据实收少于合计的差额（当时就算优惠 / 抹零）启动时回填，见 backfillSalesOrderPayments
  { table: 'sales_orders', column: 'round_off_cents', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'sales_orders', column: 'paid_date', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'sales_orders', column: 'paid_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'sales_orders', column: 'paid_by', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // 「更多信息」页签（2026-10-08）：业务员、送货方式、司机、车牌、预计送达、卸货要求，见 db/salesMoreInfo.ts。
  // 不影响库存和金额，过账后也能改。业务员取考勤人员（attendance_employees.id），名字另存一份快照；
  // 送货方式、装卸要求存代码，空串 = 没填
  { table: 'sales_orders', column: 'salesperson_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'sales_orders', column: 'salesperson_name', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'sales_orders', column: 'delivery_method', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'sales_orders', column: 'driver', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'sales_orders', column: 'vehicle_no', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'sales_orders', column: 'delivery_date', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'sales_orders', column: 'unloading', definition: "TEXT NOT NULL DEFAULT ''" },
  // 「更多信息」里的业务备注：和单头的 remark（打印在单据上）是两回事，只在系统里看
  { table: 'sales_orders', column: 'biz_remark', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'stock_inbound_orders', column: 'doc_type', definition: "TEXT NOT NULL DEFAULT 'IN'" },
  { table: 'stock_inbound_orders', column: 'source_order_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'stock_inbound_orders', column: 'reversed_by_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'stock_inbound_orders', column: 'reason', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'stock_inbound_items', column: 'source_item_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // 来源采购单 id（0 = 调货记录）：采购单全量红冲后作废会清理 purchase_records，靠这列直接追回采购单头
  { table: 'stock_inbound_items', column: 'purchase_order_id', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // 入库成本与进价分开存。NULL = 与进价相同，老单据不回填
  { table: 'stock_inbound_items', column: 'cost_price', definition: 'REAL' },
  // 入库时放到哪个库位（库位字典里的名字），空串 = 没指定
  { table: 'stock_inbound_items', column: 'location', definition: "TEXT NOT NULL DEFAULT ''" },
  // 一行分放到几处时各放多少（2026-10-27）：JSON [{ location, qty }]，按审核时填的顺序；
  // 空串 = 只放一处（就是 location）。分放时 location 记第一处
  { table: 'stock_inbound_items', column: 'location_splits', definition: "TEXT NOT NULL DEFAULT ''" },
  // 期初建账的单位成本（元，2026-10-11）：从旧系统迁移库存时带上进价，过账写进 OPENING 流水并参与加权平均。
  // NULL = 没填，过账时照旧取批次均价 / 商品档案进价；日常盘点（ROUTINE）不用这一列
  { table: 'stock_count_orders', column: 'reversed_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'stock_count_items', column: 'cost_price', definition: 'REAL' },
  // 定金抵扣（2026-10-15）：费用行挂着哪笔定金，见 db/salesDeposit.ts。NULL = 普通费用。
  // 红冲后原单的行仍留着它作历史记录，所以不加唯一索引，占用关系按单据状态判断
  { table: 'sales_order_fees', column: 'deposit_id', definition: 'INTEGER REFERENCES deposit_records(id)' },
  // 合并记录页签（2026-10-15）：操作人、规格、单位、供货商快照
  { table: 'goods_merges', column: 'operator_name', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'goods_merges', column: 'spec', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'goods_merges', column: 'unit', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'goods_merges', column: 'supplier_name', definition: "TEXT NOT NULL DEFAULT ''" },
  // 分批提货防重挂旧运费试算（2026-11-20）：已被更新分摊顶掉且未挂单的行退出待挂单池
  { table: 'freight_allocation_lines', column: 'superseded', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // 调货开单追踪「不再提示」：彻底隐藏已忽略记录，不再展示且不可恢复
  { table: 'direct_track_pool', column: 'dismissed_at', definition: "TEXT NOT NULL DEFAULT ''" },
  // 记收款时一并减免的关联收款 ID：撤销收款时同步撤销附带减免，更正时保护余额口径
  { table: 'debt_transactions', column: 'linked_payment_id', definition: 'INTEGER' },
]

export const COLUMN_MIGRATIONS: ColumnMigration[] = [...AUTH_COLUMN_MIGRATIONS, ...BUSINESS_COLUMN_MIGRATIONS]

export const CREATE_AUTH_INDEXES_SQL = `
    CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
    CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active);
    CREATE INDEX IF NOT EXISTS idx_users_organization ON users(organization_id);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_expiry ON user_sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_revoked ON user_sessions(revoked_at);
    CREATE INDEX IF NOT EXISTS idx_user_permissions_key ON user_permissions(permission_key);
`

export const CREATE_BUSINESS_INDEXES_SQL = `    CREATE INDEX IF NOT EXISTS idx_logs_datetime ON operation_logs(datetime);
    CREATE INDEX IF NOT EXISTS idx_logs_category ON operation_logs(category);
    CREATE INDEX IF NOT EXISTS idx_logs_datetime_id ON operation_logs(datetime DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_logs_category_datetime_id ON operation_logs(category, datetime DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers(name);
    CREATE INDEX IF NOT EXISTS idx_suppliers_type ON suppliers(type);
    CREATE INDEX IF NOT EXISTS idx_suppliers_contact ON suppliers(contact);
    CREATE INDEX IF NOT EXISTS idx_goods_code ON goods(code);
    CREATE INDEX IF NOT EXISTS idx_goods_brand ON goods(brand);
    CREATE INDEX IF NOT EXISTS idx_goods_spec ON goods(spec);
    CREATE INDEX IF NOT EXISTS idx_goods_supplier_id ON goods(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_goods_id_desc ON goods(id DESC);
    CREATE INDEX IF NOT EXISTS idx_goods_supplier_id_id ON goods(supplier_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_goods_spec_id ON goods(spec, id DESC);
    CREATE INDEX IF NOT EXISTS idx_goods_spec_ref ON goods(spec_id);
    -- 同一尺寸 + 同一单位对下不允许出现完全相同的换算
    CREATE UNIQUE INDEX IF NOT EXISTS idx_spec_profile_rule
      ON goods_spec_profiles(size_text, sub_unit, base_unit, sub_per_base, weight_per_base);
    -- 每个「尺寸 + 零售单位」最多一条默认（部分唯一索引）。默认按单位分组而不是按尺寸：
    -- 同一尺寸下「片」和「条」的编号各要一条自己的默认，混在一起会让其中一种永远解析不到。
    CREATE UNIQUE INDEX IF NOT EXISTS idx_spec_profile_default_unit
      ON goods_spec_profiles(size_text, sub_unit) WHERE is_default = 1;
    CREATE INDEX IF NOT EXISTS idx_purchase_date_id ON purchase_records(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_purchase_goods_date_id ON purchase_records(goods_id, date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_purchase_supplier ON purchase_records(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_purchase_stock ON purchase_records(stock_status);
    CREATE INDEX IF NOT EXISTS idx_purchase_pay ON purchase_records(pay_status);
    CREATE INDEX IF NOT EXISTS idx_purchase_qty ON purchase_records(qty);
    CREATE INDEX IF NOT EXISTS idx_purchase_order_id ON purchase_records(order_id);
    CREATE INDEX IF NOT EXISTS idx_purchase_orders_date_id ON purchase_orders(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier ON purchase_orders(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_purchase_orders_pay ON purchase_orders(pay_status);
    CREATE INDEX IF NOT EXISTS idx_purchase_order_fees_order ON purchase_order_fees(order_id);
    CREATE INDEX IF NOT EXISTS idx_purchase_pickups_record ON purchase_pickups(record_id);
    CREATE INDEX IF NOT EXISTS idx_purchase_pickups_date ON purchase_pickups(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_purchase_pickups_batch ON purchase_pickups(batch_key) WHERE batch_key <> '';
    CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON purchase_orders(status);
    CREATE INDEX IF NOT EXISTS idx_account_entries_date_id ON account_entries(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_account_entries_date_sort ON account_entries(date, sort_order, id);
    CREATE INDEX IF NOT EXISTS idx_account_entries_method ON account_entries(payment_method);
    CREATE INDEX IF NOT EXISTS idx_account_entries_direction ON account_entries(direction);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_account_entries_sync_key ON account_entries(sync_key) WHERE sync_key <> '';
    CREATE INDEX IF NOT EXISTS idx_account_debt_receipts ON account_entries(debt_ledger_id, amount_cents)
      WHERE entry_type = '欠款入账' AND direction = 'INCOME' AND amount_cents > 0;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_account_entries_source_deposit ON account_entries(deposit_id) WHERE deposit_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_account_entries_settlement_deposit ON account_entries(settlement_deposit_id) WHERE settlement_deposit_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_deposit_records_order_no ON deposit_records(order_no);
    CREATE INDEX IF NOT EXISTS idx_deposit_records_date_id ON deposit_records(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_deposit_records_deleted_at ON deposit_records(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_deposit_records_origin ON deposit_records(origin);
    CREATE INDEX IF NOT EXISTS idx_command_receipts_created_at ON command_receipts(created_at);
    CREATE INDEX IF NOT EXISTS idx_data_change_events_changed_at ON data_change_events(changed_at);
    CREATE INDEX IF NOT EXISTS idx_api_request_events_created_at ON api_request_events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_api_request_events_outcome ON api_request_events(outcome, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_api_request_events_command_id ON api_request_events(command_id) WHERE command_id <> '';
    CREATE INDEX IF NOT EXISTS idx_api_client_observations_version ON api_client_observations(client_version, last_seen_at DESC);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_status_sort ON todo_tasks(status, sort_order, id);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_priority ON todo_tasks(priority);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_due_date ON todo_tasks(due_date);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_deleted_at ON todo_tasks(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_created_by ON todo_tasks(created_by);
    CREATE INDEX IF NOT EXISTS idx_todo_tasks_assignee_user_id ON todo_tasks(assignee_user_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_employees_deleted_at ON attendance_employees(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_attendance_records_date ON attendance_records(date);
    CREATE INDEX IF NOT EXISTS idx_attendance_records_employee_date ON attendance_records(employee_id, date);
    CREATE INDEX IF NOT EXISTS idx_attendance_salary_month_employee ON attendance_salary_configs(month, employee_id);
    CREATE INDEX IF NOT EXISTS idx_debt_customers_name ON debt_customers(name);
    CREATE INDEX IF NOT EXISTS idx_debt_ledgers_customer ON debt_ledgers(customer_id);
    CREATE INDEX IF NOT EXISTS idx_debt_ledgers_status ON debt_ledgers(status);
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_ledger ON debt_transactions(ledger_id);
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_date ON debt_transactions(date);
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_deleted_at ON debt_transactions(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_deposit_order_no ON debt_transactions(deposit_order_no);
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_deposit_id ON debt_transactions(deposit_id)
      WHERE deposit_id IS NOT NULL AND COALESCE(deleted_at, '') = '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_debt_transactions_source ON debt_transactions(source_type, source_key) WHERE source_type <> '' AND source_key <> '';
    CREATE INDEX IF NOT EXISTS idx_debt_receipt_review_key ON debt_transactions(receipt_review_key) WHERE receipt_review_key <> '' AND deleted_at = '';
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_linked_payment ON debt_transactions(linked_payment_id) WHERE linked_payment_id IS NOT NULL AND COALESCE(deleted_at, '') = '';
    CREATE INDEX IF NOT EXISTS idx_quotes_quote_no ON quotes(quote_no);
    CREATE INDEX IF NOT EXISTS idx_quotes_status_date ON quotes(status, quote_date DESC, id DESC);
    DROP INDEX IF EXISTS idx_quotes_customer_id;
    CREATE INDEX IF NOT EXISTS idx_quotes_customer_name ON quotes(customer_name);
    CREATE INDEX IF NOT EXISTS idx_quote_items_quote_sort ON quote_items(quote_id, sort_order, id);
    -- 每个仓库最多一条默认（部分唯一索引）
    CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouses_default ON warehouses(is_default) WHERE is_default = 1;
    CREATE INDEX IF NOT EXISTS idx_stock_mv_goods ON stock_movements(goods_id, color_code, warehouse_id);
    CREATE INDEX IF NOT EXISTS idx_stock_mv_date_id ON stock_movements(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_stock_mv_type ON stock_movements(type);
    -- 过账幂等的支点：同一来源明细行只能过账一次。
    -- 部分索引，source_type 为空（手工调整等无来源单据的流水）不受约束。
    CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_mv_source
      ON stock_movements(source_type, source_line_id) WHERE source_type <> '';
    CREATE INDEX IF NOT EXISTS idx_stock_balances_goods ON stock_balances(goods_id);
    CREATE INDEX IF NOT EXISTS idx_purchase_submit_status ON purchase_records(submit_status);
    CREATE INDEX IF NOT EXISTS idx_purchase_warehouse ON purchase_records(warehouse_id, submit_status);
    CREATE INDEX IF NOT EXISTS idx_purchase_intended_ledger ON purchase_records(intended_ledger_id);
    CREATE INDEX IF NOT EXISTS idx_stock_inbound_orders_date_id ON stock_inbound_orders(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_stock_inbound_orders_supplier ON stock_inbound_orders(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_stock_inbound_items_order ON stock_inbound_items(order_id, id);
    CREATE INDEX IF NOT EXISTS idx_stock_inbound_items_record ON stock_inbound_items(record_id);
    CREATE INDEX IF NOT EXISTS idx_stock_inbound_items_po ON stock_inbound_items(purchase_order_id) WHERE purchase_order_id > 0;
    CREATE INDEX IF NOT EXISTS idx_freight_alloc_wh ON freight_allocations(warehouse_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_freight_lines_alloc ON freight_allocation_lines(allocation_id, id);
    -- 审核入库时按进货记录找还没挂单的分摊行
    CREATE INDEX IF NOT EXISTS idx_freight_lines_record ON freight_allocation_lines(record_id, inbound_order_id);
    CREATE INDEX IF NOT EXISTS idx_goods_prices_tier ON goods_prices(tier);
    CREATE INDEX IF NOT EXISTS idx_price_tiers_active ON price_tiers(is_active, sort_order);
    -- 草稿不占单号，所以空串可以重复；只对已分配的号做唯一约束
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_orders_no ON sales_orders(order_no) WHERE order_no <> '';
    CREATE INDEX IF NOT EXISTS idx_sales_orders_date_id ON sales_orders(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_status ON sales_orders(status);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_customer ON sales_orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_ledger ON sales_orders(ledger_id);
    -- 列表默认按单据类型分流；「已退量」要按原单反查，两处都走索引
    CREATE INDEX IF NOT EXISTS idx_sales_orders_doc_type ON sales_orders(doc_type);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_source ON sales_orders(source_order_id) WHERE source_order_id <> 0;
    CREATE INDEX IF NOT EXISTS idx_sales_items_source ON sales_order_items(source_item_id) WHERE source_item_id <> 0;
    CREATE INDEX IF NOT EXISTS idx_return_alloc_source ON sales_return_allocations(source_item_id);
    -- 出库单反查「引用本单的退货单」
    CREATE INDEX IF NOT EXISTS idx_return_sources_order ON sales_return_sources(source_order_id);
    -- 列表逐行算欠款状态，按 (单号, 地址) 找欠款流水
    CREATE INDEX IF NOT EXISTS idx_debt_transactions_order_no ON debt_transactions(order_no);
    CREATE INDEX IF NOT EXISTS idx_inbound_orders_doc_type ON stock_inbound_orders(doc_type);
    CREATE INDEX IF NOT EXISTS idx_inbound_orders_source ON stock_inbound_orders(source_order_id) WHERE source_order_id <> 0;
    CREATE INDEX IF NOT EXISTS idx_inbound_items_source ON stock_inbound_items(source_item_id) WHERE source_item_id <> 0;
    CREATE INDEX IF NOT EXISTS idx_sales_items_order ON sales_order_items(order_id, id);
    CREATE INDEX IF NOT EXISTS idx_sales_fees_order ON sales_order_fees(order_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_sales_fees_name ON sales_order_fees(name);
    CREATE INDEX IF NOT EXISTS idx_sales_fees_deposit ON sales_order_fees(deposit_id) WHERE deposit_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sales_payments_order ON sales_order_payments(order_id, seq);
    CREATE INDEX IF NOT EXISTS idx_sales_payments_method ON sales_order_payments(method);
    CREATE INDEX IF NOT EXISTS idx_sales_events_order ON sales_order_events(order_id, id);
    CREATE INDEX IF NOT EXISTS idx_sales_events_ledger ON sales_order_events(ledger_id, id);
    CREATE INDEX IF NOT EXISTS idx_sales_events_debt_tx ON sales_order_events(debt_tx_id) WHERE debt_tx_id <> 0;
    -- 「最近成交价」按 (客户, 编号) 取，这个索引是取价链的支点
    CREATE INDEX IF NOT EXISTS idx_sales_items_goods ON sales_order_items(goods_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_stock_count_orders_date_id ON stock_count_orders(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_stock_count_orders_status ON stock_count_orders(status);
    CREATE INDEX IF NOT EXISTS idx_stock_count_items_order ON stock_count_items(order_id, id);
    -- 台账默认「只看有结存的」——3161 个商品档案里仅 344 个有过进货记录，
    -- 全量展示打开就是三千行零
    CREATE INDEX IF NOT EXISTS idx_stock_balances_nonzero ON stock_balances(goods_id) WHERE qty <> 0;
    CREATE INDEX IF NOT EXISTS idx_direct_track_matched ON direct_track_pool(status, warehouse_id, matched_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_direct_track_closed ON direct_track_pool(status, warehouse_id, closed_at DESC, id DESC);

`

export const CREATE_API_INDEXES_SQL = `${CREATE_AUTH_INDEXES_SQL}
${CREATE_BUSINESS_INDEXES_SQL}`
