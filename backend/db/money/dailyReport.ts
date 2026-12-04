/**
 * 销售日报（2026-10-22 用户定，替代每天手做的 Excel）。只读，按当前门店的库算，结果完全由数据决定。
 *
 * · 销售单明细（2026-10-23 用户定）：单号、金额取销售业务（sales_orders，已过账、未被红冲的出库单 / 退货单，
 *   按单据日期归到当天），付款方式和付款金额以当天流水里科目是这个单号的「销售单」行为准。
 *   一张单拆成几行——流水里每条收款一行（备注在首行显示该单地址）、用掉的定金一行「定金抵扣」、
 *   地址账本里记在这个单号上的欠款及尚未收款的剩余合并为一行「欠款」。
 *   退货单各行都是负数，没退的剩余记「未退款」。明细用于展示收款拆分。
 *   流水里有、销售业务里没有的单号（2026-10-20 进销存开单之前、或手工记的）照样列出，金额就是流水金额。
 * · 今日 / 本月销售额按销售业务的实际销售金额计算：已过账、未被红冲的出库单（合计加回定金抵扣）减退货单合计；
 *   同时返回今日出货金额（salesTodayOut）与退货金额（salesTodayReturn）分项供纸面副标题展示。
 *   保留普通单据费用，不扣收款抹零，不受资金流水或账本登记影响；本月从月初累计到所选日期。
 * · 今日欠款 = 所选日期已过账、未被红冲、未登记付款方式的出库单合计（已扣定金，保留普通费用）。
 *   同条件的退货单合计单独作为「未退款」显示，不抵减今日欠款。
 * · 今日欠款回款 = 当天每日流水的正数「欠款入账」+ 地址账本当天的定金抵扣、减免。
 *   现金收款两侧未关联及金额 / 日期 / 地址 / 付款方式差异独立核对；定金抵扣和减免无需补资金流水。
 * · 累计欠款 = 截至所选日期，余额大于 0 的非散客地址账本余额之和（与地址账本页「待收总欠款」同口径，
 *   负余额即客户结余不冲减其他地址欠款）；未结清地址数同口径。
 * · 流水当天收的是别的日期的单（补登往日的收款），不算今天的销售额，列在「定金与欠款回款」里记「补收货款」。
 *   这样销售单明细加上补收货款，正好是当天流水里全部「销售单」行，和付款方式一栏对得上。
 * · 定金与欠款回款明细含当天流水里的「定金」「欠款入账」，以及账本当天的定金抵扣、减免；费用收支按日常开支、货款、物流费、成本归集。
 * · 费用详情直接用流水科目，有备注接在括号里——科目是手填的自由文本，不做任何归类。
 * · 各付款方式：昨日结余 = 期初余额 + 当天之前全部流水（和每日流水页顶部同一口径），不是开账初始金额。
 * · 未抵扣定金只能按定金现在的状态算（定金不记抵扣日期），回看旧日报时这一项是今天的状态。
 */
import { expenseSubtypeOf, type ExpenseSubtype } from '../../../src/domain/accountExpense'
import { type AppDatabase, centsToMoney, moneyToCents, normalizeIsoDate } from '../core'
import { getAllPaymentMethods, getPaymentBalancesBeforeDate, getPaymentMethods } from '../settings'
import { SALES_ORDER_ACTUAL_CENTS_SQL } from '../salesAmount'
import { getDailyRepayment, type DailyRepaymentReconciliation } from './dailyRepayment'

export interface DailyReportOrderRow {
  orderNo: string
  via: string
  amount: number
  remark: string
}

export interface DailyReportOtherRow {
  kind: string
  detail: string
  method: string
  amount: number
}

export interface DailyReportFeeRow {
  detail: string
  method: string
  amount: number
  subtype?: ExpenseSubtype
}

export interface DailyReportMethodRow {
  method: string
  opening: number
  income: number
  expense: number
  closing: number
}

export interface DailyReport {
  date: string
  salesToday: number
  salesTodayOut: number
  salesTodayReturn: number
  salesMonth: number
  orderCount: number
  debtToday: number
  debtTodayCount: number
  unrefundedToday: number
  repaymentToday: number
  repaymentTodayCount: number
  repaymentReconciliation: DailyRepaymentReconciliation
  writeOffToday: number
  outstandingDebt: number
  owingLedgerCount: number
  pendingDepositTotal: number
  pendingDepositCount: number
  newDepositCount: number
  methods: DailyReportMethodRow[]
  orders: DailyReportOrderRow[]
  orderNoGaps: string[]
  others: DailyReportOtherRow[]
  fees: DailyReportFeeRow[]
  costs: DailyReportFeeRow[]
}

interface CentsOrderRow { date: string; orderNo: string; via: string; cents: number; remark: string }
interface SalesPaymentEntry { date: string; orderNo: string; method: string; cents: number; remark: string }
/** 流水里收的是别的日期的单（补登往日的收款） */
interface LatePaymentRow { orderNo: string; orderDate: string; method: string; cents: number; remark: string }

const NOT_DELETED = "COALESCE(deleted_at, '') = ''"

/**
 * 一段日期内的销售单明细（分），展示收款拆分，不用于计算销售额指标。
 * 单号、金额、定金抵扣、欠款取销售业务；收了多少、用什么方式收以同一天流水里科目是这个单号的「销售单」行为准。
 * 流水里有、销售业务里没有的单号照样列出（金额就是流水金额）；流水收的是别的日期的单，归到 late，不算销售额。
 */
function salesOrderRows(db: AppDatabase, from: string, to: string) {
  const orders = db.prepare(`
    SELECT o.id, o.order_no, o.doc_type, o.date, o.total_cents, o.round_off_cents,
           o.address,
           (SELECT COALESCE(SUM(t.amount_cents), 0) FROM debt_transactions t
             WHERE t.order_no = o.order_no AND t.ledger_id = o.ledger_id AND t.type = 'DEBT'
               AND COALESCE(t.deleted_at, '') = '') AS debt_cents
    FROM sales_orders o
    WHERE o.status = 'POSTED' AND o.doc_type IN ('OUT', 'RETURN') AND o.reversed_by_id = 0
      AND o.date BETWEEN ? AND ?
    ORDER BY o.date, o.order_no, o.id
  `).all(from, to) as Array<Record<string, unknown>>
  const depositsOf = db.prepare('SELECT amount_cents FROM sales_order_fees WHERE order_id = ? AND deposit_id IS NOT NULL ORDER BY sort_order, id')
  const orderDateOf = db.prepare(`
    SELECT date FROM sales_orders
    WHERE order_no = ? AND status = 'POSTED' AND doc_type IN ('OUT', 'RETURN') AND reversed_by_id = 0
    LIMIT 1
  `)

  // 流水按「日期 + 单号」分组，组内保持流水里的先后
  const entries = (db.prepare(`
    SELECT date, subject, payment_method, amount_cents, remark FROM account_entries
    WHERE entry_type = '销售单' AND date BETWEEN ? AND ?
    ORDER BY date, sort_order, id
  `).all(from, to) as Array<Record<string, unknown>>).map((entry): SalesPaymentEntry => ({
    date: String(entry.date),
    orderNo: String(entry.subject ?? '').trim(),
    method: String(entry.payment_method ?? ''),
    cents: Number(entry.amount_cents ?? 0),
    remark: String(entry.remark ?? '').trim(),
  }))
  const entriesByKey = new Map<string, SalesPaymentEntry[]>()
  for (const entry of entries) {
    const key = `${entry.date}|${entry.orderNo}`
    entriesByKey.set(key, [...(entriesByKey.get(key) ?? []), entry])
  }

  const groups: CentsOrderRow[][] = []
  for (const order of orders) {
    const date = String(order.date)
    const orderNo = String(order.order_no ?? '')
    const sign = order.doc_type === 'RETURN' ? -1 : 1
    const roundOff = Number(order.round_off_cents ?? 0)
    const debtCents = Number(order.debt_cents ?? 0)
    const key = `${date}|${orderNo}`
    const payments = entriesByKey.get(key) ?? []
    entriesByKey.delete(key)

    const rows: CentsOrderRow[] = payments.map(entry => ({ date, orderNo, via: entry.method, cents: entry.cents, remark: '' }))
    // 定金抵扣是一行负数费用，单据合计已经扣掉了；退货单不能挂定金
    for (const fee of depositsOf.all(order.id) as Array<{ amount_cents: number }>) {
      if (Number(fee.amount_cents) < 0) rows.push({ date, orderNo, via: '定金抵扣', cents: -Number(fee.amount_cents), remark: '' })
    }
    // 抹零在登记收款时才定，当天流水里没有收款就不扣
    const paid = Math.abs(sumCents(payments.map(entry => entry.cents)))
    const unsettled = Number(order.total_cents ?? 0) - (payments.length ? paid + roundOff : 0) - Math.abs(debtCents)
    const displayedDebtCents = debtCents + (sign > 0 ? Math.max(unsettled, 0) : 0)
    if (displayedDebtCents !== 0) rows.push({ date, orderNo, via: '欠款', cents: displayedDebtCents, remark: '' })
    if (sign < 0 && unsettled > 0) rows.push({ date, orderNo, via: '未退款', cents: -unsettled, remark: '' })

    // 日报备注只显示单据保存的地址；同一张单有多行时只在首行填一次。
    if (rows.length) rows[0].remark = String(order.address ?? '').trim()
    if (rows.length) groups.push(rows)
  }

  const late: Array<LatePaymentRow & { date: string }> = []
  for (const [key, payments] of entriesByKey) {
    const [date, orderNo] = key.split('|')
    const orderDate = (orderDateOf.get(orderNo) as { date: string } | undefined)?.date
    if (orderDate && orderDate !== date) {
      for (const entry of payments) late.push({ date, orderNo, orderDate, method: entry.method, cents: entry.cents, remark: entry.remark })
      continue
    }
    groups.push(payments.map(entry => ({
      date, orderNo, via: entry.method, cents: entry.cents,
      remark: '',
    })))
  }

  // 按日期、单号排（出库单在前、退货单在后）；同一张单内保持「收款、定金抵扣、欠款 / 未退款」的顺序
  groups.sort((a, b) => a[0].date.localeCompare(b[0].date) || (a[0].orderNo < b[0].orderNo ? -1 : a[0].orderNo > b[0].orderNo ? 1 : 0))
  return { rows: groups.flat(), late }
}

const sumCents = (values: number[]) => values.reduce((total, value) => total + value, 0)

/** 当天出库单号（XSCKD-yyyymmdd-nnnn）里缺的序号 */
function orderNoGaps(date: string, orderNos: string[]) {
  const prefix = `XSCKD-${date.replace(/-/g, '')}-`
  const seqs = new Set(orderNos
    .filter(no => no.startsWith(prefix))
    .map(no => Number(no.slice(prefix.length)))
    .filter(seq => Number.isInteger(seq) && seq > 0))
  const max = Math.max(0, ...seqs)
  const gaps: string[] = []
  for (let seq = 1; seq <= max; seq += 1) if (!seqs.has(seq)) gaps.push(String(seq).padStart(4, '0'))
  return gaps
}

function withRemark(subject: string, remark: string) {
  return remark ? `${subject}（${remark}）` : subject
}

export function getDailyReport(db: AppDatabase, dateInput: unknown): DailyReport {
  const date = normalizeIsoDate(dateInput)
  const monthStart = `${date.slice(0, 8)}01`
  const repayment = getDailyRepayment(db, date)

  const { rows: orderRows, late } = salesOrderRows(db, date, date)
  // 同 SalesOrderView.saleCents：单据合计已含费用，只加回定金抵扣。
  // 按单据日期统计，避免补收货款、手工流水或账本欠款改变销售额。
  const sales = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN date = ? THEN (CASE WHEN doc_type = 'RETURN' THEN -actual_cents ELSE actual_cents END) ELSE 0 END), 0) AS today,
           COALESCE(SUM(CASE WHEN date = ? AND doc_type = 'OUT' THEN actual_cents ELSE 0 END), 0) AS todayOut,
           COALESCE(SUM(CASE WHEN date = ? AND doc_type = 'RETURN' THEN actual_cents ELSE 0 END), 0) AS todayReturn,
           COALESCE(SUM(CASE WHEN doc_type = 'RETURN' THEN -actual_cents ELSE actual_cents END), 0) AS month
    FROM (
      SELECT o.date,
             o.doc_type,
             ${SALES_ORDER_ACTUAL_CENTS_SQL} AS actual_cents
      FROM sales_orders o
      WHERE o.status = 'POSTED' AND o.doc_type IN ('OUT', 'RETURN') AND o.reversed_by_id = 0
        AND o.date BETWEEN ? AND ?
    )
  `).get(date, date, date, monthStart, date) as {
    today: number
    todayOut: number
    todayReturn: number
    month: number
  }

  // payment_method 为空即销售业务的未付款 / 未退款；total_cents 已扣定金且包含普通费用。
  const unpaid = db.prepare(`
    SELECT doc_type, COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS cents
    FROM sales_orders
    WHERE date = ? AND status = 'POSTED' AND doc_type IN ('OUT', 'RETURN') AND reversed_by_id = 0
      AND COALESCE(payment_method, '') = ''
    GROUP BY doc_type
  `).all(date) as Array<{ doc_type: string; n: number; cents: number }>
  const unpaidOut = unpaid.find(row => row.doc_type === 'OUT') ?? { n: 0, cents: 0 }
  const unpaidReturn = unpaid.find(row => row.doc_type === 'RETURN') ?? { n: 0, cents: 0 }

  const entries = db.prepare(`
    SELECT e.entry_type, e.expense_subtype, e.subject, e.payment_method, e.amount_cents, e.remark,
           d.address AS deposit_address, l.address AS ledger_address
    FROM account_entries e
    LEFT JOIN deposit_records d ON d.id = e.deposit_id
    LEFT JOIN debt_ledgers l ON l.id = e.debt_ledger_id
    WHERE e.date = ?
    ORDER BY e.sort_order, e.id
  `).all(date) as Array<Record<string, unknown>>

  const others: DailyReportOtherRow[] = late.map(row => ({
    kind: row.cents < 0 ? '补退货款' : '补收货款',
    detail: withRemark(`${row.orderNo}，${row.orderDate.slice(5)} 的单`, row.remark),
    method: row.method,
    amount: centsToMoney(row.cents),
  }))
  const fees: DailyReportFeeRow[] = []
  const costs: DailyReportFeeRow[] = []
  for (const entry of entries) {
    const type = String(entry.entry_type ?? '')
    const subject = String(entry.subject ?? '').trim()
    const remark = String(entry.remark ?? '').trim()
    const method = String(entry.payment_method ?? '')
    const amount = centsToMoney(Number(entry.amount_cents ?? 0))
    if (type === '定金') {
      const detail = entry.deposit_address != null
        ? String(entry.deposit_address).trim()
        : subject
      others.push({ kind: '定金', detail: withRemark(detail, remark), method, amount })
    } else if (type === '欠款入账') {
      const address = String(entry.ledger_address ?? '').trim()
      others.push({ kind: amount < 0 ? '欠款退款' : '欠款回款', detail: withRemark(address || subject, remark), method, amount })
    } else {
      const subtype = expenseSubtypeOf({ entryType: type, expenseSubtype: String(entry.expense_subtype ?? '') })
      if (subtype === 'COST') {
        costs.push({ detail: withRemark(subject, remark), method, amount, subtype })
      } else if (subtype) {
        fees.push({ detail: withRemark(subject, remark), method, amount, subtype })
      }
    }
  }
  others.push(...repayment.nonCashRows)

  const debtDay = db.prepare(`
    SELECT type, COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents
    FROM debt_transactions WHERE date = ? AND ${NOT_DELETED} GROUP BY type
  `).all(date) as Array<{ type: string; n: number; cents: number }>
  const debtOf = (type: string) => debtDay.find(row => row.type === type) ?? { n: 0, cents: 0 }

  const ledgerBalances = db.prepare(`
    SELECT SUM(CASE WHEN t.type = 'DEBT' THEN t.amount_cents ELSE -t.amount_cents END) AS balance
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE t.date <= ? AND COALESCE(t.deleted_at, '') = '' AND c.is_walk_in = 0
    GROUP BY t.ledger_id
  `).all(date) as Array<{ balance: number }>
  const owingLedgerBalances = ledgerBalances
    .map(row => Number(row.balance ?? 0))
    .filter(balance => balance > 0)

  const pendingDeposit = db.prepare(`
    SELECT COUNT(*) AS n, COALESCE(SUM(d.deposit_amount_cents - COALESCE((
      SELECT SUM(t.amount_cents) FROM debt_transactions t
      WHERE t.deposit_id = d.id AND COALESCE(t.deleted_at, '') = ''
    ), 0)), 0) AS cents
    FROM deposit_records d WHERE d.status IN ('PENDING_DEDUCTION', 'PARTIALLY_DEDUCTED')
      AND d.date <= ? AND COALESCE(d.deleted_at, '') = ''
  `).get(date) as { n: number; cents: number }
  const newDeposit = db.prepare(`SELECT COUNT(*) AS n FROM deposit_records WHERE date = ? AND ${NOT_DELETED}`)
    .get(date) as { n: number }

  // 付款方式：启用的全列；停用的只在还有余额或当天有流水时列出
  const opening = getPaymentBalancesBeforeDate(db, date)
  const active = new Set(getPaymentMethods(db))
  const flows = new Map<string, { income: number; expense: number }>()
  for (const entry of entries) {
    const method = String(entry.payment_method ?? '')
    if (!method) continue
    const cents = Number(entry.amount_cents ?? 0)
    const flow = flows.get(method) ?? { income: 0, expense: 0 }
    if (cents > 0) flow.income += cents
    else flow.expense -= cents
    flows.set(method, flow)
  }
  const methodNames = [...new Set([...getAllPaymentMethods(db), ...Object.keys(opening), ...flows.keys()])]
  const methods = methodNames
    .filter(method => active.has(method) || moneyToCents(opening[method] ?? 0) !== 0 || flows.has(method))
    .map(method => {
      const openingCents = moneyToCents(opening[method] ?? 0)
      const flow = flows.get(method) ?? { income: 0, expense: 0 }
      return {
        method,
        opening: centsToMoney(openingCents),
        income: centsToMoney(flow.income),
        expense: centsToMoney(flow.expense),
        closing: centsToMoney(openingCents + flow.income - flow.expense),
      }
    })

  return {
    date,
    salesToday: centsToMoney(sales.today),
    salesTodayOut: centsToMoney(sales.todayOut),
    salesTodayReturn: centsToMoney(sales.todayReturn),
    salesMonth: centsToMoney(sales.month),
    orderCount: new Set(orderRows.map(row => row.orderNo)).size,
    debtToday: centsToMoney(unpaidOut.cents),
    debtTodayCount: Number(unpaidOut.n),
    unrefundedToday: centsToMoney(unpaidReturn.cents),
    repaymentToday: repayment.amount,
    repaymentTodayCount: repayment.count,
    repaymentReconciliation: repayment.reconciliation,
    writeOffToday: centsToMoney(Number(debtOf('WRITE_OFF').cents)),
    outstandingDebt: centsToMoney(sumCents(owingLedgerBalances)),
    owingLedgerCount: owingLedgerBalances.length,
    pendingDepositTotal: centsToMoney(Number(pendingDeposit.cents)),
    pendingDepositCount: Number(pendingDeposit.n),
    newDepositCount: Number(newDeposit.n),
    methods,
    orders: orderRows.map(row => ({ orderNo: row.orderNo, via: row.via, amount: centsToMoney(row.cents), remark: row.remark })),
    // 被红冲的单号、只记在流水里的单号都用过了，不算断号
    orderNoGaps: orderNoGaps(date, [
      ...(db.prepare("SELECT order_no FROM sales_orders WHERE status = 'POSTED' AND doc_type = 'OUT' AND date = ?")
        .all(date) as Array<{ order_no: string }>).map(row => String(row.order_no ?? '')),
      ...orderRows.map(row => row.orderNo),
    ]),
    others,
    fees,
    costs,
  }
}
