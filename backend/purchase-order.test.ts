import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createPurchase,
  createPurchaseOrder,
  createPurchasePickup,
  deletePurchaseOrder,
  deletePurchasePickup,
  getNextPurchaseOrderNo,
  getPurchaseOrder,
  getPurchaseOrderStats,
  getPurchaseOrders,
  getPurchases,
  openAppDatabase,
  payPurchaseOrder,
  updatePurchaseOrder,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-purchase-order-'))
const dbPath = path.join(tempDir, 'test.db')
let db: AppDatabase | null = null

function expectValidationError(action: () => unknown, fragment: string) {
  assert.throws(action, error => {
    assert.match((error as Error).message, new RegExp(fragment))
    return true
  })
}

try {
  db = openAppDatabase(dbPath)

  // ── 单号生成 ────────────────────────────────────────────────────────
  assert.match(getNextPurchaseOrderNo(db), /^CG-\d{8}-01$/)

  // ── 开单：A/B/C/D 各 100 箱 ─────────────────────────────────────────
  const order = createPurchaseOrder(db, {
    date: '2026-09-06',
    supplierId: 0,
    supplierName: '李老板',
    remark: '春季备货',
    items: [
      { code: 'A', spec: '600x600', unit: '箱', qty: 100, price: 50 },
      { code: 'B', spec: '600x600', unit: '箱', qty: 100, price: 60 },
      { code: 'C', spec: '800x800', unit: '箱', qty: 100, price: 70 },
      { code: 'D', spec: '800x800', unit: '箱', qty: 100, price: 80 },
    ],
  })
  assert.match(order.orderNo, /^CG-\d{8}-01$/)
  assert.equal(order.itemCount, 4)
  assert.equal(order.totalQty, 400)
  assert.equal(order.pickedQty, 0)
  assert.equal(order.remainingQty, 400)
  assert.equal(order.totalAmount, 100 * 50 + 100 * 60 + 100 * 70 + 100 * 80)
  assert.equal(order.payStatus, 0)
  assert.equal(order.items.length, 4)
  assert.equal(order.items[0].remainingQty, 100)

  // 第二张单的流水号应该顺延
  assert.match(getNextPurchaseOrderNo(db), /^CG-\d{8}-02$/)

  // ── 采购单明细不能污染直发进货列表 ──────────────────────────────────
  createPurchase(db, {
    date: '2026-09-06',
    code: 'Z',
    spec: '直发货',
    unit: '箱',
    qty: 10,
    supplierName: '王老板',
    price: 30,
  })
  const directList = getPurchases(db, {})
  assert.equal(directList.total, 1, '直发列表只应看到直发记录，不含采购单明细')
  assert.equal(directList.rows[0].code, 'Z')

  // ── 分批提货：A 先提 30，再提 20 ────────────────────────────────────
  const itemA = order.items.find(item => item.code === 'A')!
  let current = createPurchasePickup(db, { recordId: itemA.id, date: '2026-09-10', qty: 30 })
  assert.equal(current.pickedQty, 30)
  assert.equal(current.remainingQty, 370)
  current = createPurchasePickup(db, { recordId: itemA.id, date: '2026-09-18', qty: 20, remark: '第二车' })
  const currentA = current.items.find(item => item.code === 'A')!
  assert.equal(currentA.pickedQty, 50)
  assert.equal(currentA.remainingQty, 50, 'A 开单 100 提走 50，应还剩 50 存在供货商处')
  assert.equal(current.pickups.length, 2, '两次提货应各留一条流水')

  // ── 超量提货必须被拦住 ──────────────────────────────────────────────
  expectValidationError(
    () => createPurchasePickup(db!, { recordId: itemA.id, date: '2026-09-20', qty: 51 }),
    '只剩 50 未提',
  )
  expectValidationError(
    () => createPurchasePickup(db!, { recordId: itemA.id, date: '2026-09-20', qty: 0 }),
    '提货数量必须大于 0',
  )

  // B/C/D 全部提完
  for (const code of ['B', 'C', 'D']) {
    const item = order.items.find(entry => entry.code === code)!
    current = createPurchasePickup(db, { recordId: item.id, date: '2026-09-10', qty: 100 })
  }
  assert.equal(current.pickedQty, 350)
  assert.equal(current.remainingQty, 50)

  // ── 未提货台账口径 ──────────────────────────────────────────────────
  const stats = getPurchaseOrderStats(db, {})
  assert.equal(stats.totalOrders, 1)
  assert.equal(stats.pendingOrders, 1)
  assert.equal(stats.pendingQty, 50)
  assert.equal(stats.pendingAmount, 50 * 50, '未提货金额应按剩余量×单价，而不是按总额比例')
  assert.equal(stats.totalAmount, 26000)
  assert.equal(stats.unpaidAmount, 26000)

  const pendingOnly = getPurchaseOrders(db, { pickState: 'pending' })
  assert.equal(pendingOnly.total, 1)
  assert.equal(getPurchaseOrders(db, { pickState: 'done' }).total, 0)

  // 按编号搜索要能命中「含该编号的单」
  assert.equal(getPurchaseOrders(db, { search: 'C' }).total, 1)
  assert.equal(getPurchaseOrders(db, { search: '不存在的编号' }).total, 0)

  // ── 整单付款：分次累加，付满才算结清 ────────────────────────────────
  let paid = payPurchaseOrder(db, order.id, { amount: 8000, date: '2026-09-11', method: '现金' })
  assert.equal(paid.payAmount, 8000)
  assert.equal(paid.unpaidAmount, 18000)
  assert.equal(paid.payStatus, 0, '未付满不能标记为已结清')
  paid = payPurchaseOrder(db, order.id, { amount: 18000, date: '2026-09-25', method: '转账' })
  assert.equal(paid.payAmount, 26000)
  assert.equal(paid.unpaidAmount, 0)
  assert.equal(paid.payStatus, 1)
  assert.equal(getPurchaseOrders(db, { payStatus: 1 }).total, 1)

  // ── 改单：已提货的编号有保护 ────────────────────────────────────────
  const editable = getPurchaseOrder(db, order.id)
  const buildItems = (mutate: (items: typeof editable.items) => unknown[]) => ({
    date: editable.date,
    supplierId: editable.supplierId,
    supplierName: editable.supplierName,
    items: mutate(editable.items),
  })

  expectValidationError(
    () => updatePurchaseOrder(db!, order.id, buildItems(items => items.map(item =>
      item.code === 'A' ? { ...item, qty: 40 } : item))),
    'A 已提货 50，开单量不能小于已提量',
  )
  expectValidationError(
    () => updatePurchaseOrder(db!, order.id, buildItems(items => items.filter(item => item.code !== 'A'))),
    'A 已提货 50，不能从采购单中移除',
  )

  // 加一个未提货的新编号、并把 A 的开单量调大，都应该放行
  const updated = updatePurchaseOrder(db, order.id, buildItems(items => [
    ...items.map(item => (item.code === 'A' ? { ...item, qty: 120 } : item)),
    { code: 'E', spec: '900x900', unit: '箱', qty: 10, price: 90 },
  ]))
  assert.equal(updated.itemCount, 5)
  assert.equal(updated.totalQty, 430)
  assert.equal(updated.items.find(item => item.code === 'A')!.remainingQty, 70)
  assert.equal(updated.totalAmount, 26000 + 20 * 50 + 10 * 90)
  assert.equal(updated.payStatus, 0, '总额变大后已付款不再覆盖全额，应自动退回未结清')

  // 未提货的编号可以自由删除
  const trimmed = updatePurchaseOrder(db, order.id, {
    date: updated.date,
    supplierId: updated.supplierId,
    supplierName: updated.supplierName,
    items: updated.items.filter(item => item.code !== 'E'),
  })
  assert.equal(trimmed.itemCount, 4)

  // ── 撤销提货流水，已提量要跟着回退 ──────────────────────────────────
  const detail = getPurchaseOrder(db, order.id)
  const firstPickupOfA = detail.pickups.find(pickup => pickup.recordId === itemA.id && pickup.qty === 20)!
  const afterUndo = deletePurchasePickup(db, firstPickupOfA.id)!
  assert.equal(afterUndo.items.find(item => item.code === 'A')!.pickedQty, 30)
  assert.equal(afterUndo.pickedQty, 330)

  // ── 删单要连明细和流水一起清掉 ──────────────────────────────────────
  deletePurchaseOrder(db, order.id)
  assert.equal(getPurchaseOrders(db, {}).total, 0)
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM purchase_records WHERE order_id IS NOT NULL')
    .get() as { count: number }).count, 0)
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM purchase_pickups')
    .get() as { count: number }).count, 0)
  assert.equal(getPurchases(db, {}).total, 1, '删采购单不能动到直发记录')

  console.log('备货型采购单与提货流水测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
