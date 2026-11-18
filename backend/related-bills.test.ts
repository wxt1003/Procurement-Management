import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { openAppDatabase } from './db'
import { listRelatedBills } from './db/relatedBills'
import { closeLk361HistoryConnections, lk361HistoryPathFor } from './db/lk361History'

const temp = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'related-bills-'))
const storePath = path.join(temp, 'store.db')
const db = openAppDatabase(storePath)
try {
  const addCustomer = (name: string, walk = false) => Number(db.prepare('INSERT INTO debt_customers (name, created_at, is_walk_in) VALUES (?, ?, ?)').run(name, '2026-10-01', walk ? 1 : 0).lastInsertRowid)
  const customer = addCustomer('工程客户')
  const walkCustomer = addCustomer('散客', true)
  const addLedger = (id: number, addr: string) => Number(db.prepare('INSERT INTO debt_ledgers (customer_id, address, created_at) VALUES (?, ?, ?)').run(id, addr, '2026-10-01').lastInsertRowid)
  const ledger = addLedger(customer, '中央公园一号楼一单元')
  const otherLedger = addLedger(customer, '另一个工地六号楼')
  const walkLedger = addLedger(walkCustomer, '共用散客地址')
  const warehouse = Number((db.prepare('SELECT id FROM warehouses ORDER BY is_default DESC, id LIMIT 1').get() as any).id)
  const otherWarehouse = Number(db.prepare('INSERT INTO warehouses (name, created_at) VALUES (?, ?)').run('其他仓库', '2026-10-01').lastInsertRowid)
  const insert = db.prepare(`INSERT INTO sales_orders (order_no,date,status,customer_id,customer_name,ledger_id,address,recipient,recipient_phone,warehouse_id,total_cents,created_at,updated_at,posted_at,doc_type)
    VALUES (@code,@date,@status,@customer,@name,@ledger,@addr,'收货人',@phone,@warehouse,12345,'2026-10-01','2026-10-01',@time,@type)`)
  function add(code: string, o: Record<string, unknown> = {}) {
    return Number(insert.run({ code, date: '2026-10-20', status: 'POSTED', customer, name: '工程客户', ledger, addr: '中央公园一号楼一单元', phone: '138-8366-0319', warehouse, time: '2026-10-20 12:00:00', type: 'OUT', ...o }).lastInsertRowid)
  }
  const a = add('CURRENT-A')
  const b = add('CURRENT-B', { ledger: otherLedger, addr: '另一个工地六号楼', phone: '13900001111' })
  const otherWh = add('OTHER-WAREHOUSE', { warehouse: otherWarehouse })
  const draft = add('CURRENT-DRAFT', { status: 'DRAFT' })
  add('CURRENT-VOID', { status: 'VOID' })
  add('CURRENT-RED', { type: 'REVERSAL' })
  const retail = add('RETAIL-A', { customer: walkCustomer, ledger: walkLedger, name: '散客', addr: '独立散客地址一号楼', phone: '13900002222' })
  add('RETAIL-B', { customer: walkCustomer, ledger: walkLedger, name: '散客', addr: '其他散客地址二号楼', phone: '13900003333' })
  const query = { customerId: customer, ledgerId: ledger, warehouseId: warehouse }
  assert.deepEqual(listRelatedBills(db, storePath, query).rows.map(r => r.id), [a], '无历史库时按账本查本系统，排除草稿、作废、红冲和其他仓库')
  assert.equal(listRelatedBills(db, storePath, query).legacyAvailable, false)
  assert.deepEqual(listRelatedBills(db, storePath, { customerId: customer, ledgerId: ledger }).rows.map(r => r.id), [a], '未指定仓库时使用门店启用的默认仓库')
  assert.deepEqual(listRelatedBills(db, storePath, { ...query, scope: 'customer' }).rows.map(r => r.id).sort(), [a, b].sort())
  assert.equal(listRelatedBills(db, storePath, { ...query, excludeOrderId: a }).total, 0)
  assert.equal(listRelatedBills(db, storePath, { ...query, includeInactive: true, showRed: true }).total, 4)
  assert.deepEqual(listRelatedBills(db, storePath, { warehouseId: warehouse, phone: '13883660319' }).rows.map(r => r.id), [a])
  assert.deepEqual(listRelatedBills(db, storePath, { customerId: walkCustomer, ledgerId: walkLedger, warehouseId: warehouse, scope: 'customer' }).rows, [], '即使未传散客标记，也不能按共用 ID 查出其他散客')
  assert.deepEqual(listRelatedBills(db, storePath, { customerId: walkCustomer, ledgerId: walkLedger, warehouseId: warehouse, phone: '13900002222' }).rows.map(r => r.id), [retail])
  assert.equal(listRelatedBills(db, storePath, { warehouseId: warehouse }).total, 0)
  assert.equal(listRelatedBills(db, storePath, { warehouseId: warehouse, phone: '123', addr: '公园' }).total, 0)
  assert.equal(listRelatedBills(db, storePath, { ...query, manual: true }).total, 0)
  assert.equal(listRelatedBills(db, storePath, { warehouseId: warehouse, manual: true, search: 'CURRENT-A' }).total, 1)
  assert.equal(listRelatedBills(db, storePath, { warehouseId: warehouse, manual: true, search: '%' }).total, 0)
  assert.equal(listRelatedBills(db, storePath, { warehouseId: warehouse, manual: true, search: '%%' }).total, 0, '搜索通配符按字面处理')
  assert.throws(() => listRelatedBills(db, storePath, { from: '2026/1/1' }), /日期/)

  const h = new Database(lk361HistoryPathFor(storePath))
  h.exec(`CREATE TABLE bill (id INTEGER PRIMARY KEY, type INTEGER, code TEXT, date TEXT, post_time TEXT DEFAULT '', red INTEGER DEFAULT 0,
    partner TEXT DEFAULT '', contact TEXT DEFAULT '', phone TEXT DEFAULT '', phone_digits TEXT DEFAULT '', addr TEXT DEFAULT '', addr_norm TEXT DEFAULT '',
    remark TEXT DEFAULT '', goods_summary TEXT DEFAULT '', amount REAL DEFAULT 123.455);
    CREATE TABLE line (bill_id INTEGER, name TEXT, gcode TEXT);`)
  const old = h.prepare(`INSERT INTO bill (id,type,code,date,post_time,partner,phone,phone_digits,addr,addr_norm) VALUES (?,601,?,?,'09:00:00','工程客户',?,?,?,?)`)
  for (let i = 1; i <= 230; ++i) old.run(i, `LEGACY-${i}`, `2026-10-${String(1 + i % 20).padStart(2, '0')}`, '13883660319', '13883660319', '中央公园 一号楼一单元', '中央公园一号楼一单元')
  h.prepare(`INSERT INTO bill (id,type,code,date,partner) VALUES (1000,501,'PURCHASE','2026-10-21','工程客户'),(1001,603,'EXCHANGE','2026-10-19','工程客户')`).run()
  h.prepare(`INSERT INTO line VALUES (1, '商品特殊编号', 'AB.123')`).run()
  h.close()
  const match = { ...query, phone: '13883660319', addr: '中央公园一号楼一单元' }
  const combined = listRelatedBills(db, storePath, { ...match, pageSize: 100 })
  assert.equal(combined.total, 231)
  assert.deepEqual(combined.sourceCounts, { all: 231, current: 1, legacy: 230 })
  assert.equal(combined.rows[0].source, 'current')
  assert.equal(combined.rows.find(r => r.source === 'legacy')?.amountCents, 12346, '老库元转整数分，使用统一金额舍入规则')
  const all = [1, 2, 3].flatMap(page => listRelatedBills(db, storePath, { ...match, page, pageSize: 100 }).rows)
  assert.equal(all.length, 231, '跨来源分页不受老列表 200 条上限截断')
  assert.equal(new Set(all.map(r => `${r.source}:${r.id}`)).size, 231, '翻页无重复或遗漏，两个库相同 ID 不冲突')
  assert.ok(all.every((row, i) => !i || all[i - 1].date >= row.date))
  const legacyOnly = listRelatedBills(db, storePath, { ...match, source: 'legacy', pageSize: 100 })
  assert.equal(legacyOnly.total, 230)
  assert.equal(legacyOnly.sourceCounts.current, 1)
  assert.ok(legacyOnly.rows.every(r => r.source === 'legacy'))
  assert.equal(listRelatedBills(db, storePath, { ...query, scope: 'customer', segment: 'exchange' }).total, 1)
  assert.equal(listRelatedBills(db, storePath, { warehouseId: warehouse, manual: true, search: 'AB.123' }).rows[0]?.id, 1)
  assert.ok(!listRelatedBills(db, storePath, { ...query, scope: 'customer' }).rows.some(r => r.code === 'PURCHASE'))
  assert.equal(listRelatedBills(db, storePath, { ...match, from: '2026-10-20', to: '2026-10-20' }).total, 12)
  assert.ok(listRelatedBills(db, storePath, { ...match }).rows.every(r => r.id !== otherWh || r.source === 'legacy'))
  assert.ok(listRelatedBills(db, storePath, { ...query, includeInactive: true }).rows.some(r => r.id === draft && r.status === 'DRAFT'))
  console.log('related-bills tests passed')
} finally {
  closeLk361HistoryConnections()
  db.close()
  fs.rmSync(temp, { recursive: true, force: true })
}
