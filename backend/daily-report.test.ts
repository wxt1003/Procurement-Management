import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { addPaymentMethod, createDebtTransaction, ensureWalkInCustomer, getDailyReport, getDebtDashboardStats, getDebtLedgers, getSalesStats, openAppDatabase, setPaymentMethodActive, type AppDatabase } from './db'

// 销售日报（2026-10-22）：只读现算，口径见 backend/db/money/dailyReport.ts 顶部注释。
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-daily-report-'))
const db: AppDatabase = openAppDatabase(path.join(tempDir, 'daily-report.db'))

const DAY = '2026-10-18'
const now = '2026-10-18 09:00:00'
let seq = 0
function entry(date: string, type: string, subject: string, method: string, yuan: number, extra: Record<string, unknown> = {}) {
  seq += 1
  db.prepare(`
    INSERT INTO account_entries
      (sync_key, date, direction, entry_type, expense_subtype, subject, payment_method, amount_cents, remark,
       deposit_id, debt_ledger_id, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `k${seq}`, date, yuan >= 0 ? 'INCOME' : 'EXPENSE', type, String(extra.expenseSubtype ?? ''), subject, method, Math.round(yuan * 100),
    String(extra.remark ?? ''), extra.depositId ?? null, extra.ledgerId ?? null, seq, now, now,
  )
}
function debt(ledgerId: number, type: string, date: string, yuan: number, orderNo: string | null = null, deleted = '') {
  db.prepare(`
    INSERT INTO debt_transactions(ledger_id, type, amount_cents, date, order_no, created_at, deleted_at, write_off_reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(ledgerId, type, Math.round(yuan * 100), date, orderNo, now, deleted, type === 'WRITE_OFF' ? '抹零' : '')
}
interface OrderInput {
  no: string
  date: string
  ledgerId: number
  customer?: string
  address?: string
  remark?: string
  type?: 'OUT' | 'RETURN' | 'REVERSAL'
  status?: string
  total: number
  payments?: Array<[string, number]>
  roundOff?: number
  deposit?: number
  fees?: Array<[string, number]>
  reversedBy?: number
}
function order(input: OrderInput) {
  const paid = (input.payments ?? []).reduce((total, [, yuan]) => total + yuan, 0)
  const id = Number(db.prepare(`
    INSERT INTO sales_orders
      (order_no, date, status, doc_type, customer_name, address, ledger_id, total_cents, paid_cents, round_off_cents,
       payment_method, remark, reversed_by_id, posted_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.no, input.date, input.status ?? 'POSTED', input.type ?? 'OUT', input.customer ?? '', input.address ?? '', input.ledgerId,
    Math.round(input.total * 100), Math.round(paid * 100), Math.round((input.roundOff ?? 0) * 100),
    input.payments?.[0]?.[0] ?? '', input.remark ?? '', input.reversedBy ?? 0, `${input.date} 10:00:00`, now, now,
  ).lastInsertRowid)
  ;(input.payments ?? []).forEach(([method, yuan], index) => {
    db.prepare('INSERT INTO sales_order_payments(order_id, seq, method, amount_cents) VALUES (?, ?, ?, ?)')
      .run(id, index, method, Math.round(yuan * 100))
  })
  if (input.deposit) {
    const depositId = Number(db.prepare(`
      INSERT INTO deposit_records(date, order_no, deposit_amount_cents, payment_method, status, created_at, updated_at)
      VALUES ('2026-10-01', ?, ?, '现金', 'DEDUCTED', ?, ?)
    `).run(`D-${input.no}`, Math.round(input.deposit * 100), now, now).lastInsertRowid)
    db.prepare("INSERT INTO sales_order_fees(order_id, name, amount_cents, sort_order, deposit_id) VALUES (?, '定金抵扣', ?, 0, ?)")
      .run(id, -Math.round(input.deposit * 100), depositId)
  }
  for (const [name, yuan] of input.fees ?? []) {
    db.prepare('INSERT INTO sales_order_fees(order_id, name, amount_cents, sort_order) VALUES (?, ?, ?, 1)')
      .run(id, name, Math.round(yuan * 100))
  }
  return id
}

try {
  addPaymentMethod(db, '微信')
  addPaymentMethod(db, '现金')
  addPaymentMethod(db, '已停用无余额')
  setPaymentMethodActive(db, '已停用无余额', false)
  db.prepare("INSERT INTO app_settings(key, value) VALUES ('payment_initial_balances', ?)")
    .run(JSON.stringify({ 微信: 1000, 现金: 50 }))

  db.prepare(`INSERT INTO debt_customers(type, name, phone, remark, status, created_at) VALUES ('INDIVIDUAL', '日报客户', '', '', 'ACTIVE', ?)`).run(now)
  const ledgerA = Number(db.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, '甲小区1栋', '', '', 'ACTIVE', ?, '')
  `).run(now).lastInsertRowid)
  const ledgerB = Number(db.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, '乙小区2栋', '', '', 'ACTIVE', ?, '')
  `).run(now).lastInsertRowid)
  const depositId = Number(db.prepare(`
    INSERT INTO deposit_records(date, order_no, deposit_amount_cents, payment_method, address, status, created_at, updated_at)
    VALUES (?, '464', 60000, '微信', '丙花园', 'PENDING_DEDUCTION', ?, ?)
  `).run(DAY, now, now).lastInsertRowid)

  /* ── 销售单据：单号、金额、定金、欠款取这里；收款看流水 ── */
  // 部分付款 + 欠款
  order({ no: 'XSCKD-20261018-0001', date: DAY, ledgerId: ledgerA, customer: '张女士', address: '甲小区1栋送货地址', remark: '送货上楼', total: 350, payments: [['微信', 200]] })
  debt(ledgerA, 'DEBT', DAY, 150, 'XSCKD-20261018-0001')
  // 定金抵扣 + 抹零（合计已扣掉定金）
  order({ no: 'XSCKD-20261018-0003', date: DAY, ledgerId: ledgerB, customer: '李先生', address: '乙小区2栋', total: 80, payments: [['现金', 79]], roundOff: 1, deposit: 50 })
  // 单据上登记的是两种方式，流水里记的是一笔微信：以流水为准
  order({ no: 'XSCKD-20261018-0004', date: DAY, ledgerId: ledgerB, total: 100, payments: [['微信', 60], ['现金', 40]] })
  // 没收钱也没记欠款
  order({ no: 'XSCKD-20261018-0006', date: DAY, ledgerId: ledgerB, customer: '王师傅', address: '丙工地', total: 60 })
  // 当天只收了一部分，剩下的第二天补登
  order({ no: 'XSCKD-20261018-0007', date: DAY, ledgerId: ledgerB, total: 500, payments: [['微信', 500]] })
  order({ no: 'XSCKD-20261018-0009', date: DAY, ledgerId: ledgerB, total: 40 })
  // 退货已退款
  order({ no: 'XSTHD-20261018-0001', date: DAY, ledgerId: ledgerA, type: 'RETURN', total: 30, payments: [['微信', 30]] })
  // 不算：被红冲的单、红冲单本身、草稿、别的日子
  order({ no: 'XSCKD-20261018-0005', date: DAY, ledgerId: ledgerA, total: 999, payments: [['微信', 999]], reversedBy: 99 })
  order({ no: 'XSHCD-20261018-0001', date: DAY, ledgerId: ledgerA, type: 'REVERSAL', total: 999 })
  order({ no: '', date: DAY, ledgerId: ledgerA, status: 'DRAFT', total: 888 })
  order({ no: 'XSCKD-20261017-0001', date: '2026-10-17', ledgerId: ledgerA, total: 100, payments: [['微信', 100]] })
  order({ no: 'XSCKD-20260930-0001', date: '2026-09-30', ledgerId: ledgerA, total: 777, payments: [['微信', 777]] })
  order({ no: 'XSCKD-20261019-0001', date: '2026-10-19', ledgerId: ledgerA, total: 666 })
  // 记在别的地址上的同号欠款、删掉的欠款都不算这张单的
  debt(ledgerB, 'DEBT', DAY, 9, 'XSCKD-20261018-0006', '2026-10-18 12:00:00')

  /* ── 流水 ── */
  entry('2026-10-17', '费用', '货拉拉', '现金', -20)
  entry(DAY, '销售单', 'XSCKD-20261018-0001', '微信', 200)
  entry(DAY, '销售单', 'XSCKD-20261018-0002', '现金', 80) // 销售业务里没有
  entry(DAY, '销售单', 'XSCKD-20261018-0003', '现金', 79, { remark: '李先生；抹零 ¥1.00' })
  entry(DAY, '销售单', 'XSCKD-20261018-0004', '微信', 100)
  entry(DAY, '销售单', 'XSCKD-20261018-0007', '微信', 300)
  entry(DAY, '销售单', 'XSCKD-20261018-0009', '现金', 40)
  entry(DAY, '销售单', 'XSTHD-20261018-0001', '微信', -30)
  entry(DAY, '销售单', 'XSCKD-20261017-0001', '微信', 100, { remark: '付款日期 2026-10-17' }) // 补登前一天的单
  entry(DAY, '定金', '订单号：464，地址：丙花园', '微信', 600, { depositId, remark: '待安装' })
  entry(DAY, '欠款入账', '乙小区2栋 · ￥+120', '现金', 120, { ledgerId: ledgerB })
  entry(DAY, '费用', '其他收入', '微信', 30, { remark: '运费' })
  entry(DAY, '费用', '陶壹货款', '微信', -400)
  entry('2026-10-19', '销售单', 'XSCKD-20261018-0007', '微信', 200)
  entry('2026-10-19', '费用', '桶装水', '微信', -777)

  debt(ledgerA, 'DEBT', '2026-10-10', 300, 'XSCKD-20261010-0001')
  debt(ledgerB, 'DEBT', DAY, 20, '[运费]')
  debt(ledgerB, 'PAYMENT', DAY, 120)
  debt(ledgerB, 'WRITE_OFF', DAY, 5)

  const report = getDailyReport(db, DAY)

  /* ── 销售单明细：一张单拆成收款（流水）/ 定金抵扣 / 欠款几行 ── */
  assert.deepEqual(report.orders.map(row => [row.orderNo, row.via, row.amount, row.remark]), [
    ['XSCKD-20261018-0001', '微信', 200, '甲小区1栋送货地址'],
    ['XSCKD-20261018-0001', '欠款', 150, ''],
    ['XSCKD-20261018-0002', '现金', 80, ''],
    ['XSCKD-20261018-0003', '现金', 79, '乙小区2栋'],
    ['XSCKD-20261018-0003', '定金抵扣', 50, ''],
    ['XSCKD-20261018-0004', '微信', 100, ''],
    ['XSCKD-20261018-0006', '欠款', 60, '丙工地'],
    ['XSCKD-20261018-0007', '微信', 300, ''],
    ['XSCKD-20261018-0007', '欠款', 200, ''],
    ['XSCKD-20261018-0009', '现金', 40, ''],
    ['XSTHD-20261018-0001', '微信', -30, ''],
  ])
  assert.equal(report.salesToday, 350 + 80 + 50 + 100 + 60 + 500 + 40 - 30, '按实际销售额减退款：加回定金、保留抹零，不计无销售单的流水')
  assert.equal(report.salesTodayOut, 350 + 80 + 50 + 100 + 60 + 500 + 40, '今日出货金额：出库单合计加回定金、保留抹零，不计无销售单的流水')
  assert.equal(report.salesTodayReturn, 30, '今日退货金额：退货单实际合计（正数）')
  assert.equal(report.orderCount, 8)
  assert.equal(report.salesMonth, report.salesToday + 100, '本月：同一口径累计到当天（10-17 那张当天没收款）')
  assert.deepEqual(report.orderNoGaps, ['0008'], '被红冲的、只在流水里的单号都不算断号')

  /* ── 欠款 / 定金指标 ── */
  assert.equal(report.debtToday, 100, '今日欠款取已过账未付款的出库单合计，不取账本欠款或资金流水')
  assert.equal(report.debtTodayCount, 2)
  assert.equal(report.unrefundedToday, 0, '已登记退款的退货单不计入未退款')
  assert.equal(report.repaymentToday, 125, '流水回款加地址账本抹零')
  assert.equal(report.repaymentTodayCount, 2)
  assert.equal(report.writeOffToday, 5)
  assert.equal(report.outstandingDebt, 150 + 300, '累计欠款仅统计余额大于 0 的账本，不以客户结余（负余额）冲减欠款')
  assert.equal(report.owingLedgerCount, 1)
  const expectedLedgerReceivable = getDebtLedgers(db)
    .filter(ledger => ledger.status === 'ACTIVE' && ledger.total > 0)
    .reduce((sum, ledger) => sum + ledger.total, 0)
  assert.equal(report.outstandingDebt, expectedLedgerReceivable, '累计欠款与地址账本页「待收总欠款」口径一致')
  assert.equal(report.outstandingDebt, getDebtDashboardStats(db).totalReceivable, '累计欠款与账本统计接口待收总欠款一致')
  // 散客账本即使历史存在异常流水，也不计入累计欠款
  const walkIn = ensureWalkInCustomer(db)
  debt(walkIn.ledgerId, 'DEBT', DAY, 88)
  assert.equal(getDailyReport(db, DAY).outstandingDebt, 150 + 300, '累计欠款排除散客账本')
  assert.equal(getDailyReport(db, DAY).owingLedgerCount, 1)
  db.prepare('DELETE FROM debt_transactions WHERE ledger_id = ?').run(walkIn.ledgerId)
  // 晚于日报日期的账本欠款在回看往日日报时不提前计入，到对应日期才计入
  debt(ledgerA, 'DEBT', '2026-10-19', 50, 'XSCKD-20261019-9999')
  assert.equal(getDailyReport(db, DAY).outstandingDebt, 150 + 300)
  assert.equal(getDailyReport(db, '2026-10-19').outstandingDebt, 150 + 300 + 50)
  db.prepare("DELETE FROM debt_transactions WHERE order_no = 'XSCKD-20261019-9999'").run()
  assert.equal(report.pendingDepositTotal, 600)
  assert.equal(report.pendingDepositCount, 1)
  assert.equal(report.newDepositCount, 1)

  /* ── 定金与欠款回款：流水加账本抵扣、减免；费用照流水原样 ── */
  assert.deepEqual(report.others, [
    { kind: '补收货款', detail: 'XSCKD-20261017-0001，10-17 的单（付款日期 2026-10-17）', method: '微信', amount: 100 },
    { kind: '定金', detail: '丙花园（待安装）', method: '微信', amount: 600 },
    { kind: '欠款回款', detail: '乙小区2栋', method: '现金', amount: 120 },
    { kind: '抹零', detail: '乙小区2栋', method: '抹零', amount: 5 },
  ])
  assert.deepEqual(report.fees, [
    { detail: '其他收入（运费）', method: '微信', amount: 30, subtype: 'DAILY' },
    { detail: '陶壹货款', method: '微信', amount: -400, subtype: 'DAILY' },
  ])

  /* ── 付款方式以流水为准：昨日结余 = 期初 + 之前全部流水；停用且没余额、没流水的不列 ── */
  assert.ok(!report.methods.some(row => row.method === '已停用无余额'))
  assert.deepEqual(report.methods.filter(row => row.method === '微信' || row.method === '现金'), [
    { method: '微信', opening: 1000, income: 200 + 100 + 300 + 100 + 600 + 30, expense: 30 + 400, closing: 1000 + 1330 - 430 },
    { method: '现金', opening: 30, income: 80 + 79 + 40 + 120, expense: 0, closing: 30 + 319 },
  ])
  // 销售单明细 + 补收货款 = 当天流水里全部「销售单」行
  const nextDay = getDailyReport(db, '2026-10-19')
  assert.deepEqual(nextDay.orders.map(row => [row.orderNo, row.via, row.amount]), [['XSCKD-20261019-0001', '欠款', 666]])
  assert.deepEqual(nextDay.others, [{ kind: '补收货款', detail: 'XSCKD-20261018-0007，10-18 的单', method: '微信', amount: 200 }])

  /* ── 空的一天、乱填的日期 ── */
  const empty = getDailyReport(db, '2026-11-02')
  assert.equal(empty.salesToday, 0)
  assert.equal(empty.salesTodayOut, 0)
  assert.equal(empty.salesTodayReturn, 0)
  assert.equal(empty.salesMonth, 0)
  assert.equal(empty.debtToday, 0)
  assert.equal(empty.debtTodayCount, 0)
  assert.equal(empty.unrefundedToday, 0)
  assert.deepEqual(empty.orders, [])
  assert.deepEqual(empty.orderNoGaps, [])
  assert.equal(empty.methods.find(row => row.method === '微信')?.opening, 1000 + 1330 - 430 + 200 - 777)
  assert.match(getDailyReport(db, 'bad').date, /^\d{4}-\d{2}-\d{2}$/)

  /* ── 销售额指标按单据独立汇总：含费用、加回定金、不扣收款抹零 ── */
  const salesDay = '2026-12-15'
  // 货款 1000 + 运费 120.37 - 定金 200 = 单据合计 920.37，实际销售额 1120.37。
  order({ no: 'XSCKD-20261215-0001', date: salesDay, ledgerId: ledgerA, total: 920.37,
    deposit: 200, fees: [['运费', 120.37]], payments: [['现金', 900]], roundOff: 20.37 })
  order({ no: 'XSCKD-20261215-0002', date: salesDay, ledgerId: ledgerA, total: 80, fees: [['优惠', -20]] })
  order({ no: 'XSCKD-20261215-0003', date: salesDay, ledgerId: ledgerA, total: 0, deposit: 50 })
  // 货款 100 - 退货运费 14.88 = 退款 85.12，尚未退款也按单据日期扣减。
  order({ no: 'XSTHD-20261215-0001', date: salesDay, ledgerId: ledgerA, type: 'RETURN', total: 85.12,
    fees: [['退货运费', -14.88]] })
  order({ no: 'XSCKD-20261201-0001', date: '2026-12-01', ledgerId: ledgerA, total: 150, deposit: 50 })
  order({ no: 'XSCKD-20261130-0001', date: '2026-11-30', ledgerId: ledgerA, total: 777 })
  order({ no: 'XSCKD-20261216-0001', date: '2026-12-16', ledgerId: ledgerA, total: 888 })
  order({ no: 'XSCKD-20261215-0004', date: salesDay, ledgerId: ledgerA, total: 999, deposit: 100, reversedBy: 99 })
  order({ no: 'XSHCD-20261215-0001', date: salesDay, ledgerId: ledgerA, type: 'REVERSAL', total: 999 })
  order({ no: 'XSTHD-20261215-0002', date: salesDay, ledgerId: ledgerA, type: 'RETURN', total: 333, reversedBy: 99 })
  order({ no: '', date: salesDay, ledgerId: ledgerA, status: 'DRAFT', total: 666 })

  const salesBeforeEntries = getDailyReport(db, salesDay)
  assert.equal(salesBeforeEntries.salesToday, 1165.25, '实际销售额含正负普通费用、加回定金，减去含费用退款；排除红冲和草稿')
  assert.equal(salesBeforeEntries.salesTodayOut, 1250.37, '今日出货金额含正负普通费用、加回定金；排除红冲和草稿')
  assert.equal(salesBeforeEntries.salesTodayReturn, 85.12, '今日退货金额含退货单费用；排除被红冲的退货单')
  assert.equal(salesBeforeEntries.salesMonth, 1365.25, '月初累计到所选日：包含月初定金，不含上月或之后日期的单据')
  assert.equal(salesBeforeEntries.debtToday, 80, '已付款单、被红冲单、红冲单、草稿和其他日期单据不计今日欠款，全额定金抵扣后的欠款为 0')
  assert.equal(salesBeforeEntries.unrefundedToday, 85.12, '未退款单独按含费用的单据合计显示，不抵减欠款')
  entry(salesDay, '销售单', 'XSCKD-20261215-0001', '现金', 900)
  entry(salesDay, '销售单', '手工单号', '现金', 9999)
  entry(salesDay, '销售单', 'XSCKD-20261201-0001', '现金', 150)
  entry(salesDay, '销售单', 'XSCKD-20261215-0004', '现金', 999)
  entry(salesDay, '销售单', 'XSHCD-20261215-0001', '现金', -999)
  debt(ledgerA, 'DEBT', salesDay, 20.37, 'XSCKD-20261215-0001')
  const salesAfterEntries = getDailyReport(db, salesDay)
  assert.equal(salesAfterEntries.salesToday, salesBeforeEntries.salesToday, '实收、抹零、手工流水、补收、红冲流水和账本登记均不改变今日销售额')
  assert.equal(salesAfterEntries.salesTodayOut, salesBeforeEntries.salesTodayOut, '流水和账本登记不改变今日出货金额')
  assert.equal(salesAfterEntries.salesTodayReturn, salesBeforeEntries.salesTodayReturn, '流水和账本登记不改变今日退货金额')
  assert.equal(salesAfterEntries.salesMonth, salesBeforeEntries.salesMonth, '流水和账本登记也不改变本月销售额')
  assert.equal(salesAfterEntries.debtToday, salesBeforeEntries.debtToday, '今日欠款只看销售业务付款状态，不因账本和流水金额变化而改变')
  assert.equal(getDailyReport(db, '2026-12-14').salesMonth, 200, '回看历史日报只累计到所选日期')
  assert.equal(getDailyReport(db, '2026-12-16').salesMonth, 2253.25, '后一天的单据在后一天才进入本月累计')
  const monthStats = getSalesStats(db, '2026-12')
  assert.equal(monthStats.monthSalesCents, 233837, '销售页顶部销售额也应加回定金并保留普通费用')
  assert.equal(monthStats.monthRefundCents, 8512, '销售页顶部退款也排除被红冲的单据')
  assert.equal(monthStats.monthAmountCents, 225325, '销售净额与销售、退款分项使用相同口径')
  assert.equal(getDailyReport(db, '2026-12-31').salesMonth,
    (monthStats.monthSalesCents - monthStats.monthRefundCents) / 100,
    '同一月份、同一仓库范围：日报本月销售额等于销售页本月销售金额减本月退款金额')

  /* ── 今日欠款：未付款单已扣定金、保留费用；退款单独展示 ── */
  const unpaidDay = '2027-01-10'
  const unpaidOrderId = order({ no: 'XSCKD-20270110-0001', date: unpaidDay, ledgerId: ledgerA,
    total: 850.35, deposit: 200, fees: [['运费', 50.35]] })
  // 已记入账本依然是未付款销售单，金额按单据取，不用账本金额。
  debt(ledgerA, 'DEBT', unpaidDay, 999, 'XSCKD-20270110-0001')
  const unpaidReturnId = order({ no: 'XSTHD-20270110-0001', date: unpaidDay, ledgerId: ledgerA,
    type: 'RETURN', total: 120.25, fees: [['退货运费', -10]] })
  order({ no: 'XSCKD-20270110-0002', date: unpaidDay, ledgerId: ledgerA, total: 1000, payments: [['现金', 1000]] })
  order({ no: 'XSTHD-20270110-0002', date: unpaidDay, ledgerId: ledgerA, type: 'RETURN', total: 80, payments: [['现金', 80]] })
  order({ no: 'XSZF-20270110-0001', date: unpaidDay, ledgerId: ledgerA, status: 'VOID', total: 600 })
  order({ no: 'XSTZF-20270110-0001', date: unpaidDay, ledgerId: ledgerA, type: 'RETURN', status: 'VOID', total: 700 })
  const unpaidReport = getDailyReport(db, unpaidDay)
  assert.equal(unpaidReport.debtToday, 850.35, '货款 1000 + 运费 50.35 - 定金 200；定金只扣一次，费用保留')
  assert.equal(unpaidReport.debtTodayCount, 1, '只数符合条件的未付款出库单')
  assert.equal(unpaidReport.unrefundedToday, 120.25, '未退款只取当天已过账未退款的有效退货单')
  assert.deepEqual(unpaidReport.orders.filter(row => row.orderNo === 'XSTHD-20270110-0001').map(row => [row.via, row.amount]),
    [['未退款', -120.25]], '未退款仍独立展示，不归为欠款')
  db.prepare("UPDATE sales_orders SET payment_method = '现金', paid_cents = total_cents WHERE id IN (?, ?)")
    .run(unpaidOrderId, unpaidReturnId)
  const settledReport = getDailyReport(db, unpaidDay)
  assert.equal(settledReport.debtToday, 0, '销售单补登付款后移出今日欠款，即使原账本记录仍在')
  assert.equal(settledReport.debtTodayCount, 0)
  assert.equal(settledReport.unrefundedToday, 0, '退货单补登退款后移出未退款')

  /* ── 今日资金回款以每日流水为准，账本单侧收款明确列为待补流水 ── */
  const repaymentDay = '2027-02-10'
  assert.equal(getDailyReport(db, repaymentDay).repaymentToday, 0)
  createDebtTransaction(db, { ledgerId: ledgerA, type: 'PAYMENT', date: repaymentDay, amount: 123.45, method: '微信' })
  const accountCount = db.prepare('SELECT COUNT(*) AS n FROM account_entries WHERE date = ?').get(repaymentDay) as { n: number }
  assert.equal(accountCount.n, 1, '账本收款同步一条每日流水')
  const linkedReport = getDailyReport(db, repaymentDay)
  assert.equal(linkedReport.repaymentToday, 123.45, '同一笔资金回款只计一次')
  assert.equal(linkedReport.repaymentTodayCount, 1)
  assert.equal(linkedReport.repaymentReconciliation.pendingAccountAmount, 0)
  assert.equal(linkedReport.repaymentReconciliation.pendingAccountCount, 0)

  /* ── 账本非现金结算进入回款明细和合计，不影响资金结余或增加核对差异 ── */
  db.prepare(`INSERT INTO debt_transactions
    (ledger_id, type, amount_cents, date, method, remark, created_at)
    VALUES (?, 'PAYMENT', 20025, ?, '定金抵扣', '原定金转结款', ?)`)
    .run(ledgerA, repaymentDay, now)
  createDebtTransaction(db, { ledgerId: ledgerA, type: 'WRITE_OFF', date: repaymentDay,
    amount: 0.15, writeOffReason: '抹零', remark: '尾款抹零' })
  const adjustedReport = getDailyReport(db, repaymentDay)
  assert.equal(adjustedReport.repaymentToday, 323.85)
  assert.equal(adjustedReport.repaymentTodayCount, 3)
  const adjustedMonth = getDebtDashboardStats(db, '2027-02')
  assert.equal(adjustedMonth.monthAccountReceipt, 123.45, '到账只汇总每日流水的欠款入账')
  assert.equal(adjustedMonth.monthAccountReceiptCount, 1)
  assert.equal(adjustedMonth.monthPayment, 323.70, '账本收款包含定金抵扣')
  assert.equal(adjustedMonth.monthWriteOff, 0.15, '减免单列，不混入资金到账')
  assert.deepEqual(adjustedReport.others, [
    { kind: '欠款回款', detail: '甲小区1栋', method: '微信', amount: 123.45 },
    { kind: '定金抵扣', detail: '甲小区1栋（原定金转结款）', method: '定金抵扣', amount: 200.25 },
    { kind: '抹零', detail: '甲小区1栋（尾款抹零）', method: '抹零', amount: 0.15 },
  ])
  assert.equal(Math.round(adjustedReport.others.reduce((total, row) => total + row.amount, 0) * 100), 32385,
    '回款明细分组的合计包含抵扣和抹零，保留分精度')
  assert.deepEqual(adjustedReport.methods, linkedReport.methods, '非现金结算不改变各付款方式的收支和结余')
  assert.deepEqual(adjustedReport.repaymentReconciliation.differences, linkedReport.repaymentReconciliation.differences,
    '定金抵扣、减免不产生待补流水差异')
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM account_entries WHERE date = ?').get(repaymentDay) as { n: number }).n, 1,
    '生成日报不为定金抵扣和抹零新增每日流水')

  /* ── 定金抵扣后当天未付款：余款归欠款，定金抵扣仍独立计入小计 ── */
  const depositDebtDay = '2026-11-03'
  const depositDebtNo = 'XSCKD-20261103-0017'
  order({ no: depositDebtNo, date: depositDebtDay, ledgerId: ledgerA,
    address: '定金余款工地', total: 740, deposit: 1000 })
  const depositDebtReport = getDailyReport(db, depositDebtDay)
  assert.deepEqual(depositDebtReport.orders.map(row => [row.orderNo, row.via, row.amount]), [
    [depositDebtNo, '定金抵扣', 1000],
    [depositDebtNo, '欠款', 740],
  ])
  assert.equal(depositDebtReport.salesToday, 1740, '含定金的实际销售额仍为 1740')
  assert.equal(depositDebtReport.salesTodayOut, 1740)
  assert.equal(depositDebtReport.salesTodayReturn, 0)
  assert.equal(depositDebtReport.debtToday, 740, '今日欠款为定金抵扣后的余款')
  assert.equal(depositDebtReport.orders.filter(row => row.via === '定金抵扣').reduce((sum, row) => sum + row.amount, 0), 1000,
    '今日定金抵扣小计保留 1000')
  debt(ledgerA, 'DEBT', depositDebtDay, 300, depositDebtNo)
  assert.deepEqual(getDailyReport(db, depositDebtDay).orders, depositDebtReport.orders,
    '部分欠款已登记到账本时，未登记余款合并到同一行欠款，不重复计算')
  order({ no: 'XSCKD-20261104-0001', date: '2026-11-04', ledgerId: ledgerA, total: 0, deposit: 500 })
  assert.deepEqual(getDailyReport(db, '2026-11-04').orders.map(row => [row.via, row.amount]), [['定金抵扣', 500]],
    '全额定金抵扣的单据不产生额外欠款行')

  /* 费用子类（日常开支 / 货款 / 物流费 / 成本）分别携带 subtype；支付方式仍包含全部实际收付。 */
  const costDay = '2027-04-12'
  entry(costDay, '费用', '运费支出', '微信', -20.15)
  entry(costDay, '费用', '运费收入', '微信', 30.20, { expenseSubtype: 'DAILY' })
  entry(costDay, '费用', '供应商货款', '微信', -120.00, { expenseSubtype: 'PURCHASE' })
  entry(costDay, '费用', '物流单号：SF001', '微信', -15.50, { expenseSubtype: 'LOGISTICS' })
  entry(costDay, '成本', '采购成本', '微信', -500.25, { remark: '补货' })
  entry(costDay, '费用', '成本退款', '微信', 50.10, { expenseSubtype: 'COST' })
  entry('2027-04-13', '成本', '次日采购', '微信', -999)
  const costReport = getDailyReport(db, costDay)
  assert.deepEqual(costReport.fees, [
    { detail: '运费支出', method: '微信', amount: -20.15, subtype: 'DAILY' },
    { detail: '运费收入', method: '微信', amount: 30.20, subtype: 'DAILY' },
    { detail: '供应商货款', method: '微信', amount: -120.00, subtype: 'PURCHASE' },
    { detail: '物流单号：SF001', method: '微信', amount: -15.50, subtype: 'LOGISTICS' },
  ])
  assert.deepEqual(costReport.costs, [
    { detail: '采购成本（补货）', method: '微信', amount: -500.25, subtype: 'COST' },
    { detail: '成本退款', method: '微信', amount: 50.10, subtype: 'COST' },
  ], '正负成本均单列，并仅取日报当天流水')
  assert.equal(costReport.salesToday, 0, '成本不改变销售额')
  assert.equal(costReport.salesTodayOut, 0)
  assert.equal(costReport.salesTodayReturn, 0)
  const costMethod = costReport.methods.find(row => row.method === '微信')!
  assert.equal(costMethod.income, 80.30)
  assert.equal(costMethod.expense, 655.90)
  assert.equal(Math.round((costMethod.closing - costMethod.opening) * 100), -57560)
  assert.deepEqual(getDailyReport(db, '2027-04-14').costs, [])

  /* ── 向上抹零（round_off_cents < 0）：按实收/实退入流水，不产生欠款或未退款 ── */
  const roundUpDay = '2027-05-10'
  order({ no: 'XSCKD-20270510-0001', date: roundUpDay, ledgerId: ledgerA, address: '甲小区1栋', total: 31.6, payments: [['现金', 32]], roundOff: -0.4 })
  order({ no: 'XSTHD-20270510-0001', date: roundUpDay, ledgerId: ledgerA, type: 'RETURN', address: '甲小区1栋', total: 31.6, payments: [['微信', 32]], roundOff: -0.4 })
  entry(roundUpDay, '销售单', 'XSCKD-20270510-0001', '现金', 32, { remark: '向上抹零 ¥0.40' })
  entry(roundUpDay, '销售单', 'XSTHD-20270510-0001', '微信', -32, { remark: '向上抹零 ¥0.40' })
  const roundUpReport = getDailyReport(db, roundUpDay)
  assert.deepEqual(roundUpReport.orders.map(row => [row.orderNo, row.via, row.amount]), [
    ['XSCKD-20270510-0001', '现金', 32],
    ['XSTHD-20270510-0001', '微信', -32],
  ], '向上抹零单据按实际收付列明细，不会产生多余的欠款或未退款行')
  assert.equal(roundUpReport.salesToday, 0, '销售额按单据合计 31.60 − 31.60 = 0，不受向上抹零影响')
  assert.equal(roundUpReport.salesTodayOut, 31.6, '出货金额按单据合计，不受向上抹零影响')
  assert.equal(roundUpReport.salesTodayReturn, 31.6, '退货金额按单据合计，不受向上抹零影响')
  assert.equal(roundUpReport.debtToday, 0)
  assert.equal(roundUpReport.unrefundedToday, 0)

  console.log('daily-report: ok')
} finally {
  db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
