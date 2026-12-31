import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  approveInbound,
  auditStockBalanceConsistency,
  createGoods,
  createPurchaseOrder,
  createPurchasePickup,
  createPurchaseReturn,
  createSupplier,
  createUser,
  deletePurchasePickup,
  ensureDefaultOrganization,
  getAnalyticsPurchase,
  getDefaultWarehouseId,
  getInboundOrder,
  getInboundOrders,
  getPendingInbound,
  getPurchaseOrder,
  getPurchaseOrderStats,
  openAppDatabase,
  payPurchaseOrder,
  reverseInboundOrder,
  setUserPermissions,
  undoPurchaseOrderPayment,
  voidPurchaseOrder,
  type AppDatabase,
} from './db'

function expectError(fn: () => unknown, pattern: string, message?: string) {
  let caught: unknown
  try { fn() } catch (error) { caught = error }
  assert.ok(caught instanceof Error, message ?? `期望抛出包含「${pattern}」的错误`)
  assert.ok(
    caught.message.includes(pattern),
    `${message ? `${message}: ` : ''}期望包含「${pattern}」，实际：${caught.message}`,
  )
}

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-po-void-reversal-'))
let db: AppDatabase | null = null

try {
  db = openAppDatabase(path.join(tempDir, 'main.db'))
  const org = ensureDefaultOrganization(db)
  const warehouseId = getDefaultWarehouseId(db)
  const approver = createUser(db, {
    username: 'auditor', displayName: '审核员', organizationId: org.id, isSystemAdmin: false,
  }, 'scrypt$fake$hash')
  setUserPermissions(db, approver.id, ['stock.inbound.approve', 'stock.outbound.create'])

  const supplier = createSupplier(db, { name: '红冲作废测试厂家', type: '厂家' })
  const goods = createGoods(db, { code: 'VOID-01', spec: '800*800', unit: '片', supplierId: supplier.id, price: 40 })

  // ── 场景 1：采购单 → 提货 → 审核入库 → 红冲入库单 → 撤销提货（回到未提货）→ 作废采购单 ──
  const order1 = createPurchaseOrder(db, {
    date: '2026-10-10',
    warehouseId,
    supplierId: supplier.id,
    supplierName: supplier.name,
    items: [{ goodsId: goods.id, code: goods.code, spec: goods.spec, unit: '片', qty: 50, price: 40 }],
  })
  const item1 = order1.items[0].id
  const afterPick = createPurchasePickup(db, { recordId: item1, date: '2026-10-10', qty: 50 })
  const pickupId = afterPick.pickups[0].id
  const inbound1 = approveInbound(db, {
    warehouseId,
    lines: [{ recordId: item1, receivedQty: 50, colorCode: 'C1' }],
  }, approver.id)
  assert.equal(inbound1.items?.[0].purchaseOrderId, order1.id)

  // 未红冲前仍禁止作废
  expectError(() => voidPurchaseOrder(db!, order1.id), '不能作废')

  const rev1 = reverseInboundOrder(db, inbound1.id, { reason: '采购单开错' }, approver.id)
  assert.equal(rev1.reversal.items?.[0].purchaseOrderId, order1.id)

  // 撤销提货，采购单回到「未提货」状态
  deletePurchasePickup(db, pickupId)
  const beforeVoid = getPurchaseOrder(db, order1.id)
  assert.equal(beforeVoid.pickedQty, 0)
  assert.equal(beforeVoid.reversedInboundCount, 1)

  // 若已付款，仍需先撤销付款才能作废
  payPurchaseOrder(db, order1.id, { amount: 2000, date: '2026-10-10', method: '现金' })
  expectError(() => voidPurchaseOrder(db!, order1.id), '请先撤销付款')
  undoPurchaseOrderPayment(db, order1.id)

  // 撤销付款后作废成功
  const voided1 = voidPurchaseOrder(db, order1.id)
  assert.equal(voided1.status, 'VOID')
  assert.equal(voided1.items.length, 1)
  assert.equal(voided1.items[0].qty, 50)
  assert.equal(voided1.reversedInboundCount, 1)

  // 作废后不再挂在待提货指标、待入库队列或采购分析里
  const stats = getPurchaseOrderStats(db, { warehouseId })
  assert.equal(stats.pendingOrders, 0)
  assert.equal(stats.totalOrders, 0)
  assert.equal(getPendingInbound(db, { warehouseId }).length, 0)
  const analytics = getAnalyticsPurchase(
    db,
    { from: '2026-10-01', to: '2026-10-31' },
    { from: '2026-09-01', to: '2026-09-30' },
    warehouseId,
  )
  assert.equal(analytics.current.orderTotalCents, 0)
  assert.equal(analytics.snapshot.pendingPickupOrderCount, 0)

  // 原入库单与红冲单仍可精确追溯到已作废的采购单，不会误判为调货记录，按采购单号也能搜到
  const orig1 = getInboundOrder(db, inbound1.id)
  const reversal1 = getInboundOrder(db, rev1.reversal.id)
  assert.deepEqual(orig1.purchaseOrders, [{ id: order1.id, orderNo: order1.orderNo }])
  assert.equal(orig1.hasDirectRecords, false)
  assert.deepEqual(reversal1.purchaseOrders, [{ id: order1.id, orderNo: order1.orderNo }])
  assert.equal(reversal1.hasDirectRecords, false)
  const searched = getInboundOrders(db, { search: order1.orderNo, docType: 'ALL', warehouseId }) as Array<{ id: number }>
  assert.deepEqual(searched.map(o => o.id).sort((a, b) => a - b), [inbound1.id, rev1.reversal.id].sort((a, b) => a - b))

  // ── 场景 2：红冲后不手工撤提货，直接作废采购单也能一并撤下提货和待入库队列 ──
  const order2 = createPurchaseOrder(db, {
    date: '2026-10-11',
    warehouseId,
    supplierId: supplier.id,
    supplierName: supplier.name,
    items: [{ goodsId: goods.id, code: goods.code, spec: goods.spec, unit: '片', qty: 30, price: 40 }],
  })
  const item2 = order2.items[0].id
  createPurchasePickup(db, { recordId: item2, date: '2026-10-11', qty: 30 })
  const inbound2 = approveInbound(db, {
    warehouseId,
    lines: [{ recordId: item2, receivedQty: 30, colorCode: 'C2' }],
  }, approver.id)
  reverseInboundOrder(db, inbound2.id, { reason: '重开采购单' }, approver.id)
  assert.equal(getPendingInbound(db, { warehouseId }).length, 1, '红冲后回到待入库队列')

  const voided2 = voidPurchaseOrder(db, order2.id)
  assert.equal(voided2.status, 'VOID')
  assert.equal(voided2.pickups.length, 1, '作废快照保留了作废时的提货记录')
  assert.equal(getPendingInbound(db, { warehouseId }).length, 0, '直接作废后待入库队列自动清空')
  assert.deepEqual(getInboundOrder(db, inbound2.id).purchaseOrders, [{ id: order2.id, orderNo: order2.orderNo }])

  // ── 场景 3：已开过采购退货单（RETURN）的入库单仍禁止作废 ──
  const order3 = createPurchaseOrder(db, {
    date: '2026-10-12',
    warehouseId,
    supplierId: supplier.id,
    supplierName: supplier.name,
    items: [{ goodsId: goods.id, code: goods.code, spec: goods.spec, unit: '片', qty: 20, price: 40 }],
  })
  const item3 = order3.items[0].id
  createPurchasePickup(db, { recordId: item3, date: '2026-10-12', qty: 20 })
  const inbound3 = approveInbound(db, {
    warehouseId,
    lines: [{ recordId: item3, receivedQty: 20, colorCode: 'C3' }],
  }, approver.id)
  const ret3 = createPurchaseReturn(db, {
    sourceOrderId: inbound3.id,
    date: '2026-10-12',
    reason: '发错货',
    lines: [{ sourceItemId: inbound3.items![0].id, qty: 20 }],
  }, approver.id)
  assert.equal(ret3.order.items?.[0].purchaseOrderId, order3.id, '退货单明细同步写入 purchase_order_id')
  expectError(() => voidPurchaseOrder(db!, order3.id), '不能作废')

  assert.deepEqual(auditStockBalanceConsistency(db), [], '全部场景库存结存一致')
  db.close()
  db = null

  // ── 场景 4：老库迁移回填 stock_inbound_items.purchase_order_id 后，红冲作废仍可追溯 ──
  const legacyPath = path.join(tempDir, 'legacy-backfill.db')
  const seeded = openAppDatabase(legacyPath)
  const legOrg = ensureDefaultOrganization(seeded)
  const legWh = getDefaultWarehouseId(seeded)
  const legApprover = createUser(seeded, {
    username: 'leg_auditor', displayName: '审核员', organizationId: legOrg.id, isSystemAdmin: false,
  }, 'scrypt$fake$hash')
  setUserPermissions(seeded, legApprover.id, ['stock.inbound.approve'])
  const legSup = createSupplier(seeded, { name: '老库厂家', type: '厂家' })
  const legGoods = createGoods(seeded, { code: 'LEG-01', spec: '600*600', unit: '片', supplierId: legSup.id, price: 25 })
  const legOrder = createPurchaseOrder(seeded, {
    date: '2026-10-01', warehouseId: legWh, supplierId: legSup.id, supplierName: legSup.name,
    items: [{ goodsId: legGoods.id, code: legGoods.code, spec: legGoods.spec, unit: '片', qty: 15, price: 25 }],
  })
  const legItem = legOrder.items[0].id
  createPurchasePickup(seeded, { recordId: legItem, date: '2026-10-01', qty: 15 })
  const legIn = approveInbound(seeded, {
    warehouseId: legWh, lines: [{ recordId: legItem, receivedQty: 15, colorCode: 'L1' }],
  }, legApprover.id)
  const legRev = reverseInboundOrder(seeded, legIn.id, { reason: '老库红冲' }, legApprover.id)
  seeded.close()

  // 模拟升级前的老库：把 purchase_order_id 清成 0，再重新打开触发 backfillInboundPurchaseOrderIds
  const raw = new Database(legacyPath)
  raw.prepare('UPDATE stock_inbound_items SET purchase_order_id = 0').run()
  raw.close()

  const migrated = openAppDatabase(legacyPath)
  assert.equal(getInboundOrder(migrated, legIn.id).items?.[0].purchaseOrderId, legOrder.id, '迁移应回填原入库单明细的 purchase_order_id')
  assert.equal(getInboundOrder(migrated, legRev.reversal.id).items?.[0].purchaseOrderId, legOrder.id, '迁移应回填红冲单明细的 purchase_order_id')
  const legVoided = voidPurchaseOrder(migrated, legOrder.id)
  assert.equal(legVoided.status, 'VOID')
  assert.deepEqual(getInboundOrder(migrated, legIn.id).purchaseOrders, [{ id: legOrder.id, orderNo: legOrder.orderNo }])
  assert.equal(getInboundOrder(migrated, legIn.id).hasDirectRecords, false)
  assert.deepEqual(getInboundOrder(migrated, legRev.reversal.id).purchaseOrders, [{ id: legOrder.id, orderNo: legOrder.orderNo }])
  assert.equal(getInboundOrder(migrated, legRev.reversal.id).hasDirectRecords, false)
  migrated.close()

  console.log('✅ 采购单全量红冲后允许作废、来源追溯与老库回填测试全部通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
