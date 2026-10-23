/**
 * 销售日报（2026-10-22 用户定，替代每天手做的 Excel）。只读，按当前门店的库算，结果完全由数据决定。
 *
 * · 销售单明细（2026-10-23 用户定）：单号、金额取销售业务（sales_orders，已过账、未被红冲的出库单 / 退货单，
 *   按单据日期归到当天），付款方式和付款金额以当天流水里科目是这个单号的「销售单」行为准。
 *   一张单拆成几行——流水里每条收款一行（备注用流水备注）、用掉的定金一行「定金抵扣」、
 *   地址账本里记在这个单号上的欠款一行「欠款」、既没收也没记欠款的剩余一行「未收款」。
 *   退货单各行都是负数，没退的剩余记「未退款」。今日 / 本月销售额都是这些行的合计。
 *   流水里有、销售业务里没有的单号（2026-10-20 进销存开单之前、或手工记的）照样列出，金额就是流水金额。
 * · 流水当天收的是别的日期的单（补登往日的收款），不算今天的销售额，列在「定金与欠款回款」里记「补收货款」。
 *   这样销售单明细加上补收货款，正好是当天流水里全部「销售单」行，和付款方式一栏对得上。
 * · 定金与欠款回款 = 当天流水里的「定金」「欠款入账」行；费用收支 = 当天流水里的「费用」行。
 * · 费用详情直接用流水科目，有备注接在括号里——科目是手填的自由文本，不做任何归类。
 * · 各付款方式：昨日结余 = 期初余额 + 当天之前全部流水（和每日流水页顶部同一口径），不是开账初始金额。
 * · 未抵扣定金只能按定金现在的状态算（定金不记抵扣日期），回看旧日报时这一项是今天的状态。
 */
import { type AppDatabase, centsToMoney, moneyToCents, normalizeIsoDate } from '../core'
import { getAllPaymentMethods, getPaymentBalancesBeforeDate, getPaymentMethods } from '../settings'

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
  salesMonth: number
  orderCount: number
  debtToday: number
  debtTodayCount: number
  repaymentToday: number
  repaymentTodayCount: number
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
}

interface CentsOrderRow { date: string; orderNo: string; via: string; cents: number; remark: string }
interface SalesPaymentEntry { date: string; orderNo: string; method: string; cents: number; remark: string }
/** 流水里收的是别的日期的单（补登往日的收款） */
interface LatePaymentRow { orderNo: string; orderDate: string; method: string; cents: number; remark: string }

const NOT_DELETED = "COALESCE(deleted_at, '') = ''"

/**
 * 一段日期内的销售单明细（分）。今日明细和本月销售额共用，保证同一口径。
 * 单号、金额、定金抵扣、欠款取销售业务；收了多少、用什么方式收以同一天流水里科目是这个单号的「销售单」行为准。
 * 流水里有、销售业务里没有的单号照样列出（金额就是流水金额）；流水收的是别的日期的单，归到 late，不算销售额。
 */
function salesOrderRows(db: AppDatabase, from: string, to: string) {
  const orders = db.prepare(`
    SELECT o.id, o.order_no, o.doc_type, o.date, o.total_cents, o.round_off_cents,
           o.customer_name, o.remark,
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

    const rows: CentsOrderRow[] = payments.map(entry => ({ date, orderNo, via: entry.method, cents: entry.cents, remark: entry.remark }))
    // 定金抵扣是一行负数费用，单据合计已经扣掉了；退货单不能挂定金
    for (const fee of depositsOf.all(order.id) as Array<{ amount_cents: number }>) {
      if (Number(fee.amount_cents) < 0) rows.push({ date, orderNo, via: '定金抵扣', cents: -Number(fee.amount_cents), remark: '' })
    }
    if (debtCents !== 0) rows.push({ date, orderNo, via: '欠款', cents: debtCents, remark: '' })
    // 抹零在登记收款时才定，当天流水里没有收款就不扣
    const paid = Math.abs(sumCents(payments.map(entry => entry.cents)))
    const unsettled = Number(order.total_cents ?? 0) - (payments.length ? paid + roundOff : 0) - Math.abs(debtCents)
    if (unsettled > 0) rows.push({ date, orderNo, via: sign > 0 ? '未收款' : '未退款', cents: sign * unsettled, remark: '' })

    // 客户和单据备注写在这张单的第一行；收银台生成的流水备注里已经带了客户名，不重复
    const notes = [order.customer_name, order.remark]
      .map(text => String(text ?? '').trim())
      .filter(text => text && !rows.some(row => row.remark.includes(text)))
    if (rows.length && notes.length) {
      rows[0].remark = [notes.join('，'), rows[0].remark].filter(Boolean).join('；')
    }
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
      remark: [entry.remark, '销售业务里没有这张单'].filter(Boolean).join('；'),
    })))
  }

  // 按日期、单号排（出库单在前、退货单在后）；同一张单内保持「收款、定金抵扣、欠款、未收款」的顺序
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

  const { rows: orderRows, late } = salesOrderRows(db, date, date)
  const salesMonthCents = sumCents(salesOrderRows(db, monthStart, date).rows.map(row => row.cents))

  const entries = db.prepare(`
    SELECT e.entry_type, e.subject, e.payment_method, e.amount_cents, e.remark,
           d.order_no AS deposit_order_no, d.address AS deposit_address, l.address AS ledger_address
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
  for (const entry of entries) {
    const type = String(entry.entry_type ?? '')
    const subject = String(entry.subject ?? '').trim()
    const remark = String(entry.remark ?? '').trim()
    const method = String(entry.payment_method ?? '')
    const amount = centsToMoney(Number(entry.amount_cents ?? 0))
    if (type === '定金') {
      const detail = entry.deposit_order_no != null
        ? [`#${String(entry.deposit_order_no)}`, String(entry.deposit_address ?? '').trim()].filter(Boolean).join(' ')
        : subject
      others.push({ kind: '定金', detail: withRemark(detail, remark), method, amount })
    } else if (type === '欠款入账') {
      const address = String(entry.ledger_address ?? '').trim()
      others.push({ kind: '欠款回款', detail: withRemark(address || subject, remark), method, amount })
    } else if (type === '费用') {
      fees.push({ detail: withRemark(subject, remark), method, amount })
    }
  }

  const debtDay = db.prepare(`
    SELECT type, COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents
    FROM debt_transactions WHERE date = ? AND ${NOT_DELETED} GROUP BY type
  `).all(date) as Array<{ type: string; n: number; cents: number }>
  const debtOf = (type: string) => debtDay.find(row => row.type === type) ?? { n: 0, cents: 0 }

  const ledgerBalances = db.prepare(`
    SELECT SUM(CASE WHEN type = 'DEBT' THEN amount_cents ELSE -amount_cents END) AS balance
    FROM debt_transactions WHERE date <= ? AND ${NOT_DELETED} GROUP BY ledger_id
  `).all(date) as Array<{ balance: number }>

  const pendingDeposit = db.prepare(`
    SELECT COUNT(*) AS n, COALESCE(SUM(deposit_amount_cents), 0) AS cents
    FROM deposit_records WHERE status = 'PENDING_DEDUCTION' AND date <= ? AND ${NOT_DELETED}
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
    salesToday: centsToMoney(sumCents(orderRows.map(row => row.cents))),
    salesMonth: centsToMoney(salesMonthCents),
    orderCount: new Set(orderRows.map(row => row.orderNo)).size,
    debtToday: centsToMoney(Number(debtOf('DEBT').cents)),
    debtTodayCount: Number(debtOf('DEBT').n),
    repaymentToday: centsToMoney(Number(debtOf('PAYMENT').cents)),
    repaymentTodayCount: Number(debtOf('PAYMENT').n),
    writeOffToday: centsToMoney(Number(debtOf('WRITE_OFF').cents)),
    outstandingDebt: centsToMoney(sumCents(ledgerBalances.map(row => Number(row.balance ?? 0)))),
    owingLedgerCount: ledgerBalances.filter(row => Number(row.balance ?? 0) > 0).length,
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
  }
}
