import Database from 'better-sqlite3'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { COLUMN_MIGRATIONS, CREATE_API_INDEXES_SQL, CREATE_API_TABLES_SQL, CURRENT_SCHEMA_VERSION, DEFAULT_PAYMENT_METHODS } from './schema'
import {
  type AccountEntryInput,
  type AttendanceEmployeeInput,
  type AttendanceRecordInput,
  type AttendanceStatus,
  type DebtCustomerInput,
  type DebtLedgerInput,
  type DebtTransactionInput,
  type DepositRecordFilters,
  type DepositRecordInput,
  type DepositStatus,
  type GoodsFilters,
  type GoodsInput,
  type LinkedDebtOrderRef,
  type LogFilters,
  type PurchaseFilters,
  type PurchaseInput,
  type SupplierFilters,
  type SupplierInput,
  type TodoFilters,
  type TodoPriority,
  type TodoReorderInput,
  type TodoStatus,
  type TodoTaskInput,
} from './models'

export type {
  AccountEntryInput,
  AttendanceEmployeeInput,
  AttendanceRecordInput,
  AttendanceStatus,
  DebtCustomerInput,
  DebtLedgerInput,
  DebtTransactionInput,
  DepositRecordFilters,
  DepositRecordInput,
  DepositStatus,
  GoodsFilters,
  GoodsInput,
  LinkedDebtOrderRef,
  LogFilters,
  PurchaseFilters,
  PurchaseInput,
  SupplierFilters,
  SupplierInput,
  TodoFilters,
  TodoPriority,
  TodoReorderInput,
  TodoStatus,
  TodoTaskInput,
} from './models'

export type AppDatabase = Database.Database

export interface DatabaseBackupResult {
  fileName: string
  path: string
  size: number
  createdAt: string
}

const DEBT_LEDGER_TOTALS_SQL = `
  SELECT
    l.id,
    l.customer_id,
    l.address,
    l.recipient,
    l.recipient_phone,
    l.status,
    l.created_at,
    l.remark,
    c.name AS customer,
    c.status AS customer_status,
    c.type AS type,
    c.phone AS phone,
    ROUND(COALESCE(SUM(CASE WHEN t.type = 'DEBT' THEN t.amount ELSE -t.amount END), 0), 2) AS total,
    COUNT(t.id) AS tx_count,
    COALESCE(MAX(t.date), l.created_at) AS last_tx
  FROM debt_ledgers l
  JOIN debt_customers c ON c.id = l.customer_id
  LEFT JOIN debt_transactions t ON t.ledger_id = l.id AND COALESCE(t.deleted_at, '') = ''
  GROUP BY l.id
`

export function openAppDatabase(dbPath: string) {
  const existingSchemaVersion = readSchemaVersionFromFile(dbPath)
  if (existingSchemaVersion < CURRENT_SCHEMA_VERSION) {
    backupDatabaseFileForMigration(dbPath, existingSchemaVersion)
  }

  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  ensureApiTables(db)
  runApiMigrations(db)
  setSetting(db, 'schema_version', String(CURRENT_SCHEMA_VERSION))
  return db
}

function readSchemaVersionFromFile(dbPath: string) {
  if (!fs.existsSync(dbPath)) return CURRENT_SCHEMA_VERSION

  let db: AppDatabase | null = null
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true })
    const hasSettings = db.prepare(`
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name = 'app_settings'
    `).get()
    if (!hasSettings) return 0

    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?')
      .get('schema_version') as { value?: string } | undefined
    const version = Number(row?.value ?? 0)
    return Number.isFinite(version) ? version : 0
  } catch {
    return 0
  } finally {
    db?.close()
  }
}

function backupDatabaseFileForMigration(dbPath: string, fromVersion: number) {
  if (!fs.existsSync(dbPath)) return

  const backupDir = path.join(path.dirname(dbPath), 'backups')
  fs.mkdirSync(backupDir, { recursive: true })

  const createdAt = nowLocal()
  const timestamp = createdAt.replace(/[-:]/g, '').replace(' ', '-')
  const targetPath = path.join(backupDir, `procurement-migration-v${fromVersion}-${timestamp}.db`)

  fs.copyFileSync(dbPath, targetPath)
  for (const ext of ['-wal', '-shm']) {
    const sidecarPath = dbPath + ext
    if (fs.existsSync(sidecarPath)) fs.copyFileSync(sidecarPath, targetPath + ext)
  }
}

function ensureApiTables(db: AppDatabase) {
  db.exec(CREATE_API_TABLES_SQL)
  seedDefaultLookupData(db)
}

function runApiMigrations(db: AppDatabase) {
  for (const migration of COLUMN_MIGRATIONS) {
    addColumnIfMissing(db, migration.table, migration.column, migration.definition)
  }
  backfillDebtTransactionDepositOrderNo(db)

  db.exec(CREATE_API_INDEXES_SQL)

  migrateSupplierTypeValues(db)
  seedDefaultLookupData(db)
}

function addColumnIfMissing(db: AppDatabase, table: string, column: string, definition: string) {
  if (!tableExists(db, table)) return
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (!cols.some(col => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

function tableExists(db: AppDatabase, table: string) {
  const row = db.prepare(`
    SELECT name
    FROM sqlite_master
    WHERE type = 'table' AND name = ?
  `).get(table)
  return !!row
}

function backfillDebtTransactionDepositOrderNo(db: AppDatabase) {
  const rows = db.prepare(`
    SELECT id, remark
    FROM debt_transactions
    WHERE type = 'PAYMENT'
      AND COALESCE(deposit_order_no, '') = ''
      AND remark LIKE '%定金抵扣%'
      AND COALESCE(deleted_at, '') = ''
  `).all() as Array<{ id: number, remark: string }>
  const update = db.prepare('UPDATE debt_transactions SET deposit_order_no = ? WHERE id = ?')
  const tx = db.transaction(() => {
    for (const row of rows) {
      const orderNo = String(row.remark ?? '').match(/定金抵扣\s*[:：]\s*(\S+)/)?.[1]?.trim()
      if (orderNo) update.run(orderNo, row.id)
    }
  })
  tx()
}

function migrateSupplierTypeValues(db: AppDatabase) {
  const stmt = db.prepare('UPDATE suppliers SET type = ? WHERE type = ?')
  const tx = db.transaction(() => {
    stmt.run('生产厂家', 'manufacturer')
    stmt.run('代理商', 'agent')
    stmt.run('经销商', 'distributor')
    db.prepare("DELETE FROM supplier_types WHERE name IN ('manufacturer', 'agent', 'distributor')").run()
  })
  tx()
}

/* Legacy migration disabled: purchase records must not automatically create debt ledgers or debt transactions.
function migrateDebtFromPurchaseRecords(db: AppDatabase) {
  const rows = db.prepare(`
    SELECT id, date, code, spec, supplier_name, subtotal, pay_status, pay_amount, pay_date, pay_method, address, remark
    FROM purchase_records
    WHERE address <> ''
    ORDER BY date ASC, id ASC
  `).all() as Array<{
    id: number
    date: string
    code: string
    spec: string
    supplier_name: string
    subtotal: number
    pay_status: number
    pay_amount: number | null
    pay_date: string | null
    pay_method: string | null
    address: string
    remark: string
  }>
  if (rows.length === 0) return

  const tx = db.transaction(() => {
    const customerByAddress = new Map<string, number>()
    const ledgerByAddress = new Map<string, number>()
    const existingLedgers = db.prepare(`
      SELECT l.id AS ledger_id, l.address, l.customer_id
      FROM debt_ledgers l
      WHERE l.address <> ''
    `).all() as Array<{ ledger_id: number; address: string; customer_id: number }>
    for (const ledger of existingLedgers) {
      const address = String(ledger.address ?? '').trim()
      if (!address) continue
      customerByAddress.set(address, ledger.customer_id)
      ledgerByAddress.set(address, ledger.ledger_id)
    }

    const existingOrderNos = new Set(
      (db.prepare("SELECT order_no FROM debt_transactions WHERE order_no LIKE 'PUR-%' AND COALESCE(deleted_at, '') = ''").all() as { order_no: string | null }[])
        .map(row => row.order_no)
        .filter(Boolean) as string[],
    )
    const insertCustomer = db.prepare(`
      INSERT INTO debt_customers (type, name, phone, remark, created_at)
      VALUES ('RETAIL', ?, '', '由进货记录地址自动生成', ?)
    `)
    const insertLedger = db.prepare(`
      INSERT INTO debt_ledgers (customer_id, address, recipient, recipient_phone, status, created_at, remark)
      VALUES (?, ?, '', '', 'ACTIVE', ?, '由进货记录地址自动生成')
    `)
    const insertTx = db.prepare(`
      INSERT INTO debt_transactions
        (ledger_id, type, amount, date, order_no, method, remark, balance, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
    `)

    for (const row of rows) {
      const address = String(row.address ?? '').trim()
      if (!address) continue

      let customerId = customerByAddress.get(address)
      if (!customerId) {
        customerId = Number(insertCustomer.run(address, row.date).lastInsertRowid)
        customerByAddress.set(address, customerId)
      }

      let ledgerId = ledgerByAddress.get(address)
      if (!ledgerId) {
        ledgerId = Number(insertLedger.run(customerId, address, row.date).lastInsertRowid)
        ledgerByAddress.set(address, ledgerId)
      }

      const amount = Math.abs(Number(row.subtotal ?? 0))
      if (amount === 0) continue
      const orderNo = `PUR-${row.id}`
      if (existingOrderNos.has(orderNo)) continue
      const detail = [row.code, row.spec, row.supplier_name, row.remark].filter(Boolean).join(' / ')
      insertTx.run(ledgerId, 'DEBT', amount, row.date, orderNo, null, detail, `${row.date} 00:00:00`)
      existingOrderNos.add(orderNo)

      if (Number(row.pay_status) === 1) {
        const paid = Number(row.pay_amount ?? amount) || amount
        insertTx.run(
          ledgerId,
          'PAYMENT',
          paid,
          row.pay_date || row.date,
          null,
          row.pay_method ?? '已付款',
          `进货记录 ${row.id} 已付款`,
          `${row.pay_date || row.date} 00:00:01`,
        )
      }
    }

    for (const ledgerId of ledgerByAddress.values()) {
      recomputeDebtLedger(db, ledgerId)
    }
  })

  tx()
}

*/

export function getPaymentMethods(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM payment_methods ORDER BY rowid').all() as { name: string }[]
  const names = rows.map(row => row.name).filter(Boolean)
  const defaults = new Set<string>(DEFAULT_PAYMENT_METHODS)
  return [...DEFAULT_PAYMENT_METHODS, ...names.filter(name => !defaults.has(name))]
}

export function getPaymentInitialBalances(db: AppDatabase) {
  const raw = getSetting(db, 'payment_initial_balances')
  const parsed = safeParseJson(raw)
  const balances = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : {}
  const result: Record<string, number> = {}
  for (const method of getPaymentMethods(db)) {
    const value = Number(balances[method] ?? 0)
    result[method] = Number.isFinite(value) ? value : 0
  }
  return result
}

export function getPaymentInitialBalanceStatus(db: AppDatabase) {
  return {
    initialized: hasPaymentInitialBalances(db),
    balances: getPaymentInitialBalances(db),
  }
}

export function setPaymentInitialBalances(db: AppDatabase, balances: unknown) {
  if (hasPaymentInitialBalances(db)) {
    throw new Error('初始金额已设置，开账后不能再次修改')
  }
  const input = balances && typeof balances === 'object' && !Array.isArray(balances)
    ? balances as Record<string, unknown>
    : {}
  const clean: Record<string, number> = {}
  for (const method of getPaymentMethods(db)) {
    const value = Number(input[method] ?? 0)
    clean[method] = Number.isFinite(value) ? value : 0
  }
  setSetting(db, 'payment_initial_balances', JSON.stringify(clean))
  writeLog(db, '更新支付方式初始金额', 'system')
  return clean
}

export function getPaymentBalancesBeforeDate(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  const result = getPaymentInitialBalances(db)
  const rows = db.prepare(`
    SELECT payment_method AS method, COALESCE(SUM(amount), 0) AS flow
    FROM account_entries
    WHERE date < ? AND payment_method <> ''
    GROUP BY payment_method
  `).all(cleanDate) as { method: string; flow: number | null }[]

  for (const row of rows) {
    const method = row.method
    result[method] = Number(result[method] ?? 0) + Number(row.flow ?? 0)
  }
  return result
}

export function getDepositRecord(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT * FROM deposit_records
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('定金记录不存在')
  return rowToDepositRecord(row)
}

export function getDepositRecords(db: AppDatabase, filters: DepositRecordFilters = {}) {
  const params: unknown[] = []
  let where = "WHERE COALESCE(deleted_at, '') = ''"
  const search = String(filters.search ?? '').trim()
  if (search) {
    where += ` AND (
      order_no LIKE ?
      OR address LIKE ?
      OR contact LIKE ?
      OR contact_phone LIKE ?
      OR remark LIKE ?
    )`
    const like = `%${search}%`
    params.push(like, like, like, like, like)
  }
  const status = normalizeOptionalDepositStatus(filters.status)
  if (status) {
    where += ' AND status = ?'
    params.push(status)
  }

  return (db.prepare(`
    SELECT * FROM deposit_records
    ${where}
    ORDER BY
      CASE status
        WHEN 'PENDING_DEDUCTION' THEN 0
        WHEN 'DEDUCTED' THEN 1
        WHEN 'REFUNDED' THEN 2
        ELSE 0
      END ASC,
      date DESC,
      id DESC
  `).all(...params) as Record<string, unknown>[]).map(rowToDepositRecord)
}

export function createDepositRecord(db: AppDatabase, data: DepositRecordInput) {
  const clean = normalizeDepositRecordInput(data)
  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO deposit_records
      (date, order_no, deposit_amount, payment_method, address, contact, contact_phone, remark, status, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')
  `).run(clean.date, clean.orderNo, clean.depositAmount, clean.paymentMethod, clean.address, clean.contact, clean.contactPhone, clean.remark, clean.status, now, now)
  return getDepositRecord(db, Number(result.lastInsertRowid))
}

export function updateDepositRecord(db: AppDatabase, id: number, data: DepositRecordInput) {
  const clean = normalizeDepositRecordInput(data)
  const existing = db.prepare("SELECT id FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''").get(id)
  if (!existing) throw new Error('定金记录不存在')
  db.prepare(`
    UPDATE deposit_records
    SET date = ?, order_no = ?, deposit_amount = ?, payment_method = ?, address = ?, contact = ?,
        contact_phone = ?, remark = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(clean.date, clean.orderNo, clean.depositAmount, clean.paymentMethod, clean.address, clean.contact, clean.contactPhone, clean.remark, clean.status, nowLocal(), id)
  const row = db.prepare("SELECT * FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''").get(id) as Record<string, unknown>
  return rowToDepositRecord(row)
}

export function deleteDepositRecord(db: AppDatabase, id: number) {
  const row = db.prepare("SELECT id FROM deposit_records WHERE id = ? AND COALESCE(deleted_at, '') = ''").get(id)
  if (!row) throw new Error('定金记录不存在')
  db.prepare("UPDATE deposit_records SET deleted_at = ?, updated_at = ? WHERE id = ?").run(nowLocal(), nowLocal(), id)
  return null
}

export function getSupplierTypes(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM supplier_types ORDER BY name').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addSupplierType(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('供应商类型不能为空')
  db.prepare('INSERT OR IGNORE INTO supplier_types (name) VALUES (?)').run(clean)
  writeLog(db, `新增供应商类型：<strong>${escapeHtml(clean)}</strong>`, 'supplier')
  return clean
}

export function deleteSupplierType(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('供应商类型不能为空')
  db.prepare('DELETE FROM supplier_types WHERE name = ?').run(clean)
  writeLog(db, `删除供应商类型：<strong>${escapeHtml(clean)}</strong>`, 'supplier')
}

export function getSuppliers(db: AppDatabase, filters: SupplierFilters = {}) {
  let sql = `
    SELECT s.*, COUNT(g.id) AS goods_count
    FROM suppliers s
    LEFT JOIN goods g ON g.supplier_id = s.id
    WHERE 1=1`
  let countSql = 'SELECT COUNT(*) AS total FROM suppliers s WHERE 1=1'
  const params: unknown[] = []

  if (filters.type) {
    sql += ' AND s.type = ?'
    countSql += ' AND s.type = ?'
    params.push(filters.type)
  }
  if (filters.name) {
    sql += ' AND s.name LIKE ?'
    countSql += ' AND s.name LIKE ?'
    params.push(`%${filters.name}%`)
  }

  sql += ' GROUP BY s.id ORDER BY s.id DESC'

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToSupplier)
    return { rows, total, page, pageSize }
  }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToSupplier)
}

export function createSupplier(db: AppDatabase, data: SupplierInput) {
  const createTx = db.transaction((input: SupplierInput) => {
    const clean = normalizeSupplierInput(input, true)
    db.prepare('INSERT OR IGNORE INTO supplier_types (name) VALUES (?)').run(clean.type)
    const result = db.prepare(
      'INSERT INTO suppliers (name, type, address, phone, remark) VALUES (?, ?, ?, ?, ?)',
    ).run(clean.name, clean.type, clean.address, clean.phone, clean.remark)
    const row = getSupplierRow(db, Number(result.lastInsertRowid))
    writeLog(db, `新增供应商：<strong>${escapeHtml(clean.name)}</strong>`, 'supplier')
    return rowToSupplier(row)
  })
  return createTx(data)
}

export function updateSupplier(db: AppDatabase, id: number, data: SupplierInput) {
  const updateTx = db.transaction((supplierId: number, input: SupplierInput) => {
    const fields: string[] = []
    const params: unknown[] = []

    for (const [key, column] of [
      ['name', 'name'],
      ['type', 'type'],
      ['address', 'address'],
      ['phone', 'phone'],
      ['remark', 'remark'],
    ] as const) {
      if (input[key] !== undefined) {
        const value = String(input[key] ?? '').trim()
        if (key === 'name' && !value) throw new Error('供应商名称不能为空')
        if (key === 'type' && !value) throw new Error('供应商类型不能为空')
        fields.push(`${column} = ?`)
        params.push(value)
      }
    }

    if (input.type) db.prepare('INSERT OR IGNORE INTO supplier_types (name) VALUES (?)').run(String(input.type).trim())
    if (fields.length > 0) {
      params.push(supplierId)
      db.prepare(`UPDATE suppliers SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    }

    const row = getSupplierRow(db, supplierId)
    writeLog(db, `更新供应商：<strong>${escapeHtml(String(row.name ?? ''))}</strong>`, 'supplier')
    return rowToSupplier(row)
  })
  return updateTx(id, data)
}

export function deleteSupplier(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((supplierId: number) => {
    const row = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(supplierId) as { name: string } | undefined
    if (!row) throw new Error(`供应商不存在（ID:${supplierId}）`)
    db.prepare('DELETE FROM suppliers WHERE id = ?').run(supplierId)
    writeLog(db, `删除供应商：<strong>${escapeHtml(row.name)}</strong>`, 'supplier')
  })
  deleteTx(id)
}

export function getGoodsUnits(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM goods_units ORDER BY name').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addGoodsUnit(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('商品单位不能为空')
  db.prepare('INSERT OR IGNORE INTO goods_units (name) VALUES (?)').run(clean)
  writeLog(db, `新增商品单位：<strong>${escapeHtml(clean)}</strong>`, 'goods')
  return clean
}

export function deleteGoodsUnit(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('商品单位不能为空')
  db.prepare('DELETE FROM goods_units WHERE name = ?').run(clean)
  writeLog(db, `删除商品单位：<strong>${escapeHtml(clean)}</strong>`, 'goods')
}

export function getGoodsSpecs(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM goods_specs ORDER BY name').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addGoodsSpec(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('商品规格不能为空')
  db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(clean)
  writeLog(db, `新增商品规格：<strong>${escapeHtml(clean)}</strong>`, 'goods')
  return clean
}

export function deleteGoodsSpec(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('商品规格不能为空')
  db.prepare('DELETE FROM goods_specs WHERE name = ?').run(clean)
  writeLog(db, `删除商品规格：<strong>${escapeHtml(clean)}</strong>`, 'goods')
}

export function getGoods(db: AppDatabase, filters: GoodsFilters = {}) {
  let sql = `
    SELECT g.*, s.name AS supplier_name
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE 1=1`
  let countSql = `
    SELECT COUNT(*) AS total
    FROM goods g
    WHERE 1=1`
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)

  if (supplierId) {
    sql += ' AND g.supplier_id = ?'
    countSql += ' AND g.supplier_id = ?'
    params.push(supplierId)
  }
  if (filters.code) {
    sql += ' AND g.code LIKE ?'
    countSql += ' AND g.code LIKE ?'
    params.push(`%${filters.code}%`)
  }
  if (filters.spec) {
    sql += ' AND g.spec = ?'
    countSql += ' AND g.spec = ?'
    params.push(filters.spec)
  }

  sql += ' ORDER BY g.id DESC'

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToGoods)
    return { rows, total, page, pageSize }
  }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToGoods)
}

export function getGoodsStats(db: AppDatabase) {
  const row = db.prepare(`
    SELECT
      COUNT(*) AS totalGoods,
      COALESCE(SUM(price), 0) AS totalCatalogValue,
      COUNT(DISTINCT CASE WHEN supplier_id > 0 THEN supplier_id END) AS linkedSupplierCount
    FROM goods
  `).get() as {
    totalGoods: number | null
    totalCatalogValue: number | null
    linkedSupplierCount: number | null
  }
  return {
    totalGoods: row.totalGoods ?? 0,
    totalCatalogValue: row.totalCatalogValue ?? 0,
    linkedSupplierCount: row.linkedSupplierCount ?? 0,
  }
}

export function searchGoodsByCode(db: AppDatabase, code: unknown) {
  const sql = `
    SELECT g.*, s.name AS supplier_name
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE g.code LIKE ?
    ORDER BY g.id DESC`
  return (db.prepare(sql).all(`%${String(code ?? '').trim()}%`) as Record<string, unknown>[]).map(rowToGoods)
}

export function createGoods(db: AppDatabase, data: GoodsInput) {
  const createTx = db.transaction((input: GoodsInput) => {
    const clean = normalizeGoodsInput(input, true)
    if (clean.unit) db.prepare('INSERT OR IGNORE INTO goods_units (name) VALUES (?)').run(clean.unit)
    if (clean.spec) db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(clean.spec)
    const result = db.prepare(
      'INSERT INTO goods (code, spec, spec_unit, unit, supplier_id, price, remark) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(clean.code, clean.spec, clean.specUnit, clean.unit, clean.supplierId, clean.price, clean.remark)
    const row = getGoodsRow(db, Number(result.lastInsertRowid))
    writeLog(db, `新增商品：<strong>${escapeHtml(clean.code)}</strong> ${escapeHtml(clean.spec)}`, 'goods')
    return rowToGoods(row)
  })
  return createTx(data)
}

export function updateGoods(db: AppDatabase, id: number, data: GoodsInput) {
  const updateTx = db.transaction((goodsId: number, input: GoodsInput) => {
    const before = getGoodsRow(db, goodsId)
    const fields: string[] = []
    const params: unknown[] = []

    if (input.code !== undefined) {
      const code = String(input.code ?? '').trim()
      if (!code) throw new Error('商品编号不能为空')
      fields.push('code = ?')
      params.push(code)
    }
    if (input.spec !== undefined) {
      fields.push('spec = ?')
      params.push(String(input.spec ?? '').trim())
    }
    if (input.specUnit !== undefined) {
      fields.push('spec_unit = ?')
      params.push(String(input.specUnit ?? '').trim())
    }
    if (input.unit !== undefined) {
      fields.push('unit = ?')
      params.push(String(input.unit ?? '').trim())
    }
    if (input.supplierId !== undefined) {
      fields.push('supplier_id = ?')
      params.push(readPositiveNumber(input.supplierId) ?? 0)
    }
    if (input.price !== undefined) {
      fields.push('price = ?')
      params.push(readNumber(input.price))
    }
    if (input.remark !== undefined) {
      fields.push('remark = ?')
      params.push(String(input.remark ?? '').trim())
    }

    if (input.unit) db.prepare('INSERT OR IGNORE INTO goods_units (name) VALUES (?)').run(String(input.unit).trim())
    if (input.spec) db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(String(input.spec).trim())
    if (fields.length > 0) {
      params.push(goodsId)
      db.prepare(`UPDATE goods SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    }

    const row = getGoodsRow(db, goodsId)
    writeGoodsUpdateLog(db, before, row)
    return rowToGoods(row)
  })
  return updateTx(id, data)
}

export function deleteGoods(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((goodsId: number) => {
    const row = db.prepare('SELECT code, spec FROM goods WHERE id = ?').get(goodsId) as { code: string; spec?: string } | undefined
    if (!row) throw new Error(`商品不存在（ID:${goodsId}）`)
    db.prepare('DELETE FROM goods WHERE id = ?').run(goodsId)
    writeLog(db, `删除商品：<strong>${escapeHtml(row.code)}</strong> ${escapeHtml(row.spec ?? '')}`, 'goods')
  })
  deleteTx(id)
}

export function getLogs(db: AppDatabase, filters: LogFilters = {}) {
  const pageSize = filters.pageSize ?? 50
  const page = filters.page ?? 1
  const offset = (page - 1) * pageSize
  const limit = pageSize

  let sql = 'SELECT id, datetime, content, category FROM operation_logs WHERE 1=1'
  let countSql = 'SELECT COUNT(*) AS total FROM operation_logs WHERE 1=1'
  const params: unknown[] = []

  if (filters.dateFrom) {
    sql += ' AND datetime >= ?'
    countSql += ' AND datetime >= ?'
    params.push(`${filters.dateFrom} 00:00:00`)
  }
  if (filters.dateTo) {
    sql += ' AND datetime <= ?'
    countSql += ' AND datetime <= ?'
    params.push(`${filters.dateTo} 23:59:59`)
  }
  if (filters.category) {
    sql += ' AND category = ?'
    countSql += ' AND category = ?'
    params.push(filters.category)
  }
  if (filters.search) {
    sql += ' AND content LIKE ?'
    countSql += ' AND content LIKE ?'
    params.push(`%${filters.search}%`)
  }
  appendLogActionFilter(filters.action, {
    addClause: (clause, values = []) => {
      sql += clause
      countSql += clause
      params.push(...values)
    },
  })

  const total = (db.prepare(countSql).get(...params) as { total: number }).total
  const rows = db.prepare(`${sql} ORDER BY datetime DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as Array<{ id: number; datetime: string; content: string; category: string }>
  return { rows, total, page, pageSize }
}

function appendLogActionFilter(
  action: string | undefined,
  target: { addClause: (clause: string, values?: unknown[]) => void },
) {
  const patterns: Record<string, string[]> = {
    delete: ['%删除%', '%清空%', '%移除%', '%作废%', '%重建%'],
    create: ['%新增%', '%添加%', '%创建%', '%登记%', '%录入%', '%新建%'],
    update: ['%修改%', '%更新%', '%编辑%', '%调整%', '%变更%', '%保存%'],
    archive: ['%归档%', '%恢复%'],
    system: ['%系统%', '%登录%', '%启动%', '%初始化%'],
  }
  if (!action) return
  if (action === 'other') {
    const known = Object.values(patterns).flat()
    const clauses = known.map(() => 'content NOT LIKE ?').join(' AND ')
    target.addClause(` AND category <> ? AND ${clauses}`, ['system', ...known])
    return
  }
  if (action === 'system') {
    const clauses = patterns.system.map(() => 'content LIKE ?').join(' OR ')
    target.addClause(` AND (category = ? OR ${clauses})`, ['system', ...patterns.system])
    return
  }
  const actionPatterns = patterns[action]
  if (!actionPatterns) return
  target.addClause(` AND (${actionPatterns.map(() => 'content LIKE ?').join(' OR ')})`, actionPatterns)
}

export function addLog(db: AppDatabase, content: unknown, category: unknown = 'other') {
  const cleanContent = String(content ?? '').trim()
  const cleanCategory = String(category ?? 'other').trim() || 'other'
  if (!cleanContent) throw new Error('日志内容不能为空')
  const datetime = nowLocal()
  const result = db.prepare('INSERT INTO operation_logs (datetime, content, category) VALUES (?, ?, ?)')
    .run(datetime, cleanContent, cleanCategory)
  return { id: result.lastInsertRowid, datetime, content: cleanContent, category: cleanCategory }
}

export function clearLogs(db: AppDatabase) {
  const countRow = db.prepare('SELECT COUNT(*) AS v FROM operation_logs').get() as { v: number }
  const count = countRow.v
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM operation_logs').run()
    writeLog(db, `清空操作日志（共 ${count} 条）`, 'system')
  })
  tx()
  return { cleared: count }
}

export function getAccountEntriesByDate(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  return (db.prepare(`
    SELECT id, date, direction, entry_type, subject, payment_method, deposit_id, amount, remark, created_at, updated_at
    FROM account_entries
    WHERE date = ?
    ORDER BY id ASC
  `).all(cleanDate) as Record<string, unknown>[]).map(rowToAccountEntry)
}

export function getLinkedDebtOrderRefs(db: AppDatabase): LinkedDebtOrderRef[] {
  const rows = db.prepare(`
    SELECT id, date, subject, remark
    FROM account_entries
    WHERE entry_type = '欠款入账'
       OR remark LIKE '%关联销售单%'
    ORDER BY date DESC, id DESC
  `).all() as Record<string, unknown>[]
  const refs: LinkedDebtOrderRef[] = []
  const seen = new Set<string>()

  for (const row of rows) {
    const entryId = Number(row.id ?? 0)
    const date = String(row.date ?? '')
    const haystack = `${String(row.subject ?? '')}\n${String(row.remark ?? '')}`
    for (const orderNo of extractLinkedDebtOrderNos(haystack)) {
      const key = `${entryId}:${orderNo}`
      if (seen.has(key)) continue
      seen.add(key)
      refs.push({ orderNo, date, entryId })
    }
  }

  return refs
}

function extractLinkedDebtOrderNos(value: string) {
  const matches = value.match(/\b(?:XSCKD|XSTHD|CKD|THD)-\d{8}-\d+\b/g)
  return matches ? Array.from(new Set(matches)) : []
}

export function saveAccountEntriesForDate(db: AppDatabase, date: unknown, entries: unknown) {
  const cleanDate = normalizeIsoDate(date)
  const rows = Array.isArray(entries) ? entries : []
  const normalized = rows
    .map(row => normalizeAccountEntryInput(row as AccountEntryInput, cleanDate))
    .filter(row => row.subject || row.paymentMethod || row.amount !== 0 || row.remark)

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM account_entries WHERE date = ?').run(cleanDate)
    const now = nowLocal()
    const insert = db.prepare(`
      INSERT INTO account_entries
        (date, direction, entry_type, subject, payment_method, deposit_id, amount, remark, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const row of normalized) {
      insert.run(cleanDate, row.direction, row.entryType, row.subject, row.paymentMethod, row.depositId, row.amount, row.remark, now, now)
    }
    writeLog(db, `保存每日流水：<strong>${escapeHtml(cleanDate)}</strong>，共 ${normalized.length} 条`, 'system')
  })
  tx()
  return getAccountEntriesByDate(db, cleanDate)
}

export function getAccountEntrySummary(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS income,
      COALESCE(SUM(CASE WHEN amount < 0 THEN ABS(amount) ELSE 0 END), 0) AS expense,
      COUNT(*) AS count
    FROM account_entries
    WHERE date = ?
  `).get(cleanDate) as { income: number | null; expense: number | null; count: number | null }
  const income = row.income ?? 0
  const expense = row.expense ?? 0
  return { income, expense, balance: income - expense, count: row.count ?? 0 }
}

export function getPurchases(db: AppDatabase, filters: PurchaseFilters = {}) {
  const pageSize = filters.pageSize ?? 50
  const page = filters.page ?? 1
  const offset = (page - 1) * pageSize
  const limit = pageSize

  let sql = `
    SELECT pr.*, s.type AS supplier_type, g.spec_unit AS spec_unit
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    LEFT JOIN goods g ON g.id = pr.goods_id
    WHERE 1=1`
  let countSql = `
    SELECT COUNT(*) AS total
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    WHERE 1=1`
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)
  const stockStatus = readOptionalStatus(filters.stockStatus)
  const payStatus = readOptionalStatus(filters.payStatus)

  if (filters.dateFrom) {
    sql += ' AND pr.date >= ?'
    countSql += ' AND pr.date >= ?'
    params.push(filters.dateFrom)
  }
  if (filters.dateTo) {
    sql += ' AND pr.date <= ?'
    countSql += ' AND pr.date <= ?'
    params.push(filters.dateTo)
  }
  if (supplierId) {
    sql += ' AND pr.supplier_id = ?'
    countSql += ' AND pr.supplier_id = ?'
    params.push(supplierId)
  }
  if (stockStatus !== undefined) {
    sql += ' AND pr.stock_status = ?'
    countSql += ' AND pr.stock_status = ?'
    params.push(stockStatus)
  }
  if (payStatus !== undefined) {
    sql += ' AND pr.pay_status = ?'
    countSql += ' AND pr.pay_status = ?'
    params.push(payStatus)
  }
  if (filters.qtyDirection === 'in') {
    sql += ' AND pr.qty > 0'
    countSql += ' AND pr.qty > 0'
  }
  if (filters.qtyDirection === 'out') {
    sql += ' AND pr.qty < 0'
    countSql += ' AND pr.qty < 0'
  }
  if (filters.search) {
    const clause = ' AND (pr.code LIKE ? OR pr.spec LIKE ? OR pr.supplier_name LIKE ? OR pr.address LIKE ? OR pr.remark LIKE ?)'
    sql += clause
    countSql += clause
    params.push(...Array(5).fill(`%${filters.search}%`))
  }

  const total = (db.prepare(countSql).get(...params) as { total: number }).total
  const rows = (db.prepare(`${sql} ORDER BY pr.date DESC, pr.id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as Record<string, unknown>[])
    .map(rowToPurchase)
  return { rows, total, page, pageSize }
}

export function getPurchaseAddresses(db: AppDatabase, query?: unknown) {
  const q = String(query ?? '').trim()
  if (q) {
    return (db.prepare(`
      SELECT address, MAX(date) AS last_used, COUNT(*) AS uses
      FROM purchase_records
      WHERE address <> '' AND address LIKE ?
      GROUP BY address
      ORDER BY last_used DESC, uses DESC
      LIMIT 50
    `).all(`%${q}%`) as { address: string }[]).map(row => row.address)
  }
  return (db.prepare(`
    SELECT address, MAX(date) AS last_used, COUNT(*) AS uses
    FROM purchase_records
    WHERE address <> ''
    GROUP BY address
    ORDER BY last_used DESC, uses DESC
    LIMIT 50
  `).all() as { address: string }[]).map(row => row.address)
}

export function getDashboardStats(db: AppDatabase) {
  const now = new Date()
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN date >= ? THEN subtotal ELSE 0 END), 0) AS monthlyAmount,
      SUM(CASE WHEN stock_status = 0 THEN 1 ELSE 0 END) AS unstockedCount,
      SUM(CASE WHEN stock_status = 1 THEN 1 ELSE 0 END) AS uninvoicedCount,
      COALESCE(SUM(CASE WHEN pay_status = 0 THEN subtotal ELSE 0 END), 0) AS unpaidAmount,
      COUNT(DISTINCT CASE WHEN pay_status = 0 THEN supplier_id END) AS unpaidSupplierCount,
      COUNT(*) AS totalRecords,
      SUM(CASE WHEN date >= ? THEN 1 ELSE 0 END) AS monthlyRecords
    FROM purchase_records
  `).get(monthStart, monthStart) as {
    monthlyAmount: number | null
    unstockedCount: number | null
    uninvoicedCount: number | null
    unpaidAmount: number | null
    unpaidSupplierCount: number | null
    totalRecords: number | null
    monthlyRecords: number | null
  }
  return {
    monthlyAmount: row.monthlyAmount ?? 0,
    unstockedCount: row.unstockedCount ?? 0,
    uninvoicedCount: row.uninvoicedCount ?? 0,
    unpaidAmount: row.unpaidAmount ?? 0,
    unpaidSupplierCount: row.unpaidSupplierCount ?? 0,
    totalRecords: row.totalRecords ?? 0,
    monthlyRecords: row.monthlyRecords ?? 0,
  }
}

export function createPurchase(db: AppDatabase, data: PurchaseInput) {
  const createTx = db.transaction((input: PurchaseInput) => {
    const clean = normalizePurchaseInput(input, true)
    const subtotal = clean.qty * clean.price
    const result = db.prepare(`
      INSERT INTO purchase_records
        (date, goods_id, code, spec, unit, qty, supplier_id, supplier_name, price, subtotal,
         stock_status, pay_status, pay_amount, pay_date, pay_method, address, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      clean.date, clean.goodsId, clean.code, clean.spec, clean.unit,
      clean.qty, clean.supplierId, clean.supplierName, clean.price, subtotal,
      clean.stockStatus, clean.payStatus, clean.payAmount, clean.payDate, clean.payMethod,
      clean.address, clean.remark,
    )
    const row = getPurchaseRow(db, Number(result.lastInsertRowid))
    writeLog(
      db,
      `新增进货记录：编号 <strong>${escapeHtml(clean.code)}</strong>，规格 ${escapeHtml(clean.spec)}，数量 ${clean.qty}，供应商 ${escapeHtml(clean.supplierName)}`,
      'purchase',
    )
    return rowToPurchase(row)
  })
  return createTx(data)
}

export function updatePurchase(db: AppDatabase, id: number, data: PurchaseInput) {
  const updateTx = db.transaction((purchaseId: number, input: PurchaseInput) => {
    const before = getPurchaseRow(db, purchaseId)
    const fields: string[] = []
    const params: unknown[] = []
    const map: Array<[keyof PurchaseInput, string, (value: unknown) => unknown]> = [
      ['date', 'date', value => String(value ?? '').trim()],
      ['goodsId', 'goods_id', value => readPositiveNumber(value) ?? 0],
      ['code', 'code', value => String(value ?? '').trim()],
      ['spec', 'spec', value => String(value ?? '').trim()],
      ['unit', 'unit', value => String(value ?? '').trim()],
      ['qty', 'qty', readNumber],
      ['supplierId', 'supplier_id', value => readPositiveNumber(value) ?? 0],
      ['supplierName', 'supplier_name', value => String(value ?? '').trim()],
      ['price', 'price', readNumber],
      ['subtotal', 'subtotal', readNumber],
      ['stockStatus', 'stock_status', value => readOptionalStatus(value) ?? 0],
      ['payStatus', 'pay_status', value => readOptionalStatus(value) ?? 0],
      ['payAmount', 'pay_amount', readNullableNumber],
      ['payDate', 'pay_date', readNullableString],
      ['payMethod', 'pay_method', readNullableString],
      ['address', 'address', value => String(value ?? '').trim()],
      ['remark', 'remark', value => String(value ?? '').trim()],
    ]

    for (const [key, column, normalize] of map) {
      if (input[key] !== undefined) {
        fields.push(`${column} = ?`)
        params.push(normalize(input[key]))
      }
    }
    if ((input.qty !== undefined || input.price !== undefined) && input.subtotal === undefined) {
      const qty = input.qty !== undefined ? readNumber(input.qty) : Number(before.qty ?? 0)
      const price = input.price !== undefined ? readNumber(input.price) : Number(before.price ?? 0)
      fields.push('subtotal = ?')
      params.push(qty * price)
    }
    if (fields.length === 0) return rowToPurchase(before)

    params.push(purchaseId)
    db.prepare(`UPDATE purchase_records SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    const after = getPurchaseRow(db, purchaseId)
    writePurchaseUpdateLog(db, before, after)
    return rowToPurchase(after)
  })
  return updateTx(id, data)
}

export function deletePurchase(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((purchaseId: number) => {
    const row = db.prepare('SELECT date, supplier_name, code, spec FROM purchase_records WHERE id = ?')
      .get(purchaseId) as { date: string; supplier_name: string; code: string; spec?: string } | undefined
    if (!row) throw new Error(`进货记录不存在（ID:${purchaseId}）`)
    db.prepare('DELETE FROM purchase_records WHERE id = ?').run(purchaseId)
    writeLog(
      db,
      `删除进货记录：${escapeHtml(row.date)} <strong>${escapeHtml(row.code)}</strong>，${escapeHtml(row.spec ?? '')}，${escapeHtml(row.supplier_name ?? '')}`,
      'purchase',
    )
  })
  deleteTx(id)
}

export function getDebtCustomers(db: AppDatabase, options: { includeInactive?: boolean } = {}) {
  const includeInactive = options.includeInactive ? 1 : 0
  const rows = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM debt_ledgers l WHERE l.customer_id = c.id AND l.status = 'ACTIVE') AS active_ledgers,
      ROUND(COALESCE((
        SELECT SUM(CASE WHEN t.type = 'DEBT' THEN t.amount ELSE -t.amount END)
        FROM debt_ledgers l
        LEFT JOIN debt_transactions t ON t.ledger_id = l.id AND COALESCE(t.deleted_at, '') = ''
        WHERE l.customer_id = c.id
      ), 0), 2) AS total_debt,
      (
        SELECT MIN(t.date)
        FROM debt_ledgers l
        JOIN debt_transactions t ON t.ledger_id = l.id
        WHERE l.customer_id = c.id AND t.type = 'DEBT' AND COALESCE(t.deleted_at, '') = ''
      ) AS debt_since
    FROM debt_customers c
    WHERE (? = 1 OR c.status = 'ACTIVE')
    ORDER BY c.id DESC
  `).all(includeInactive) as Record<string, unknown>[]
  return rows.map(rowToDebtCustomer)
}

export function getDebtLedgers(db: AppDatabase) {
  return (db.prepare(`SELECT * FROM (${DEBT_LEDGER_TOTALS_SQL}) ORDER BY last_tx DESC, id DESC`).all() as Record<string, unknown>[])
    .map(rowToDebtLedger)
}

export function getDebtLedgersByCustomer(db: AppDatabase, customerId: number) {
  return (db.prepare(`SELECT * FROM (${DEBT_LEDGER_TOTALS_SQL}) WHERE customer_id = ? ORDER BY last_tx DESC, id DESC`)
    .all(customerId) as Record<string, unknown>[])
    .map(rowToDebtLedger)
}

export function getDebtLedgerTransactions(db: AppDatabase, ledgerId: number) {
  return (db.prepare(`
    SELECT * FROM debt_transactions
    WHERE ledger_id = ? AND COALESCE(deleted_at, '') = ''
    ORDER BY date DESC, id DESC
  `).all(ledgerId) as Record<string, unknown>[]).map(rowToDebtTx)
}

export function getDebtSalesOrders(db: AppDatabase, query: unknown = '') {
  const rawQuery = String(query ?? '').trim()
  const like = `%${rawQuery}%`
  const params = rawQuery ? [like, like, like, like] : []
  const whereSearch = rawQuery
    ? 'AND (t.order_no LIKE ? OR c.name LIKE ? OR l.address LIKE ? OR t.remark LIKE ?)'
    : ''
  return (db.prepare(`
    SELECT
      t.id AS tx_id,
      t.ledger_id,
      l.customer_id,
      c.name AS customer,
      l.address,
      t.order_no,
      t.date AS order_date,
      t.amount,
      t.remark
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE t.type = 'DEBT'
      AND COALESCE(t.deleted_at, '') = ''
      AND t.order_no IS NOT NULL
      AND t.order_no NOT LIKE '[%'
      AND (
        t.order_no LIKE 'XSCKD-%'
        OR t.order_no LIKE 'XSTHD-%'
        OR t.order_no LIKE 'CKD-%'
        OR t.order_no LIKE 'THD-%'
      )
      ${whereSearch}
    ORDER BY t.date DESC, t.id DESC
    LIMIT 300
  `).all(...params) as Record<string, unknown>[]).map(row => ({
    id: Number(row.tx_id),
    txId: Number(row.tx_id),
    ledgerId: Number(row.ledger_id ?? 0),
    customerId: Number(row.customer_id ?? 0),
    customer: String(row.customer ?? ''),
    address: String(row.address ?? ''),
    orderNo: String(row.order_no ?? ''),
    orderDate: String(row.order_date ?? ''),
    amount: Number(row.amount ?? 0),
    remark: String(row.remark ?? ''),
  }))
}

export function debtOrderNoExists(db: AppDatabase, orderNo: unknown, excludeTxId?: number | string) {
  const value = String(orderNo ?? '').trim()
  if (!isSalesOrderNo(value)) return false
  const excludeId = excludeTxId == null || excludeTxId === '' ? null : Number(excludeTxId)
  const row = excludeId
    ? db.prepare("SELECT id FROM debt_transactions WHERE order_no = ? AND id <> ? AND COALESCE(deleted_at, '') = '' LIMIT 1").get(value, excludeId)
    : db.prepare("SELECT id FROM debt_transactions WHERE order_no = ? AND COALESCE(deleted_at, '') = '' LIMIT 1").get(value)
  return !!row
}

export function createDebtCustomer(db: AppDatabase, data: DebtCustomerInput) {
  const clean = normalizeDebtCustomerInput(data)
  const result = db.prepare(`
    INSERT INTO debt_customers (type, name, phone, remark, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(clean.type, clean.name, clean.phone, clean.remark, nowLocal().slice(0, 10))
  writeLog(db, `新增欠款客户：<strong>${escapeHtml(clean.name)}</strong>`, 'other')
  return getDebtCustomer(db, Number(result.lastInsertRowid))
}

export function updateDebtCustomer(db: AppDatabase, id: number, data: DebtCustomerInput) {
  const before = db.prepare('SELECT * FROM debt_customers WHERE id = ?').get(id)
  if (!before) throw new Error('客户不存在')
  const clean = normalizeDebtCustomerInput(data)
  db.prepare(`
    UPDATE debt_customers
    SET type = ?, name = ?, phone = ?, remark = ?
    WHERE id = ?
  `).run(clean.type, clean.name, clean.phone, clean.remark, id)
  writeLog(db, `更新欠款客户：<strong>${escapeHtml(clean.name)}</strong>`, 'other')
  return getDebtCustomer(db, id)
}

export function setDebtCustomerActive(db: AppDatabase, id: number, active: boolean) {
  const before = db.prepare('SELECT * FROM debt_customers WHERE id = ?').get(id) as { name: string } | undefined
  if (!before) throw new Error('客户不存在')
  const status = active ? 'ACTIVE' : 'INACTIVE'
  db.prepare('UPDATE debt_customers SET status = ? WHERE id = ?').run(status, id)
  writeLog(db, `${active ? '恢复活跃客户' : '设为不活跃客户'}：<strong>${escapeHtml(before.name)}</strong>`, 'other')
  return getDebtCustomer(db, id)
}

export function createDebtLedger(db: AppDatabase, data: DebtLedgerInput) {
  const clean = normalizeDebtLedgerInput(data)
  const customer = db.prepare('SELECT id FROM debt_customers WHERE id = ?').get(clean.customerId)
  if (!customer) throw new Error('客户不存在')
  const result = db.prepare(`
    INSERT INTO debt_ledgers (customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)
  `).run(clean.customerId, clean.address, clean.recipient, clean.recipientPhone, nowLocal().slice(0, 10), clean.remark)
  writeLog(db, `新增欠款账本：<strong>${escapeHtml(clean.address)}</strong>`, 'other')
  return getDebtLedger(db, Number(result.lastInsertRowid))
}

export function updateDebtLedger(db: AppDatabase, id: number, data: DebtLedgerInput) {
  const before = db.prepare('SELECT * FROM debt_ledgers WHERE id = ?').get(id)
  if (!before) throw new Error('账本不存在')
  const clean = normalizeDebtLedgerInput(data)
  const customer = db.prepare('SELECT id FROM debt_customers WHERE id = ?').get(clean.customerId)
  if (!customer) throw new Error('客户不存在')
  db.prepare(`
    UPDATE debt_ledgers
    SET customer_id = ?, address = ?, recipient = ?, recipient_phone = ?, remark = ?
    WHERE id = ?
  `).run(clean.customerId, clean.address, clean.recipient, clean.recipientPhone, clean.remark, id)
  writeLog(db, `更新欠款账本：<strong>${escapeHtml(clean.address)}</strong>`, 'other')
  return getDebtLedger(db, id)
}

export function createDebtTransaction(db: AppDatabase, data: DebtTransactionInput) {
  const createTx = db.transaction((input: DebtTransactionInput) => {
    const clean = normalizeDebtTransactionInput(input)
    const ledger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?').get(clean.ledgerId) as { status: string } | undefined
    if (!ledger) throw new Error('账本不存在')
    if (ledger.status === 'ARCHIVED') throw new Error('已归档账本不可记账')
    if (clean.type === 'DEBT') assertUniqueDebtOrderNo(db, clean.orderNo)
    const result = db.prepare(`
      INSERT INTO debt_transactions
        (ledger_id, type, amount, date, order_no, method, deposit_order_no, remark, balance, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(clean.ledgerId, clean.type, clean.amount, clean.date, clean.orderNo, clean.method, clean.depositOrderNo, clean.remark, nowLocal())
    recomputeDebtLedger(db, clean.ledgerId)
    writeLog(db, `新增欠款流水：账本 ID ${clean.ledgerId}`, 'other')
    const row = db.prepare('SELECT * FROM debt_transactions WHERE id = ?').get(result.lastInsertRowid) as Record<string, unknown>
    return rowToDebtTx(row)
  })
  return createTx(data)
}

export function updateDebtTransaction(db: AppDatabase, txId: number | string, data: DebtTransactionInput) {
  const updateTx = db.transaction((rawTxId: number | string, input: DebtTransactionInput) => {
    const id = Number(rawTxId)
    const before = db.prepare("SELECT * FROM debt_transactions WHERE id = ? AND COALESCE(deleted_at, '') = ''").get(id) as Record<string, unknown> | undefined
    if (!before) throw new Error('流水不存在')
    const clean = normalizeDebtTransactionInput(input)
    const ledger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?').get(clean.ledgerId) as { status: string } | undefined
    if (!ledger) throw new Error('账本不存在')
    if (ledger.status === 'ARCHIVED') throw new Error('已归档账本不可编辑')
    if (clean.type === 'DEBT') assertUniqueDebtOrderNo(db, clean.orderNo, id)
    db.prepare(`
      UPDATE debt_transactions
      SET ledger_id = ?, type = ?, amount = ?, date = ?, order_no = ?, method = ?, deposit_order_no = ?, remark = ?
      WHERE id = ?
    `).run(clean.ledgerId, clean.type, clean.amount, clean.date, clean.orderNo, clean.method, clean.depositOrderNo, clean.remark, id)
    const beforeLedgerId = Number(before.ledger_id)
    recomputeDebtLedger(db, beforeLedgerId)
    if (beforeLedgerId !== clean.ledgerId) recomputeDebtLedger(db, clean.ledgerId)
    writeLog(db, `更新欠款流水：ID ${id}`, 'other')
    const row = db.prepare("SELECT * FROM debt_transactions WHERE id = ? AND COALESCE(deleted_at, '') = ''").get(id) as Record<string, unknown>
    return rowToDebtTx(row)
  })
  return updateTx(txId, data)
}

export function deleteDebtTransaction(db: AppDatabase, ledgerId: number, txId: number | string) {
  const deleteTx = db.transaction((rawLedgerId: number, rawTxId: number | string) => {
    const id = Number(rawTxId)
    const before = db.prepare("SELECT * FROM debt_transactions WHERE id = ? AND ledger_id = ? AND COALESCE(deleted_at, '') = ''").get(id, rawLedgerId)
    if (!before) throw new Error('流水不存在')
    const ledger = db.prepare('SELECT status FROM debt_ledgers WHERE id = ?').get(rawLedgerId) as { status?: string } | undefined
    if (ledger?.status === 'ARCHIVED') throw new Error('已归档账本不可删除流水')
    db.prepare("UPDATE debt_transactions SET deleted_at = ? WHERE id = ? AND COALESCE(deleted_at, '') = ''").run(nowLocal(), id)
    recomputeDebtLedger(db, rawLedgerId)
    writeLog(db, `删除欠款流水：ID ${id}`, 'other')
  })
  deleteTx(ledgerId, txId)
}

export function getTodoTasks(db: AppDatabase, filters: TodoFilters = {}) {
  const params: unknown[] = []
  let where = "WHERE COALESCE(deleted_at, '') = ''"

  const search = String(filters.search ?? '').trim()
  if (search) {
    where += ' AND (title LIKE ? OR description LIKE ? OR assignee LIKE ?)'
    const like = `%${search}%`
    params.push(like, like, like)
  }

  const status = normalizeOptionalTodoStatus(filters.status)
  if (status) {
    where += ' AND status = ?'
    params.push(status)
  }

  const priority = normalizeOptionalTodoPriority(filters.priority)
  if (priority) {
    where += ' AND priority = ?'
    params.push(priority)
  }

  const assignee = String(filters.assignee ?? '').trim()
  if (assignee) {
    where += ' AND assignee = ?'
    params.push(assignee)
  }

  const dueFrom = normalizeOptionalIsoDate(filters.dueFrom)
  if (dueFrom) {
    where += ' AND COALESCE(due_date, "") >= ?'
    params.push(dueFrom)
  }

  const dueTo = normalizeOptionalIsoDate(filters.dueTo)
  if (dueTo) {
    where += ' AND COALESCE(due_date, "") <= ?'
    params.push(dueTo)
  }

  return (db.prepare(`
    SELECT * FROM todo_tasks
    ${where}
    ORDER BY
      CASE status
        WHEN 'TODO' THEN 0
        WHEN 'IN_PROGRESS' THEN 1
        WHEN 'DONE' THEN 2
        ELSE 3
      END ASC,
      sort_order ASC,
      id ASC
  `).all(...params) as Record<string, unknown>[]).map(rowToTodoTask)
}

export function createTodoTask(db: AppDatabase, data: TodoTaskInput) {
  const clean = normalizeTodoTaskInput(data, true)
  const now = nowLocal()
  const sortOrder = clean.sortOrder ?? nextTodoSortOrder(db, clean.status)
  const completedAt = clean.status === 'DONE' ? now : null
  const result = db.prepare(`
    INSERT INTO todo_tasks
      (title, description, status, priority, assignee, due_date, sort_order, created_at, updated_at, completed_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')
  `).run(clean.title, clean.description, clean.status, clean.priority, clean.assignee, clean.dueDate, sortOrder, now, now, completedAt)
  writeLog(db, `新增待办任务：<strong>${escapeHtml(clean.title)}</strong>`, 'system')
  return getTodoTask(db, Number(result.lastInsertRowid))
}

export function updateTodoTask(db: AppDatabase, id: number, data: TodoTaskInput) {
  const before = getTodoTask(db, id)
  const clean = normalizeTodoTaskInput({ ...before, ...data }, true)
  const now = nowLocal()
  const completedAt = clean.status === 'DONE'
    ? (before.completedAt || now)
    : null
  db.prepare(`
    UPDATE todo_tasks
    SET title = ?, description = ?, status = ?, priority = ?, assignee = ?, due_date = ?,
        sort_order = ?, updated_at = ?, completed_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(
    clean.title,
    clean.description,
    clean.status,
    clean.priority,
    clean.assignee,
    clean.dueDate,
    clean.sortOrder ?? before.sortOrder,
    now,
    completedAt,
    id,
  )
  return getTodoTask(db, id)
}

export function deleteTodoTask(db: AppDatabase, id: number) {
  const before = getTodoTask(db, id)
  db.prepare("UPDATE todo_tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND COALESCE(deleted_at, '') = ''")
    .run(nowLocal(), nowLocal(), id)
  writeLog(db, `删除待办任务：<strong>${escapeHtml(before.title)}</strong>`, 'system')
  return null
}

export function reorderTodoTasks(db: AppDatabase, items: unknown) {
  const rows = Array.isArray(items) ? items : []
  const cleanRows = rows.map(item => {
    const row = item && typeof item === 'object' ? item as TodoReorderInput : {}
    const id = readPositiveNumber(row.id) ?? 0
    if (!id) throw new Error('无效的待办任务 ID')
    return {
      id,
      status: normalizeTodoStatus(row.status),
      sortOrder: Math.max(0, Math.trunc(readNumber(row.sortOrder))),
    }
  })
  const tx = db.transaction(() => {
    const update = db.prepare(`
      UPDATE todo_tasks
      SET status = ?, sort_order = ?, updated_at = ?,
          completed_at = CASE
            WHEN ? = 'DONE' AND completed_at IS NULL THEN ?
            WHEN ? <> 'DONE' THEN NULL
            ELSE completed_at
          END
      WHERE id = ? AND COALESCE(deleted_at, '') = ''
    `)
    const now = nowLocal()
    for (const row of cleanRows) {
      update.run(row.status, row.sortOrder, now, row.status, now, row.status, row.id)
    }
  })
  tx()
  return getTodoTasks(db)
}

export function archiveDebtLedger(db: AppDatabase, ledgerId: number) {
  const ledger = getDebtLedger(db, ledgerId)
  if (Math.abs(ledger.total) >= 0.005) throw new Error('仅欠款为 0 的账本可归档')
  db.prepare("UPDATE debt_ledgers SET status = 'ARCHIVED' WHERE id = ?").run(ledgerId)
  writeLog(db, `归档欠款账本：<strong>${escapeHtml(ledger.address)}</strong>`, 'other')
  return getDebtLedger(db, ledgerId)
}

export function getAttendanceEmployees(db: AppDatabase) {
  return (db.prepare(`
    SELECT *
    FROM attendance_employees
    WHERE COALESCE(deleted_at, '') = ''
    ORDER BY id ASC
  `).all() as Record<string, unknown>[]).map(rowToAttendanceEmployee)
}

export function createAttendanceEmployee(db: AppDatabase, data: AttendanceEmployeeInput) {
  const clean = normalizeAttendanceEmployeeInput(data)
  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO attendance_employees (employee_no, name, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, '')
  `).run(clean.employeeNo, clean.name, now, now)
  writeLog(db, `新增考勤员工：<strong>${escapeHtml(clean.name)}</strong>`, 'system')
  return getAttendanceEmployee(db, Number(result.lastInsertRowid))
}

export function updateAttendanceEmployee(db: AppDatabase, id: number, data: AttendanceEmployeeInput) {
  const before = getAttendanceEmployee(db, id)
  const clean = normalizeAttendanceEmployeeInput({
    employeeNo: data.employeeNo ?? before.employeeNo,
    name: data.name ?? before.name,
  })
  db.prepare(`
    UPDATE attendance_employees
    SET employee_no = ?, name = ?, updated_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(clean.employeeNo, clean.name, nowLocal(), id)
  writeLog(db, `更新考勤员工：<strong>${escapeHtml(clean.name)}</strong>`, 'system')
  return getAttendanceEmployee(db, id)
}

export function deleteAttendanceEmployee(db: AppDatabase, id: number) {
  const before = getAttendanceEmployee(db, id)
  const now = nowLocal()
  db.prepare(`
    UPDATE attendance_employees
    SET deleted_at = ?, updated_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(now, now, id)
  writeLog(db, `删除考勤员工：<strong>${escapeHtml(before.name)}</strong>`, 'system')
  return null
}

export function getAttendanceRecords(db: AppDatabase, month: unknown) {
  const cleanMonth = normalizeAttendanceMonth(month)
  return (db.prepare(`
    SELECT r.*
    FROM attendance_records r
    JOIN attendance_employees e ON e.id = r.employee_id
    WHERE r.date >= ? AND r.date <= ? AND COALESCE(e.deleted_at, '') = ''
    ORDER BY r.date ASC, r.employee_id ASC
  `).all(`${cleanMonth}-01`, `${cleanMonth}-31`) as Record<string, unknown>[]).map(rowToAttendanceRecord)
}

export function saveAttendanceRecord(db: AppDatabase, data: AttendanceRecordInput) {
  const clean = normalizeAttendanceRecordInput(data)
  const employee = db.prepare(`
    SELECT id FROM attendance_employees
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(clean.employeeId)
  if (!employee) throw new Error('员工不存在')

  db.prepare(`
    INSERT INTO attendance_records (employee_id, date, status, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(employee_id, date) DO UPDATE SET
      status = excluded.status,
      updated_at = excluded.updated_at
  `).run(clean.employeeId, clean.date, clean.status, nowLocal())
  return getAttendanceRecord(db, clean.employeeId, clean.date)
}

export function addPaymentMethod(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('付款方式不能为空')
  db.prepare('INSERT OR IGNORE INTO payment_methods (name) VALUES (?)').run(clean)
  writeLog(db, `新增付款方式：<strong>${escapeHtml(clean)}</strong>`, 'system')
  return clean
}

export function deletePaymentMethod(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error('付款方式不能为空')
  db.prepare('DELETE FROM payment_methods WHERE name = ?').run(clean)
  writeLog(db, `删除付款方式：<strong>${escapeHtml(clean)}</strong>`, 'system')
}

export function getDatabaseRebuildStatus(db: AppDatabase) {
  return { passwordSet: !!getSetting(db, 'database_rebuild_password') }
}

export function setDatabaseRebuildPassword(db: AppDatabase, password: unknown) {
  const clean = String(password ?? '')
  if (getSetting(db, 'database_rebuild_password')) throw new Error('数据库重建密码已设置')
  if (clean.length < 6) throw new Error('密码至少需要 6 位')
  setSetting(db, 'database_rebuild_password', hashPassword(clean))
  writeLog(db, '首次设置数据库重建密码', 'system')
}

export function rebuildDatabase(db: AppDatabase, password: unknown) {
  const rebuildTx = db.transaction((rawPassword: unknown) => {
    const stored = getSetting(db, 'database_rebuild_password')
    if (!stored) throw new Error('请先设置数据库重建密码')
    if (!verifyPassword(String(rawPassword ?? ''), stored)) throw new Error('密码错误，不能重建数据库')

    db.exec(`
      DELETE FROM debt_transactions;
      DELETE FROM debt_ledgers;
      DELETE FROM debt_customers;
      DELETE FROM attendance_records;
      DELETE FROM attendance_employees;
      DELETE FROM todo_tasks;
      DELETE FROM purchase_records;
      DELETE FROM goods;
      DELETE FROM suppliers;
      DELETE FROM goods_specs;
      DELETE FROM goods_units;
      DELETE FROM supplier_types;
      DELETE FROM payment_methods;
      DELETE FROM operation_logs;
      DELETE FROM sqlite_sequence
        WHERE name IN (
          'debt_transactions', 'debt_ledgers', 'debt_customers', 'todo_tasks',
          'attendance_records', 'attendance_employees',
          'purchase_records', 'goods', 'suppliers', 'operation_logs'
        );
    `)
    seedDefaultLookupData(db)
    writeLog(db, '数据库已重建', 'system')
  })
  rebuildTx(password)
  return true
}

export async function backupDatabase(db: AppDatabase, dbPath: string, mode: 'manual' | 'auto' = 'manual'): Promise<DatabaseBackupResult> {
  if (!dbPath) throw new Error('数据库路径不存在，无法备份')

  const backupDir = path.join(path.dirname(dbPath), 'backups')
  fs.mkdirSync(backupDir, { recursive: true })

  const createdAt = nowLocal()
  const timestamp = createdAt.replace(/[-:]/g, '').replace(' ', '-')
  const fileName = `procurement-backup-${mode}-${timestamp}.db`
  const targetPath = path.join(backupDir, fileName)

  writeLog(db, mode === 'manual' ? '手动备份数据库' : '关闭软件时自动备份数据库', 'system')
  await db.backup(targetPath)

  const stat = fs.statSync(targetPath)
  return {
    fileName,
    path: targetPath,
    size: stat.size,
    createdAt,
  }
}

function seedDefaultLookupData(db: AppDatabase) {
  const insertPayment = db.prepare('INSERT OR IGNORE INTO payment_methods (name) VALUES (?)')
  for (const method of DEFAULT_PAYMENT_METHODS) insertPayment.run(method)

}

function normalizeSupplierInput(data: SupplierInput, requireName: boolean) {
  const name = String(data.name ?? '').trim()
  const type = String(data.type ?? '').trim()
  if (requireName && !name) throw new Error('供应商名称不能为空')
  if (!type) throw new Error('供应商类型不能为空')
  return {
    name,
    type,
    address: String(data.address ?? '').trim(),
    phone: String(data.phone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
  }
}

function getSupplierRow(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT s.*, COUNT(g.id) AS goods_count
    FROM suppliers s
    LEFT JOIN goods g ON g.supplier_id = s.id
    WHERE s.id = ?
    GROUP BY s.id
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error(`供应商不存在（ID:${id}）`)
  return row
}

function rowToSupplier(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    name: String(row.name ?? ''),
    type: String(row.type ?? ''),
    address: String(row.address ?? ''),
    phone: String(row.phone ?? ''),
    remark: String(row.remark ?? ''),
    goodsCount: Number(row.goods_count ?? 0),
  }
}

function normalizeGoodsInput(data: GoodsInput, requireCode: boolean) {
  const code = String(data.code ?? '').trim()
  if (requireCode && !code) throw new Error('商品编号不能为空')
  return {
    code,
    spec: String(data.spec ?? '').trim(),
    specUnit: String(data.specUnit ?? '').trim(),
    unit: String(data.unit ?? '').trim(),
    supplierId: readPositiveNumber(data.supplierId) ?? 0,
    price: readNumber(data.price),
    remark: String(data.remark ?? '').trim(),
  }
}

function getGoodsRow(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT g.*, s.name AS supplier_name
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE g.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error(`商品不存在（ID:${id}）`)
  return row
}

function rowToGoods(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    unit: String(row.unit ?? ''),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    price: Number(row.price ?? 0),
    remark: String(row.remark ?? ''),
  }
}

function getPurchaseRow(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT pr.*, s.type AS supplier_type, g.spec_unit AS spec_unit
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    LEFT JOIN goods g ON g.id = pr.goods_id
    WHERE pr.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error(`进货记录不存在（ID:${id}）`)
  return row
}

function rowToPurchase(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    date: String(row.date ?? ''),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    unit: String(row.unit ?? ''),
    qty: Number(row.qty ?? 0),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    supplierType: row.supplier_type == null ? null : String(row.supplier_type),
    price: Number(row.price ?? 0),
    subtotal: Number(row.subtotal ?? 0),
    stockStatus: Number(row.stock_status ?? 0),
    payStatus: Number(row.pay_status ?? 0),
    payAmount: row.pay_amount == null ? null : Number(row.pay_amount),
    payDate: row.pay_date == null ? null : String(row.pay_date),
    payMethod: row.pay_method == null ? null : String(row.pay_method),
    address: String(row.address ?? ''),
    remark: String(row.remark ?? ''),
  }
}

function rowToAccountEntry(row: Record<string, unknown>) {
  const depositId = Number(row.deposit_id ?? 0)
  return {
    id: Number(row.id),
    date: String(row.date ?? ''),
    direction: String(row.direction ?? 'EXPENSE') === 'INCOME' ? 'INCOME' : 'EXPENSE',
    entryType: normalizeAccountEntryType(row.entry_type),
    subject: String(row.subject ?? ''),
    paymentMethod: String(row.payment_method ?? ''),
    depositId: Number.isFinite(depositId) && depositId > 0 ? depositId : null,
    amount: Number(row.amount ?? 0),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function rowToDepositRecord(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    date: String(row.date ?? ''),
    orderNo: String(row.order_no ?? ''),
    depositAmount: Number(row.deposit_amount ?? 0),
    paymentMethod: String(row.payment_method ?? ''),
    address: String(row.address ?? ''),
    contact: String(row.contact ?? ''),
    contactPhone: String(row.contact_phone ?? ''),
    remark: String(row.remark ?? ''),
    status: normalizeDepositStatus(row.status),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function getTodoTask(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT * FROM todo_tasks
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('待办任务不存在')
  return rowToTodoTask(row)
}

function rowToTodoTask(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    status: normalizeTodoStatus(row.status),
    priority: normalizeTodoPriority(row.priority),
    assignee: String(row.assignee ?? ''),
    dueDate: row.due_date == null || row.due_date === '' ? null : String(row.due_date),
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    completedAt: row.completed_at == null || row.completed_at === '' ? null : String(row.completed_at),
  }
}

function getDebtCustomer(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM debt_ledgers l WHERE l.customer_id = c.id AND l.status = 'ACTIVE') AS active_ledgers,
      ROUND(COALESCE((
        SELECT SUM(CASE WHEN t.type = 'DEBT' THEN t.amount ELSE -t.amount END)
        FROM debt_ledgers l
        LEFT JOIN debt_transactions t ON t.ledger_id = l.id AND COALESCE(t.deleted_at, '') = ''
        WHERE l.customer_id = c.id
      ), 0), 2) AS total_debt,
      (
        SELECT MIN(t.date)
        FROM debt_ledgers l
        JOIN debt_transactions t ON t.ledger_id = l.id
        WHERE l.customer_id = c.id AND t.type = 'DEBT' AND COALESCE(t.deleted_at, '') = ''
      ) AS debt_since
    FROM debt_customers c
    WHERE c.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('客户不存在')
  return rowToDebtCustomer(row)
}

function getDebtLedger(db: AppDatabase, id: number) {
  const row = db.prepare(`SELECT * FROM (${DEBT_LEDGER_TOTALS_SQL}) WHERE id = ?`).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('账本不存在')
  return rowToDebtLedger(row)
}

function getAttendanceEmployee(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT *
    FROM attendance_employees
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('员工不存在')
  return rowToAttendanceEmployee(row)
}

function getAttendanceRecord(db: AppDatabase, employeeId: number, date: string) {
  const row = db.prepare(`
    SELECT *
    FROM attendance_records
    WHERE employee_id = ? AND date = ?
  `).get(employeeId, date) as Record<string, unknown> | undefined
  if (!row) throw new Error('考勤记录不存在')
  return rowToAttendanceRecord(row)
}

function rowToAttendanceEmployee(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    employeeNo: String(row.employee_no ?? ''),
    name: String(row.name ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function rowToAttendanceRecord(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    employeeId: Number(row.employee_id ?? 0),
    date: String(row.date ?? ''),
    status: normalizeAttendanceStatus(row.status),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function rowToDebtCustomer(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    type: String(row.type ?? 'INDIVIDUAL'),
    name: String(row.name ?? ''),
    phone: String(row.phone ?? ''),
    remark: String(row.remark ?? ''),
    status: String(row.status ?? 'ACTIVE'),
    activeLedgers: Number(row.active_ledgers ?? 0),
    totalDebt: Number(row.total_debt ?? 0),
    createdAt: String(row.created_at ?? ''),
    debtSince: row.debt_since == null ? undefined : String(row.debt_since),
  }
}

function rowToDebtLedger(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    customerId: Number(row.customer_id ?? 0),
    customer: String(row.customer ?? ''),
    customerStatus: String(row.customer_status ?? 'ACTIVE'),
    type: String(row.type ?? 'INDIVIDUAL'),
    phone: String(row.phone ?? ''),
    address: String(row.address ?? ''),
    recipient: String(row.recipient ?? ''),
    recipientPhone: String(row.recipient_phone ?? ''),
    total: Number(row.total ?? 0),
    txCount: Number(row.tx_count ?? 0),
    status: String(row.status ?? 'ACTIVE'),
    lastTx: String(row.last_tx ?? ''),
    createdAt: String(row.created_at ?? ''),
    remark: String(row.remark ?? ''),
  }
}

function rowToDebtTx(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    ledgerId: Number(row.ledger_id ?? 0),
    type: String(row.type ?? 'DEBT'),
    amount: Number(row.amount ?? 0),
    date: String(row.date ?? ''),
    orderNo: row.order_no == null ? undefined : String(row.order_no),
    method: row.method == null ? undefined : String(row.method),
    depositOrderNo: row.deposit_order_no == null ? undefined : String(row.deposit_order_no),
    remark: row.remark ? String(row.remark) : undefined,
    balance: Number(row.balance ?? 0),
    createdAt: row.created_at == null ? undefined : String(row.created_at),
  }
}

function recomputeDebtLedger(db: AppDatabase, ledgerId: number) {
  const rows = db.prepare(`
    SELECT id, type, amount
    FROM debt_transactions
    WHERE ledger_id = ? AND COALESCE(deleted_at, '') = ''
    ORDER BY date ASC, id ASC
  `).all(ledgerId) as Array<{ id: number; type: string; amount: number }>
  const update = db.prepare('UPDATE debt_transactions SET balance = ? WHERE id = ?')
  let balance = 0
  for (const row of rows) {
    balance = row.type === 'DEBT' ? balance + row.amount : balance - row.amount
    update.run(balance, row.id)
  }
}

function normalizeAttendanceEmployeeInput(data: AttendanceEmployeeInput) {
  const name = String(data.name ?? '').trim()
  if (!name) throw new Error('员工姓名不能为空')
  return {
    employeeNo: String(data.employeeNo ?? '').trim(),
    name,
  }
}

function normalizeAttendanceRecordInput(data: AttendanceRecordInput) {
  const employeeId = readPositiveNumber(data.employeeId) ?? 0
  const date = normalizeIsoDate(data.date)
  if (!employeeId) throw new Error('员工不能为空')
  return {
    employeeId,
    date,
    status: normalizeAttendanceStatus(data.status),
  }
}

function normalizeAttendanceStatus(value: unknown): AttendanceStatus {
  const text = String(value ?? '').trim()
  if (text === 'HALF') return 'HALF'
  if (text === 'REST') return 'REST'
  return 'FULL'
}

function normalizeAttendanceMonth(value: unknown) {
  const text = String(value ?? '').trim()
  if (/^\d{4}-\d{2}$/.test(text)) return text
  return nowLocal().slice(0, 7)
}

function normalizeDebtCustomerInput(data: DebtCustomerInput) {
  const name = String(data.name ?? '').trim()
  if (!name) throw new Error('客户名称不能为空')
  return {
    type: String(data.type ?? 'INDIVIDUAL').trim() || 'INDIVIDUAL',
    name,
    phone: String(data.phone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
  }
}

function normalizeDebtLedgerInput(data: DebtLedgerInput) {
  const customerId = readPositiveNumber(data.customerId) ?? 0
  const address = String(data.address ?? '').trim()
  if (!customerId) throw new Error('客户不能为空')
  if (!address) throw new Error('账本地址不能为空')
  return {
    customerId,
    address,
    recipient: String(data.recipient ?? '').trim(),
    recipientPhone: String(data.recipientPhone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
  }
}

function normalizeDebtTransactionInput(data: DebtTransactionInput) {
  const ledgerId = readPositiveNumber(data.ledgerId) ?? 0
  const type = String(data.type ?? 'DEBT').trim() || 'DEBT'
  const date = String(data.date ?? '').trim()
  if (!ledgerId) throw new Error('账本不能为空')
  if (!date) throw new Error('流水日期不能为空')
  if (type !== 'DEBT' && type !== 'PAYMENT') throw new Error('流水类型无效')
  return {
    ledgerId,
    type,
    amount: readNumber(data.amount),
    date,
    orderNo: readNullableString(data.orderNo),
    method: readNullableString(data.method),
    depositOrderNo: type === 'PAYMENT' ? readNullableString(data.depositOrderNo) : null,
    remark: String(data.remark ?? '').trim(),
  }
}

function normalizeDepositRecordInput(data: DepositRecordInput) {
  const date = normalizeIsoDate(data.date)
  const orderNo = String(data.orderNo ?? '').trim()
  if (!orderNo) throw new Error('订单号不能为空')
  return {
    date,
    orderNo,
    depositAmount: readNumber(data.depositAmount),
    paymentMethod: String(data.paymentMethod ?? '').trim(),
    address: String(data.address ?? '').trim(),
    contact: String(data.contact ?? '').trim(),
    contactPhone: String(data.contactPhone ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
    status: normalizeDepositStatus(data.status),
  }
}

function normalizeTodoTaskInput(data: TodoTaskInput, requireTitle: boolean) {
  const title = String(data.title ?? '').trim()
  if (requireTitle && !title) throw new Error('任务标题不能为空')
  return {
    title,
    description: String(data.description ?? '').trim(),
    status: normalizeTodoStatus(data.status),
    priority: normalizeTodoPriority(data.priority),
    assignee: String(data.assignee ?? '').trim(),
    dueDate: normalizeOptionalIsoDate(data.dueDate),
    sortOrder: data.sortOrder === undefined ? undefined : Math.max(0, Math.trunc(readNumber(data.sortOrder))),
  }
}

function normalizeTodoStatus(value: unknown): TodoStatus {
  const text = String(value ?? '').trim()
  if (text === 'IN_PROGRESS') return 'IN_PROGRESS'
  if (text === 'DONE') return 'DONE'
  return 'TODO'
}

function normalizeOptionalTodoStatus(value: unknown): TodoStatus | '' {
  const text = String(value ?? '').trim()
  if (!text) return ''
  return normalizeTodoStatus(text)
}

function normalizeTodoPriority(value: unknown): TodoPriority {
  const text = String(value ?? '').trim()
  if (text === 'HIGH') return 'HIGH'
  if (text === 'LOW') return 'LOW'
  return 'MEDIUM'
}

function normalizeOptionalTodoPriority(value: unknown): TodoPriority | '' {
  const text = String(value ?? '').trim()
  if (!text) return ''
  return normalizeTodoPriority(text)
}

function nextTodoSortOrder(db: AppDatabase, status: TodoStatus) {
  const row = db.prepare(`
    SELECT COALESCE(MAX(sort_order), 0) AS max_sort
    FROM todo_tasks
    WHERE status = ? AND COALESCE(deleted_at, '') = ''
  `).get(status) as { max_sort?: number } | undefined
  return Number(row?.max_sort ?? 0) + 1000
}

function normalizeDepositStatus(status: unknown): DepositStatus {
  const value = String(status ?? '').trim()
  if (value === 'DEDUCTED') return 'DEDUCTED'
  if (value === 'REFUNDED') return 'REFUNDED'
  return 'PENDING_DEDUCTION'
}

function normalizeOptionalDepositStatus(status: unknown): DepositStatus | '' {
  const value = String(status ?? '').trim()
  if (!value) return ''
  return normalizeDepositStatus(value)
}

function isSalesOrderNo(orderNo: unknown) {
  const value = String(orderNo ?? '').trim()
  return !!value && !value.startsWith('[')
}

function assertUniqueDebtOrderNo(db: AppDatabase, orderNo: unknown, excludeTxId?: number | string) {
  const value = String(orderNo ?? '').trim()
  if (debtOrderNoExists(db, value, excludeTxId)) {
    throw new Error(`销售单号 ${value} 已经录入过，不能重复记欠款`)
  }
}

function normalizePurchaseInput(data: PurchaseInput, requireDate: boolean) {
  const date = String(data.date ?? '').trim()
  const code = String(data.code ?? '').trim()
  if (requireDate && !date) throw new Error('进货日期不能为空')
  if (!code) throw new Error('商品编号不能为空')
  return {
    date,
    goodsId: readPositiveNumber(data.goodsId) ?? 0,
    code,
    spec: String(data.spec ?? '').trim(),
    unit: String(data.unit ?? '').trim(),
    qty: readNumber(data.qty),
    supplierId: readPositiveNumber(data.supplierId) ?? 0,
    supplierName: String(data.supplierName ?? '').trim(),
    price: readNumber(data.price),
    stockStatus: readOptionalStatus(data.stockStatus) ?? 0,
    payStatus: readOptionalStatus(data.payStatus) ?? 0,
    payAmount: readNullableNumber(data.payAmount),
    payDate: readNullableString(data.payDate),
    payMethod: readNullableString(data.payMethod),
    address: String(data.address ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
  }
}

function normalizeIsoDate(value: unknown) {
  const text = String(value ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  return nowLocal().slice(0, 10)
}

function normalizeOptionalIsoDate(value: unknown) {
  const text = String(value ?? '').trim()
  if (!text) return null
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null
}

function normalizeAccountEntryInput(data: AccountEntryInput, date: string) {
  const amount = Number(data.amount ?? 0)
  const cleanAmount = Number.isFinite(amount) ? amount : 0
  const depositId = Number(data.depositId ?? 0)
  return {
    date,
    direction: cleanAmount >= 0 ? 'INCOME' : 'EXPENSE',
    entryType: normalizeAccountEntryType(data.entryType),
    subject: String(data.subject ?? '').trim(),
    paymentMethod: String(data.paymentMethod ?? '').trim(),
    depositId: Number.isFinite(depositId) && depositId > 0 ? depositId : null,
    amount: cleanAmount,
    remark: String(data.remark ?? '').trim(),
  }
}

function normalizeAccountEntryType(value: unknown) {
  const text = String(value ?? '').trim()
  if (text === '定金') return '定金'
  if (text === '单据号') return '销售单'
  return ['费用', '销售单', '欠款入账', '其他'].includes(text) ? text : '费用'
}

function writePurchaseUpdateLog(db: AppDatabase, before: Record<string, unknown>, after: Record<string, unknown>) {
  const money = (value: unknown) => value == null ? '' : `¥${Number(value).toFixed(2)}`
  const plain = (value: unknown) => value == null ? '' : String(value)
  const stockLabels = ['未入库', '已入库', '已打单']
  const payLabels = ['未付款', '已付款']
  const changeDefs = [
    { label: '进货日期', before: before.date, after: after.date },
    { label: '商品编号', before: before.code, after: after.code },
    { label: '规格', before: before.spec, after: after.spec },
    { label: '单位', before: before.unit, after: after.unit },
    { label: '数量', before: plain(before.qty), after: plain(after.qty) },
    { label: '供货商', before: before.supplier_name, after: after.supplier_name },
    { label: '单价', before: money(before.price), after: money(after.price) },
    { label: '小计', before: money(before.subtotal), after: money(after.subtotal) },
    { label: '入库状态', before: stockLabels[Number(before.stock_status)] ?? before.stock_status, after: stockLabels[Number(after.stock_status)] ?? after.stock_status },
    { label: '付款状态', before: payLabels[Number(before.pay_status)] ?? before.pay_status, after: payLabels[Number(after.pay_status)] ?? after.pay_status },
    { label: '付款金额', before: money(before.pay_amount), after: money(after.pay_amount) },
    { label: '付款日期', before: before.pay_date, after: after.pay_date },
    { label: '付款方式', before: before.pay_method ?? '', after: after.pay_method ?? '' },
    { label: '客户地址', before: before.address, after: after.address },
    { label: '备注', before: before.remark, after: after.remark },
  ]
  const changes = changeDefs
    .filter(item => String(item.before ?? '') !== String(item.after ?? ''))
    .map(item => `${item.label}：修改前「${escapeHtml(String(item.before ?? ''))}」→ 修改后「${escapeHtml(String(item.after ?? ''))}」`)
  const tag = `<strong>${escapeHtml(String(before.code ?? ''))}</strong> ${escapeHtml(String(before.spec ?? ''))}`
  writeLog(
    db,
    changes.length > 0
      ? `更新进货记录：${tag}；${changes.join('；')}`
      : `更新进货记录：${tag}；字段值未变化`,
    'purchase',
  )
}

function writeGoodsUpdateLog(db: AppDatabase, before: Record<string, unknown>, after: Record<string, unknown>) {
  const changeDefs = [
    { label: '编号', before: before.code, after: after.code },
    { label: '规格', before: before.spec, after: after.spec },
    { label: '单位', before: before.unit, after: after.unit },
    { label: '供应商', before: before.supplier_name ?? '', after: after.supplier_name ?? '' },
    { label: '单价', before: Number(before.price ?? 0).toFixed(2), after: Number(after.price ?? 0).toFixed(2) },
    { label: '备注', before: before.remark, after: after.remark },
  ]
  const changes = changeDefs
    .filter(item => String(item.before ?? '') !== String(item.after ?? ''))
    .map(item => `${item.label}：修改前「${escapeHtml(String(item.before ?? ''))}」→ 修改后「${escapeHtml(String(item.after ?? ''))}」`)

  if (changes.length === 0) return
  writeLog(
    db,
    `更新商品：<strong>${escapeHtml(String(before.code ?? ''))}</strong> ${escapeHtml(String(before.spec ?? ''))}；${changes.join('；')}`,
    'goods',
  )
}

function readPositiveNumber(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function readNumber(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function readOptionalStatus(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

function readNullableNumber(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  return readNumber(value)
}

function readNullableString(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  return String(value).trim()
}

function getSetting(db: AppDatabase, key: string): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value?: string } | undefined
  return row?.value ?? ''
}

function hasPaymentInitialBalances(db: AppDatabase) {
  return getSetting(db, 'payment_initial_balances') !== ''
}

function setSetting(db: AppDatabase, key: string, value: string) {
  db.prepare(`
    INSERT INTO app_settings (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value)
}

function safeParseJson(value: string) {
  try {
    return value ? JSON.parse(value) : null
  } catch {
    return null
  }
}

function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.pbkdf2Sync(password, salt, 120_000, 32, 'sha256').toString('hex')
  return `${salt}:${hash}`
}

function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  const candidate = hashPassword(password, salt).split(':')[1]
  if (hash.length !== candidate.length) return false
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(candidate, 'hex'))
}

function writeLog(db: AppDatabase, content: string, category = 'other') {
  db.prepare('INSERT INTO operation_logs (datetime, content, category) VALUES (?, ?, ?)')
    .run(new Date().toISOString(), content, category)
}

function nowLocal() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function escapeHtml(input: string) {
  return input.replace(/[&<>"']/g, char => {
    switch (char) {
      case '&': return '&amp;'
      case '<': return '&lt;'
      case '>': return '&gt;'
      case '"': return '&quot;'
      case "'": return '&#39;'
      default: return char
    }
  })
}
