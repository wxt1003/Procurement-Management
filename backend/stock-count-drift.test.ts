/**
 * 盘点录入后账面变了：按当前结存重算（bookMode: 'current'），过账后结存必须等于实盘数。
 *
 * 场景：录入时账面 10；之后卖出 3（结存 7，货架上真实剩 5）；盘点员数到 5。
 * 旧行为按快照算差额 5 − 10 = −5，结存变成 2，和货架对不上；重算后差额 5 − 7 = −2，结存 5。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  auditStockBalanceConsistency,
  createGoods,
  createStockCountOrder,
  getDefaultWarehouseId,
  getStockBalanceQty,
  getStockCountOrder,
  getStockAlerts,
  reverseStockCountOrder,
  setStockNegativePolicy,
  openAppDatabase,
  postStockCountOrder,
  postStockMovement,
  type AppDatabase,
} from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-count-drift-'))
let db: AppDatabase | null = null
try {
  db = openAppDatabase(path.join(tempDir, 'drift.db'))
  const warehouseId = getDefaultWarehouseId(db)
  const goods = createGoods(db, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(db, { date: '2026-10-01', type: 'PURCHASE_IN', goodsId: goods.id, colorCode: 'A1', qty: 10, warehouseId })

  const order = createStockCountOrder(db, {
    date: '2026-10-02', countType: 'ROUTINE', warehouseId,
    items: [{ goodsId: goods.id, colorCode: 'A1', actualQty: 5 }],
  })
  assert.equal(order.items![0].bookQty, 10)

  postStockMovement(db, { date: '2026-10-02', type: 'SALES_OUT', goodsId: goods.id, colorCode: 'A1', qty: -3, warehouseId })
  assert.equal(getStockBalanceQty(db, goods.id, 'A1', warehouseId), 7)

  const posted = postStockCountOrder(db, order.id, 0, { bookMode: 'current' })
  assert.equal(posted.order.status, 'POSTED')
  assert.equal(getStockBalanceQty(db, goods.id, 'A1', warehouseId), 5, '过账后结存应等于实盘数')
  assert.equal(getStockCountOrder(db, order.id).items![0].bookQty, 7, '账面改记为过账时的结存，盘盈亏统计按重算后的差额')
  assert.deepEqual(auditStockBalanceConsistency(db), [])

  // 账面没变时不需要选，直接过账
  const clean = createStockCountOrder(db, {
    date: '2026-10-03', countType: 'ROUTINE', warehouseId,
    items: [{ goodsId: goods.id, colorCode: 'A1', actualQty: 6 }],
  })
  postStockCountOrder(db, clean.id, 0)
  assert.equal(getStockBalanceQty(db, goods.id, 'A1', warehouseId), 6)
  const conn = db
  const qty = () => getStockBalanceQty(conn, goods.id, 'A1', warehouseId)
  postStockMovement(db, { type: 'SALES_OUT', goodsId: goods.id, colorCode: 'A1', warehouseId, qty: -6 })
  setStockNegativePolicy(db, 'FORBID')
  assert.throws(() => reverseStockCountOrder(conn, clean.id, 0), /库存不足/)
  assert.equal(qty(), 0)
  assert.equal(getStockCountOrder(db, clean.id).reversedAt, '')

  setStockNegativePolicy(db, 'WARN')
  let confirmation = ''
  assert.throws(() => reverseStockCountOrder(conn, clean.id, 0), (err: any) => {
    confirmation = err.details.confirmation
    return err.code === 'COUNT_REVERSAL_NEGATIVE'
  })
  assert.equal(qty(), 0)
  assert.ok(reverseStockCountOrder(db, clean.id, 0, confirmation).reversedAt)
  assert.equal(qty(), -1)
  const negative = getStockAlerts(db, warehouseId).negative.find(row => row.goodsId === goods.id)
  assert.equal(negative?.qty, -1)
  assert.equal(negative?.lastOutOrderNo, clean.orderNo)
  reverseStockCountOrder(db, clean.id, 0)
  assert.equal(qty(), -1, '重试不得重复扣减')
  setStockNegativePolicy(db, 'FORBID')
  reverseStockCountOrder(db, order.id, 0)
  assert.equal(qty(), 1, '仅冲回重算后实际过账的盘亏 2')
  assert.equal(getStockAlerts(db, warehouseId).negative.length, 0)
  assert.deepEqual(auditStockBalanceConsistency(db), [])
  const opening = createStockCountOrder(db, {
    countType: 'OPENING', warehouseId, items: [{ goodsId: goods.id, colorCode: 'A2', actualQty: 4, costPrice: 10 }],
  })
  postStockCountOrder(db, opening.id, 0)
  postStockMovement(db, { type: 'SALES_OUT', goodsId: goods.id, colorCode: 'A2', qty: -3, warehouseId })
  setStockNegativePolicy(db, 'OFF')
  reverseStockCountOrder(db, opening.id, 0)
  assert.equal(getStockBalanceQty(db, goods.id, 'A2', warehouseId), -3)
  assert.equal(getStockAlerts(db, warehouseId).negative.find(r => r.colorCode === 'A2')?.qty, -3)
  console.log('✅ stock count drift tests passed')
} catch (error) {
  console.error('❌ stock count drift tests failed:', error)
  process.exitCode = 1
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
