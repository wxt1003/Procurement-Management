import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addPurchaseFeeName,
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
  correctPurchaseOrderPayAmount,
  payPurchaseOrder,
  updatePurchaseOrder,
  voidPurchaseOrder,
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

  // 已结清之后不能再记金额（会记成多付），只允许改付款方式/日期
  expectValidationError(
    () => payPurchaseOrder(db!, order.id, { amount: 100, date: '2026-09-26', method: '现金' }),
    '已结清',
  )
  expectValidationError(
    () => payPurchaseOrder(db!, order.id, { amount: -100, date: '2026-09-26', method: '现金' }),
    '已结清',
  )
  const payInfoOnly = payPurchaseOrder(db, order.id, { amount: 0, date: '2026-09-26', method: '银行转账' })
  assert.equal(payInfoOnly.payAmount, 26000, '只改结算信息不能动累计已付')
  assert.equal(payInfoOnly.payStatus, 1)
  assert.equal(payInfoOnly.payMethod, '银行转账')
  assert.equal(payInfoOnly.payDate, '2026-09-26')

  // ── 更正累计已付：改写而不是累加，结清状态跟着重算 ──────────────────
  expectValidationError(
    () => correctPurchaseOrderPayAmount(db!, order.id, { paidAmount: -1, date: '2026-09-26', method: '现金' }),
    '不能为负数',
  )
  const corrected = correctPurchaseOrderPayAmount(db, order.id, {
    paidAmount: 20000,
    date: '2026-09-26',
    method: '现金',
  })
  assert.equal(corrected.payAmount, 20000, '更正是改写累计已付，不是再加一笔')
  assert.equal(corrected.unpaidAmount, 6000)
  assert.equal(corrected.payStatus, 0, '改小之后应该退回未结清')
  // 退回未结清了，普通付款又能用了
  const repaid = payPurchaseOrder(db, order.id, { amount: 6000, date: '2026-09-27', method: '现金' })
  assert.equal(repaid.payAmount, 26000)
  assert.equal(repaid.payStatus, 1)
  // 更正回 0：一分没付的状态也要能表达
  const clearedPay = correctPurchaseOrderPayAmount(db, order.id, {
    paidAmount: 0,
    date: '2026-09-27',
    method: '现金',
  })
  assert.equal(clearedPay.payAmount, 0)
  assert.equal(clearedPay.unpaidAmount, 26000)
  assert.equal(clearedPay.payStatus, 0)
  payPurchaseOrder(db, order.id, { amount: 26000, date: '2026-09-27', method: '转账' })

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

  // ── 已开单的不能删，只能作废；付过款的要先把已付更正为 0 ─────────────
  expectValidationError(() => deletePurchaseOrder(db!, order.id), '只能作废')
  expectValidationError(() => voidPurchaseOrder(db!, order.id), '更正为 0')
  correctPurchaseOrderPayAmount(db, order.id, { paidAmount: 0, date: '2026-09-28', method: null })
  const beforeVoid = getPurchaseOrder(db, order.id)
  const voided = voidPurchaseOrder(db, order.id)
  assert.equal(voided.status, 'VOID')
  assert.equal(voided.orderNo, beforeVoid.orderNo, '作废保留单号')
  assert.ok(voided.voidedAt, '记下作废时间')
  assert.equal(voided.items.length, beforeVoid.items.length, '明细按作废时的样子留档')
  assert.equal(voided.pickups.length, beforeVoid.pickups.length, '提货记录也留档')
  assert.equal(voided.pickedQty, beforeVoid.pickedQty)
  assert.equal(voided.payableAmount, beforeVoid.payableAmount)
  // 明细和流水从 purchase_records / purchase_pickups 撤掉：待提货、待入库、进货明细都不再算它
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM purchase_records WHERE order_id IS NOT NULL')
    .get() as { count: number }).count, 0)
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM purchase_pickups')
    .get() as { count: number }).count, 0)
  assert.equal(getPurchases(db, {}).total, 1, '作废采购单不能动到直发记录')
  assert.equal(getPurchaseOrders(db, {}).total, 1, '作废的单还在列表里')
  assert.equal(getPurchaseOrders(db, { search: beforeVoid.orderNo }).total, 1, '作废的单能按单号搜到')
  assert.equal(getPurchaseOrderStats(db, {}).totalOrders, 0, '作废的单不进指标')
  assert.equal(getPurchaseOrders(db, { pickState: 'pending' }).total, 0, '作废的单不算待提货')
  expectValidationError(() => voidPurchaseOrder(db!, order.id), '已经作废')
  expectValidationError(() => updatePurchaseOrder(db!, order.id, {
    date: voided.date, supplierId: voided.supplierId, supplierName: voided.supplierName, items: voided.items,
  }), '已作废')
  expectValidationError(() => payPurchaseOrder(db!, order.id, { amount: 1, date: '2026-09-28', method: '现金' }), '已作废')
  expectValidationError(() => deletePurchaseOrder(db!, order.id), '只能作废')

  // ── 费用：上车费按开单量收（行级），送货费整单收 ────────────────────
  // 费用名称必须在「采购单费用名称」字典里：送货费是上线时灌进去的预设，抹零要先加
  addPurchaseFeeName(db, '抹零')
  const feeOrder = createPurchaseOrder(db, {
    date: '2026-09-06',
    supplierId: 0,
    supplierName: '李老板',
    items: [
      { code: 'F', spec: '600x600', unit: '箱', qty: 100, price: 50, feeRate: 1 },
      { code: 'G', spec: '600x600', unit: '箱', qty: 20, price: 60, feeRate: 0.5 },
    ],
    fees: [
      { name: '送货费', amount: 200 },
      { name: '抹零', amount: -10 },
      { name: '', amount: 0 },
    ],
  })
  assert.equal(feeOrder.totalAmount, 100 * 50 + 20 * 60, '货款不含任何费用')
  assert.equal(feeOrder.itemFeeAmount, 100 * 1 + 20 * 0.5, '上车费按开单量收')
  assert.equal(feeOrder.orderFeeAmount, 190)
  assert.equal(feeOrder.feeAmount, 110 + 190)
  assert.equal(feeOrder.payableAmount, 6200 + 300)
  assert.equal(feeOrder.fees.length, 2, '名目金额都空的行应被丢掉')
  assert.equal(feeOrder.items.find(item => item.code === 'F')!.feeAmount, 100)
  assert.equal(feeOrder.items.find(item => item.code === 'F')!.feeUnit, '箱')

  expectValidationError(
    () => createPurchaseOrder(db!, {
      date: '2026-09-06',
      supplierName: '李老板',
      items: [{ code: 'H', unit: '箱', qty: 1, price: 1, feeRate: -1 }],
    }),
    '上车费不能为负数',
  )
  expectValidationError(
    () => createPurchaseOrder(db!, {
      date: '2026-09-06',
      supplierName: '李老板',
      items: [{ code: 'H', unit: '箱', qty: 1, price: 1 }],
      fees: [{ name: '', amount: 50 }],
    }),
    '还没填名目',
  )

  // 结清判定要按应付，货款付满还不算结清
  let feePaid = payPurchaseOrder(db, feeOrder.id, { amount: 6200, date: '2026-09-11', method: '现金' })
  assert.equal(feePaid.payStatus, 0, '费用没付完不能算结清')
  assert.equal(feePaid.unpaidAmount, 300)
  feePaid = payPurchaseOrder(db, feeOrder.id, { amount: 300, date: '2026-09-12', method: '现金' })
  assert.equal(feePaid.payStatus, 1)
  assert.equal(feePaid.unpaidAmount, 0)

  const feeStats = getPurchaseOrderStats(db, {})
  assert.equal(feeStats.feeAmount, 300)
  assert.equal(feeStats.payableAmount, 6500)

  // 改单：数量变了行费用要跟着重算；不传 fees 则整单费用保持原样
  const feeEditable = getPurchaseOrder(db, feeOrder.id)
  const feeUpdated = updatePurchaseOrder(db, feeOrder.id, {
    date: feeEditable.date,
    supplierId: feeEditable.supplierId,
    supplierName: feeEditable.supplierName,
    items: feeEditable.items.map(item => (item.code === 'F' ? { ...item, qty: 200 } : item)),
  })
  assert.equal(feeUpdated.items.find(item => item.code === 'F')!.feeAmount, 200, '开单量翻倍，上车费跟着翻倍')
  assert.equal(feeUpdated.orderFeeAmount, 190, '没传 fees 就不该动整单费用')
  assert.equal(feeUpdated.payStatus, 0, '应付变大后应退回未结清')

  // 传空数组才是清空
  const feeCleared = updatePurchaseOrder(db, feeOrder.id, {
    date: feeUpdated.date,
    supplierId: feeUpdated.supplierId,
    supplierName: feeUpdated.supplierName,
    items: feeUpdated.items,
    fees: [],
  })
  assert.equal(feeCleared.orderFeeAmount, 0)
  assert.equal(feeCleared.fees.length, 0)

  // 作废：整单费用跟着单头留档，但不再进指标
  correctPurchaseOrderPayAmount(db, feeOrder.id, { paidAmount: 0, date: '2026-09-28', method: null })
  const feeVoided = voidPurchaseOrder(db, feeOrder.id)
  assert.equal(feeVoided.status, 'VOID')
  assert.equal(feeVoided.fees.length, feeCleared.fees.length)
  assert.equal(feeVoided.payableAmount, feeCleared.payableAmount)
  assert.equal(getPurchaseOrderStats(db, {}).payableAmount, 0, '作废的单不算应付')

  console.log('备货型采购单与提货流水测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
