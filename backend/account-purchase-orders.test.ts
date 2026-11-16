import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openAppDatabase, getDatabaseGeneration, getPurchasePaymentCandidates, getAccountEntriesSnapshot,
  saveAccountPurchasePayments, deleteAccountEntry, payPurchaseOrder, undoPurchaseOrderPayment } from './db'
import { migrateAccountExpenses } from './db/money/expenseSchema'

fs.mkdirSync('.tmp', { recursive: true })
const dir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'account-order-payments-'))
const db = openAppDatabase(path.join(dir, 'test.db'))
const date = '2026-11-16', generation = getDatabaseGeneration(db)
let command = 0
const nextCommand = () => `order-payment-${++command}`
function order(orderNo: string, status = 'OPEN', payStatus = 0, warehouseId = 1) {
  const id = Number(db.prepare(`INSERT INTO purchase_orders
    (order_no, date, supplier_name, status, warehouse_id, pay_status, pay_amount, pay_date, pay_method, created_at, updated_at)
    VALUES (?, ?, '供货商', ?, ?, ?, 7, '2026-11-01', '现金', ?, ?)`).run(orderNo, date, status, warehouseId, payStatus, date, date).lastInsertRowid)
  for (const [code, subtotal, fee] of [['A', 10, 1], ['B', 20, 2]] as const) {
    db.prepare(`INSERT INTO purchase_records (order_id, date, code, supplier_name, qty, price, subtotal, fee_amount, warehouse_id)
      VALUES (?, ?, ?, '供货商', 1, ?, ?, ?, ?)`).run(id, date, code, subtotal, subtotal, fee, warehouseId)
  }
  db.prepare(`INSERT INTO purchase_order_fees (order_id, name, amount) VALUES (?, '送货费', 4)`).run(id)
  return id
}
function header(id: number) {
  return db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id) as Record<string, any>
}
function candidate(orderId: number, syncKey?: string) {
  return getPurchasePaymentCandidates(db, { warehouseId: 1, includeEntrySyncKey: syncKey }).rows.find(r => r.purchaseOrderId === orderId)!
}
function draft(syncKey: string, orderId: number, amount = -30, version = 0, includeKey?: string) {
  const source = candidate(orderId, includeKey)
  return { syncKey, date, entryType: '费用', expenseSubtype: 'PURCHASE', subject: '', paymentMethod: '微信', amount, version,
    purchaseItems: [{ purchaseRecordId: 0, purchaseOrderId: orderId, amount, warehouseId: 1, expectedPaymentVersion: source.paymentVersion }] }
}
try {
  const id = order('PO-UNPAID')
  order('PO-PAID', 'OPEN', 1)
  order('PO-DRAFT', 'DRAFT')
  order('PO-VOID', 'VOID')
  const otherWarehouse = Number(db.prepare(`INSERT INTO warehouses(name, created_at) VALUES ('其他仓库', ?)`).run(date).lastInsertRowid)
  order('PO-OTHER', 'OPEN', 0, otherWarehouse)
  migrateAccountExpenses(db)
  const data = getPurchasePaymentCandidates(db, { warehouseId: 1, pageSize: 1 })
  assert.equal(data.total, 1, '排除已付款、草稿、作废及其他仓库采购单；整单只有一条')
  assert.equal(data.rows[0].purchaseOrderId, id)
  assert.equal(data.rows[0].subtotal, 30, '37 元整单应付减去原已付 7 元')
  assert.equal(data.rows[0].code, 'PO-UNPAID')
  assert.equal(data.supplierSummaries[0].payCount, 1)
  assert.equal(data.supplierSummaries[0].payDue, 30)
  assert.equal(getPurchasePaymentCandidates(db, { warehouseId: 1, search: 'PO-UNPAID' }).total, 1)
  assert.equal(getPurchasePaymentCandidates(db, { warehouseId: 1, search: 'B' }).total, 1, '商品编号搜索能命中整单')
  assert.equal(getPurchasePaymentCandidates(db, { warehouseId: 1, qtyDirection: 'out' }).total, 0)

  const transferId = Number(db.prepare(`INSERT INTO purchase_records (date, code, supplier_name, qty, subtotal, warehouse_id)
    VALUES (?, 'TRANSFER', '供货商', -1, -10, 1)`).run(date).lastInsertRowid)
  const entry = draft('merged-order', id)
  entry.amount = -20
  entry.purchaseItems.push({ purchaseRecordId: transferId, purchaseOrderId: undefined as any, amount: 10, warehouseId: 1, expectedPaymentVersion: 1 })
  const cmd = nextCommand()
  saveAccountPurchasePayments(db, date, [entry], cmd, generation)
  assert.equal(saveAccountPurchasePayments(db, date, [entry], cmd, generation).idempotentReplay, true)
  assert.equal(header(id).pay_amount, 37)
  assert.equal(header(id).pay_status, 1)
  assert.equal(header(id).pay_method, '微信')
  assert.equal(db.prepare('SELECT 1 FROM purchase_records WHERE order_id = ? AND pay_status <> 0').get(id), undefined, '整单付款不改明细付款字段')
  let saved = getAccountEntriesSnapshot(db, date).rows.find(r => r.syncKey === 'merged-order')!
  assert.equal(saved.purchaseItems.length, 2)
  assert.equal(saved.purchaseItems[0].purchaseOrderId, id)
  assert.equal(saved.purchaseRecordId, null)
  assert.equal(saved.subject, '供货商 · PO-UNPAID、TRANSFER')
  assert.equal(candidate(id), undefined, '新登记排除已结清单')
  assert.equal(candidate(id, saved.syncKey).subtotal, 30, '重编保留本笔已结算整单及原应付')
  assert.throws(() => undoPurchaseOrderPayment(db, id), /每日流水/)
  assert.throws(() => payPurchaseOrder(db, id, { amount: 1 }), /每日流水/)

  const edit = { ...saved, amount: -15, purchaseItems: saved.purchaseItems.map(item => ({ ...item, amount: item.purchaseOrderId ? -25 : 10 })) }
  saveAccountPurchasePayments(db, date, [edit], nextCommand(), generation)
  assert.equal(header(id).pay_amount, 32, '重编按原累计已付加本次付款，避免重复累加')
  assert.equal(header(id).pay_status, 0, '少付保持未付款')
  saved = getAccountEntriesSnapshot(db, date).rows.find(r => r.syncKey === 'merged-order')!
  deleteAccountEntry(db, saved.syncKey, saved.version, nextCommand(), generation)
  assert.equal(header(id).pay_amount, 7, '撤销恢复原累计已付')
  assert.equal(header(id).pay_date, '2026-11-01')
  assert.equal(header(id).pay_method, '现金')
  assert.equal(header(id).pay_status, 0)
  assert.equal(candidate(id).subtotal, 30)

  const stale = draft('stale-order', id)
  payPurchaseOrder(db, id, { amount: 1, date, method: '现金' })
  assert.throws(() => saveAccountPurchasePayments(db, date, [stale], nextCommand(), generation), /已变化/)
  assert.equal(header(id).pay_amount, 8)
  const rollback = draft('rollback-order', id, -29)
  assert.throws(() => saveAccountPurchasePayments(db, date, [rollback], nextCommand(), generation, { afterReconcile: () => { throw Error('rollback') } }), /rollback/)
  assert.equal(header(id).pay_amount, 8)
  assert.equal(getAccountEntriesSnapshot(db, date).rows.length, 0)

  const second = order('PO-SECOND')
  const multi = draft('multi-order', id, -29)
  multi.purchaseItems.push(draft('unused', second).purchaseItems[0])
  multi.amount = -59
  saveAccountPurchasePayments(db, date, [multi], nextCommand(), generation)
  saved = getAccountEntriesSnapshot(db, date).rows.find(r => r.syncKey === 'multi-order')!
  assert.deepEqual(saved.purchaseItems.map(item => item.purchaseOrderId), [id, second], '多张采购单来源不能碰撞')
  deleteAccountEntry(db, saved.syncKey, saved.version, nextCommand(), generation)
  assert.equal(header(id).pay_amount, 8)
  assert.equal(header(second).pay_amount, 7)
  assert.deepEqual(db.pragma('foreign_key_check'), [])
  console.log('✅ 采购单整单候选、剩余应付、混合合并、幂等、重编撤销、并发及事务回滚测试通过')
} finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }) }
