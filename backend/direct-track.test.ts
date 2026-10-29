/**
 * 调货开单追踪（direct_track_pool，2026-10-29）。
 *
 * · 审核入库时 track = true 的行进池子，数量按实收；没标的不进
 * · 销售出库单过账：按商品 + 数量合计 + 仓库对上就划掉最早的一条；色号不参与；同编号拆几行按合计
 * · 数量对不上不动；退货单不划
 * · 入库满 trackDays 天还没划掉的算超时；提醒关掉了横幅条数为 0
 * · 忽略 / 恢复；入库单红冲作废；编号合并跟着改挂
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  approveInbound,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createPurchase,
  createSalesOrder,
  createSalesReturn,
  getDefaultWarehouseId,
  getSalesStats,
  getTrackPool,
  ignoreTrack,
  openAppDatabase,
  postSalesOrder,
  restoreTrack,
  reverseInboundOrder,
  setStockAlertRules,
  setStockNegativePolicy,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-direct-track-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), `期望错误包含「${fragment}」，实际是「${error.message}」`)
    return true
  })
}

try {
  console.log('--- 调货开单追踪测试 ---')
  db = openAppDatabase(path.join(tempDir, 'track.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  setStockNegativePolicy(database, 'WARN')

  const tileA = createGoods(database, { code: '48006', spec: '800*800', unit: '片', price: 40 })
  const tileB = createGoods(database, { code: 'K6012', spec: '600*1200', unit: '片', price: 60 })
  const tileC = createGoods(database, { code: 'YT-02', spec: '踢脚线', unit: '条', price: 8 })

  const record = (goods: { id: number; code: string; spec: string }, qty: number, over: Record<string, unknown> = {}) => createPurchase(database, {
    date: '2026-10-26', goodsId: goods.id, code: goods.code, spec: goods.spec, unit: '片',
    qty, supplierId: 3, supplierName: '佛山金意陶', price: 40, address: '城南 · 碧桂园 9 栋', ...over,
  })
  const rA = record(tileA, 60)
  const rB = record(tileB, 24, { colorCode: 'B3' })
  const rC = record(tileC, 40)

  /* ── 1. 审核入库：标了追踪的进池子，数量按实收 ── */
  const order = approveInbound(database, {
    warehouseId,
    lines: [
      { recordId: rA.id, receivedQty: 60, track: true },
      { recordId: rB.id, receivedQty: 22, diffReason: '破损', track: true },
      { recordId: rC.id, receivedQty: 40 },
    ],
  }, 1)
  const today = order.approvedAt.slice(0, 10)
  let open = getTrackPool(database, { tab: 'open' })
  assert.equal(open.rows.length, 2, '没标追踪的那行不进池子')
  assert.deepEqual(open.rows.map(row => [row.code, row.qty]).sort(), [['48006', 60], ['K6012', 22]], '数量按实收')
  assert.equal(open.rows[0].address, '城南 · 碧桂园 9 栋', '带上进货记录的送货地址')
  assert.equal(open.rows[0].ageDays, 0)
  assert.equal(getTrackPool(database).counts.due, 0, '刚入库的还没到提醒天数')

  const customer = createDebtCustomer(database, { name: '王先生' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城南 · 碧桂园 9 栋', recipient: '王先生' })
  const sell = (items: Array<{ goodsId: number; qty: number; colorCode?: string }>) => postSalesOrder(database, createSalesOrder(database, {
    date: today, ledgerId: ledger.id, items: items.map(item => ({ ...item, priceCents: 1000 })),
  }).id, 1).order

  /* ── 2. 数量对不上不动 ── */
  sell([{ goodsId: tileA.id, qty: 58 }])
  assert.equal(getTrackPool(database, { tab: 'open' }).rows.length, 2, '差 2 片不算对上')

  /* ── 3. 同一编号拆两行，按合计对上；色号不参与 ── */
  const split = sell([{ goodsId: tileA.id, qty: 30, colorCode: 'DF' }, { goodsId: tileA.id, qty: 30, colorCode: 'X9' }])
  open = getTrackPool(database, { tab: 'open' })
  assert.deepEqual(open.rows.map(row => row.code), ['K6012'], '48006 合计 60 对上，划掉')
  const done = getTrackPool(database, { tab: 'done' })
  assert.equal(done.rows.length, 1)
  assert.equal(done.rows[0].status, 'MATCHED')
  assert.equal(done.rows[0].matchedOrderNo, split.orderNo, '记下是被哪张单划掉的')

  /* ── 4. 退货单不划 ── */
  const ret = createSalesReturn(database, { date: today, ledgerId: ledger.id, lines: [{ goodsId: tileA.id, colorCode: 'DF', qty: 22 }] })
  postSalesOrder(database, ret.id, 1)
  assert.equal(getTrackPool(database, { tab: 'open' }).rows.length, 1, '退货单不参与匹配')

  /* ── 5. 超时：把入库时间往前挪，满 3 天算超时；提醒关掉横幅为 0 ── */
  const shift = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10)
  database.prepare("UPDATE direct_track_pool SET pooled_at = ? || substr(pooled_at, 11) WHERE status = 'OPEN'").run(shift(2))
  assert.equal(getSalesStats(database).trackOverdueCount, 0, '第 2 天还不提醒')
  database.prepare("UPDATE direct_track_pool SET pooled_at = ? || substr(pooled_at, 11) WHERE status = 'OPEN'").run(shift(3))
  assert.equal(getSalesStats(database).trackOverdueCount, 1, '第 3 天起提醒')
  assert.equal(getSalesStats(database).trackDays, 3)
  const due = getTrackPool(database, { tab: 'due' })
  assert.equal(due.rows.length, 1)
  assert.equal(due.rows[0].due, true)
  assert.equal(due.rows[0].ageDays, 3)
  setStockAlertRules(database, { trackDays: 5 })
  assert.equal(getSalesStats(database).trackOverdueCount, 0, '天数改成 5，第 3 天不提醒')
  setStockAlertRules(database, { trackDays: 3, trackEnabled: false })
  assert.equal(getSalesStats(database).trackOverdueCount, 0, '关掉提醒，横幅不出')
  setStockAlertRules(database, { trackEnabled: true })
  expectError(() => setStockAlertRules(database, { trackDays: 0 }), '1 ~ 3650')

  /* ── 6. 忽略 / 恢复 ── */
  const dueId = due.rows[0].id
  ignoreTrack(database, dueId, 1)
  assert.equal(getSalesStats(database).trackOverdueCount, 0, '忽略了就不再提醒')
  expectError(() => ignoreTrack(database, dueId, 1), '不在追踪中')
  sell([{ goodsId: tileB.id, qty: 22 }])
  assert.equal(getTrackPool(database, { tab: 'done' }).rows.find(row => row.id === dueId)?.status, 'IGNORED', '忽略的不再参与匹配')
  restoreTrack(database, dueId)
  assert.equal(getSalesStats(database).trackOverdueCount, 1, '恢复后照常提醒')
  expectError(() => restoreTrack(database, dueId), '只有忽略过的')

  /* ── 7. 同编号同数量的两条：划最早的 ── */
  const rB2 = record(tileB, 22, { date: '2026-10-27', colorCode: 'B3' })
  approveInbound(database, { warehouseId, lines: [{ recordId: rB2.id, receivedQty: 22, track: true }] }, 1)
  sell([{ goodsId: tileB.id, qty: 22 }])
  const afterTwin = getTrackPool(database, { tab: 'open' }).rows
  assert.equal(afterTwin.length, 1, '只划一条')
  assert.notEqual(afterTwin[0].id, dueId, '划掉的是最早进池子的那条')

  /* ── 8. 入库单红冲：池记录作废 ── */
  const rA3 = record(tileA, 15, { date: '2026-10-28' })
  const order3 = approveInbound(database, { warehouseId, lines: [{ recordId: rA3.id, receivedQty: 15, track: true }] }, 1)
  assert.equal(getTrackPool(database, { tab: 'open' }).rows.length, 2)
  reverseInboundOrder(database, order3.id, { reason: '录错' }, 1)
  const status = database.prepare('SELECT status FROM direct_track_pool WHERE inbound_item_id = ?').get(order3.items![0].id) as { status: string }
  assert.equal(status.status, 'VOID', '货没进来，作废')
  assert.equal(getTrackPool(database, { tab: 'open' }).rows.length, 1)

  console.log('✅ 调货开单追踪测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
