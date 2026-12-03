/**
 * 收银台：收款明细（组合支付）、抹零、实收金额与「未记账」统计。
 *
 * 守住的约束：
 * · 各笔收款之和 + 抹零 = 单据合计：少收显式记抹零（正数），多收显式记向上抹零（负数），不能悄悄不平
 * · 每笔 > 0、同一种方式只记一笔、方式必须在系统设置里；抹零可正可负、不设上限；合计为 0 不能登记收款；出库、退货同一套
 * · 单头 payment_method：一种方式 = 方式名，多种 = 「组合」；paid_cents = 各笔之和
 * · 老接口（paymentMethod + paidCents）仍可用：没传金额按合计，差额记成抹零（少收为正、多收为负）
 * · 改单没带收款字段而合计变了：只有一笔的跟着合计走（抹零保留），多笔的退回未付款
 * · 抹零不涉及欠款：欠款状态仍是 paid，不进「未记账」
 * · 老单据启动时补一笔明细，差额回填为抹零，只跑一次
 * · 「未记账」= 已过账、没选付款方式、没有关联欠款流水；记过欠款、选了付款方式、草稿、已红冲的都不算
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addPaymentMethod,
  backfillSalesOrderPayments,
  backfillSalesPaidCents,
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  updateSalesReturn,
  getDefaultWarehouseId,
  getPaymentMethodUsage,
  getPaymentMethods,
  getSalesOrder,
  getSalesOrders,
  getSalesStats,
  markSalesOrderPaid,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  reverseSalesOrder,
  updateDebtTransaction,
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
  const [method, method2, method3] = getPaymentMethods(database)
  assert.ok(method && method2 && method3, '种子数据里应有至少三种付款方式')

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
  assert.deepEqual(full.payments, [{ method, amountCents: 60000 }], '老接口也写一笔收款明细')
  assert.equal(full.roundOffCents, 0)
  const legacyShort = draft({ paymentMethod: method, paidCents: 59600 })
  assert.equal(legacyShort.paidCents, 59600, '老接口少收 ¥4')
  assert.equal(legacyShort.roundOffCents, 400, '老接口的差额记成抹零')
  const legacyUp = draft({ paymentMethod: method, paidCents: 60500 })
  assert.equal(legacyUp.paidCents, 60500, '老接口向上抹零多收 ¥5')
  assert.equal(legacyUp.roundOffCents, -500, '老接口向上抹零记为负数')
  expectError(() => draft({ paymentMethod: method, paidCents: 0 }), '要大于 0', '实收 0 不再合法（整单抹零就没有收款了）')
  assert.equal(draft({ paymentMethod: method, paidCents: 59999.6 }).paidCents, 60000, '金额取整到分')
  expectError(() => draft({ paymentMethod: method, paidCents: -1 }), '不能为负数', '负的实收被拒')
  expectError(() => draft({ paymentMethod: method, paidCents: 'abc' }), '不能为负数', '非数字被拒')
  expectError(() => draft({ paymentMethod: '不存在的方式', paidCents: 100 }), '不存在', '未知付款方式照旧被拒')

  /* ── 1b. 组合支付 + 抹零（含向上抹零） ────────────────────── */
  const combo = draft({
    payments: [{ method, amountCents: 30000 }, { method: method2, amountCents: 29950 }],
    roundOffCents: 50,
  })
  assert.equal(combo.paymentMethod, '组合', '多种方式：单头记「组合」')
  assert.deepEqual(combo.paymentMethods, [method, method2], '按录入顺序')
  assert.deepEqual(combo.payments, [{ method, amountCents: 30000 }, { method: method2, amountCents: 29950 }])
  assert.equal(combo.paidCents, 59950, '实收 = 各笔之和')
  assert.equal(combo.roundOffCents, 50)
  const listed = getSalesOrders(database, { search: '', docType: 'OUT' }) as Array<{ id: number; paymentMethods: string[] }>
  assert.deepEqual(listed.find(row => row.id === combo.id)?.paymentMethods, [method, method2], '列表也带用到的方式')
  const single = draft({ payments: [{ method: method2, amountCents: 60000 }] })
  assert.equal(single.paymentMethod, method2, '一种方式：单头记方式名')
  assert.equal(draft({ payments: [{ method, amountCents: 10000 }], roundOffCents: 50000 }).roundOffCents, 50000, '抹零不设上限')
  // 向上抹零：31.60 实收 32.00（单笔与组合都支持）
  const roundUpOrder = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
    payments: [{ method, amountCents: 3200 }],
    roundOffCents: -40,
  })
  assert.equal(roundUpOrder.totalCents, 3160)
  assert.equal(roundUpOrder.paidCents, 3200, '向上抹零：31.60 实收 32.00')
  assert.equal(roundUpOrder.roundOffCents, -40, '向上抹零记为 -40 分')
  const roundUpCombo = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
    payments: [{ method, amountCents: 2000 }, { method: method2, amountCents: 1200 }],
    roundOffCents: -40,
  })
  assert.equal(roundUpCombo.paidCents, 3200, '组合支付也支持向上抹零')
  assert.equal(roundUpCombo.roundOffCents, -40)
  expectError(() => draft({ payments: [{ method, amountCents: 30000 }, { method: method2, amountCents: 29950 }] }),
    '还差 ¥0.50', '没收齐、也没记抹零被拒')
  expectError(() => draft({ payments: [{ method, amountCents: 30000 }, { method: method2, amountCents: 30001 }] }),
    '超过了单据合计', '多收但没显式记向上抹零被拒')
  expectError(() => draft({ payments: [{ method, amountCents: 59000 }], roundOffCents: 1001 }), '超过了单据合计', '抹零记多了也算超出')
  expectError(() => draft({ payments: [{ method, amountCents: 60100 }], roundOffCents: -200 }), '还差 ¥1.00', '向上抹零记多了不平被拒')
  expectError(() => draft({ payments: [{ method, amountCents: 60100 }], roundOffCents: -50 }), '超过了单据合计', '向上抹零记少了不平被拒')
  expectError(() => createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 0 }],
    payments: [{ method, amountCents: 100 }],
    roundOffCents: -100,
  }), '单据合计为 0', '合计为 0 不能靠负抹零登记收款')
  expectError(() => draft({ payments: [{ method, amountCents: 30000 }, { method, amountCents: 30000 }] }),
    '只能记一笔', '同一种方式记两笔被拒')
  expectError(() => draft({ payments: [{ method, amountCents: 60000 }, { method: method2, amountCents: 0 }] }),
    '要大于 0', '金额为 0 的一笔被拒')
  expectError(() => draft({ payments: [{ method: '不存在的方式', amountCents: 60000 }] }), '不存在', '未知方式被拒')
  expectError(() => draft({ payments: 'x' }), '格式无效', 'payments 不是数组被拒')
  const unpaidByEmpty = draft({ payments: [], roundOffCents: 300 })
  assert.equal(unpaidByEmpty.paymentMethod, '', '空数组 = 未付款')
  assert.equal(unpaidByEmpty.roundOffCents, 0, '未付款时抹零恒为 0')
  assert.deepEqual(unpaidByEmpty.payments, [])
  // 向上抹零的单改单：只有一笔跟着合计走；合计归零则退回未付款（不会留下负抹零）
  const roundUpFollowed = updateSalesOrder(database, roundUpOrder.id, {
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 5160 }],
  })
  assert.equal(roundUpFollowed.roundOffCents, -40, '向上抹零保留')
  assert.equal(roundUpFollowed.paidCents, 5200, '只有一笔：新合计 51.60 − (−0.40) = 52.00')
  const roundUpToZero = updateSalesOrder(database, roundUpOrder.id, {
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 0 }],
  })
  assert.equal(roundUpToZero.paymentMethod, '', '合计变 0：向上抹零的单退回未付款')
  assert.equal(roundUpToZero.paidCents, 0)
  assert.equal(roundUpToZero.roundOffCents, 0)

  // 改单没带收款字段、合计变了：多笔的退回未付款
  const comboReset = updateSalesOrder(database, combo.id, {
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 150, priceCents: 600 }],
  })
  assert.equal(comboReset.paymentMethod, '', '多笔：不知道改哪一笔，退回未付款')
  assert.deepEqual(comboReset.payments, [])
  assert.equal(comboReset.roundOffCents, 0)
  // 合计没变：原样保留
  const comboKept = draft({ payments: [{ method, amountCents: 30000 }, { method: method2, amountCents: 30000 }] })
  const comboSame = updateSalesOrder(database, comboKept.id, { remark: '只改备注' })
  assert.equal(comboSame.payments?.length, 2, '合计没变，收款明细不动')

  /* ── 2. 改单：只有一笔的跟着合计走 ─────────────────────────── */
  const followed = updateSalesOrder(database, full.id, {
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 150, priceCents: 600 }],
  })
  assert.equal(followed.totalCents, 90000)
  assert.equal(followed.paidCents, 90000, '原来是整单结清：合计变了，实收跟着变，不会凭空多出差额')

  const rounded = draft({ paymentMethod: method, paidCents: 59600 })
  const kept = updateSalesOrder(database, rounded.id, {
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 150, priceCents: 600 }],
  })
  assert.equal(kept.roundOffCents, 400, '抹零保留')
  assert.equal(kept.paidCents, 89600, '只有一笔：这一笔 = 新合计 − 抹零')

  const edited = updateSalesOrder(database, rounded.id, { paymentMethod: method, paidCents: 88800 })
  assert.equal(edited.paidCents, 88800, '重新登记金额')
  assert.equal(edited.roundOffCents, 1200)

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
  const retCombo = updateSalesReturn(database, retNoAmount.id, {
    payments: [{ method, amountCents: 4000 }, { method: method3, amountCents: 1990 }],
    roundOffCents: 10,
  })
  assert.equal(retCombo.paymentMethod, '组合', '退货单也能组合退款')
  assert.equal(retCombo.roundOffCents, 10, '退货单也能抹零')
  const retRoundUp = createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    payments: [{ method, amountCents: 3200 }],
    roundOffCents: -40,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
  })
  assert.equal(retRoundUp.totalCents, 3160)
  assert.equal(retRoundUp.paidCents, 3200, '退货单支持向上抹零：31.60 实退 32.00')
  assert.equal(retRoundUp.roundOffCents, -40)
  expectError(() => updateSalesReturn(database, retNoAmount.id, { payments: [{ method, amountCents: 5000 }] }),
    '没退齐', '退货单同样要退齐')
  expectError(() => updateSalesReturn(database, retNoAmount.id, { payments: [{ method, amountCents: 6100 }] }),
    '多退', '退货单多退但未显式记向上抹零被拒')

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
  const paidSaleDebt = { ledgerId: ledger.id, type: 'DEBT', amount: paidAtPost.totalCents / 100, date: today, orderNo: paidAtPost.orderNo }
  expectError(() => createDebtTransaction(database, paidSaleDebt), '已经登记付款', '已付销售单不能再记欠款')
  expectError(() => createDebtTransaction(database, { ...paidSaleDebt, orderNo: '外部系统结转单号' }), '不存在', '不存在的销售单号不能记欠款')
  const expenseDebt = createDebtTransaction(database, { ...paidSaleDebt, orderNo: '[运费]' })
  expectError(() => updateDebtTransaction(database, expenseDebt.id, paidSaleDebt), '已经登记付款', '编辑欠款也不能换到已付销售单')
  assert.equal(getSalesOrder(database, paidAtPost.id).debtState, 'paid')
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

  /* ── 8. 补登也能组合支付 + 抹零；不完整的补登不留半截 ─────── */
  const lateCombo = postSalesOrder(database, draft({}, 20).id).order // ¥120.00
  expectError(() => markSalesOrderPaid(database, lateCombo.id, { payments: [] }), '请选择付款方式', '补登不能是空的')
  expectError(() => markSalesOrderPaid(database, lateCombo.id, {
    payments: [{ method, amountCents: 5000 }, { method: method2, amountCents: 5000 }], paidDate: '2026-09-21',
  }), '还差 ¥20.00', '补登同样要收齐')
  const afterFail = getSalesOrder(database, lateCombo.id)
  assert.equal(afterFail.paymentMethod, '', '校验失败不留半截')
  assert.equal(afterFail.paidDate, '')
  const lateSettled = markSalesOrderPaid(database, lateCombo.id, {
    payments: [{ method, amountCents: 5000 }, { method: method2, amountCents: 6950 }], roundOffCents: 50, paidDate: '2026-09-21',
  }, 1)
  assert.equal(lateSettled.paymentMethod, '组合')
  assert.equal(lateSettled.payments?.length, 2)
  assert.equal(lateSettled.roundOffCents, 50)
  assert.equal(lateSettled.paidDate, '2026-09-21')
  assert.equal(lateSettled.debtState, 'paid')

  // 补登收款与补登退款也支持向上抹零
  const lateUpOut = postSalesOrder(database, createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
  }).id).order
  const lateUpPaid = markSalesOrderPaid(database, lateUpOut.id, {
    payments: [{ method, amountCents: 3200 }], roundOffCents: -40, paidDate: today,
  }, 1)
  assert.equal(lateUpPaid.paidCents, 3200)
  assert.equal(lateUpPaid.roundOffCents, -40)
  assert.equal(lateUpPaid.debtState, 'paid', '向上抹零补登后同样是已付清')
  const lateUpRet = postSalesOrder(database, createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
  }).id).order
  const lateUpRefunded = markSalesOrderPaid(database, lateUpRet.id, {
    payments: [{ method, amountCents: 3200 }], roundOffCents: -40, paidDate: today,
  }, 1)
  assert.equal(lateUpRefunded.paidCents, 3200)
  assert.equal(lateUpRefunded.roundOffCents, -40)
  assert.equal(lateUpRefunded.debtState, 'paid', '退货单向上抹零补登后同样是已退款')

  /* ── 9. 过账时收款明细随单留下 ─────────────────────────── */
  const postedCombo = postSalesOrder(database, draft({
    payments: [{ method: method2, amountCents: 50000 }, { method, amountCents: 9990 }], roundOffCents: 10,
  }).id).order
  assert.deepEqual(postedCombo.payments, [{ method: method2, amountCents: 50000 }, { method, amountCents: 9990 }])
  assert.equal(postedCombo.paidDate, today, '过账时记付款日期')
  assert.equal(postedCombo.debtState, 'paid', '抹零不涉及欠款')

  /* ── 10. 付款方式被组合支付用到了，就不能删 ───────────────── */
  addPaymentMethod(database, '只在组合里用')
  assert.equal(getPaymentMethodUsage(database, '只在组合里用').inUse, false)
  draft({ payments: [{ method, amountCents: 50000 }, { method: '只在组合里用', amountCents: 10000 }] })
  assert.equal(getPaymentMethodUsage(database, '只在组合里用').inUse, true, '组合支付里的第二种方式也算在用')

  /* ── 11. 老单据补收款明细：只跑一次，差额记抹零 ─────────────── */
  const oldStyle = draft({ paymentMethod: method, paidCents: 59000 })
  database.prepare('DELETE FROM sales_order_payments WHERE order_id = ?').run(oldStyle.id)
  database.prepare('UPDATE sales_orders SET round_off_cents = 0 WHERE id = ?').run(oldStyle.id)
  database.prepare("DELETE FROM app_settings WHERE key = 'sales_order_payments_backfilled'").run()
  backfillSalesOrderPayments(database)
  const migrated = getSalesOrder(database, oldStyle.id)
  assert.deepEqual(migrated.payments, [{ method, amountCents: 59000 }], '老单据补一笔明细')
  assert.equal(migrated.roundOffCents, 1000, '老规则下的差额回填为抹零')
  assert.equal(getSalesOrder(database, combo.id).payments?.length, 0, '已有明细的单不动（combo 已退回未付款）')
  assert.equal(getSalesOrder(database, comboKept.id).payments?.length, 2, '已有明细的单不重复插入')
  database.prepare('DELETE FROM sales_order_payments WHERE order_id = ?').run(oldStyle.id)
  backfillSalesOrderPayments(database)
  assert.equal(getSalesOrder(database, oldStyle.id).payments?.length, 0, '标记已置，不再重复回填')

  /* ── 12. 销售单应付金额为 0：过账后为 paid（已付清），草稿/红冲/退货仍为 na ── */
  const zeroDraft = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 0 }],
  })
  assert.equal(zeroDraft.totalCents, 0)
  assert.equal(zeroDraft.debtState, 'na', '应付为 0 的草稿仍为 na')
  const zeroPosted = postSalesOrder(database, zeroDraft.id).order
  assert.equal(zeroPosted.debtState, 'paid', '已过账且应付为 0 的销售出库单为 paid（已付清）')
  const paidList = getSalesOrders(database, { docType: 'OUT,REVERSAL_OUT', debt: 'paid' }) as Array<{ id: number }>
  assert.equal(paidList.some(item => item.id === zeroPosted.id), true, '筛选「已付清」包含应付为 0 的销售出库单')
  expectError(() => markSalesOrderPaid(database, zeroPosted.id, { paymentMethod: method }), '应付金额为 0', '应付为 0 不能再补登收款')
  const zeroReversed = reverseSalesOrder(database, zeroPosted.id, { reason: '测试红冲' })
  assert.equal(getSalesOrder(database, zeroPosted.id).debtState, 'na', '应付为 0 的销售单被红冲后回到 na')
  assert.equal(zeroReversed.reversal.debtState, 'na', '红冲单仍为 na')
  const zeroReturn = postSalesOrder(database, createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 0 }],
  }).id).order
  assert.equal(zeroReturn.debtState, 'na', '金额为 0 的退货单保持 na')

  console.log('收银台实收金额与未记账统计测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
