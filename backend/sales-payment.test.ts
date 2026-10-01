/**
 * 收银台：实收 / 实退金额（paid_cents）与「未记账」统计。
 *
 * 守住的约束：
 * · 没有付款方式 → 实收恒为 0；有付款方式 → 实收 ≥ 0 的整数分，0 合法（整单抹零），多于合计也合法
 * · 选了付款方式没传金额 → 按合计；改单时原来是「整单结清」的，合计变了实收跟着变，否则明细一改就凭空多出差额
 * · 实收少于合计的差额算优惠 / 抹零，不涉及欠款：欠款状态仍是 paid，不进「未记账」
 * · 老单据（有付款方式、还没有实收）启动时按合计回填，只跑一次
 * · 「未记账」= 已过账、没选付款方式、没有关联欠款流水；记过欠款、选了付款方式、草稿、已红冲的都不算
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  backfillSalesPaidCents,
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  getDefaultWarehouseId,
  getPaymentMethods,
  getSalesOrder,
  getSalesStats,
  markSalesOrderPaid,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  reverseSalesOrder,
  updateSalesOrder,
  type AppDatabase,
} from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-payment-'))
let db: AppDatabase | null = null

function expectError(fn: () => unknown, pattern: RegExp | string, label: string) {
  assert.throws(fn, error => {
    const message = error instanceof Error ? error.message : String(error)
    return typeof pattern === 'string' ? message.includes(pattern) : pattern.test(message)
  }, label)
}

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

try {
  console.log('--- 收银台实收金额与未记账统计测试 ---')
  db = openAppDatabase(path.join(tempDir, 'sales-payment.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()
  const method = getPaymentMethods(database)[0]
  assert.ok(method, '种子数据里应有付款方式')

  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(database, {
    date: today, type: 'PURCHASE_IN', goodsId: tile.id, colorCode: '2605', qty: 1000, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 1,
  })
  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })
  const draft = (extra: Record<string, unknown> = {}, qty = 100) => createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty, priceCents: 600 }], // 默认 ¥600.00
    ...extra,
  })

  /* ── 1. 校验与默认值 ─────────────────────────────────────── */
  assert.equal(draft().paidCents, 0, '没选付款方式 = 未付款，实收恒为 0')
  assert.equal(draft({ paidCents: 5000 }).paidCents, 0, '没有付款方式时传了金额也不保存')
  const full = draft({ paymentMethod: method })
  assert.equal(full.paidCents, 60000, '选了付款方式没传金额：按合计')
  assert.equal(draft({ paymentMethod: method, paidCents: 59600 }).paidCents, 59600, '少收 ¥4：差额算优惠')
  assert.equal(draft({ paymentMethod: method, paidCents: 0 }).paidCents, 0, '实收 0 合法（整单抹零）')
  assert.equal(draft({ paymentMethod: method, paidCents: 65000 }).paidCents, 65000, '多收也合法，按实收记录')
  assert.equal(draft({ paymentMethod: method, paidCents: 59999.6 }).paidCents, 60000, '金额取整到分')
  expectError(() => draft({ paymentMethod: method, paidCents: -1 }), '不能为负数', '负的实收被拒')
  expectError(() => draft({ paymentMethod: method, paidCents: 'abc' }), '不能为负数', '非数字被拒')
  expectError(() => draft({ paymentMethod: '不存在的方式', paidCents: 100 }), '不存在', '未知付款方式照旧被拒')

  /* ── 2. 改单：整单结清的跟着合计走，抹零过的保持原样 ───────── */
  const followed = updateSalesOrder(database, full.id, {
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 150, priceCents: 600 }],
  })
  assert.equal(followed.totalCents, 90000)
  assert.equal(followed.paidCents, 90000, '原来是整单结清：合计变了，实收跟着变，不会凭空多出差额')

  const rounded = draft({ paymentMethod: method, paidCents: 59600 })
  const kept = updateSalesOrder(database, rounded.id, {
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 150, priceCents: 600 }],
  })
  assert.equal(kept.paidCents, 59600, '原来就抹过零：不动它')

  const edited = updateSalesOrder(database, rounded.id, { paymentMethod: method, paidCents: 88800 })
  assert.equal(edited.paidCents, 88800, '重新登记金额')

  const cleared = updateSalesOrder(database, rounded.id, { paymentMethod: '' })
  assert.equal(cleared.paymentMethod, '')
  assert.equal(cleared.paidCents, 0, '改回未付款：实收清零')

  const reselected = updateSalesOrder(database, rounded.id, { paymentMethod: method })
  assert.equal(reselected.paidCents, reselected.totalCents, '重新选付款方式没给金额：按合计')

  /* ── 3. 退货单同样记实退金额 ─────────────────────────────── */
  const sold = postSalesOrder(database, draft({}, 100).id).order
  assert.ok(sold.orderNo)
  const ret = createSalesReturn(database, {
    date: today, ledgerId: ledger.id, paymentMethod: method, paidCents: 5000,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 600 }],
  })
  assert.equal(ret.totalCents, 6000)
  assert.equal(ret.paidCents, 5000, '退货单：实退 ¥50，差额 ¥10 算优惠')
  const retNoAmount = createSalesReturn(database, {
    date: today, ledgerId: ledger.id, paymentMethod: method,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 600 }],
  })
  assert.equal(retNoAmount.paidCents, 6000, '退货单没传金额：按合计')

  /* ── 4. 欠款状态：差额不会变成欠款，也不进「未记账」 ──────── */
  const paidOrder = postSalesOrder(database, draft({ paymentMethod: method, paidCents: 59600 }).id).order
  assert.equal(paidOrder.debtState, 'paid', '实收少于合计：仍是「已付款」，差额算优惠')

  /* ── 5. 「未记账」统计 ───────────────────────────────────── */
  // 此时已过账：sold（未付款）、paidOrder（已付款）、另外 retNoAmount 等还是草稿
  const before = getSalesStats(database)
  assert.equal(before.debtPendingOutCount, 1, '只有 sold 是已过账、未付款、没记账')
  assert.equal(before.debtPendingReturnCount, 0, '退货草稿没过账，不算')

  const second = postSalesOrder(database, draft({}, 50).id).order
  assert.equal(getSalesStats(database).debtPendingOutCount, 2)
  // 记了欠款就不再算
  createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 300, date: today, orderNo: second.orderNo })
  const afterDebt = getSalesStats(database)
  assert.equal(afterDebt.debtPendingOutCount, 1, '记过欠款的不再算未记账')
  assert.equal(getSalesOrder(database, second.id).debtState, 'done')

  // 未付款的退货单过账后算「未冲减」
  const unpaidReturn = createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 5, priceCents: 600 }],
  })
  postSalesOrder(database, unpaidReturn.id)
  const withReturn = getSalesStats(database)
  assert.equal(withReturn.debtPendingReturnCount, 1)
  assert.equal(withReturn.debtPendingCount, withReturn.debtPendingOutCount + withReturn.debtPendingReturnCount)
  // 已付款的退货单不算
  postSalesOrder(database, ret.id)
  assert.equal(getSalesStats(database).debtPendingReturnCount, 1, '已退款的退货单不算未冲减')

  // 红冲后原单不再算
  reverseSalesOrder(database, sold.id, { reason: '开错客户' })
  assert.equal(getSalesStats(database).debtPendingOutCount, 0, '被红冲的原单不算未记账')

  /* ── 6. 老数据回填：只跑一次 ─────────────────────────────── */
  const legacy = postSalesOrder(database, draft({ paymentMethod: method }).id).order
  database.prepare('UPDATE sales_orders SET paid_cents = 0 WHERE id = ?').run(legacy.id)
  database.prepare("DELETE FROM app_settings WHERE key = 'sales_paid_cents_backfilled'").run()
  backfillSalesPaidCents(database)
  assert.equal(getSalesOrder(database, legacy.id).paidCents, legacy.totalCents, '老单据按合计回填')
  assert.equal(getSalesOrder(database, paidOrder.id).paidCents, 59600, '已有实收的不动')
  // 以后实收合法地是 0（全部抹零），再启动不能把它改回合计
  database.prepare('UPDATE sales_orders SET paid_cents = 0 WHERE id = ?').run(legacy.id)
  backfillSalesPaidCents(database)
  assert.equal(getSalesOrder(database, legacy.id).paidCents, 0, '标记已置，不再重复回填')

  /* ── 付款时间：开单时就已付款的，过账时记 ── */
  const paidAtPost = postSalesOrder(database, draft({ paymentMethod: method }).id).order
  assert.equal(paidAtPost.paidDate, today)
  assert.ok(paidAtPost.paidAt.startsWith(today))
  const unpaidAtPost = postSalesOrder(database, draft().id).order
  assert.equal(unpaidAtPost.paidDate, '', '未付款的单没有付款时间')
  assert.equal(draft({ paymentMethod: method }).paidAt, '', '草稿期间不记付款时间，过账才算成交')

  /* ── 7. 已过账未付款的单补登「已付款」：不写欠款、不动库存 ── */
  const late = postSalesOrder(database, draft({}, 20).id).order
  assert.equal(late.debtState, 'none')
  const pendingBefore = getSalesStats(database).debtPendingOutCount
  const stockBefore = database.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_movements').get() as { q: number }
  expectError(() => markSalesOrderPaid(database, late.id, {}), '请选择付款方式', '没选付款方式不行')
  expectError(() => markSalesOrderPaid(database, late.id, { paymentMethod: method, paidCents: -5 }), '不能为负数', '负的实收被拒')
  expectError(() => markSalesOrderPaid(database, late.id, { paymentMethod: method, paidDate: '2026-13-40' }), '日期格式', '假日期被拒')
  expectError(() => markSalesOrderPaid(database, late.id, { paymentMethod: method, paidDate: '2026-02-30' }), '日期格式', '不存在的日子被拒')
  expectError(() => markSalesOrderPaid(database, late.id, { paymentMethod: method, paidDate: '2099-01-01' }), '不能晚于今天', '未来日期被拒')
  assert.equal(getSalesOrder(database, late.id).paidDate, '', '校验失败不留半截')
  const settled = markSalesOrderPaid(database, late.id, { paymentMethod: method }, 1)
  assert.equal(settled.paidDate, today, '没传付款日期 = 今天')
  assert.ok(settled.paidAt.startsWith(today), '系统登记时间')
  assert.equal(settled.paymentMethod, method)
  assert.equal(settled.paidCents, settled.totalCents, '没传金额按合计')
  assert.equal(settled.debtState, 'paid', '补登后是已付清，不是未记账')
  assert.equal(getSalesStats(database).debtPendingOutCount, pendingBefore - 1, '不再算未记账')
  const stockAfter = database.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_movements').get() as { q: number }
  assert.equal(stockAfter.q, stockBefore.q, '只改收款登记，不动库存')
  expectError(() => markSalesOrderPaid(database, late.id, { paymentMethod: method }), '已经登记过', '不能重复登记')
  const partial = postSalesOrder(database, draft({}, 20).id).order
  const backdated = markSalesOrderPaid(database, partial.id, { paymentMethod: method, paidCents: 11900, paidDate: '2026-09-20' })
  assert.equal(backdated.paidCents, 11900, '补登也可以抹零')
  assert.equal(backdated.paidDate, '2026-09-20', '付款日期可以补成前几天')
  assert.ok(backdated.paidAt.startsWith(today), '登记时间仍是此刻，和付款日期分开')
  const owed = postSalesOrder(database, draft({}, 20).id).order
  createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 120, date: today, orderNo: owed.orderNo })
  expectError(() => markSalesOrderPaid(database, owed.id, { paymentMethod: method }), '已经记过欠款', '记过欠款的单不能再补登')
  const wrongOrder = postSalesOrder(database, draft({}, 20).id).order
  reverseSalesOrder(database, wrongOrder.id, { reason: '开错' })
  expectError(() => markSalesOrderPaid(database, wrongOrder.id, { paymentMethod: method }), '已被红冲', '红冲过的单不能补登')
  expectError(() => markSalesOrderPaid(database, draft().id, { paymentMethod: method }), '已过账', '草稿不能补登')
  const lateReturn = createSalesReturn(database, {
    date: today, ledgerId: ledger.id, lines: [{ goodsId: tile.id, colorCode: '2605', qty: 3, priceCents: 600 }],
  })
  postSalesOrder(database, lateReturn.id)
  const refunded = markSalesOrderPaid(database, lateReturn.id, { paymentMethod: method })
  assert.equal(refunded.debtState, 'paid', '退货单也能补登已退款')
  assert.equal(refunded.paidCents, 1800)

  console.log('收银台实收金额与未记账统计测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
