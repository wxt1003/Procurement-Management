import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { addPaymentMethod, getDailyReport, openAppDatabase, setPaymentMethodActive, type AppDatabase } from './db'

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
      (sync_key, date, direction, entry_type, subject, payment_method, amount_cents, remark,
       deposit_id, debt_ledger_id, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `k${seq}`, date, yuan >= 0 ? 'INCOME' : 'EXPENSE', type, subject, method, Math.round(yuan * 100),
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
  remark?: string
  type?: 'OUT' | 'RETURN' | 'REVERSAL'
  status?: string
  total: number
  payments?: Array<[string, number]>
  roundOff?: number
  deposit?: number
  reversedBy?: number
}
function order(input: OrderInput) {
  const paid = (input.payments ?? []).reduce((total, [, yuan]) => total + yuan, 0)
  const id = Number(db.prepare(`
    INSERT INTO sales_orders
      (order_no, date, status, doc_type, customer_name, ledger_id, total_cents, paid_cents, round_off_cents,
       payment_method, remark, reversed_by_id, posted_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.no, input.date, input.status ?? 'POSTED', input.type ?? 'OUT', input.customer ?? '', input.ledgerId,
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
  order({ no: 'XSCKD-20261018-0001', date: DAY, ledgerId: ledgerA, customer: '张女士', remark: '送货上楼', total: 350, payments: [['微信', 200]] })
  debt(ledgerA, 'DEBT', DAY, 150, 'XSCKD-20261018-0001')
  // 定金抵扣 + 抹零（合计已扣掉定金）
  order({ no: 'XSCKD-20261018-0003', date: DAY, ledgerId: ledgerB, customer: '李先生', total: 80, payments: [['现金', 79]], roundOff: 1, deposit: 50 })
  // 单据上登记的是两种方式，流水里记的是一笔微信：以流水为准
  order({ no: 'XSCKD-20261018-0004', date: DAY, ledgerId: ledgerB, total: 100, payments: [['微信', 60], ['现金', 40]] })
  // 没收钱也没记欠款
  order({ no: 'XSCKD-20261018-0006', date: DAY, ledgerId: ledgerB, customer: '王师傅', total: 60 })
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
  entry(DAY, '定金', '订单号：464，地址：丙花园', '微信', 600, { depositId })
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

  /* ── 销售单明细：一张单拆成收款（流水）/ 定金抵扣 / 欠款 / 未收款几行 ── */
  assert.deepEqual(report.orders.map(row => [row.orderNo, row.via, row.amount, row.remark]), [
    ['XSCKD-20261018-0001', '微信', 200, '张女士，送货上楼'],
    ['XSCKD-20261018-0001', '欠款', 150, ''],
    ['XSCKD-20261018-0002', '现金', 80, '销售业务里没有这张单'],
    ['XSCKD-20261018-0003', '现金', 79, '李先生；抹零 ¥1.00'],
    ['XSCKD-20261018-0003', '定金抵扣', 50, ''],
    ['XSCKD-20261018-0004', '微信', 100, ''],
    ['XSCKD-20261018-0006', '未收款', 60, '王师傅'],
    ['XSCKD-20261018-0007', '微信', 300, ''],
    ['XSCKD-20261018-0007', '未收款', 200, ''],
    ['XSCKD-20261018-0009', '现金', 40, ''],
    ['XSTHD-20261018-0001', '微信', -30, ''],
  ])
  assert.equal(report.salesToday, 200 + 150 + 80 + 79 + 50 + 100 + 60 + 500 + 40 - 30, '抹零不算销售额，定金抵扣算')
  assert.equal(report.orderCount, 8)
  assert.equal(report.salesMonth, report.salesToday + 100, '本月：同一口径累计到当天（10-17 那张当天没收款）')
  assert.deepEqual(report.orderNoGaps, ['0008'], '被红冲的、只在流水里的单号都不算断号')

  /* ── 欠款 / 定金指标 ── */
  assert.equal(report.debtToday, 170, '今日欠款含费用类欠款')
  assert.equal(report.debtTodayCount, 2)
  assert.equal(report.repaymentToday, 120)
  assert.equal(report.writeOffToday, 5)
  assert.equal(report.outstandingDebt, 150 + 300 + 20 - 120 - 5)
  assert.equal(report.owingLedgerCount, 1)
  assert.equal(report.pendingDepositTotal, 600)
  assert.equal(report.pendingDepositCount, 1)
  assert.equal(report.newDepositCount, 1)

  /* ── 定金与欠款回款、费用：照流水原样，不归类 ── */
  assert.deepEqual(report.others, [
    { kind: '补收货款', detail: 'XSCKD-20261017-0001，10-17 的单（付款日期 2026-10-17）', method: '微信', amount: 100 },
    { kind: '定金', detail: '#464 丙花园', method: '微信', amount: 600 },
    { kind: '欠款回款', detail: '乙小区2栋', method: '现金', amount: 120 },
  ])
  assert.deepEqual(report.fees, [
    { detail: '其他收入（运费）', method: '微信', amount: 30 },
    { detail: '陶壹货款', method: '微信', amount: -400 },
  ])

  /* ── 付款方式以流水为准：昨日结余 = 期初 + 之前全部流水；停用且没余额、没流水的不列 ── */
  assert.ok(!report.methods.some(row => row.method === '已停用无余额'))
  assert.deepEqual(report.methods.filter(row => row.method === '微信' || row.method === '现金'), [
    { method: '微信', opening: 1000, income: 200 + 100 + 300 + 100 + 600 + 30, expense: 30 + 400, closing: 1000 + 1330 - 430 },
    { method: '现金', opening: 30, income: 80 + 79 + 40 + 120, expense: 0, closing: 30 + 319 },
  ])
  // 销售单明细 + 补收货款 = 当天流水里全部「销售单」行
  const nextDay = getDailyReport(db, '2026-10-19')
  assert.deepEqual(nextDay.orders.map(row => [row.orderNo, row.via, row.amount]), [['XSCKD-20261019-0001', '未收款', 666]])
  assert.deepEqual(nextDay.others, [{ kind: '补收货款', detail: 'XSCKD-20261018-0007，10-18 的单', method: '微信', amount: 200 }])

  /* ── 空的一天、乱填的日期 ── */
  const empty = getDailyReport(db, '2026-11-02')
  assert.equal(empty.salesToday, 0)
  assert.equal(empty.salesMonth, 0)
  assert.deepEqual(empty.orders, [])
  assert.deepEqual(empty.orderNoGaps, [])
  assert.equal(empty.methods.find(row => row.method === '微信')?.opening, 1000 + 1330 - 430 + 200 - 777)
  assert.match(getDailyReport(db, 'bad').date, /^\d{4}-\d{2}-\d{2}$/)

  console.log('daily-report: ok')
} finally {
  db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
