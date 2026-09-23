/**
 * M2 测试：采购入库审核流（2026-09-23 去掉「提交入库」与职责分离后重写）。
 *
 * 锁住这几条最容易在后续改动里被悄悄破坏的约束：
 * · **没有提交这一步**：记录一有可入库量就自动进队列；备货型要登记提货后才进
 * · 被驳回的记录改了关键字段才回到队列，只改付款状态不算
 * · 持审核权即可审，包括录入人自己
 * · 实收 ≠ 开单量时必须填差异原因；同一条记录不能重复过账
 * · **已入库的记录锁住**：数量/编号/色号/供应商不能改、不能删，备货型采购单同理
 * · 过账后库存 = 实收量，且结存始终等于流水 SUM
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  SUBMIT_STATUS,
  approveInbound,
  auditStockBalanceConsistency,
  bindIntendedLedger,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createPurchase,
  createPurchaseOrder,
  createPurchasePickup,
  createUser,
  deletePurchase,
  deletePurchaseOrder,
  deletePurchasePickup,
  ensureDefaultOrganization,
  getDefaultWarehouseId,
  getInboundOrder,
  getInboundOrders,
  getPendingInbound,
  getPendingInboundStats,
  getPurchaseOrder,
  getStockBalanceQty,
  openAppDatabase,
  rejectInbound,
  setUserPermissions,
  suggestLedgersByAddress,
  updatePurchase,
  updatePurchaseOrder,
  type AppDatabase,
} from './db'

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
           reject_reason, color_code, stock_status, intended_ledger_id, pay_status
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
  }
}

const inQueue = (database: AppDatabase, recordId: number) =>
  getPendingInbound(database, { status: 'pending' }).flatMap(g => g.lines).some(l => l.recordId === recordId)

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

  // 退款行（数量不为正）走采购退货，不进入库队列
  const refund = mkRecord({ qty: -20 })
  assert.equal(recordById(database, refund.id).submitStatus, SUBMIT_STATUS.DRAFT)
  assert.ok(!inQueue(database, refund.id), '退款行不该进入库队列')

  // 历史冻结的记录不会因为被改动就混进队列
  const legacy = mkRecord({ date: '2026-01-05' })
  database.prepare('UPDATE purchase_records SET submit_status = ? WHERE id = ?')
    .run(SUBMIT_STATUS.LEGACY, legacy.id)
  updatePurchase(database, legacy.id, { qty: 90 })
  assert.equal(recordById(database, legacy.id).submitStatus, SUBMIT_STATUS.LEGACY, '改动历史记录不该让它进队列')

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

  /* ── 8. 驳回 → 修正后自动回到队列 ─────────────────────────── */
  expectError(() => rejectInbound(database, [rOther.id], ''), '必须填写原因')
  rejectInbound(database, [rOther.id], '编号与实物不符')
  const rejected = recordById(database, rOther.id)
  assert.equal(rejected.submitStatus, SUBMIT_STATUS.REJECTED)
  assert.equal(rejected.rejectReason, '编号与实物不符')
  assert.equal(getPendingInbound(database, { status: 'rejected' }).length, 1, '驳回的记录要能单独筛出来')
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: rOther.id, receivedQty: 45 }] }, bob.id),
    '已被驳回',
  )

  // 只改付款状态不算修正——否则标一下「已付款」就会原样回到队列
  updatePurchase(database, rOther.id, { payStatus: 1 })
  assert.equal(recordById(database, rOther.id).submitStatus, SUBMIT_STATUS.REJECTED, '改付款状态不该解除驳回')

  // 改了编号才算修正，自动回到待审核，驳回原因清掉
  updatePurchase(database, rOther.id, { goodsId: tileB.id, code: tileB.code })
  const corrected = recordById(database, rOther.id)
  assert.equal(corrected.submitStatus, SUBMIT_STATUS.PENDING, '修正后应自动回到待审核，不需要重新提交')
  assert.equal(corrected.rejectReason, '', '回到队列时应清掉上次的驳回原因')

  /* ── 9. 入库单查询 ───────────────────────────────────────── */
  const orders = getInboundOrders(database)
  assert.ok(Array.isArray(orders))
  assert.equal(orders.length, 1)
  const detail = getInboundOrder(database, order.id)
  assert.equal(detail.items?.length, 2)
  const diffItem = detail.items?.find(item => item.code === '84301')
  assert.equal(diffItem?.diffQty, -5)
  assert.equal(diffItem?.diffReason, '破损')
  const diffOnly = getInboundOrders(database, { onlyDiff: true })
  assert.ok(Array.isArray(diffOnly) && diffOnly.length === 1, '有差异的单应能被筛出来')

  /* ── 10. 要货客户绑定 ────────────────────────────────────── */
  const customer = createDebtCustomer(database, { name: '唐老师', phone: '15826302377' })
  const ledger = createDebtLedger(database, {
    customerId: customer.id, address: '融创棠屿A区13栋1-7', recipient: '唐老师',
  })
  const suggestions = suggestLedgersByAddress(database, '融创棠屿A区13栋1-7')
  assert.equal(suggestions.length, 1)
  assert.equal(suggestions[0].exact, true, '地址完全一致的应标为精确命中')
  assert.equal(suggestLedgersByAddress(database, '融创棠屿').length, 1)
  assert.deepEqual(suggestLedgersByAddress(database, ''), [])

  bindIntendedLedger(database, rOther.id, ledger.id)
  assert.equal(recordById(database, rOther.id).intendedLedgerId, ledger.id)
  const boundLine = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === rOther.id)
  assert.equal(boundLine?.intendedCustomerName, '唐老师')
  assert.equal(boundLine?.intendedLedgerAddress, '融创棠屿A区13栋1-7')
  bindIntendedLedger(database, rOther.id, null)
  assert.equal(recordById(database, rOther.id).intendedLedgerId, null, '应能解除绑定')
  expectError(() => bindIntendedLedger(database, rOther.id, 999999), '地址账本不存在')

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
  expectError(() => updatePurchaseOrder(database, stockOrder.id, orderPayload({}, { colorCode: 'ZZ' })), '不能再改')
  expectError(
    () => updatePurchaseOrder(database, stockOrder.id, orderPayload({ supplierId: 4, supplierName: '别家' })),
    '供应商不能再改',
  )
  expectError(() => deletePurchaseOrder(database, stockOrder.id), '不能删除')

  // 第二批提 180，提满，自动进队列
  createPurchasePickup(database, { recordId: stockItemId, date: '2026-09-25', qty: 180 })
  assert.ok(inQueue(database, stockItemId), '第二批提货后应再次自动进队列')
  approveInbound(database, {
    warehouseId, lines: [{ recordId: stockItemId, receivedQty: 180, colorCode: 'A1' }],
  }, bob.id)

  const afterSecond = recordById(database, stockItemId)
  assert.equal(afterSecond.receivedQty, 300, '实收量应累加，不是覆盖')
  assert.equal(afterSecond.submitStatus, SUBMIT_STATUS.RECEIVED, '入满开单量才算已入库')
  assert.equal(getStockBalanceQty(database, tile.id, 'A1', warehouseId), 300)
  assert.deepEqual(auditStockBalanceConsistency(database), [], '分批入库后结存仍应等于流水合计')

  // 已入满的行把开单量改大，应重新打开——多订的那部分以后还要提货入库
  updatePurchaseOrder(database, stockOrder.id, orderPayload({}, { qty: 350 }))
  assert.equal(recordById(database, stockItemId).submitStatus, SUBMIT_STATUS.DRAFT, '改大开单量后应重新打开等提货')
  createPurchasePickup(database, { recordId: stockItemId, date: '2026-09-26', qty: 50 })
  assert.ok(inQueue(database, stockItemId), '多订的那部分提货后应能继续入库')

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

  // 改一下采购单（触发重新判定），那 2 片不该重新冒进队列
  updatePurchaseOrder(database, shortOrder.id, {
    date: '2026-09-27', supplierId: 5, supplierName: '华亿', remark: '改个备注',
    items: getPurchaseOrder(database, shortOrder.id).items.map(item => ({
      id: item.id, goodsId: item.goodsId, code: item.code, spec: item.spec,
      unit: item.unit, colorCode: item.colorCode, qty: item.qty, price: item.price,
    })),
  })
  assert.ok(!inQueue(database, shortAll), '已结清的短收不该因为改单重新进队列')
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

  console.log('M2 采购入库审核流测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
