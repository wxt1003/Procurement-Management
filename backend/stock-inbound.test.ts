/**
 * M2 测试：采购入库审核流。
 *
 * 锁住四条最容易在后续里程碑被悄悄破坏的约束：
 * · 提交人不得审核自己提交的单（与角色无关，纯 id 比对）
 * · 实收 ≠ 开单量时必须填差异原因
 * · 同一条进货记录不能重复过账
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
  countOtherApprovers,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createPurchase,
  createPurchaseOrder,
  createPurchasePickup,
  createUser,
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
  submitPurchaseForInbound,
  suggestLedgersByAddress,
  withdrawPurchaseInbound,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-stock-inbound-'))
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
    SELECT id, qty, picked_qty, received_qty, order_id, submit_status, submitted_by,
           reject_reason, color_code, stock_status, intended_ledger_id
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
    submittedBy: Number(row.submitted_by ?? 0),
    rejectReason: String(row.reject_reason ?? ''),
    colorCode: String(row.color_code ?? ''),
    stockStatus: Number(row.stock_status ?? 0),
    intendedLedgerId: row.intended_ledger_id == null ? null : Number(row.intended_ledger_id),
  }
}

try {
  console.log('--- M2 采购入库审核流测试 ---')
  db = openAppDatabase(path.join(tempDir, 'inbound.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)

  const org = ensureDefaultOrganization(database)
  const alice = createUser(database, {
    username: 'alice', displayName: '录单员', organizationId: org.id, isSystemAdmin: false,
  }, 'scrypt$fake$hash')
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

  /* ── 1. 新记录默认草稿；切换日之前的存量记录已被冻结 ────── */
  const r1 = mkRecord()
  assert.equal(recordById(database, r1.id).submitStatus, SUBMIT_STATUS.DRAFT, '新建记录应是草稿')

  // 冻结迁移在 openAppDatabase 时跑过一次，日期早于切换日的记录进不了审核流
  const legacy = mkRecord({ date: '2026-01-05' })
  database.prepare('UPDATE purchase_records SET submit_status = ? WHERE id = ?')
    .run(SUBMIT_STATUS.LEGACY, legacy.id)
  expectError(
    () => submitPurchaseForInbound(database, [legacy.id], alice.id),
    '历史记录',
    '历史冻结的记录不应能提交入库',
  )

  /* ── 2. 提交 / 撤回 ──────────────────────────────────────── */
  submitPurchaseForInbound(database, [r1.id], alice.id)
  assert.equal(recordById(database, r1.id).submitStatus, SUBMIT_STATUS.PENDING)
  assert.equal(recordById(database, r1.id).submittedBy, alice.id)

  withdrawPurchaseInbound(database, [r1.id])
  assert.equal(recordById(database, r1.id).submitStatus, SUBMIT_STATUS.DRAFT, '撤回后回到草稿')
  submitPurchaseForInbound(database, [r1.id], alice.id)

  // 退货行走采购退货单，不走入库
  const refund = mkRecord({ qty: -20 })
  expectError(() => submitPurchaseForInbound(database, [refund.id], alice.id), '数量不为正')

  /* ── 3. 待审队列按「日期 × 供应商」分组 ─────────────────── */
  const r2 = mkRecord({ goodsId: tileB.id, code: tileB.code, qty: 50 })
  const rOther = mkRecord({ date: '2026-09-23', supplierId: 2, supplierName: '尚品', qty: 45 })
  submitPurchaseForInbound(database, [r2.id, rOther.id], alice.id)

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
  // 队列空的时候界面要靠这几个数字解释「为什么空」，不能只报待审数
  assert.equal(stats.legacyLines, 1, '被冻结的历史记录数应单独统计')
  assert.equal(stats.draftLines, 0, '此刻正数草稿都已提交')
  assert.ok(stats.cutoverDate, '切换日应能读到')

  // 新录一条不提交，应计入草稿数——界面据此提示「还有 N 条可以提交」
  const draftOnly = mkRecord({ qty: 30 })
  assert.equal(getPendingInboundStats(database).draftLines, 1)
  // 退货行不算可提交的草稿
  mkRecord({ qty: -10 })
  assert.equal(getPendingInboundStats(database).draftLines, 1, '退货行不该算进可提交草稿')
  database.prepare('DELETE FROM purchase_records WHERE id = ?').run(draftOnly.id)

  /* ── 4. 职责分离：提交人不得审核自己的单 ─────────────────── */
  expectError(
    () => approveInbound(database, {
      warehouseId,
      lines: [{ recordId: r1.id, receivedQty: 100 }],
    }, alice.id),
    '不能审核自己提交的单据',
  )
  // 抛的必须是 403 而不是 422——这是权限问题不是数据问题
  assert.throws(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: r1.id, receivedQty: 100 }] }, alice.id),
    (error: Error & { statusCode?: number }) => {
      assert.equal(error.statusCode, 403)
      return true
    },
  )
  assert.equal(recordById(database, r1.id).submitStatus, SUBMIT_STATUS.PENDING, '被拒后状态不应变化')

  assert.equal(countOtherApprovers(database, alice.id), 1, 'alice 之外有 bob 可审')
  assert.equal(countOtherApprovers(database, bob.id), 0, 'bob 之外没有别人能审 bob 的单')

  /* ── 5. 实收 ≠ 开单量必须填差异原因 ──────────────────────── */
  expectError(
    () => approveInbound(database, {
      warehouseId, lines: [{ recordId: r1.id, receivedQty: 95 }],
    }, bob.id),
    '必须填写差异原因',
  )
  expectError(
    () => approveInbound(database, {
      warehouseId, lines: [{ recordId: r1.id, receivedQty: 120 }],
    }, bob.id),
    '超过开单量',
  )
  expectError(
    () => approveInbound(database, {
      warehouseId, lines: [{ recordId: r1.id, receivedQty: 0 }],
    }, bob.id),
    '必须大于 0',
  )

  /* ── 6. 一次只能过账同一天同一供应商 ─────────────────────── */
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

  /* ── 7. 整组过账 ─────────────────────────────────────────── */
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
  assert.equal(order.submittedBy, alice.id)

  // 库存按实收量增加，色号留空归 DF
  assert.equal(getStockBalanceQty(database, tile.id, '2605', warehouseId), 95)
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), 50)
  assert.deepEqual(auditStockBalanceConsistency(database), [], '过账后结存应等于流水合计')

  // 进货记录状态与实收量回写
  const after1 = recordById(database, r1.id)
  assert.equal(after1.submitStatus, SUBMIT_STATUS.RECEIVED)
  assert.equal(after1.receivedQty, 95)
  assert.equal(after1.stockStatus, 1, '过账后入库状态应由审核结果驱动')
  assert.equal(after1.colorCode, '2605', '审核时录的色号应写回进货记录')

  /* ── 8. 不能重复过账 ─────────────────────────────────────── */
  expectError(
    () => approveInbound(database, {
      warehouseId, lines: [{ recordId: r1.id, receivedQty: 95, diffReason: '破损' }],
    }, bob.id),
    '已入库',
  )
  expectError(() => submitPurchaseForInbound(database, [r1.id], alice.id), '已入库')
  expectError(() => withdrawPurchaseInbound(database, [r1.id]), '已入库')

  // 已入库的行不应再出现在队列里
  assert.equal(getPendingInbound(database).length, 1, '过账后只剩另一个供应商那组')

  /* ── 9. 驳回 ─────────────────────────────────────────────── */
  expectError(() => rejectInbound(database, [rOther.id], '', bob.id), '必须填写原因')
  expectError(
    () => rejectInbound(database, [rOther.id], '编号不符', alice.id),
    '不能处理自己提交的单据',
  )

  rejectInbound(database, [rOther.id], '编号与实物不符', bob.id)
  const rejected = recordById(database, rOther.id)
  assert.equal(rejected.submitStatus, SUBMIT_STATUS.REJECTED)
  assert.equal(rejected.rejectReason, '编号与实物不符')

  // 被驳回的仍留在队列里（等录入人处理），但不能直接过账
  const rejectQueue = getPendingInbound(database, { status: 'rejected' })
  assert.equal(rejectQueue.length, 1)
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ recordId: rOther.id, receivedQty: 45 }] }, bob.id),
    '未提交入库申请',
  )

  // 驳回后可重新提交，不产生新记录
  submitPurchaseForInbound(database, [rOther.id], alice.id)
  const resubmitted = recordById(database, rOther.id)
  assert.equal(resubmitted.submitStatus, SUBMIT_STATUS.PENDING)
  assert.equal(resubmitted.rejectReason, '', '重新提交应清掉上次的驳回原因')

  /* ── 10. 入库单查询 ──────────────────────────────────────── */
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

  /* ── 11. 要货客户绑定 ────────────────────────────────────── */
  const customer = createDebtCustomer(database, { name: '唐老师', phone: '15826302377' })
  const ledger = createDebtLedger(database, {
    customerId: customer.id, address: '融创棠屿A区13栋1-7', recipient: '唐老师',
  })

  const suggestions = suggestLedgersByAddress(database, '融创棠屿A区13栋1-7')
  assert.equal(suggestions.length, 1)
  assert.equal(suggestions[0].exact, true, '地址完全一致的应标为精确命中')
  assert.equal(suggestions[0].customerName, '唐老师')

  // 模糊也要能搜到——实测只有 33% 能精确命中，其余靠人工从候选里挑
  assert.equal(suggestLedgersByAddress(database, '融创棠屿').length, 1)
  assert.deepEqual(suggestLedgersByAddress(database, ''), [])

  bindIntendedLedger(database, rOther.id, ledger.id)
  assert.equal(recordById(database, rOther.id).intendedLedgerId, ledger.id)
  // 绑定后队列里要带出客户信息，M3 开销售单时据此预填
  const boundLine = getPendingInbound(database).flatMap(g => g.lines).find(l => l.recordId === rOther.id)
  assert.equal(boundLine?.intendedCustomerName, '唐老师')
  assert.equal(boundLine?.intendedLedgerAddress, '融创棠屿A区13栋1-7')

  bindIntendedLedger(database, rOther.id, null)
  assert.equal(recordById(database, rOther.id).intendedLedgerId, null, '应能解除绑定')
  expectError(() => bindIntendedLedger(database, rOther.id, 999999), '地址账本不存在')

  /* ── 12. 无效入参 ────────────────────────────────────────── */
  expectError(() => submitPurchaseForInbound(database, [], alice.id), '没有选中任何进货记录')
  expectError(() => submitPurchaseForInbound(database, [999999], alice.id), '进货记录不存在')
  expectError(() => approveInbound(database, { warehouseId, lines: [] }, bob.id), '没有要入库的明细')
  expectError(
    () => approveInbound(database, { warehouseId, lines: [{ receivedQty: 1 }] }, bob.id),
    '必须关联进货记录',
  )

  /* ── 13. 备货型：提货后才能入库，且可分批 ──────────────────
     直发型货随单到，上限是开单量；备货型向供应商开单后分批提货，
     **只有提到手的货才能入库**，上限是「已提货 − 已入库」。
     把上限算错的后果是能入库的比实际到货的多——库存凭空多出来。 */
  const stockOrder = createPurchaseOrder(database, {
    date: '2026-09-24', supplierId: 3, supplierName: '豪仁',
    items: [{ goodsId: tile.id, code: tile.code, spec: tile.spec, unit: '片', qty: 300, price: 4.6 }],
  })
  const stockItemId = getPurchaseOrder(database, stockOrder.id).items[0].id

  // 一片都没提，不能提交
  expectError(
    () => submitPurchaseForInbound(database, [stockItemId], alice.id),
    '尚未提货',
    '没提货就能提交入库的话，库存会凭空多出来',
  )

  // 第一批提 120
  createPurchasePickup(database, { recordId: stockItemId, date: '2026-09-24', qty: 120 })
  submitPurchaseForInbound(database, [stockItemId], alice.id)

  // 上限是已提货量 120，不是开单量 300
  expectError(
    () => approveInbound(database, {
      warehouseId, lines: [{ recordId: stockItemId, receivedQty: 200 }],
    }, bob.id),
    '超过本次可入库量',
  )

  const firstInbound = approveInbound(database, {
    warehouseId, lines: [{ recordId: stockItemId, receivedQty: 120, colorCode: 'A1' }],
  }, bob.id)
  assert.equal(firstInbound.totalQty, 120)
  assert.equal(getStockBalanceQty(database, tile.id, 'A1', warehouseId), 120)

  // 没入满开单量，状态回草稿——提下一批货后还能再提交
  const afterFirst = recordById(database, stockItemId)
  assert.equal(afterFirst.receivedQty, 120)
  assert.equal(
    afterFirst.submitStatus, SUBMIT_STATUS.DRAFT,
    '备货型还没入满开单量时应回到草稿，等下批提货后可再提交',
  )

  // 这批全入完了，没提新货就不能再提交
  expectError(() => submitPurchaseForInbound(database, [stockItemId], alice.id), '没有可入库的数量')

  // 第二批提 180，提满
  createPurchasePickup(database, { recordId: stockItemId, date: '2026-09-25', qty: 180 })
  submitPurchaseForInbound(database, [stockItemId], alice.id)
  approveInbound(database, {
    warehouseId, lines: [{ recordId: stockItemId, receivedQty: 180, colorCode: 'A1' }],
  }, bob.id)

  const afterSecond = recordById(database, stockItemId)
  assert.equal(afterSecond.receivedQty, 300, '实收量应累加，不是覆盖')
  assert.equal(afterSecond.submitStatus, SUBMIT_STATUS.RECEIVED, '入满开单量才算已入库')
  assert.equal(getStockBalanceQty(database, tile.id, 'A1', warehouseId), 300)
  assert.deepEqual(auditStockBalanceConsistency(database), [], '分批入库后结存仍应等于流水合计')

  // 入满了就不能再提交
  expectError(() => submitPurchaseForInbound(database, [stockItemId], alice.id), '已入库')

  console.log('M2 采购入库审核流测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
