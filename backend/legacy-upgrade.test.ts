import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  BUSINESS_COLUMN_MIGRATIONS,
  CREATE_AUTH_TABLES_SQL,
  CREATE_BUSINESS_TABLES_SQL,
} from './schema'
import { openAccountsDatabase, openStoreDatabase } from './db/open'
import { accountsPathFor, ensurePrimaryStore, migrateAccountsFromLegacyStore } from './db/stores'
import { createPurchasePickup } from './db/purchaseOrder'
import { getPendingInboundStats } from './db/stockInbound'
import { getPaymentMethods } from './db/settings'

// 进销存之前的单店老库（procurement.db，账号表和业务表在一个文件里）直接升级到当前版本，
// 按服务启动的顺序走一遍：建账号库 → 复制老账号 → 打开门店库跑全部迁移。
//
// 老库的表结构没有留底（git 历史从 2026-10-05 起），这里从当前建表语句推出来：
// 老表去掉全部加列迁移补的列（采购单那几列除外，进销存之前已经在生产上用了），
// 账本流水的类型约束还原成老的，金额还是元（整数分迁移之前）。

const LEGACY_TABLES = [
  'app_settings', 'payment_methods', 'supplier_types', 'suppliers', 'goods',
  'purchase_records', 'purchase_orders', 'purchase_pickups',
  'account_entries', 'account_day_revisions', 'deposit_records',
  'debt_customers', 'debt_ledgers', 'debt_transactions', 'quotes', 'quote_items',
  'todo_tasks', 'attendance_employees', 'operation_logs',
]
// 进销存之前就有的采购单字段
const KEEP_COLUMNS: Record<string, string[]> = {
  purchase_records: ['order_id', 'picked_qty', 'pay_method', 'address', 'remark'],
}
// 整数分迁移之前的金额列（元）
const YUAN_COLUMNS: Record<string, Array<[string, string]>> = {
  account_entries: [
    ['order_amount_cents', 'order_amount'], ['deposit_deduction_cents', 'deposit_deduction'],
    ['write_off_amount_cents', 'write_off_amount'], ['amount_cents', 'amount'],
  ],
  deposit_records: [['deposit_amount_cents', 'deposit_amount']],
  debt_transactions: [['amount_cents', 'amount'], ['balance_cents', 'balance']],
}

function createLegacyDatabase(file: string) {
  const reference = new Database(':memory:')
  reference.exec(CREATE_AUTH_TABLES_SQL + CREATE_BUSINESS_TABLES_SQL)
  const legacy = new Database(file)
  for (const table of ['organizations', 'users', 'user_sessions', 'user_permissions']) {
    legacy.exec(String((reference.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(table) as { sql: string }).sql))
  }
  for (const table of LEGACY_TABLES) {
    const dropped = new Set(BUSINESS_COLUMN_MIGRATIONS
      .filter(item => item.table === table && !(KEEP_COLUMNS[table] ?? []).includes(item.column))
      .map(item => item.column))
    const renamed = new Map(YUAN_COLUMNS[table] ?? [])
    const columns = reference.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string; type: string; notnull: number; dflt_value: string | null; pk: number
    }>
    const definitions = columns
      .filter(column => !dropped.has(column.name))
      .map(column => {
        const name = renamed.get(column.name) ?? column.name
        const type = renamed.has(column.name) ? 'REAL' : column.type
        if (column.pk) return `${name} ${type} PRIMARY KEY${type === 'INTEGER' ? ' AUTOINCREMENT' : ''}`
        return `${name} ${type}${column.notnull ? ' NOT NULL' : ''}${column.dflt_value !== null ? ` DEFAULT ${column.dflt_value}` : ''}`
      })
    if (table === 'debt_transactions') definitions.push("CHECK (type IN ('DEBT', 'PAYMENT'))")
    if (table === 'purchase_records') {
      for (const column of KEEP_COLUMNS.purchase_records) {
        if (columns.some(item => item.name === column)) continue
        const migration = BUSINESS_COLUMN_MIGRATIONS.find(item => item.table === table && item.column === column)!
        definitions.push(`${column} ${migration.definition}`)
      }
    }
    legacy.exec(`CREATE TABLE ${table} (${definitions.join(', ')})`)
  }
  reference.close()
  return legacy
}

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-legacy-upgrade-'))
const primaryPath = path.join(tempDir, 'procurement.db')
const accountsPath = accountsPathFor(primaryPath)

try {
  const legacy = createLegacyDatabase(primaryPath)
  const now = '2026-01-01 10:00:00'
  const run = (sql: string, ...params: unknown[]) => Number(legacy.prepare(sql).run(...params).lastInsertRowid)
  run("INSERT INTO app_settings(key, value) VALUES ('schema_version', '20260701')")
  run("INSERT INTO organizations(id, name, created_at, updated_at) VALUES (1, '渝北店', ?, ?)", now, now)
  run(`INSERT INTO users(id, username, display_name, password_hash, organization_id, is_system_admin, created_at, updated_at)
       VALUES (1, 'admin', '管理员', 'x', 1, 1, ?, ?)`, now, now)
  for (const name of ['微信', '现金', '抹零/优惠', '折让', '减免']) run('INSERT INTO payment_methods(name) VALUES (?)', name)
  run("INSERT INTO suppliers(id, name, type, address, phone, remark) VALUES (1, '某厂', 'manufacturer', '', '', '')")
  run("INSERT INTO goods(id, code, spec, unit, supplier_id, price, remark) VALUES (1, 'A001', '600*600', '箱', 1, 50, '')")
  run(`INSERT INTO purchase_orders(id, order_no, date, supplier_id, supplier_name, pay_status, remark, created_at, updated_at)
       VALUES (1, 'CG001', '2026-01-10', 1, '某厂', 0, '', ?, ?)`, now, now)
  const insertRecord = legacy.prepare(`
    INSERT INTO purchase_records(date, goods_id, code, spec, unit, qty, supplier_id, supplier_name, price, subtotal,
                                 stock_status, pay_status, order_id, picked_qty)
    VALUES ('2026-01-10', 1, 'A001', '600*600', '箱', ?, 1, '某厂', 50, ?, 0, 0, ?, ?)
  `)
  const direct = Number(insertRecord.run(10, 500, null, 0).lastInsertRowid)
  const fullyPicked = Number(insertRecord.run(30, 1500, 1, 30).lastInsertRowid)
  const partlyPicked = Number(insertRecord.run(100, 5000, 1, 40).lastInsertRowid)
  const notPicked = Number(insertRecord.run(50, 2500, 1, 0).lastInsertRowid)
  run("INSERT INTO purchase_pickups(record_id, date, qty, remark, created_at) VALUES (?, '2026-01-12', 30, '', ?)", fullyPicked, now)
  run("INSERT INTO purchase_pickups(record_id, date, qty, remark, created_at) VALUES (?, '2026-01-12', 40, '', ?)", partlyPicked, now)

  run("INSERT INTO debt_customers(id, type, name, phone, remark, created_at) VALUES (1, 'INDIVIDUAL', '张三', '', '', ?)", now)
  run("INSERT INTO debt_ledgers(id, customer_id, address, created_at) VALUES (1, 1, '某小区1栋', ?)", now)
  const insertDebt = legacy.prepare(`
    INSERT INTO debt_transactions(ledger_id, type, amount, date, order_no, method, remark, balance)
    VALUES (1, ?, ?, '2026-01-02', NULL, ?, ?, 0)
  `)
  insertDebt.run('DEBT', 1000, null, '')
  const cash = Number(insertDebt.run('PAYMENT', 900, '微信', '').lastInsertRowid)
  const roundOff = Number(insertDebt.run('PAYMENT', 30, '抹零/优惠', '零头').lastInsertRowid)
  const allowance = Number(insertDebt.run('PAYMENT', 20, '折让', '有破损').lastInsertRowid)
  const relief = Number(insertDebt.run('PAYMENT', 10, '减免', '').lastInsertRowid)
  run(`INSERT INTO account_entries(id, date, direction, subject, payment_method, deposit_deduction, write_off_amount, amount, remark, created_at)
       VALUES (1, '2026-01-02', 'INCOME', '收款', '微信', 0, 0, 900.5, '', ?)`, now)
  legacy.close()

  const start = () => {
    const accountsDb = openAccountsDatabase(accountsPath)
    migrateAccountsFromLegacyStore(accountsDb, primaryPath)
    ensurePrimaryStore(accountsDb, primaryPath)
    const db = openStoreDatabase(primaryPath, accountsPath)
    return { accountsDb, db }
  }

  /* ── 1. 整数分迁移在门店库上能跑完（以前建索引碰到账号表 users，整个库打不开） ── */
  const { accountsDb, db } = start()
  const one = (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) as Record<string, unknown>
  assert.equal(Number(one('SELECT amount_cents FROM account_entries WHERE id = 1').amount_cents), 90050, '金额转成整数分')
  assert.equal(Number(one("SELECT COUNT(*) AS n FROM main.sqlite_master WHERE name = 'idx_users_username'").n), 0, '门店库里不建账号表的索引')
  assert.equal(Number(one('SELECT COUNT(*) AS n FROM users').n), 1, '老账号复制到账号库')

  /* ── 2. 切换日：没提完货的备货行不冻结，已提的量记成已入，后面再提的货进待审核 ── */
  const record = (id: number) => one('SELECT submit_status, received_qty FROM purchase_records WHERE id = ?', id)
  assert.equal(Number(record(direct).submit_status), 9, '直发的老记录冻结')
  assert.equal(Number(record(fullyPicked).submit_status), 9, '提完货的备货行冻结')
  assert.deepEqual({ ...record(partlyPicked) }, { submit_status: 0, received_qty: 40 }, '提了一部分的：已提的算已入，不冻结')
  assert.deepEqual({ ...record(notPicked) }, { submit_status: 0, received_qty: 0 }, '一点没提的不冻结')
  assert.equal(getPendingInboundStats(db).lineCount, 0, '切换前已提到手的货（算在期初盘点里）不进待审核')

  createPurchasePickup(db, { recordId: partlyPicked, qty: 60, date: '2026-12-01' })
  createPurchasePickup(db, { recordId: notPicked, qty: 20, date: '2026-12-01' })
  assert.equal(Number(record(partlyPicked).submit_status), 1, '切换后提的货进待审核')
  const pending = getPendingInboundStats(db)
  assert.equal(pending.lineCount, 2)
  assert.equal(pending.pendingQty, 80, '待审核的只有切换后提的量')

  /* ── 3. 借付款方式记的减免全部转成减免，和收款校验的关键字一致 ── */
  const tx = (id: number) => one('SELECT type, method, write_off_reason, remark FROM debt_transactions WHERE id = ?', id)
  assert.equal(tx(cash).type, 'PAYMENT', '真收款不动')
  assert.deepEqual({ ...tx(roundOff) }, { type: 'WRITE_OFF', method: null, write_off_reason: '抹零', remark: '零头' })
  assert.deepEqual({ ...tx(allowance) }, { type: 'WRITE_OFF', method: null, write_off_reason: '质量折让', remark: '有破损' })
  assert.deepEqual({ ...tx(relief) }, { type: 'WRITE_OFF', method: null, write_off_reason: '其他', remark: '原付款方式：减免' },
    '对不上固定原因的记「其他」，备注写明原付款方式')
  assert.deepEqual(getPaymentMethods(db), ['微信', '现金'], '没人用了的减免类付款方式删掉')

  /* ── 4. 再启动一次什么都不变，也不再备份 ── */
  const snapshot = (target: typeof db) => JSON.stringify([
    target.prepare('SELECT * FROM purchase_records ORDER BY id').all(),
    target.prepare('SELECT * FROM debt_transactions ORDER BY id').all(),
  ])
  const before = snapshot(db)
  db.close()
  accountsDb.close()
  const again = start()
  assert.equal(snapshot(again.db), before, '第二次启动不改数据')
  assert.equal(fs.readdirSync(path.join(tempDir, 'backups')).filter(name => name.endsWith('.db')).length, 1, '只在跨版本那次备份')
  again.db.close()
  again.accountsDb.close()

  console.log('legacy upgrade tests passed')
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true })
}
