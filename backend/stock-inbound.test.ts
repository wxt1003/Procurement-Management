/**
 * M2 测试：采购入库审核流（2026-09-23 去掉「提交入库」与职责分离后重写）。
 *
 * 锁住这几条最容易在后续改动里被悄悄破坏的约束：
 * · **没有提交这一步**：记录一有可入库量就自动进队列；备货型要登记提货后才进
 * · 没有驳回（2026-09-23 去掉）；遗留的「已驳回」记录启动时放回正常流程
 * · 持审核权即可审，包括录入人自己
 * · 入库成本与进价分开：默认 = 进价 + 上车费，可改；退货/红冲按入库成本出库
 * · 色号大小写不同的对齐到已有批次，不另建一格
 * · 实收 ≠ 开单量时必须填差异原因；同一条记录不能重复过账
 * · **已入库的记录锁住**：数量/编号/色号/供应商不能改、不能删，备货型采购单同理
 * · 过账后库存 = 实收量，且结存始终等于流水 SUM
 * · 库位选填、必须在字典里；指定了就覆盖批次当前库位，没指定不清掉；用过的库位不能删
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  SUBMIT_STATUS,
  addStorageLocation,
  approveInbound,
  auditStockBalanceConsistency,
  deleteStorageLocation,
  getStockBalances,
  postStockMovement,
  isBatchDisabled,
  setBatchDisabled,
  setStockNegativePolicy,
  moveBatchLocation,
  getStorageLocationUsageMap,
  getStorageLocations,
  reorderStorageLocations,
  createGoods,
  createPurchaseReturn,
  createPurchase,
  createPurchaseOrder,
  createPurchasePickup,
  createUser,
  deletePurchase,
  deletePurchaseOrder,
  voidPurchaseOrder,
  deletePurchasePickup,
  ensureDefaultOrganization,
  getDefaultWarehouseId,
  getInboundOrder,
  getInboundOrders,
  getPendingInbound,
  getPendingInboundStats,
  getPurchaseOrder,
  getPurchaseOrders,
  getPurchases,
  getStockBalanceQty,
  openAppDatabase,
  reverseInboundOrder,
  setUserPermissions,
  updatePurchase,
  updatePurchaseOrder,
  updateWarehouse,
  type AppDatabase,
} from './db'
import { backfillPurchaseWarehouse } from './db/migrations'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-stock-inbound-'))
const dbPath = path.join(tempDir, 'inbound.db')
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string, message?: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), message ?? `期望包含「${fragment}」，实际「${error.message}」`)
    return true
  })
}

/**
 * 直查库而不是走 getPurchases：后者过滤 `order_id IS NULL`（备货型明细只在
 * 采购单视图里出现），备货型的行用它根本查不到。
 */
function recordById(database: AppDatabase, id: number) {
  const row = database.prepare(`
    SELECT id, qty, picked_qty, received_qty, order_id, submit_status,
           reject_reason, color_code, stock_status, intended_ledger_id, pay_status, warehouse_id
    FROM purchase_records WHERE id = ?
  `).get(id) as Record<string, unknown> | undefined
  assert.ok(row, `进货记录 ${id} 不存在`)
  return {
    id: Number(row.id),
    qty: Number(row.qty ?? 0),
    pickedQty: Number(row.picked_qty ?? 0),
    receivedQty: Number(row.received_qty ?? 0),
    orderId: row.order_id == null ? null : Number(row.order_id),
    submitStatus: Number(row.submit_status ?? 0),
    rejectReason: String(row.reject_reason ?? ''),
    colorCode: String(row.color_code ?? ''),
    stockStatus: Number(row.stock_status ?? 0),
    intendedLedgerId: row.intended_ledger_id == null ? null : Number(row.intended_ledger_id),
    payStatus: Number(row.pay_status ?? 0),
    warehouseId: Number(row.warehouse_id ?? 0),
  }
}

const inQueue = (database: AppDatabase, recordId: number) =>
  getPendingInbound(database).flatMap(g => g.lines).some(l => l.recordId === recordId)

try {
  console.log('--- M2 采购入库审核流测试 ---')
  db = openAppDatabase(dbPath)
  let database = db
  const warehouseId = getDefaultWarehouseId(database)

  const org = ensureDefaultOrganization(database)
  const bob = createUser(database, {
    username: 'bob', displayName: '审核员', organizationId: org.id, isSystemAdmin: false,
  }, 'scrypt$fake$hash')
  setUserPermissions(database, bob.id, ['stock.inbound.approve'])

  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  const tileB = createGoods(database, { code: '48006', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })

  const mkRecord = (over: Record<string, unknown> = {}) => createPurchase(database, {
    date: '2026-09-22', goodsId: tile.id, code: tile.code, spec: tile.spec, unit: '片',
    qty: 100, supplierId: 1, supplierName: '大竹华亿陶', price: 4.6,
    address: '融创棠屿A区13栋1-7', ...over,
  })

  /* ── 1. 没有「提交」：录入即进队列 ─────────────────────────── */
  const r1 = mkRecord()
  assert.equal(
    recordById(database, r1.id).submitStatus, SUBMIT_STATUS.PENDING,
    '直发型录入后有可入库量，应直接进入待审核，不需要人点提交',
  )
  assert.ok(inQueue(database, r1.id), '新录入的记录应立刻出现在待入库队列')
  const r1Line = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === r1.id)
  assert.equal(r1Line?.address, '融创棠屿A区13栋1-7', '调货记录带出客户地址')
  // 调货记录表格的快选「待审核」按审核状态筛（这时 stock_status 还是 0）
  assert.ok(getPurchases(database, { submitStatus: 1 }).rows.some(row => row.id === r1.id), '快选「待审核」能筛出它')
  assert.ok(!getPurchases(database, { submitStatus: 2 }).rows.some(row => row.id === r1.id))

  // 调货记录的退货行（数量为负）也进队列，单独一张退货卡片（2026-10-14，审核流程见第 20 节）。
  // 这里只看进没进队列，看完删掉，免得影响后面按组数、件数的断言
  const refund = mkRecord({ qty: -20, confirmStockShortage: true })
  assert.equal(recordById(database, refund.id).submitStatus, SUBMIT_STATUS.PENDING, '退货行录入后也进待审核')
  const refundGroup = getPendingInbound(database).find(g => g.lines.some(l => l.recordId === refund.id))
  assert.ok(refundGroup?.isReturn && refundGroup.key.endsWith('|return'), '退货行单独一组，不和同车进货混')
  assert.equal(refundGroup.lines[0].remainingQty, 20, '队列里退货量显示正数')
  deletePurchase(database, refund.id)

  // 历史冻结的记录不会因为被改动就混进队列
  const legacy = mkRecord({ date: '2026-01-05' })
  database.prepare('UPDATE purchase_records SET submit_status = ? WHERE id = ?')
    .run(SUBMIT_STATUS.LEGACY, legacy.id)
  updatePurchase(database, legacy.id, { qty: 90 })
  assert.equal(recordById(database, legacy.id).submitStatus, SUBMIT_STATUS.LEGACY, '改动历史记录不该让它进队列')
  // 调货记录只留两个状态：历史记录算「已入库」，不算「待审核」
  assert.ok(getPurchases(database, { submitStatus: 2 }).rows.some(row => row.id === legacy.id), '历史记录算已入库')
  assert.ok(!getPurchases(database, { submitStatus: 1 }).rows.some(row => row.id === legacy.id))

  /* ── 2. 待审队列按「日期 × 供应商」分组 ─────────────────── */
  const r2 = mkRecord({ goodsId: tileB.id, code: tileB.code, qty: 50 })
  const rOther = mkRecord({ date: '2026-09-23', supplierId: 2, supplierName: '尚品', qty: 45 })

  const queue = getPendingInbound(database)
  assert.equal(queue.length, 2, '两天两个供应商应分成两组')
  const group1 = queue.find(g => g.date === '2026-09-22')
  assert.ok(group1)
  assert.equal(group1.lineCount, 2, '同一天同一供应商的两行应归到一组')
  assert.equal(group1.supplierName, '大竹华亿陶')
  assert.equal(group1.totalQty, 150)
  assert.ok(group1.lines.every(l => l.brand === '路易多拉'), '待审行带出商品档案上的品牌')

  const stats = getPendingInboundStats(database)
  assert.equal(stats.groupCount, 2)
  assert.equal(stats.lineCount, 3)
  assert.equal(stats.legacyLines, 1, '被冻结的历史记录数应单独统计')
  assert.equal(stats.awaitingPickupLines, 0, '此刻没有备货型采购单')
  assert.ok(stats.cutoverDate, '切换日应能读到')

  /* ── 3. 实收 ≠ 开单量必须填差异原因 ──────────────────────── */
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: r1.id, receivedQty: 95 }] }, bob.id),
    '必须填写差异原因',
  )
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: r1.id, receivedQty: 120 }] }, bob.id),
    '超过开单量',
  )
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: r1.id, receivedQty: 0 }] }, bob.id),
    '必须大于 0',
  )

  /* ── 4. 一次只能过账同一天同一供应商 ─────────────────────── */
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [
        { recordId: r1.id, receivedQty: 100 },
        { recordId: rOther.id, receivedQty: 45 },
      ],
    }, bob.id),
    '同一天、同一供应商',
  )

  /* ── 5. 整组过账（不再有「提交人 ≠ 审核人」的限制） ──────── */
  const order = approveInbound(database, {
    warehouseId,
    lines: [
      { recordId: r1.id, receivedQty: 95, colorCode: '2605', diffReason: '破损' },
      { recordId: r2.id, receivedQty: 50, colorCode: '' },
    ],
  }, bob.id)

  assert.match(order.orderNo, /^RKD-\d{8}-\d{4}$/, '入库单号应为 RKD-YYYYMMDD-NNNN')
  assert.equal(order.itemCount, 2)
  assert.equal(order.totalQty, 145)
  assert.equal(order.diffQty, -5, '差异合计应是 -5')
  assert.equal(order.approvedBy, bob.id)

  // 库存按实收量增加，色号留空归 DF
  assert.equal(getStockBalanceQty(database, tile.id, '2605', warehouseId), 95)
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), 50)
  assert.deepEqual(auditStockBalanceConsistency(database), [], '过账后结存应等于流水合计')

  const after1 = recordById(database, r1.id)
  assert.equal(after1.submitStatus, SUBMIT_STATUS.RECEIVED)
  assert.equal(after1.receivedQty, 95)
  assert.equal(after1.stockStatus, 1, '过账后入库状态应由审核结果驱动')
  assert.equal(after1.colorCode, '2605', '审核时录的色号应写回进货记录')

  /* ── 5b. 入库成本与进价分开存 ──────────────────────────────
     进价跟供应商对账、退货退款都按它；入库成本是进了库存的钱，默认 = 进价 + 上车费。 */
  const costRow = (itemId: number) => database.prepare(
    "SELECT cost_cents FROM stock_movements WHERE source_type = 'stock_inbound_item' AND source_line_id = ?",
  ).get(itemId) as { cost_cents: number }
  const plainItem = order.items?.find(item => item.code === '84301')
  assert.equal(plainItem?.price, 4.6)
  assert.equal(plainItem?.costPrice, 4.6, '没有上车费、也没改单价时，入库成本 = 进价')
  assert.equal(costRow(plainItem!.id).cost_cents, 460)

  const feeOrder = createPurchaseOrder(database, {
    date: '2026-09-22', supplierId: 6, supplierName: '上车费供应商',
    items: [
      { goodsId: tile.id, code: tile.code, spec: tile.spec, unit: '片', qty: 210, price: 4.6, feeRate: 0.13 },
      { goodsId: tileB.id, code: tileB.code, spec: tileB.spec, unit: '片', qty: 100, price: 4.6, feeRate: 0.13 },
    ],
  })
  const [feeA, feeB] = getPurchaseOrder(database, feeOrder.id).items.map(item => item.id)
  createPurchasePickup(database, { recordId: feeA, date: '2026-09-22', qty: 210 })
  createPurchasePickup(database, { recordId: feeB, date: '2026-09-22', qty: 100 })
  const feeLine = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === feeA)
  assert.equal(feeLine?.feeRate, 0.13, '待审行要带上车费，界面据此算默认入库单价')
  assert.equal(feeLine?.price, 4.6)
  const feeOrderNo = getPurchaseOrder(database, feeOrder.id).orderNo
  assert.ok(feeOrderNo, '开好的采购单有单号')
  assert.equal(feeLine?.purchaseOrderNo, feeOrderNo, '待审行带出来源采购单号')
  assert.equal(feeLine?.address, '', '采购单明细没有调货地址，为空串')
  assert.ok(
    getPendingInbound(database, { search: feeOrderNo }).flatMap(g => g.lines).some(l => l.recordId === feeA),
    '待审队列能按采购单号搜',
  )

  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: feeA, receivedQty: 210, costPrice: -1 }] }, bob.id),
    '入库单价无效',
  )
  const feeInbound = approveInbound(database, {
    warehouseId,
    lines: [
      { recordId: feeA, receivedQty: 210, colorCode: '2605' },
      // 审核人手工改了单价（比如把运费摊进去），按分取整
      { recordId: feeB, receivedQty: 100, colorCode: 'X2', costPrice: 4.8491 },
    ],
  }, bob.id)
  const [feeItemA, feeItemB] = feeInbound.items!
  assert.equal(feeItemA.price, 4.6, '进价不变')
  assert.equal(feeItemA.costPrice, 4.73, '没传单价时入库成本 = 进价 4.60 + 上车费 0.13')
  assert.equal(costRow(feeItemA.id).cost_cents, 473, '库存流水记的是入库成本，不是进价')
  assert.equal(feeItemB.costPrice, 4.85, '手工单价按分取整')
  const feeInboundRow = getInboundOrder(database, feeInbound.id)
  assert.deepEqual(feeInboundRow.purchaseOrders, [{ id: feeOrder.id, orderNo: feeOrderNo }], '入库单带出来源采购单')
  assert.equal(feeInboundRow.hasDirectRecords, false)
  assert.ok(
    (getInboundOrders(database, { search: feeOrderNo }) as Array<{ id: number }>).some(row => row.id === feeInbound.id),
    '入库单历史能按来源采购单号搜',
  )
  assert.equal(costRow(feeItemB.id).cost_cents, 485)

  // 采购退货：退款按进价，出库成本按入库成本
  const ret = createPurchaseReturn(database, {
    sourceOrderId: feeInbound.id, date: '2026-09-22', reason: '破损',
    lines: [{ sourceItemId: feeItemA.id, qty: 10 }],
  }, bob.id)
  const retItem = getInboundOrder(database, ret.order.id).items![0]
  assert.equal(retItem.price, 4.6, '退给供应商的钱按进价')
  assert.equal(retItem.costPrice, 4.73)
  assert.equal(costRow(retItem.id).cost_cents, 473, '退货出库按入库成本冲减库存价值')

  /* ── 6. 不能重复过账 ─────────────────────────────────────── */
  expectError(
    () => approveInbound(database, {
      warehouseId, lines: [{ recordId: r1.id, receivedQty: 95, diffReason: '破损' }],
    }, bob.id),
    '已入库',
  )
  assert.equal(getPendingInbound(database).length, 1, '过账后只剩另一个供应商那组')

  /* ── 7. 已入库的记录锁住 ───────────────────────────────────
     库存流水已经按原值记过账了，改了或删了两边就再也对不上。 */
  expectError(() => updatePurchase(database, r1.id, { qty: 80 }), '不能再修改', '已入库后不能改数量')
  expectError(() => updatePurchase(database, r1.id, { colorCode: '9999' }), '色号')
  expectError(() => updatePurchase(database, r1.id, { goodsId: tileB.id, code: tileB.code }), '不能再修改')
  expectError(() => updatePurchase(database, r1.id, { supplierId: 2, supplierName: '尚品' }), '供应商')
  expectError(() => deletePurchase(database, r1.id), '不能删除', '已入库的记录不能删')

  // 付款、备注照常能改——那是入库之后才发生的事
  updatePurchase(database, r1.id, { payStatus: 1, payAmount: 437, payDate: '2026-09-24', remark: '已结' })
  assert.equal(recordById(database, r1.id).payStatus, 1)

  // 前端整行提交时会把没改的关键字段原样带上，不能因此被拦
  updatePurchase(database, r1.id, {
    goodsId: tile.id, code: tile.code, spec: tile.spec, unit: '片',
    qty: 100, colorCode: '2605', supplierId: 1, supplierName: '大竹华亿陶', remark: '整行保存',
  })
  // 色号 DF 与留空是同一个值，也不该被当成改动
  updatePurchase(database, r2.id, { colorCode: '' })

  // 还没入库的记录可以随便删
  const scratch = mkRecord({ qty: 7 })
  deletePurchase(database, scratch.id)

  /* ── 9. 入库单查询 ───────────────────────────────────────── */
  const orders = getInboundOrders(database)
  assert.ok(Array.isArray(orders))
  assert.equal(orders.length, 2, '两张入库单（退货单默认不混进来）')
  const orderRow = orders.find(row => row.id === order.id)!
  assert.equal(orderRow.itemSummaries?.length, orderRow.itemCount, '入库单历史列表应返回与行数一致的商品摘要明细')
  assert.deepEqual(
    orderRow.itemSummaries?.map(item => item.code),
    [tile.code, tileB.code],
    '入库单历史商品摘要按明细录入顺序返回商品编号',
  )
  const detail = getInboundOrder(database, order.id)
  assert.equal(detail.items?.length, 2)
  assert.equal(detail.itemSummaries?.length, 2)
  assert.deepEqual(detail.purchaseOrders, [], '调货记录没有采购单号')
  assert.equal(detail.hasDirectRecords, true, '调货记录入的库要标出来')
  const diffItem = detail.items?.find(item => item.code === '84301')
  assert.equal(diffItem?.diffQty, -5)
  assert.equal(diffItem?.diffReason, '破损')
  assert.equal(diffItem?.costPrice, 4.6)
  const diffOnly = getInboundOrders(database, { onlyDiff: true })
  assert.ok(Array.isArray(diffOnly) && diffOnly.length === 1, '有差异的单应能被筛出来')
  // 按仓库筛：前端固定传顶栏的当前仓库。入库单都在默认仓库，换一个空仓库就一张都没有
  const otherWarehouseId = Number(database.prepare(
    "INSERT INTO warehouses (name, is_default, is_active, created_at) VALUES ('测试二仓', 0, 1, '2026-10-05 00:00:00')",
  ).run().lastInsertRowid)
  assert.equal((getInboundOrders(database, { warehouseId }) as unknown[]).length, 2, '本仓库的入库单都在')
  assert.equal((getInboundOrders(database, { warehouseId: otherWarehouseId }) as unknown[]).length, 0, '别的仓库看不到')

  // 按审核时间范围筛（入库单历史的「审核时间」），按审核那天的日期比、含两端
  const approvedDay = (getInboundOrders(database, { warehouseId }) as Array<{ approvedAt: string }>)[0].approvedAt.slice(0, 10)
  assert.equal(
    (getInboundOrders(database, { warehouseId, approvedFrom: approvedDay, approvedTo: approvedDay }) as unknown[]).length, 2,
    '当天审核的都在',
  )
  assert.equal((getInboundOrders(database, { warehouseId, approvedTo: '2000-01-01' }) as unknown[]).length, 0, '审核时间早于范围的不在')
  assert.equal((getInboundOrders(database, { warehouseId, approvedFrom: '2999-01-01' }) as unknown[]).length, 0, '审核时间晚于范围的不在')

  /* ── 11. 无效入参 ────────────────────────────────────────── */
  expectError(() => approveInbound(database, { warehouseId, lines: [] }, bob.id), '没有要入库的明细')
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ receivedQty: 1 }] }, bob.id),
    '必须关联进货记录',
  )

  /* ── 12. 备货型：登记提货即进队列，可分批 ──────────────────
     直发型货随单到，上限是开单量；备货型向供应商开单后分批提货，
     **只有提到手的货才能入库**，上限是「已提货 − 已入库」。 */
  const stockOrder = createPurchaseOrder(database, {
    date: '2026-09-24', supplierId: 3, supplierName: '豪仁',
    items: [{ goodsId: tile.id, code: tile.code, spec: tile.spec, unit: '片', qty: 300, price: 4.6 }],
  })
  const stockItemId = getPurchaseOrder(database, stockOrder.id).items[0].id

  // 一片都没提，不进队列——货还在供应商那儿
  assert.equal(recordById(database, stockItemId).submitStatus, SUBMIT_STATUS.DRAFT)
  assert.ok(!inQueue(database, stockItemId), '没提货就进队列的话，库存会凭空多出来')
  assert.equal(getPendingInboundStats(database).awaitingPickupLines, 1, '等提货的行要单独统计，用来解释队列为什么空')

  // 第一批提 120 → 自动进队列
  createPurchasePickup(database, { recordId: stockItemId, date: '2026-09-24', qty: 120 })
  assert.equal(recordById(database, stockItemId).submitStatus, SUBMIT_STATUS.PENDING, '登记提货后应自动进入待审核')
  assert.ok(inQueue(database, stockItemId))

  // 上限是已提货量 120，不是开单量 300
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: stockItemId, receivedQty: 200 }] }, bob.id),
    '超过本次可入库量',
  )
  const firstInbound = approveInbound(database, {
    warehouseId, lines: [{ recordId: stockItemId, receivedQty: 120, colorCode: 'A1' }],
  }, bob.id)
  assert.equal(firstInbound.totalQty, 120)
  assert.equal(getStockBalanceQty(database, tile.id, 'A1', warehouseId), 120)

  // 没入满开单量，本批审完后离开队列，等下批提货
  const afterFirst = recordById(database, stockItemId)
  assert.equal(afterFirst.receivedQty, 120)
  assert.equal(afterFirst.submitStatus, SUBMIT_STATUS.DRAFT, '本批审完后应离开队列，等下次提货')
  assert.ok(!inQueue(database, stockItemId))

  // 已入库的备货型明细：撤销提货不能让已提量低于已入库量
  const firstPickupId = getPurchaseOrder(database, stockOrder.id).pickups[0].id
  expectError(() => deletePurchasePickup(database, firstPickupId), '少于已入库量')

  // 已入库的明细不能改编号/色号，整张采购单不能删、不能换供应商
  const orderItems = () => getPurchaseOrder(database, stockOrder.id).items
  const orderPayload = (over: Record<string, unknown> = {}, itemOver: Record<string, unknown> = {}) => ({
    date: '2026-09-24', supplierId: 3, supplierName: '豪仁', ...over,
    items: orderItems().map(item => ({
      id: item.id, goodsId: item.goodsId, code: item.code, spec: item.spec,
      unit: item.unit, colorCode: item.colorCode, qty: item.qty, price: item.price, ...itemOver,
    })),
  })
  // 已开单的采购单整张锁定（2026-10-14），改色号、换供应商都在入口被拦下
  expectError(() => updatePurchaseOrder(database, stockOrder.id, orderPayload({}, { colorCode: 'ZZ' })), '已开单')
  expectError(
    () => updatePurchaseOrder(database, stockOrder.id, orderPayload({ supplierId: 4, supplierName: '别家' })),
    '已开单',
  )
  expectError(() => deletePurchaseOrder(database, stockOrder.id), '不能删除')
  expectError(() => voidPurchaseOrder(database, stockOrder.id), '不能作废', '有货入库的采购单不能作废')

  // 第二批提 180，提满，自动进队列
  createPurchasePickup(database, { recordId: stockItemId, date: '2026-09-25', qty: 180 })
  assert.ok(inQueue(database, stockItemId), '第二批提货后应再次自动进队列')
  const secondLine = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === stockItemId)
  assert.ok(
    secondLine?.batches.some(b => b.colorCode === 'A1' && b.qty === 120),
    '待审行要带出这个编号现有的批次，审核时选并入哪一批',
  )
  // 录成小写 a1：库存里已有 A1，应并进去，而不是再建一个 a1 批次
  approveInbound(database, {
    warehouseId, lines: [{ recordId: stockItemId, receivedQty: 180, colorCode: 'a1' }],
  }, bob.id)
  assert.equal(getStockBalanceQty(database, tile.id, 'a1', warehouseId), 0, '不该多出小写的 a1 批次')
  assert.equal(recordById(database, stockItemId).colorCode, 'A1', '写回进货记录的也是库存里的写法')

  const afterSecond = recordById(database, stockItemId)
  assert.equal(afterSecond.receivedQty, 300, '实收量应累加，不是覆盖')
  assert.equal(afterSecond.submitStatus, SUBMIT_STATUS.RECEIVED, '入满开单量才算已入库')
  assert.equal(getStockBalanceQty(database, tile.id, 'A1', warehouseId), 300)
  assert.deepEqual(auditStockBalanceConsistency(database), [], '分批入库后结存仍应等于流水合计')

  // 已开单的采购单不能再改开单量（以前改大会重新打开，2026-10-14 起锁定，多订的另开一张单）
  expectError(() => updatePurchaseOrder(database, stockOrder.id, orderPayload({}, { qty: 350 })), '已开单')
  assert.equal(recordById(database, stockItemId).submitStatus, SUBMIT_STATUS.RECEIVED, '被拦下后仍是已入库')

  /* ── 12a. 红冲按原单的入库成本冲回 ────────────────────────── */
  // 单独开一张，免得红冲改动后面几段要用的记录
  const toReverse = mkRecord({ date: '2026-09-26', supplierId: 7, supplierName: '红冲测试', qty: 20 })
  const reverseSource = approveInbound(database, {
    warehouseId, lines: [{ recordId: toReverse.id, receivedQty: 20, colorCode: 'R1', costPrice: 5 }],
  }, bob.id)
  const reversal = reverseInboundOrder(database, reverseSource.id, { reason: '测试红冲' }, bob.id)
  const revItem = getInboundOrder(database, reversal.reversal.id).items![0]
  assert.equal(revItem.price, 4.6)
  assert.equal(revItem.costPrice, 5, '冲销行沿用原单的入库成本')
  assert.equal(costRow(revItem.id).cost_cents, 500, '红冲按原单入库成本冲回，不按进价')
  assert.deepEqual(auditStockBalanceConsistency(database), [], '红冲后结存仍应等于流水合计')

  /* ── 12a'. 红冲后进货记录回到待审核：解锁可修改、未付款也可删除，或重新审核入库 ── */
  const reversedRecord = recordById(database, toReverse.id)
  assert.equal(reversedRecord.receivedQty, 0, '这张单的实收减回去')
  assert.equal(reversedRecord.submitStatus, SUBMIT_STATUS.PENDING, '调货记录回到待审核')
  assert.equal(reversedRecord.stockStatus, 0, '入库状态回到未入库')
  assert.ok(inQueue(database, toReverse.id), '待审核卡片恢复')
  assert.equal(getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === toReverse.id)?.remainingQty, 20)
  updatePurchase(database, toReverse.id, { qty: 18 })
  assert.equal(recordById(database, toReverse.id).qty, 18, '记录解锁，开错的数量可以改')
  // 录错并已红冲的调货记录：已付款时先拦截，撤销付款后允许删除，且原入库单与红冲单快照及「调货记录」来源不受影响
  const toDeleteAfterReverse = mkRecord({ date: '2026-09-25', supplierId: 7, supplierName: '红冲后删除测试', qty: 12 })
  const revDeleteIn = approveInbound(database, {
    warehouseId, lines: [{ recordId: toDeleteAfterReverse.id, receivedQty: 12, colorCode: 'RD1' }],
  }, bob.id)
  const revDeleteRes = reverseInboundOrder(database, revDeleteIn.id, { reason: '录错整单作废' }, bob.id)
  assert.ok(inQueue(database, toDeleteAfterReverse.id), '红冲后回到待审队列')
  updatePurchase(database, toDeleteAfterReverse.id, { payStatus: 1, payAmount: 55.2, payDate: '2026-09-25', payMethod: '现金' })
  expectError(() => deletePurchase(database, toDeleteAfterReverse.id), '已付款，不能删除')
  updatePurchase(database, toDeleteAfterReverse.id, { payStatus: 0, payAmount: null, payDate: null, payMethod: null })
  deletePurchase(database, toDeleteAfterReverse.id)
  assert.ok(!inQueue(database, toDeleteAfterReverse.id), '删除后从待审队列消失')
  const origAfterDel = getInboundOrder(database, revDeleteIn.id)
  const revAfterDel = getInboundOrder(database, revDeleteRes.reversal.id)
  assert.equal(origAfterDel.hasDirectRecords, true, '删除调货记录后，原已红冲入库单仍显示来源为调货记录')
  assert.equal(revAfterDel.hasDirectRecords, true, '删除调货记录后，红冲单仍显示来源为调货记录')
  assert.equal(origAfterDel.items?.[0].receivedQty, 12, '原入库单快照完整保留')
  assert.equal(revAfterDel.items?.[0].receivedQty, 12, '红冲单快照完整保留')
  assert.deepEqual(auditStockBalanceConsistency(database), [], '红冲后删除调货记录不影响库存一致性')
  // 重新审核，这次少收 3 片：短收记下来；再红冲一次，短收也要减回去
  const reapproved = approveInbound(database, {
    warehouseId, lines: [{ recordId: toReverse.id, receivedQty: 15, colorCode: 'R1', diffReason: '破损' }],
  }, bob.id)
  assert.equal(recordById(database, toReverse.id).submitStatus, SUBMIT_STATUS.RECEIVED, '重新审核后已入库')
  const shortOf = (id: number) => Number((database.prepare('SELECT short_qty FROM purchase_records WHERE id = ?').get(id) as { short_qty: number }).short_qty)
  assert.equal(shortOf(toReverse.id), 3)
  reverseInboundOrder(database, reapproved.id, { reason: '测试红冲' }, bob.id)
  assert.equal(shortOf(toReverse.id), 0, '这次审核结清的短收一并减回去')
  assert.equal(getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === toReverse.id)?.remainingQty, 18,
    '应收回到开单量，不是只剩没收的那 3 片')
  approveInbound(database, { warehouseId, lines: [{ recordId: toReverse.id, receivedQty: 18, colorCode: 'R1' }] }, bob.id)
  assert.equal(recordById(database, toReverse.id).submitStatus, SUBMIT_STATUS.RECEIVED)
  assert.equal(getStockBalanceQty(database, tile.id, 'R1', warehouseId), 18, '两次红冲、三次入库后库存 = 最后一次的 18')
  assert.deepEqual(auditStockBalanceConsistency(database), [], '反复红冲、重审后结存仍等于流水合计')

  /* ── 12a''. 备货型分批入库，只红冲其中一批：只减那一批的量 ── */
  const partOrder = createPurchaseOrder(database, {
    date: '2026-09-26', supplierId: 8, supplierName: '分批红冲',
    items: [{ goodsId: tileB.id, code: tileB.code, spec: tileB.spec, unit: '片', qty: 100, price: 4.6 }],
  })
  const partItem = getPurchaseOrder(database, partOrder.id).items[0].id
  createPurchasePickup(database, { recordId: partItem, date: '2026-09-26', qty: 60 })
  approveInbound(database, { warehouseId, lines: [{ recordId: partItem, receivedQty: 60, colorCode: 'P1' }] }, bob.id)
  createPurchasePickup(database, { recordId: partItem, date: '2026-09-27', qty: 40 })
  const partSecond = approveInbound(database, {
    warehouseId, lines: [{ recordId: partItem, receivedQty: 35, colorCode: 'P1', diffReason: '少发' }],
  }, bob.id)
  assert.equal(recordById(database, partItem).submitStatus, SUBMIT_STATUS.RECEIVED, '入 95 + 短收 5 = 开单 100')
  reverseInboundOrder(database, partSecond.id, { reason: '测试红冲' }, bob.id)
  const partAfter = recordById(database, partItem)
  assert.equal(partAfter.receivedQty, 60, '第一批的 60 留着')
  assert.equal(shortOf(partItem), 0, '第二批结清的短收 5 减回去')
  assert.equal(partAfter.submitStatus, SUBMIT_STATUS.PENDING, '第二批提的 40 回到待审核')
  assert.equal(getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === partItem)?.remainingQty, 40)
  assert.equal(getStockBalanceQty(database, tileB.id, 'P1', warehouseId), 60)
  expectError(() => voidPurchaseOrder(database, partOrder.id), '不能作废', '还有第一批入着库，不能作废')
  approveInbound(database, { warehouseId, lines: [{ recordId: partItem, receivedQty: 40, colorCode: 'P1' }] }, bob.id)
  assert.equal(recordById(database, partItem).submitStatus, SUBMIT_STATUS.RECEIVED)

  // 全部入库都红冲掉了（已入库量回到 0）：允许作废采购单，且原入库单与红冲单仍通过 purchase_order_id 追溯到本采购单
  const allBackOrder = createPurchaseOrder(database, {
    date: '2026-09-26', supplierId: 8, supplierName: '分批红冲',
    items: [{ goodsId: tileB.id, code: tileB.code, spec: tileB.spec, unit: '片', qty: 10, price: 4.6 }],
  })
  const allBackItem = getPurchaseOrder(database, allBackOrder.id).items[0].id
  createPurchasePickup(database, { recordId: allBackItem, date: '2026-09-26', qty: 10 })
  const allBackIn = approveInbound(database, { warehouseId, lines: [{ recordId: allBackItem, receivedQty: 10, colorCode: 'P1' }] }, bob.id)
  const allBackRev = reverseInboundOrder(database, allBackIn.id, { reason: '测试红冲' }, bob.id)
  assert.equal(recordById(database, allBackItem).receivedQty, 0)
  const allBackVoided = voidPurchaseOrder(database, allBackOrder.id)
  assert.equal(allBackVoided.status, 'VOID', '全部入库单红冲且未付款的采购单应允许作废')
  assert.equal(allBackVoided.reversedInboundCount, 1)
  assert.ok(!inQueue(database, allBackItem), '作废后不再停留在待入库审核队列')
  const origAfterVoid = getInboundOrder(database, allBackIn.id)
  const revAfterVoid = getInboundOrder(database, allBackRev.reversal.id)
  assert.deepEqual(origAfterVoid.purchaseOrders, [{ id: allBackOrder.id, orderNo: allBackOrder.orderNo }], '作废后原已红冲入库单仍可追溯到原采购单')
  assert.equal(origAfterVoid.hasDirectRecords, false, '作废后的采购单入库单不应误判为调货记录')
  assert.deepEqual(revAfterVoid.purchaseOrders, [{ id: allBackOrder.id, orderNo: allBackOrder.orderNo }], '作废后红冲单仍可追溯到原采购单')
  assert.equal(revAfterVoid.hasDirectRecords, false, '作废后的采购单红冲单不应误判为调货记录')
  const searchedByPo = getInboundOrders(database, { search: allBackOrder.orderNo, docType: 'ALL' }) as Array<{ id: number }>
  assert.deepEqual(searchedByPo.map(o => o.id).sort((a, b) => a - b), [allBackIn.id, allBackRev.reversal.id].sort((a, b) => a - b), '按已作废采购单号仍可搜到原入库单和红冲单')
  assert.deepEqual(auditStockBalanceConsistency(database), [], '红冲后作废采购单不影响库存一致性')

  /* ── 12b. 短收当场结清，不挂在「已提 − 已入」里 ───────────────
     用户实测发现：提 140 收 138（破损）后，这一行永远停在「等下批提货」，
     可提货量早就是 0，没有下一批了。差额必须在审核时结清。 */
  const shortOrder = createPurchaseOrder(database, {
    date: '2026-09-27', supplierId: 5, supplierName: '华亿',
    items: [
      { goodsId: tileB.id, code: tileB.code, spec: tileB.spec, unit: '片', qty: 140, price: 4.6 },
      { goodsId: tile.id, code: tile.code, spec: tile.spec, unit: '片', qty: 300, price: 4.6 },
    ],
  })
  const [shortAll, shortPart] = getPurchaseOrder(database, shortOrder.id).items.map(item => item.id)
  const shortRow = (id: number) => database.prepare(
    'SELECT received_qty, short_qty, submit_status FROM purchase_records WHERE id = ?',
  ).get(id) as { received_qty: number; short_qty: number; submit_status: number }

  // 一次提完 140，审核只收 138
  createPurchasePickup(database, { recordId: shortAll, date: '2026-09-27', qty: 140 })
  approveInbound(database, {
    warehouseId, lines: [{ recordId: shortAll, receivedQty: 138, diffReason: '破损' }],
  }, bob.id)
  assert.equal(shortRow(shortAll).short_qty, 2, '短收的 2 片应当场结清')
  assert.equal(
    shortRow(shortAll).submit_status, SUBMIT_STATUS.RECEIVED,
    '入库 138 + 短收 2 = 开单 140，应该了结为已入库，而不是停在「等下批提货」',
  )
  assert.equal(getPurchaseOrder(database, shortOrder.id).items[0].inboundableQty, 0, '采购单上不该再显示有可入库量')

  // 那 2 片不该再冒进队列
  assert.ok(!inQueue(database, shortAll), '已结清的短收不该重新进队列')
  assert.equal(shortRow(shortAll).submit_status, SUBMIT_STATUS.RECEIVED)

  // 分批：提 100 收 90，再提 50——第二批可入库量应是 50，不是 60
  createPurchasePickup(database, { recordId: shortPart, date: '2026-09-27', qty: 100 })
  approveInbound(database, {
    warehouseId, lines: [{ recordId: shortPart, receivedQty: 90, diffReason: '少发' }],
  }, bob.id)
  assert.equal(shortRow(shortPart).short_qty, 10)
  assert.equal(shortRow(shortPart).submit_status, SUBMIT_STATUS.DRAFT, '还有 200 没提，等下一批')
  createPurchasePickup(database, { recordId: shortPart, date: '2026-09-28', qty: 50 })
  const secondBatch = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === shortPart)
  assert.equal(secondBatch?.remainingQty, 50, '上一批短收的 10 片不该并进这一批的应收量')

  // 直发型短收同样记下来（界面不显示，入库单详情里有差异），状态照常是已入库
  const shortDirect = mkRecord({ date: '2026-09-27', qty: 100 })
  approveInbound(database, {
    warehouseId, lines: [{ recordId: shortDirect.id, receivedQty: 50, diffReason: '色号不符' }],
  }, bob.id)
  assert.equal(shortRow(shortDirect.id).short_qty, 50)
  assert.equal(shortRow(shortDirect.id).submit_status, SUBMIT_STATUS.RECEIVED)

  /* ── 13. 存量草稿一次性迁移进队列 ──────────────────────────
     去掉提交那天，库里还有几条卡在草稿里的记录，要一次性放进队列。
     只跑一次：否则每次启动都会把备货型本批少收的量反复塞回队列。 */
  const stale = mkRecord({ qty: 12 })
  database.prepare('UPDATE purchase_records SET submit_status = 0 WHERE id = ?').run(stale.id)
  database.prepare("DELETE FROM app_settings WHERE key = 'inbound_auto_queue_migrated'").run()
  database.close()
  db = openAppDatabase(dbPath)
  database = db
  assert.equal(recordById(database, stale.id).submitStatus, SUBMIT_STATUS.PENDING, '存量草稿应被迁移进队列')

  const stale2 = mkRecord({ qty: 13 })
  database.prepare('UPDATE purchase_records SET submit_status = 0 WHERE id = ?').run(stale2.id)
  database.close()
  db = openAppDatabase(dbPath)
  database = db
  assert.equal(
    recordById(database, stale2.id).submitStatus, SUBMIT_STATUS.DRAFT,
    '迁移只跑一次，之后启动不该再扫',
  )

  /* ── 14. 短收回填：加列之前审过的记录 ─────────────────────
     模拟生产库里的 551：短收只记在入库单明细上，进货记录没结清，停在 0。 */
  database.prepare('UPDATE purchase_records SET short_qty = 0, submit_status = 0 WHERE id = ?').run(shortAll)
  database.prepare('UPDATE purchase_records SET short_qty = 0 WHERE id = ?').run(shortDirect.id)
  database.prepare("DELETE FROM app_settings WHERE key = 'inbound_short_qty_backfilled'").run()
  database.close()
  db = openAppDatabase(dbPath)
  database = db
  assert.equal(shortRow(shortAll).short_qty, 2, '应从入库单明细的差异回填短收')
  assert.equal(shortRow(shortAll).submit_status, SUBMIT_STATUS.RECEIVED, '回填后备货型应了结为已入库')
  assert.equal(shortRow(shortDirect.id).short_qty, 50)
  assert.equal(shortRow(shortDirect.id).submit_status, SUBMIT_STATUS.RECEIVED, '直发型状态不受影响')
  // 没有短收的记录不该被动到
  assert.equal(shortRow(stockItemId).short_qty, 0, '全额入库的行不该被回填出短收')

  /* ── 15. 驳回下线：遗留的「已驳回」记录启动时放回正常流程 ──
     驳回接口没了，status=3 的记录既不在队列里、也没有地方再让它回来。 */
  const stuck = mkRecord({ qty: 14 })
  database.prepare("UPDATE purchase_records SET submit_status = 3, reject_reason = '编号不符' WHERE id = ?").run(stuck.id)
  assert.ok(!inQueue(database, stuck.id), '驳回状态的记录不在队列里')
  database.close()
  db = openAppDatabase(dbPath)
  database = db
  const released = recordById(database, stuck.id)
  assert.equal(released.submitStatus, SUBMIT_STATUS.PENDING, '启动时应放回待审核')
  assert.equal(released.rejectReason, '', '驳回原因一并清掉')

  /* ── 16. 库位：字典维护，入库时选填 ──────────────────────────
     记在入库明细上，同时记进批次的库位分布；没指定放进最近进货的那一处。
     同色号入到别的库位单独记一处，不再把整批的库位改过去（2026-10-23）。 */
  addStorageLocation(database, 'A-01')
  addStorageLocation(database, 'B-02')
  expectError(() => addStorageLocation(database, ' A-01 '), '已存在')
  expectError(() => addStorageLocation(database, '  '), '不能为空')
  assert.deepEqual(reorderStorageLocations(database, ['B-02', 'A-01']), ['B-02', 'A-01'])
  assert.deepEqual(getStorageLocations(database), ['B-02', 'A-01'])

  const locDate = '2026-09-29'
  const loc1 = mkRecord({ date: locDate, supplierId: 8, supplierName: '库位测试', qty: 10 })
  expectError(
    () => approveInbound(database, {
      warehouseId, lines: [{ recordId: loc1.id, receivedQty: 10, colorCode: 'L1', location: '不存在' }],
    }, bob.id),
    '库位「不存在」不存在',
  )
  const locOrder = approveInbound(database, {
    warehouseId, lines: [{ recordId: loc1.id, receivedQty: 10, colorCode: 'L1', location: 'A-01' }],
  }, bob.id)
  assert.equal(locOrder.items![0].location, 'A-01', '库位记在入库明细上')
  const batchLocation = () => getStockBalances(database, { code: tile.code, colorCode: 'L1' })
  const locBalance = batchLocation()
  assert.ok(Array.isArray(locBalance) && locBalance[0].location === 'A-01', '库存台账能看到批次放在哪')

  // 同一批再入库，没指定库位：明细上空着，批次的库位不被清掉
  const loc2 = mkRecord({ date: locDate, supplierId: 8, supplierName: '库位测试', qty: 5 })
  const pendingLoc = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === loc2.id)
  assert.equal(
    pendingLoc?.batches.find(b => b.colorCode === 'L1')?.location, 'A-01',
    '待审行带出批次现在的库位，界面据此默认沿用',
  )
  const noLocOrder = approveInbound(database, {
    warehouseId, lines: [{ recordId: loc2.id, receivedQty: 5, colorCode: 'L1' }],
  }, bob.id)
  assert.equal(noLocOrder.items![0].location, '')
  assert.equal((batchLocation() as Array<{ location: string }>)[0].location, 'A-01', '没指定不等于搬走了')

  // 同色号入到别的库位：分开记两处，原来那处的货不跟着「搬家」
  const loc3 = mkRecord({ date: locDate, supplierId: 8, supplierName: '库位测试', qty: 3 })
  approveInbound(database, {
    warehouseId, lines: [{ recordId: loc3.id, receivedQty: 3, colorCode: 'L1', location: 'B-02' }],
  }, bob.id)
  type LocRow = { location: string; locations: Array<{ location: string; qty: number }>; qty: number }
  const locRow = () => (batchLocation() as LocRow[])[0]
  assert.deepEqual(locRow().locations, [{ location: 'A-01', qty: 15 }, { location: 'B-02', qty: 3 }], '两处各记各的数量')
  assert.equal(locRow().qty, 18, '结存总数不变')
  assert.equal(locRow().location, 'A-01(15)、B-02(3)')

  // 被入库单用过的不能删；没用过的可以删
  const usage = getStorageLocationUsageMap(database)
  assert.equal(usage['A-01'].inUse, true)
  assert.equal(usage['A-01'].batches, 1, 'A-01 上的货还在')
  assert.equal(usage['B-02'].batches, 1)
  expectError(() => deleteStorageLocation(database, 'A-01'), '不能删除')
  addStorageLocation(database, 'C-03')
  deleteStorageLocation(database, 'C-03')
  assert.deepEqual(getStorageLocations(database), ['B-02', 'A-01'])

  // 台账上挪库位：挪到已有这批货的库位要先确认合并
  const move = (from: string, to: string, qty?: number, merge = false) =>
    moveBatchLocation(database, { goodsId: tile.id, colorCode: 'L1', warehouseId, from, to, qty, merge })
  expectError(() => move('A-01', 'B-02', 5), 'B-02」已有这批货 3，挪过去后合并成 8')
  assert.deepEqual(locRow().locations, [{ location: 'A-01', qty: 15 }, { location: 'B-02', qty: 3 }], '没确认就不动')
  assert.deepEqual(move('A-01', 'B-02', 5, true), [{ location: 'A-01', qty: 10 }, { location: 'B-02', qty: 8 }], '确认后合并')
  expectError(() => move('A-01', 'B-02', 11, true), '只有 10')
  // 清掉库位 = 变成未指定；再从未指定挪回去
  assert.deepEqual(move('B-02', ''), [{ location: 'A-01', qty: 10 }, { location: '', qty: 8 }])
  assert.deepEqual(move('', 'B-02'), [{ location: 'A-01', qty: 10 }, { location: 'B-02', qty: 8 }])

  // 出库先进先出：先扣最早进货的 A-01，扣完再扣 B-02
  const fifo = postStockMovement(database, { date: locDate, type: 'SALES_OUT', goodsId: tile.id, colorCode: 'L1', qty: -12, warehouseId })
  assert.deepEqual(fifo.locationSplits, [{ location: 'A-01', qty: 10 }, { location: 'B-02', qty: 2 }], '记下从哪几处扣的')
  assert.deepEqual(locRow().locations, [{ location: 'B-02', qty: 6 }], 'A-01 扣空后不再显示')

  /* ── 17. 已出完的批次：审核时仍可选，补货回到原批次 ──────────
     结存归零时结存表会删掉那一格，但它在流水里有过账，批次选择里要有它。 */
  const l1Qty = getStockBalanceQty(database, tile.id, 'L1', warehouseId)
  postStockMovement(database, { date: locDate, type: 'SALES_OUT', goodsId: tile.id, colorCode: 'L1', qty: -l1Qty, warehouseId })
  assert.equal(getStockBalanceQty(database, tile.id, 'L1', warehouseId), 0, '前置：L1 已出完')

  const refill = mkRecord({ date: locDate, supplierId: 8, supplierName: '库位测试', qty: 6 })
  const refillLine = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === refill.id)
  const soldOutBatch = refillLine?.batches.find(b => b.colorCode === 'L1')
  assert.ok(soldOutBatch, '已出完的批次也要出现在审核的批次选择里')
  assert.equal(soldOutBatch?.qty, 0, '已出完的批次数量显示 0')
  assert.equal(soldOutBatch?.location, 'B-02', '已出完的批次带出它原来的库位，补货默认放回老地方')
  const l1Index = refillLine!.batches.findIndex(b => b.colorCode === 'L1')
  assert.ok(refillLine!.batches.slice(l1Index + 1).every(b => b.qty <= 0), '数量为 0 的批次排在有库存的后面')

  // 录入写成小写也要对齐到原批次的写法，而不是新建一个 l1
  const refillOrder = approveInbound(database, {
    warehouseId, lines: [{ recordId: refill.id, receivedQty: 6, colorCode: 'l1' }],
  }, bob.id)
  assert.equal(refillOrder.items![0].colorCode, 'L1', '补货对齐到已出完批次原来的写法')
  assert.equal(getStockBalanceQty(database, tile.id, 'L1', warehouseId), 6, '补货回到原批次')
  assert.ok(soldOutBatch?.lastInDate, '批次带出最近入库日期，批次选择按它排')

  /* ── 18. 禁用批次：这批不会再到货 ────────────────────────────
     只能禁用结存为 0 的；禁用后审核时标出来、撞上了拒绝过账；启用后恢复。 */
  expectError(() => setBatchDisabled(database, tile.id, 'L1', warehouseId, true, bob.id), '结存为 0 才能禁用')
  postStockMovement(database, { date: locDate, type: 'SALES_OUT', goodsId: tile.id, colorCode: 'L1', qty: -6, warehouseId })
  assert.equal(setBatchDisabled(database, tile.id, 'L1', warehouseId, true, bob.id), true)
  assert.equal(isBatchDisabled(database, tile.id, 'L1', warehouseId), true)
  expectError(() => setBatchDisabled(database, tile.id, 'NOPE', warehouseId, true), '没有出入库记录')

  const disabledCell = (getStockBalances(database, { code: tile.code, colorCode: 'L1', soldOut: 'all' }) as Array<{ disabled: boolean; qty: number }>)[0]
  assert.equal(disabledCell.disabled, true, '台账照常显示，带「已禁用」标记')
  assert.equal(disabledCell.qty, 0)

  const blocked = mkRecord({ date: locDate, supplierId: 8, supplierName: '库位测试', qty: 4 })
  const blockedLine = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === blocked.id)
  assert.equal(blockedLine?.batches.find(b => b.colorCode === 'L1')?.disabled, true,
    '审核行里仍带出禁用的批次（标为禁用），界面才能说清楚「撞上了禁用批次」')
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: blocked.id, receivedQty: 4, colorCode: 'l1' }] }, bob.id),
    '已禁用',
  )
  assert.equal(getStockBalanceQty(database, tile.id, 'L1', warehouseId), 0, '被拒后结存不变')

  // 已出完的格子台账上也能改库位（以前只认结存表，零结存的格子会报「没有库存记录」）
  assert.deepEqual(move('B-02', 'A-01'), [{ location: 'A-01', qty: 0 }], '已出完的只改记住的那一处')

  assert.equal(setBatchDisabled(database, tile.id, 'L1', warehouseId, false, bob.id), false, '启用不限结存')
  approveInbound(database, { warehouseId, lines: [{ recordId: blocked.id, receivedQty: 4, colorCode: 'L1' }] }, bob.id)
  assert.equal(getStockBalanceQty(database, tile.id, 'L1', warehouseId), 4, '启用后照常入库')

  /* ── 18b. 一行分放到几处（2026-10-27）────────────────────────
     各处数量之和 = 实收、库位不重复、最多 4 处；库位分布按各处分别加，红冲按各处原数量扣回。 */
  const splitRec = mkRecord({ date: locDate, supplierId: 8, supplierName: '库位测试', qty: 20 })
  const splitLine = (locations: unknown) => ({ recordId: splitRec.id, receivedQty: 20, colorCode: 'S1', locations })
  expectError(
    () => approveInbound(database, { warehouseId, lines: [splitLine([{ location: 'A-01', qty: 12 }, { location: 'B-02', qty: 5 }])] }, bob.id),
    '分放合计 17 和实收 20 对不上',
  )
  expectError(
    () => approveInbound(database, { warehouseId, lines: [splitLine([{ location: 'A-01', qty: 12 }, { location: 'A-01', qty: 8 }])] }, bob.id),
    '库位重复',
  )
  expectError(
    () => approveInbound(database, { warehouseId, lines: [splitLine([{ location: 'A-01', qty: 20 }, { location: 'B-02', qty: 0 }])] }, bob.id),
    '数量必须大于 0',
  )
  expectError(
    () => approveInbound(database, { warehouseId, lines: [splitLine(Array.from({ length: 5 }, () => ({ location: 'A-01', qty: 4 })))] }, bob.id),
    '最多分放到 4 个库位',
  )
  const splitOrder = approveInbound(database, {
    warehouseId, lines: [splitLine([{ location: 'B-02', qty: 12 }, { location: 'A-01', qty: 8 }])],
  }, bob.id)
  assert.equal(splitOrder.items!.length, 1, '分放的一行在入库单上仍是一行')
  assert.equal(splitOrder.items![0].location, 'B-02', 'location 记第一处')
  assert.deepEqual(splitOrder.items![0].locationSplits, [{ location: 'B-02', qty: 12 }, { location: 'A-01', qty: 8 }])
  const s1Locations = () => (getStockBalances(database, { code: tile.code, colorCode: 'S1', soldOut: 'all' }) as LocRow[])[0]
  assert.deepEqual(
    [...s1Locations().locations].sort((a, b) => a.location.localeCompare(b.location)),
    [{ location: 'A-01', qty: 8 }, { location: 'B-02', qty: 12 }],
    '库位分布按各处分别加',
  )
  assert.equal(s1Locations().qty, 20)
  // 之后 B-02 又进了 3：红冲按各处原数量扣回（B-02 扣 12、A-01 扣 8），B-02 剩下后进的 3。
  // 只认第一处的话会把 B-02 的 15 全扣掉、A-01 剩 3
  postStockMovement(database, { date: locDate, type: 'PURCHASE_IN', goodsId: tile.id, colorCode: 'S1', qty: 3, warehouseId, location: 'B-02' })
  reverseInboundOrder(database, splitOrder.id, { reason: '测试红冲' }, bob.id)
  assert.deepEqual(s1Locations().locations.filter(row => row.qty > 0), [{ location: 'B-02', qty: 3 }], '红冲按各处原数量扣回')
  assert.equal(s1Locations().qty, 3)

  /* ── 19. 进货按仓库分（2026-10-05）───────────────────────────
     录入时记下仓库（前端传顶栏的当前仓库），只在那个仓库的待审队列里出现、只能入到那个仓库。 */
  const defaultRecord = mkRecord({ date: '2026-10-05', supplierId: 9, supplierName: '仓库测试', qty: 3 })
  assert.equal(recordById(database, defaultRecord.id).warehouseId, warehouseId, '不传仓库落到默认仓库')
  const otherRecord = mkRecord({ date: '2026-10-05', supplierId: 9, supplierName: '仓库测试', qty: 10, warehouseId: otherWarehouseId })
  assert.equal(recordById(database, otherRecord.id).warehouseId, otherWarehouseId)
  expectError(() => mkRecord({ warehouseId: 99999 }), '仓库不存在')

  const queueIds = (wh?: number) => getPendingInbound(database, { warehouseId: wh }).flatMap(g => g.lines).map(l => l.recordId)
  assert.ok(!queueIds(warehouseId).includes(otherRecord.id), '别的仓库的进货不在本仓库的待审队列里')
  assert.ok(queueIds(otherWarehouseId).includes(otherRecord.id))
  assert.ok(!queueIds(otherWarehouseId).includes(defaultRecord.id))
  assert.equal(getPendingInboundStats(database, otherWarehouseId).lineCount, 1, '待审统计同样按仓库')
  assert.equal((getPurchases(database, { warehouseId: otherWarehouseId }).rows as Array<{ id: number }>).map(r => r.id).join(),
    String(otherRecord.id), '进货列表按仓库筛')

  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: otherRecord.id, receivedQty: 10 }] }, bob.id),
    '不能入到',
  )
  approveInbound(database, { warehouseId: otherWarehouseId, lines: [{ recordId: otherRecord.id, receivedQty: 10 }] }, bob.id)
  assert.equal(getStockBalanceQty(database, tile.id, 'DF', otherWarehouseId), 10, '入到进货记录所属的仓库')
  // 老调用不传仓库：按进货记录自己的仓库入
  const otherRecord2 = mkRecord({ date: '2026-10-05', supplierId: 9, supplierName: '仓库测试', qty: 2, warehouseId: otherWarehouseId })
  approveInbound(database, { lines: [{ recordId: otherRecord2.id, receivedQty: 2 }] }, bob.id)
  assert.equal(getStockBalanceQty(database, tile.id, 'DF', otherWarehouseId), 12, '不传仓库时按记录的仓库入')

  // 备货型：仓库记在采购单上，明细行照抄，改单新加的行也照抄
  const whOrder = createPurchaseOrder(database, {
    date: '2026-10-05', supplierId: 3, supplierName: '豪仁', warehouseId: otherWarehouseId,
    items: [{ goodsId: tile.id, code: tile.code, spec: tile.spec, unit: '片', qty: 5, price: 4.6 }],
  })
  const whOrderDetail = getPurchaseOrder(database, whOrder.id)
  assert.equal(whOrderDetail.warehouseId, otherWarehouseId)
  assert.equal(recordById(database, whOrderDetail.items[0].id).warehouseId, otherWarehouseId, '明细行照抄采购单的仓库')
  assert.ok(getPurchaseOrders(database, { warehouseId: otherWarehouseId }).rows.some(o => o.id === whOrder.id))
  assert.ok(!getPurchaseOrders(database, { warehouseId }).rows.some(o => o.id === whOrder.id), '采购单列表按仓库筛')

  // 老数据（仓库为 0）启动时回填成默认仓库
  database.prepare('UPDATE purchase_records SET warehouse_id = 0 WHERE id = ?').run(defaultRecord.id)
  backfillPurchaseWarehouse(database)
  assert.equal(recordById(database, defaultRecord.id).warehouseId, warehouseId, '老数据补成默认仓库')

  // 一店一仓（2026-10-05）：门店仓库不能停用；以前多建的仓库清空后停用，停用后不能再启用
  expectError(() => updateWarehouse(database, warehouseId, { isActive: false }), '门店仓库不能停用')
  expectError(() => updateWarehouse(database, otherWarehouseId, { isActive: false }), '批次还有结存')
  const spareId = Number(database.prepare(
    "INSERT INTO warehouses (name, is_default, is_active, created_at) VALUES ('测试三仓', 0, 1, '2026-10-05 00:00:00')",
  ).run().lastInsertRowid)
  assert.equal(updateWarehouse(database, spareId, { isActive: false }).isActive, false, '空的多余仓库可以停用')
  expectError(() => updateWarehouse(database, spareId, { isActive: true }), '停用的仓库不能再启用')

  /* ── 20. 调货记录退货（数量为负）：审核后扣库存，不然是幽灵库存（2026-10-14）──── */
  const retGoods = createGoods(database, { code: 'R2010', brand: '测试', spec: '600*600', unit: '片', price: 5 })
  const retDate = '2026-10-14'
  const mkRet = (over: Record<string, unknown>) => createPurchase(database, {
    date: retDate, goodsId: retGoods.id, code: retGoods.code, spec: retGoods.spec, unit: '片',
    supplierId: 9, supplierName: '退货测试', price: 5, colorCode: 'A1', ...over,
  })
  const retIn = mkRet({ qty: 30 })
  approveInbound(database, { warehouseId, lines: [{ recordId: retIn.id, receivedQty: 30, colorCode: 'A1', costPrice: 5.5 }] }, bob.id)
  assert.equal(getStockBalanceQty(database, retGoods.id, 'A1', warehouseId), 30)

  const retOut = mkRet({ qty: -12 })
  const retMore = mkRet({ qty: 5 })
  const retLine = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === retOut.id)
  assert.ok(retLine?.isReturn, '退货行带 isReturn')
  assert.equal(retLine.batchCosts?.A1, 5.5, '队列里给出各批次的出库成本（批次加权平均入库成本）')
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: retOut.id, receivedQty: 12 }, { recordId: retMore.id, receivedQty: 5 }] }, bob.id),
    '分开审核',
  )
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: retOut.id, receivedQty: 12, colorCode: 'Z9' }] }, bob.id),
    '退货要从已有的批次里扣',
  )
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: retOut.id, receivedQty: 13, colorCode: 'A1' }] }, bob.id),
    '超过退货量',
  )

  const retOrder = approveInbound(database, { warehouseId, lines: [{ recordId: retOut.id, receivedQty: 12, colorCode: 'A1' }] }, bob.id)
  assert.equal(retOrder.docType, 'RETURN', '生成采购退货单')
  assert.match(retOrder.orderNo, /^CGTHD-20261014-/)
  assert.equal(retOrder.reason, '调货退货')
  assert.equal(retOrder.sourceOrderId, 0, '调货退货不引用原入库单')
  assert.equal(retOrder.items?.[0].costPrice, 5.5, '出库成本按批次加权平均入库成本，不按进价')
  assert.equal(getStockBalanceQty(database, retGoods.id, 'A1', warehouseId), 18, '审核后库存扣掉退货量')
  assert.deepEqual(auditStockBalanceConsistency(database), [], '退货过账后结存仍等于流水合计')

  const retAfter = recordById(database, retOut.id)
  assert.equal(retAfter.submitStatus, SUBMIT_STATUS.RECEIVED)
  assert.equal(retAfter.receivedQty, 12, '已退出去的量记正数')
  assert.equal(retAfter.stockStatus, 2, '退货行审核后是「已退单」')
  assert.ok(!inQueue(database, retOut.id), '审核过的退货行离开队列')
  expectError(() => deletePurchase(database, retOut.id), '已入库')
  expectError(() => approveInbound(database, { warehouseId, lines: [{ recordId: retOut.id, receivedQty: 12, colorCode: 'A1' }] }, bob.id), '不能重复过账')
  assert.ok(
    (getInboundOrders(database, { docType: 'RETURN' }) as Array<{ id: number; hasDirectRecords: boolean }>)
      .some(row => row.id === retOrder.id && row.hasDirectRecords),
    '退货单出现在采购退货列表，来源是调货记录',
  )

  /* ── 21. 退货审核按多个批次（色号）分摊扣减 ────────────────────── */
  const splitRetGoods = createGoods(database, { code: 'R2020', brand: '测试', spec: '600*600', unit: '片', price: 5 })
  const mkSplitRet = (over: Record<string, unknown>) => createPurchase(database, {
    date: '2026-10-15', goodsId: splitRetGoods.id, code: splitRetGoods.code, spec: splitRetGoods.spec, unit: '片',
    supplierId: 9, supplierName: '退货测试', price: 5, colorCode: '1', ...over,
  })
  // 入库 3 个批次：色号 1 = 2 片（成本 4 元），色号 2 = 8 片（成本 6 元），色号 3 = 5 片（成本 5 元）
  const in1 = mkSplitRet({ qty: 2, colorCode: '1' })
  const in2 = mkSplitRet({ qty: 8, colorCode: '2' })
  const in3 = mkSplitRet({ qty: 5, colorCode: '3' })
  approveInbound(database, {
    warehouseId,
    lines: [
      { recordId: in1.id, receivedQty: 2, colorCode: '1', costPrice: 4 },
      { recordId: in2.id, receivedQty: 8, colorCode: '2', costPrice: 6 },
      { recordId: in3.id, receivedQty: 5, colorCode: '3', costPrice: 5 },
    ],
  }, bob.id)

  setStockNegativePolicy(database, 'FORBID')
  const ret10 = mkSplitRet({ qty: -10, colorCode: '1' })
  // 单批从色号 1 扣 10 片会被严格禁止负库存策略拦下
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: ret10.id, receivedQty: 10, colorCode: '1' }] }, bob.id),
    '库存不足',
  )
  // 各种非法分批入参校验
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [{ recordId: ret10.id, receivedQty: 10, batches: [{ colorCode: '1', qty: 2 }, { colorCode: '2', qty: 7 }] }],
    }, bob.id),
    '对不上',
  )
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [{ recordId: ret10.id, receivedQty: 10, batches: [{ colorCode: '1', qty: 5 }, { colorCode: '1', qty: 5 }] }],
    }, bob.id),
    '重复了',
  )
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [{ recordId: ret10.id, receivedQty: 10, batches: [{ colorCode: '1', qty: 2 }, { colorCode: 'NOPE', qty: 8 }] }],
    }, bob.id),
    '退货要从已有的批次里扣',
  )
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [{ recordId: ret10.id, receivedQty: 10, batches: [{ colorCode: '1', qty: 2 }, { colorCode: '', qty: 8 }] }],
    }, bob.id),
    '有批次没选',
  )
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [{ recordId: ret10.id, receivedQty: 10, batches: [{ colorCode: '1', qty: 10 }, { colorCode: '2', qty: 0 }] }],
    }, bob.id),
    '数量必须大于 0',
  )
  // 事务原子性：第一批够（1 <= 2）但第二批不够（9 > 8）时整单回滚，色号 1 结存保持 2
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [{ recordId: ret10.id, receivedQty: 10, batches: [{ colorCode: '1', qty: 1 }, { colorCode: '2', qty: 9 }] }],
    }, bob.id),
    '库存不足',
  )
  assert.equal(getStockBalanceQty(database, splitRetGoods.id, '1', warehouseId), 2, '分批失败后整单回滚，第一批不扣')
  assert.equal(getStockBalanceQty(database, splitRetGoods.id, '2', warehouseId), 8)
  assert.ok(inQueue(database, ret10.id), '回滚后仍留在待审队列')

  // 正常分批退货：色号 1 扣 2 片 + 色号 2 扣 8 片 = 10 片
  const splitRetOrder = approveInbound(database, {
    warehouseId,
    lines: [{ recordId: ret10.id, receivedQty: 10, batches: [{ colorCode: '1', qty: 2 }, { colorCode: '2', qty: 8 }] }],
  }, bob.id)
  assert.equal(splitRetOrder.docType, 'RETURN')
  assert.equal(splitRetOrder.itemCount, 2, '拆成 2 条退货单明细，每批一行')
  assert.equal(splitRetOrder.totalQty, 10)
  assert.equal(splitRetOrder.diffQty, 0)
  assert.equal(splitRetOrder.totalCost, 56, '按各批各自的加权平均成本出库：2*4 + 8*6 = 56')
  assert.equal(splitRetOrder.items?.[0].colorCode, '1')
  assert.equal(splitRetOrder.items?.[0].receivedQty, 2)
  assert.equal(splitRetOrder.items?.[0].costPrice, 4)
  assert.equal(splitRetOrder.items?.[1].colorCode, '2')
  assert.equal(splitRetOrder.items?.[1].receivedQty, 8)
  assert.equal(splitRetOrder.items?.[1].costPrice, 6)
  assert.equal(getStockBalanceQty(database, splitRetGoods.id, '1', warehouseId), 0)
  assert.equal(getStockBalanceQty(database, splitRetGoods.id, '2', warehouseId), 0)
  assert.equal(getStockBalanceQty(database, splitRetGoods.id, '3', warehouseId), 5)
  assert.deepEqual(auditStockBalanceConsistency(database), [], '多批次退货过账后结存等于流水合计')
  const ret10After = recordById(database, ret10.id)
  assert.equal(ret10After.submitStatus, SUBMIT_STATUS.RECEIVED)
  assert.equal(ret10After.receivedQty, 10)
  assert.equal(ret10After.stockStatus, 2)

  // 分批退货 + 少退差异（应退 5，实退 4：从两个批次各扣 2，差异 -1 挂差异原因）
  const in4 = mkSplitRet({ qty: 3, colorCode: 'B1' })
  approveInbound(database, { warehouseId, lines: [{ recordId: in4.id, receivedQty: 3, colorCode: 'B1', costPrice: 7 }] }, bob.id)
  const retShort = mkSplitRet({ qty: -5, colorCode: 'B1' })
  const retShortOrder = approveInbound(database, {
    warehouseId,
    lines: [{
      recordId: retShort.id,
      receivedQty: 4,
      diffReason: '破损',
      batches: [{ colorCode: 'b1', qty: 2 }, { colorCode: '3', qty: 2 }],
    }],
  }, bob.id)
  assert.equal(retShortOrder.totalQty, 4)
  assert.equal(retShortOrder.diffQty, -1, '多批次少退时整单差异精确等于 -1')
  assert.equal(retShortOrder.items?.[0].colorCode, 'B1', '分批色号同样对齐库存写法')
  assert.equal(retShortOrder.items?.[0].orderedQty, 2)
  assert.equal(retShortOrder.items?.[1].orderedQty, 3, '少退量挂在最后一条明细上满足表约束')
  assert.equal(retShortOrder.items?.[1].receivedQty, 2)
  assert.equal(retShortOrder.items?.[1].diffReason, '破损')
  assert.equal(shortOf(retShort.id), 1, '进货记录结清短退 1 片')
  assert.equal(getStockBalanceQty(database, splitRetGoods.id, 'B1', warehouseId), 1)
  assert.equal(getStockBalanceQty(database, splitRetGoods.id, '3', warehouseId), 3)
  assert.deepEqual(auditStockBalanceConsistency(database), [])

  // 非退货行传多个 batches 被拒；同 recordId 重复出现被拒
  const normalIn = mkSplitRet({ qty: 4, colorCode: '3' })
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [{ recordId: normalIn.id, receivedQty: 4, batches: [{ colorCode: '3', qty: 2 }, { colorCode: 'B1', qty: 2 }] }],
    }, bob.id),
    '只有退货行支持按多个批次扣减',
  )
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [{ recordId: normalIn.id, receivedQty: 4, colorCode: '3' }, { recordId: normalIn.id, receivedQty: 4, colorCode: '3' }],
    }, bob.id),
    '重复出现',
  )
  setStockNegativePolicy(database, 'WARN')

  /* ── 待审队列按地址搜索 ──────────────────────────────────── */
  const addrInA = mkRecord({ date: '2026-10-16', supplierId: 91, supplierName: '地址测试商A', qty: 10, address: '万科金域华府8栋2-3' })
  const addrInB = mkRecord({ date: '2026-10-16', supplierId: 91, supplierName: '地址测试商A', qty: 12, address: '龙湖春江天境3栋1-1' })
  const addrRet = mkRecord({
    date: '2026-10-16', supplierId: 91, supplierName: '地址测试商A', qty: -2,
    address: '万科金域华府8栋2-3', confirmStockShortage: true,
  })
  const addrPo = createPurchaseOrder(database, {
    date: '2026-10-16', supplierId: 92, supplierName: '地址测试商B',
    items: [{ goodsId: tile.id, code: tile.code, spec: tile.spec, unit: '片', qty: 20, price: 4.6 }],
  })
  const addrPoItemId = getPurchaseOrder(database, addrPo.id).items[0].id
  createPurchasePickup(database, { recordId: addrPoItemId, date: '2026-10-16', qty: 20 })
  // 即使历史数据里采购单明细行的 address 列有残留文字，卡片地址列也不展示它，搜索地址时不该误命中
  database.prepare('UPDATE purchase_records SET address = ? WHERE id = ?').run('万科金域华府9栋', addrPoItemId)

  const hitJinyu = getPendingInbound(database, { search: '金域华府' }).flatMap(g => g.lines).map(l => l.recordId)
  assert.ok(hitJinyu.includes(addrInA.id), '待审队列能按调货记录地址搜到待入库行')
  assert.ok(hitJinyu.includes(addrRet.id), '待审队列能按调货记录地址搜到待退货行')
  assert.ok(!hitJinyu.includes(addrInB.id), '地址不匹配的同行不被搜出')
  assert.ok(!hitJinyu.includes(addrPoItemId), '采购单明细行不展示地址，不应被地址搜索误命中')

  const hitChunjiang = getPendingInbound(database, { search: '  春江天境  ' }).flatMap(g => g.lines).map(l => l.recordId)
  assert.deepEqual(hitChunjiang, [addrInB.id], '搜索词去首尾空格后精确命中对应地址行')

  const blankSearch = getPendingInbound(database, { search: '   ' }).flatMap(g => g.lines).map(l => l.recordId)
  assert.ok(
    blankSearch.includes(addrInA.id) && blankSearch.includes(addrInB.id) && blankSearch.includes(addrPoItemId),
    '纯空白搜索词不生效，返回全部待审记录',
  )

  /* ── 已入库 / 已付款记录仍允许修改收货地址和备注说明 ───────── */
  const trackedRec = mkRecord({
    date: '2026-10-17', supplierId: 93, supplierName: '地址备注测试商', qty: 8,
    address: '原始收货地址', remark: '原始备注',
  })
  approveInbound(database, {
    warehouseId,
    lines: [{ recordId: trackedRec.id, receivedQty: 8, colorCode: 'T1', track: true }],
  }, bob.id)
  // 已入库：不能改日期、单价等核心字段，但允许改地址和备注，且同步追踪池地址
  expectError(() => updatePurchase(database, trackedRec.id, { date: '2026-10-18' }), '不能再修改')
  expectError(() => updatePurchase(database, trackedRec.id, { price: 9.9 }), '不能再修改')
  const updatedAfterInbound = updatePurchase(database, trackedRec.id, {
    address: '入库后更新地址', remark: '入库后更新备注',
  })
  assert.equal(updatedAfterInbound.address, '入库后更新地址')
  assert.equal(updatedAfterInbound.remark, '入库后更新备注')
  const trackRow = database.prepare('SELECT address FROM direct_track_pool WHERE record_id = ?').get(trackedRec.id) as { address?: string }
  assert.equal(trackRow?.address, '入库后更新地址', '已入库记录改地址时同步更新调货开单追踪池地址')

  // 手工已付款（未入库）：不能改数量、单价、日期等核心字段，但允许改地址和备注，且仍可撤销付款
  const paidOnlyRec = mkRecord({
    date: '2026-10-17', supplierId: 94, supplierName: '已付款地址测试商', qty: 6,
    address: '付款前地址', remark: '付款前备注',
  })
  updatePurchase(database, paidOnlyRec.id, { payStatus: 1, payAmount: 27.6, payDate: '2026-10-17', payMethod: '现金' })
  expectError(() => updatePurchase(database, paidOnlyRec.id, { qty: 9 }), '不能再修改')
  expectError(() => updatePurchase(database, paidOnlyRec.id, { price: 5.5 }), '不能再修改')
  expectError(() => updatePurchase(database, paidOnlyRec.id, { date: '2026-10-18' }), '不能再修改')
  const updatedAfterPay = updatePurchase(database, paidOnlyRec.id, {
    address: '已付款后更新地址', remark: '已付款后更新备注',
  })
  assert.equal(updatedAfterPay.address, '已付款后更新地址')
  assert.equal(updatedAfterPay.remark, '已付款后更新备注')
  // 手工付款撤销仍正常放行
  const revokedPay = updatePurchase(database, paidOnlyRec.id, { payStatus: 0, payAmount: null, payDate: null, payMethod: null })
  assert.equal(revokedPay.payStatus, 0)

  // 已入库 + 已付款双重锁定：同样允许修改地址和备注
  updatePurchase(database, trackedRec.id, { payStatus: 1, payAmount: 36.8, payDate: '2026-10-17', payMethod: '微信' })
  const updatedBothLocked = updatePurchase(database, trackedRec.id, {
    address: '已入库已付款最终地址', remark: '已入库已付款最终备注',
  })
  assert.equal(updatedBothLocked.address, '已入库已付款最终地址')
  assert.equal(updatedBothLocked.remark, '已入库已付款最终备注')

  console.log('M2 采购入库审核流测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
