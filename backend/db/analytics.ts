/**
 * 数据分析看板（登录后首页）。原型 specs/002-inventory/prototypes/analytics-dashboard.html v3。
 *
 * 口径（与销售业务页的统计条一致，见 sales.ts getSalesStats / getMonthBreakdown）：
 * · 只算已过账、未被红冲的出库单和退货单；红冲单和被红冲的原单都不计。
 * · 净销售额 = 出库单合计 − 退货单合计，**含单据费用**（2026-10-12 用户定：和收款对得上）。
 * · 毛利按明细行算、不含单据费用；成本取过账时的快照 cost_amount_cents，
 *   快照为空的行整行不进毛利（收入也不算），单独数出来。毛利率 = 毛利 ÷ 有成本的那部分货款。
 * · 毛利、成本、库存金额只给「看成本」权限（canViewCost），没有权限时为 null。
 *
 * 新旧系统拼接：lk361 停用日（lk361Sales.ts）及以前的日期取 lk361 汇总，之后取新系统单据。
 * lk361 的加工费、运费等是开在明细里的，导入时单独记成费用，口径同新系统的单据费用；
 * 成本是 lk361 自己的成本价，界面上对同比毛利率加了说明。
 * 客户相关只有新系统有（lk361 只导了销售汇总），只看停用日之后。
 */
import { type AppDatabase, createValidationError } from './core'
import { getEffectiveLk361Cutoff } from './lk361Sales'
import { canViewCost } from './permission'
import { batchAverageCostSql } from './salesCost'
import { daysBetween, shiftIsoDate, STOCK_LOW_COVER_DAYS, STOCK_REMNANT_QTY, todayLocal } from './stock'
import { getStockAlerts } from './stockAlert'

/* ── 类型 ─────────────────────────────────────────────────── */

export interface DateRange {
  from: string
  to: string
}

export interface SalesSummary {
  outCents: number
  refundCents: number
  /** 出库 − 退货，含单据费用 */
  netCents: number
  /** 出库单数 */
  orders: number
  /** 客单价 = 出库合计 ÷ 出库单数 */
  avgOrderCents: number
  /** 退货率 = 退货合计 ÷ 出库合计 */
  returnRate: number
  /** 毛利（不含单据费用）；没有看成本权限为 null */
  profitCents: number | null
  marginRate: number | null
  /** 没有成本快照、没算进毛利的明细行数 */
  costMissingLines: number
  /** 这段日期里有几天取的是 lk361 */
  legacyDays: number
}

export interface DailyPoint {
  date: string
  netCents: number
  /** 毛利与有成本的货款，按天给出，前端按日 / 周 / 月自己汇总毛利率；没有看成本权限为 null */
  profitCents: number | null
  costedCents: number | null
}

export interface GoodsSalesRow {
  code: string
  spec: string
  netCents: number
  qty: number
  marginRate: number | null
}

export type AnalyticsInsightLevel = 'good' | 'warn' | 'danger' | 'info'

export type AnalyticsInsightKind = 'goods-up' | 'goods-down' | 'margin' | 'sleeping' | 'low-cover' | 'stale' | 'cost-missing'

export interface AnalyticsInsight {
  kind: AnalyticsInsightKind
  level: AnalyticsInsightLevel
  title: string
  detail: string
  /** 关联的看板页签：sales / stock */
  tab: 'sales' | 'stock'
}

export interface AnalyticsOverview {
  cutoff: string
  canViewCost: boolean
  current: SalesSummary
  previous: SalesSummary
  lastYear: SalesSummary
  daily: { current: DailyPoint[]; lastYear: DailyPoint[] }
  topGoods: GoodsSalesRow[]
  insights: AnalyticsInsight[]
}

export interface CustomerSalesRow {
  id: number
  name: string
  /** 本期下单涉及的送货地址（按本期净销售额降序；本期无单的沉睡客户按历史最近下单排序） */
  addresses: string[]
  /** debt_customers.type：COMPANY / RETAIL / INDIVIDUAL */
  type: string
  orders: number
  netCents: number
  /** 毛利润（整数分，不含单据费用）；没有看成本权限或本期没有带成本的明细时为 null */
  profitCents: number | null
  marginRate: number | null
  lastDate: string
  totalOrders: number
  /** 沉睡：累计 ≥ 6 单、最近 30 天没下单 */
  sleeping: boolean
}

export interface AnalyticsSales {
  cutoff: string
  canViewCost: boolean
  daily: DailyPoint[]
  goods: GoodsSalesRow[]
  customers: CustomerSalesRow[]
  /** 客户数据从哪天起有（停用日次日）；全部是新系统时为空串 */
  customersSince: string
}

export interface StockCellRow {
  goodsId: number
  code: string
  spec: string
  unit: string
  colorCode: string
  qty: number
}

export interface AnalyticsStock {
  canViewCost: boolean
  totalQty: number
  cellCount: number
  goodsCount: number
  /** 库存金额（结存 × 批次加权平均入库成本）；没有权限为 null */
  valueCents: number | null
  costMissingCells: number
  /** 周转天数 = 结存 ÷ 近 30 天日均净出库；近 30 天没出库为 null */
  turnoverDays: number | null
  /** 可售不足 LOW_COVER_DAYS 天的色号（零头色号不算） */
  lowCover: Array<StockCellRow & { dailyOut: number; coverDays: number }>
  stale: {
    enabled: boolean
    days: number
    rows: Array<StockCellRow & { idleDays: number; lastSaleDate: string; valueCents: number | null }>
  }
  /** 库龄按编号数：编号的库龄 = 它所有色号里最近一次出库距今 */
  age: Array<{ label: string; goods: number; qty: number }>
  /** 最近 13 周每周入库 / 净出库数量 */
  flow: Array<{ weekStart: string; inQty: number; outQty: number }>
  remnants: Array<StockCellRow & { lastSaleDate: string; siblings: Array<{ colorCode: string; qty: number }> }>
}

export interface AnalyticsYoy {
  cutoff: string
  /** 截至哪天（今天）；同期 = 各年 1/1 至这个月日 */
  through: string
  canViewCost: boolean
  years: Array<{
    year: number
    /** 这一年的数据从哪天开始（第一年往往不完整，如 lk361 从 2018-08-08 起）；完整的年份为空串 */
    since: string
    ytd: SalesSummary
    full: SalesSummary | null
    monthlyNetCents: Array<number | null>
  }>
}

/* ── 常量 ─────────────────────────────────────────────────── */

const LOW_COVER_DAYS = STOCK_LOW_COVER_DAYS
const REMNANT_QTY = STOCK_REMNANT_QTY
const SLEEP_DAYS = 30
const SLEEP_MIN_ORDERS = 6
const AGE_BUCKETS: Array<[string, number, number]> = [['0–30 天', 0, 30], ['31–60 天', 31, 60], ['61–90 天', 61, 90], ['90 天以上', 91, Infinity]]
const COUNTED = `o.status = 'POSTED' AND o.doc_type IN ('OUT', 'RETURN') AND o.reversed_by_id = 0`
const SIGN = `(CASE WHEN o.doc_type = 'RETURN' THEN -1 ELSE 1 END)`
/**
 * 单据的实际销售额：定金抵扣在单据上是一条负数费用（sales_order_fees.deposit_id 非空），
 * 已经扣在 total_cents 里了；但定金是这笔买卖预收的货款，销售额要算回去
 */
const SALES_CENTS = `(o.total_cents - COALESCE((SELECT SUM(df.amount_cents) FROM sales_order_fees df
  WHERE df.order_id = o.id AND df.deposit_id IS NOT NULL), 0))`

/* ── 入参 ─────────────────────────────────────────────────── */

export function readDateRange(fromValue: unknown, toValue: unknown, label = '日期'): DateRange {
  const from = String(fromValue ?? '').trim()
  const to = String(toValue ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw createValidationError(`${label}格式应为 YYYY-MM-DD`)
  if (from > to) throw createValidationError(`${label}的开始不能晚于结束`)
  if (daysBetween(from, to) > 3660) throw createValidationError(`${label}跨度太大`)
  return { from, to }
}

/** 同一日历日的去年；2-29 退到 2-28 */
export function shiftYear(date: string, years: number): string {
  const md = date.slice(4) === '-02-29' ? '-02-28' : date.slice(4)
  return `${Number(date.slice(0, 4)) + years}${md}`
}

/* ── 新旧拆分 ─────────────────────────────────────────────── */

interface SplitRange {
  legacy: DateRange | null
  current: DateRange | null
}

function splitRange(range: DateRange, cutoff: string): SplitRange {
  if (!cutoff) return { legacy: null, current: range }
  return {
    legacy: range.from <= cutoff ? { from: range.from, to: range.to < cutoff ? range.to : cutoff } : null,
    current: range.to > cutoff ? { from: range.from > cutoff ? range.from : shiftIsoDate(cutoff, 1), to: range.to } : null,
  }
}

function whSql(warehouseId: number | undefined, column = 'o.warehouse_id') {
  return warehouseId ? { sql: ` AND ${column} = ?`, params: [warehouseId] } : { sql: '', params: [] as number[] }
}

/* ── 汇总 ─────────────────────────────────────────────────── */

interface RawSummary {
  out: number
  refund: number
  orders: number
  profit: number
  costed: number
  missing: number
  legacyDays: number
}

const EMPTY_RAW: RawSummary = { out: 0, refund: 0, orders: 0, profit: 0, costed: 0, missing: 0, legacyDays: 0 }

function rawSummary(db: AppDatabase, range: DateRange, warehouseId: number | undefined, cutoff: string): RawSummary {
  const split = splitRange(range, cutoff)
  const total = { ...EMPTY_RAW }
  if (split.legacy) {
    const row = db.prepare(`
      SELECT COALESCE(SUM(out_cents), 0) AS out, COALESCE(SUM(refund_cents), 0) AS refund,
        COALESCE(SUM(out_cost_cents), 0) AS out_cost, COALESCE(SUM(refund_cost_cents), 0) AS refund_cost,
        COALESCE(SUM(fee_cents), 0) AS fee, COALESCE(SUM(out_orders), 0) AS orders, COUNT(*) AS days
      FROM lk361_sales_daily WHERE date BETWEEN ? AND ?
    `).get(split.legacy.from, split.legacy.to) as Record<string, number>
    // 费用行（加工费、运费……）算销售额、不算毛利，同新系统的单据费用
    const goods = row.out - row.refund - row.fee
    total.out += row.out
    total.refund += row.refund
    total.orders += row.orders
    total.profit += goods - (row.out_cost - row.refund_cost)
    total.costed += goods
    total.legacyDays = Number(row.days)
  }
  if (split.current) {
    const wh = whSql(warehouseId)
    const docs = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN o.doc_type = 'OUT' THEN ${SALES_CENTS} ELSE 0 END), 0) AS out,
        COALESCE(SUM(CASE WHEN o.doc_type = 'RETURN' THEN ${SALES_CENTS} ELSE 0 END), 0) AS refund,
        COALESCE(SUM(o.doc_type = 'OUT'), 0) AS orders
      FROM sales_orders o
      WHERE ${COUNTED} AND o.date BETWEEN ? AND ?${wh.sql}
    `).get(split.current.from, split.current.to, ...wh.params) as Record<string, number>
    const lines = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0 ELSE ${SIGN} * (i.amount_cents - i.cost_amount_cents) END), 0) AS profit,
        COALESCE(SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0 ELSE ${SIGN} * i.amount_cents END), 0) AS costed,
        COALESCE(SUM(i.cost_amount_cents IS NULL), 0) AS missing
      FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id
      WHERE ${COUNTED} AND o.date BETWEEN ? AND ?${wh.sql}
    `).get(split.current.from, split.current.to, ...wh.params) as Record<string, number>
    total.out += docs.out
    total.refund += docs.refund
    total.orders += docs.orders
    total.profit += lines.profit
    total.costed += lines.costed
    total.missing += lines.missing
  }
  return total
}

function toSummary(raw: RawSummary, showCost: boolean): SalesSummary {
  return {
    outCents: raw.out,
    refundCents: raw.refund,
    netCents: raw.out - raw.refund,
    orders: raw.orders,
    avgOrderCents: raw.orders ? Math.round(raw.out / raw.orders) : 0,
    returnRate: raw.out ? raw.refund / raw.out : 0,
    profitCents: showCost ? raw.profit : null,
    marginRate: showCost && raw.costed ? raw.profit / raw.costed : null,
    costMissingLines: raw.missing,
    legacyDays: raw.legacyDays,
  }
}

export function getSalesSummary(db: AppDatabase, range: DateRange, warehouseId?: number): SalesSummary {
  return toSummary(rawSummary(db, range, warehouseId, getEffectiveLk361Cutoff(db)), canViewCost(db))
}

/* ── 按天 ─────────────────────────────────────────────────── */

export function dailySeries(db: AppDatabase, range: DateRange, warehouseId: number | undefined, cutoff: string, showCost: boolean): DailyPoint[] {
  const byDate = new Map<string, { net: number; profit: number; costed: number }>()
  for (let date = range.from; date <= range.to; date = shiftIsoDate(date, 1)) byDate.set(date, { net: 0, profit: 0, costed: 0 })
  const split = splitRange(range, cutoff)
  if (split.legacy) {
    const rows = db.prepare(`
      SELECT date, out_cents - refund_cents AS net, out_cents - refund_cents - fee_cents AS goods,
        out_cents - refund_cents - fee_cents - (out_cost_cents - refund_cost_cents) AS profit
      FROM lk361_sales_daily WHERE date BETWEEN ? AND ?
    `).all(split.legacy.from, split.legacy.to) as Array<{ date: string; net: number; goods: number; profit: number }>
    for (const row of rows) {
      const point = byDate.get(row.date)
      if (point) Object.assign(point, { net: row.net, profit: row.profit, costed: row.goods })
    }
  }
  if (split.current) {
    const wh = whSql(warehouseId)
    const docs = db.prepare(`
      SELECT o.date, SUM(${SIGN} * ${SALES_CENTS}) AS net FROM sales_orders o
      WHERE ${COUNTED} AND o.date BETWEEN ? AND ?${wh.sql} GROUP BY o.date
    `).all(split.current.from, split.current.to, ...wh.params) as Array<{ date: string; net: number }>
    for (const row of docs) {
      const point = byDate.get(row.date)
      if (point) point.net += row.net
    }
    const lines = db.prepare(`
      SELECT o.date,
        SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0 ELSE ${SIGN} * (i.amount_cents - i.cost_amount_cents) END) AS profit,
        SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0 ELSE ${SIGN} * i.amount_cents END) AS costed
      FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id
      WHERE ${COUNTED} AND o.date BETWEEN ? AND ?${wh.sql} GROUP BY o.date
    `).all(split.current.from, split.current.to, ...wh.params) as Array<{ date: string; profit: number; costed: number }>
    for (const row of lines) {
      const point = byDate.get(row.date)
      if (point) { point.profit += row.profit; point.costed += row.costed }
    }
  }
  return [...byDate.entries()].map(([date, point]) => ({
    date,
    netCents: point.net,
    profitCents: showCost ? point.profit : null,
    costedCents: showCost ? point.costed : null,
  }))
}

/* ── 按编号 ───────────────────────────────────────────────── */

export function goodsSales(db: AppDatabase, range: DateRange, warehouseId: number | undefined, cutoff: string, showCost: boolean): GoodsSalesRow[] {
  const map = new Map<string, { code: string; spec: string; net: number; qty: number; profit: number; costed: number }>()
  const add = (code: string, spec: string, net: number, qty: number, profit: number, costed: number) => {
    const key = `${code}\u0000${spec}`
    const row = map.get(key) ?? { code, spec, net: 0, qty: 0, profit: 0, costed: 0 }
    row.net += net; row.qty += qty; row.profit += profit; row.costed += costed
    map.set(key, row)
  }
  const split = splitRange(range, cutoff)
  if (split.legacy) {
    const dayStart = (db.prepare('SELECT MIN(date) AS d FROM lk361_sales_goods_day').get() as { d: string | null }).d
    // 按天的只留最后 13 个月；更早的日期按整月近似（月表）
    const rows = dayStart && split.legacy.from >= dayStart
      ? db.prepare(`
        SELECT code, spec, SUM(net_cents) AS net, SUM(net_qty) AS qty, SUM(net_cents - net_cost_cents) AS profit
        FROM lk361_sales_goods_day WHERE date BETWEEN ? AND ? GROUP BY code, spec
      `).all(split.legacy.from, split.legacy.to)
      : db.prepare(`
        SELECT code, spec, SUM(net_cents) AS net, SUM(net_qty) AS qty, SUM(net_cents - net_cost_cents) AS profit
        FROM lk361_sales_goods_month WHERE month BETWEEN ? AND ? GROUP BY code, spec
      `).all(split.legacy.from.slice(0, 7), split.legacy.to.slice(0, 7))
    for (const row of rows as Array<Record<string, number | string>>) {
      add(String(row.code), String(row.spec), Number(row.net), Number(row.qty), Number(row.profit), Number(row.net))
    }
  }
  if (split.current) {
    const wh = whSql(warehouseId)
    const rows = db.prepare(`
      SELECT i.code, i.spec,
        SUM(${SIGN} * i.amount_cents) AS net,
        SUM(${SIGN} * i.qty) AS qty,
        SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0 ELSE ${SIGN} * (i.amount_cents - i.cost_amount_cents) END) AS profit,
        SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0 ELSE ${SIGN} * i.amount_cents END) AS costed
      FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id
      WHERE ${COUNTED} AND o.date BETWEEN ? AND ?${wh.sql}
      GROUP BY i.code, i.spec
    `).all(split.current.from, split.current.to, ...wh.params) as Array<Record<string, number | string>>
    for (const row of rows) add(String(row.code), String(row.spec), Number(row.net), Number(row.qty), Number(row.profit), Number(row.costed))
  }
  return [...map.values()]
    .map(row => ({
      code: row.code,
      spec: row.spec,
      netCents: row.net,
      qty: Math.round(row.qty * 10000) / 10000,
      marginRate: showCost && row.costed ? row.profit / row.costed : null,
    }))
    .sort((a, b) => b.netCents - a.netCents)
}

/* ── 客户（只有新系统） ──────────────────────────────────── */

export function customerSales(db: AppDatabase, range: DateRange, warehouseId: number | undefined, cutoff: string, showCost: boolean) {
  const since = cutoff ? shiftIsoDate(cutoff, 1) : ''
  const current = splitRange(range, cutoff).current
  const wh = whSql(warehouseId)
  const sinceSql = since ? ' AND o.date >= ?' : ''
  const sinceParams = since ? [since] : []
  const from = current?.from ?? '9999-12-31'
  const to = current?.to ?? '9999-12-31'
  const rows = db.prepare(`
    SELECT c.id, c.name, c.type,
      COALESCE(SUM(CASE WHEN o.date BETWEEN ? AND ? AND o.doc_type = 'OUT' THEN 1 ELSE 0 END), 0) AS orders,
      COALESCE(SUM(CASE WHEN o.date BETWEEN ? AND ? THEN ${SIGN} * ${SALES_CENTS} ELSE 0 END), 0) AS net,
      COALESCE(SUM(o.doc_type = 'OUT'), 0) AS total_orders,
      MAX(CASE WHEN o.doc_type = 'OUT' THEN o.date END) AS last_date
    FROM sales_orders o JOIN debt_customers c ON c.id = o.customer_id
    WHERE ${COUNTED} AND c.is_walk_in = 0${wh.sql}${sinceSql}
    GROUP BY c.id
  `).all(from, to, from, to, ...wh.params, ...sinceParams) as Array<Record<string, number | string | null>>
  const addrRows = db.prepare(`
    SELECT o.customer_id AS id,
      COALESCE(NULLIF(TRIM(l.address), ''), TRIM(o.address)) AS addr,
      COALESCE(SUM(CASE WHEN o.date BETWEEN ? AND ? THEN 1 ELSE 0 END), 0) AS in_period,
      COALESCE(SUM(CASE WHEN o.date BETWEEN ? AND ? THEN ${SIGN} * ${SALES_CENTS} ELSE 0 END), 0) AS period_net,
      MAX(o.date) AS last_date,
      COUNT(*) AS total_cnt
    FROM sales_orders o
    JOIN debt_customers c ON c.id = o.customer_id
    LEFT JOIN debt_ledgers l ON l.id = o.ledger_id
    WHERE ${COUNTED} AND c.is_walk_in = 0${wh.sql}${sinceSql}
    GROUP BY o.customer_id, addr
  `).all(from, to, from, to, ...wh.params, ...sinceParams) as Array<{
    id: number; addr: string; in_period: number; period_net: number; last_date: string; total_cnt: number
  }>
  const addrsByCustomer = new Map<number, typeof addrRows>()
  for (const row of addrRows) {
    if (!row.addr) continue
    const list = addrsByCustomer.get(row.id)
    if (list) list.push(row)
    else addrsByCustomer.set(row.id, [row])
  }
  const addressesOf = (customerId: number): string[] => {
    const list = addrsByCustomer.get(customerId)
    if (!list?.length) return []
    const inPeriod = list.filter(item => item.in_period > 0)
    const pool = inPeriod.length ? inPeriod : list
    return pool
      .slice()
      .sort((a, b) => (inPeriod.length ? b.period_net - a.period_net : 0)
        || b.last_date.localeCompare(a.last_date)
        || b.total_cnt - a.total_cnt)
      .map(item => item.addr)
  }

  const profits = new Map<number, { profitCents: number; marginRate: number | null }>()
  if (showCost && current) {
    const lines = db.prepare(`
      SELECT o.customer_id AS id,
        SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0 ELSE ${SIGN} * (i.amount_cents - i.cost_amount_cents) END) AS profit,
        SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0 ELSE ${SIGN} * i.amount_cents END) AS costed,
        SUM(i.cost_amount_cents IS NOT NULL) AS costed_lines
      FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id
      WHERE ${COUNTED} AND o.date BETWEEN ? AND ?${wh.sql}
      GROUP BY o.customer_id
    `).all(current.from, current.to, ...wh.params) as Array<{ id: number; profit: number; costed: number; costed_lines: number }>
    for (const row of lines) {
      if (!row.costed_lines) continue
      profits.set(row.id, {
        profitCents: Math.round(row.profit),
        marginRate: row.costed ? row.profit / row.costed : null,
      })
    }
  }
  const sleepBefore = shiftIsoDate(todayLocal(), -SLEEP_DAYS)
  const customers: CustomerSalesRow[] = rows.map(row => {
    const id = Number(row.id)
    const lastDate = String(row.last_date ?? '')
    const totalOrders = Number(row.total_orders ?? 0)
    const profit = profits.get(id)
    return {
      id,
      name: String(row.name ?? ''),
      addresses: addressesOf(id),
      type: String(row.type ?? ''),
      orders: Number(row.orders ?? 0),
      netCents: Number(row.net ?? 0),
      profitCents: profit?.profitCents ?? null,
      marginRate: profit?.marginRate ?? null,
      lastDate,
      totalOrders,
      sleeping: totalOrders >= SLEEP_MIN_ORDERS && lastDate !== '' && lastDate < sleepBefore,
    }
  })
    .filter(row => row.orders > 0 || row.netCents !== 0 || row.sleeping)
    .sort((a, b) => b.netCents - a.netCents || b.totalOrders - a.totalOrders)
  return { customers, since }
}

/* ── 规则洞察 ─────────────────────────────────────────────── */

function percentText(value: number, digits = 0) {
  return `${(value * 100).toFixed(digits)}%`
}

function buildInsights(
  db: AppDatabase,
  current: SalesSummary,
  previous: SalesSummary,
  range: DateRange,
  previousRange: DateRange,
  warehouseId: number | undefined,
  cutoff: string,
  showCost: boolean,
  stock: AnalyticsStock,
  customerNames = true,
): AnalyticsInsight[] {
  const out: AnalyticsInsight[] = []
  const cur = goodsSales(db, range, warehouseId, cutoff, false)
  const prev = goodsSales(db, previousRange, warehouseId, cutoff, false)
  const key = (row: GoodsSalesRow) => `${row.code}\u0000${row.spec}`
  const curMap = new Map(cur.map(row => [key(row), row]))
  const prevMap = new Map(prev.map(row => [key(row), row]))
  const label = (row: GoodsSalesRow) => row.spec ? `${row.code}（${row.spec}）` : row.code

  const surge = cur
    .map(row => ({ row, before: prevMap.get(key(row))?.qty ?? 0 }))
    .filter(item => item.before >= 60 && item.row.qty / item.before >= 1.6)
    .sort((a, b) => b.row.qty / b.before - a.row.qty / a.before)[0]
  if (surge) {
    out.push({
      kind: 'goods-up', level: 'good', tab: 'sales',
      title: `${label(surge.row)}销量放大 ${percentText(surge.row.qty / surge.before - 1)}`,
      detail: `${Math.round(surge.before)} → ${Math.round(surge.row.qty)}。注意结存够不够卖，必要时提前补货。`,
    })
  }
  const drop = prev
    .filter(row => row.qty >= 60)
    .map(row => ({ row, after: curMap.get(key(row))?.qty ?? 0 }))
    .filter(item => item.after / item.row.qty <= 0.5)
    .sort((a, b) => a.after / a.row.qty - b.after / b.row.qty)[0]
  if (drop) {
    out.push({
      kind: 'goods-down', level: 'warn', tab: 'sales',
      title: drop.after > 0 ? `${label(drop.row)}销量下滑 ${percentText(1 - drop.after / drop.row.qty)}` : `${label(drop.row)}这段时间没有卖出`,
      detail: `${Math.round(drop.row.qty)} → ${drop.after < 0 ? `净退回 ${Math.round(-drop.after)}` : Math.round(drop.after)}。原来卖得不少，看看是不是缺货、调价或客户转走。`,
    })
  }
  if (showCost && current.marginRate !== null && previous.marginRate !== null && previous.marginRate - current.marginRate > 0.015) {
    out.push({
      kind: 'margin', level: 'danger', tab: 'sales',
      title: `毛利率下滑 ${((previous.marginRate - current.marginRate) * 100).toFixed(1)} 个点`,
      detail: `${percentText(previous.marginRate, 1)} → ${percentText(current.marginRate, 1)}。${manualPriceNote(db, range, previousRange, warehouseId, cutoff)}`,
    })
  }
  const sleeping = customerSales(db, range, warehouseId, cutoff, false).customers
    .filter(row => row.sleeping)
    .sort((a, b) => b.totalOrders - a.totalOrders)
  if (sleeping.length) {
    out.push({
      kind: 'sleeping', level: 'warn', tab: 'sales',
      title: `${sleeping.length} 位老客户近 ${SLEEP_DAYS} 天没下单`,
      // 发给 AI 时不带客户名（设置里关着时），用「客户 #id」代号
      detail: `${sleeping.slice(0, 3).map(row => `${customerNames ? row.name : `客户 #${row.id}`}（累计 ${row.totalOrders} 单，最近 ${row.lastDate}）`).join('、')}。可以回访一下。`,
    })
  }
  if (stock.lowCover.length) {
    out.push({
      kind: 'low-cover', level: 'danger', tab: 'stock',
      title: `${stock.lowCover.length} 个色号可售不足 ${LOW_COVER_DAYS} 天`,
      detail: `${stock.lowCover.slice(0, 3).map(row => `${row.code} ${row.colorCode} 还够 ${row.coverDays.toFixed(1)} 天`).join('；')}。`,
    })
  }
  if (stock.stale.enabled && stock.stale.rows.length) {
    const qty = stock.stale.rows.reduce((sum, row) => sum + row.qty, 0)
    const value = stock.stale.rows.reduce((sum, row) => sum + (row.valueCents ?? 0), 0)
    out.push({
      kind: 'stale', level: 'warn', tab: 'stock',
      title: `${stock.stale.rows.length} 个色号 ${stock.stale.days} 天以上没出库`,
      detail: `合计 ${Math.round(qty)}${showCost && value ? `，占用 ¥${(value / 100).toFixed(0)}` : ''}。考虑促销或退回供货商。`,
    })
  }
  if (current.costMissingLines > 0) {
    out.push({
      kind: 'cost-missing', level: 'info', tab: 'sales',
      title: `${current.costMissingLines} 行销售没有成本`,
      detail: '这些批次找不到入库成本（期初建账没填成本），毛利率已把它们排除在外。补上成本后新开的单会自动纳入。',
    })
  }
  return out
}

/** 毛利率下滑时看手改价占比有没有变（只有新系统记了价格来源） */
function manualPriceNote(db: AppDatabase, range: DateRange, previousRange: DateRange, warehouseId: number | undefined, cutoff: string) {
  const share = (r: DateRange) => {
    const current = splitRange(r, cutoff).current
    if (!current) return null
    const wh = whSql(warehouseId)
    const row = db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN i.price_source = 'MANUAL' THEN i.amount_cents ELSE 0 END), 0) AS manual,
        COALESCE(SUM(i.amount_cents), 0) AS total
      FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id
      WHERE ${COUNTED} AND o.doc_type = 'OUT' AND o.date BETWEEN ? AND ?${wh.sql}
    `).get(current.from, current.to, ...wh.params) as { manual: number; total: number }
    return row.total ? row.manual / row.total : null
  }
  const now = share(range)
  const before = share(previousRange)
  if (now === null || before === null || now - before < 0.05) return '看看是不是调价或进价变了。'
  return `手改价占比 ${percentText(before)} → ${percentText(now)}，可能是主要原因。`
}

/* ── 库存 ─────────────────────────────────────────────────── */

export function getAnalyticsStock(db: AppDatabase, warehouseId?: number): AnalyticsStock {
  const showCost = canViewCost(db)
  const today = todayLocal()
  const wh = whSql(warehouseId, 'b.warehouse_id')
  const cell = 'm.goods_id = b.goods_id AND m.color_code = b.color_code AND m.warehouse_id = b.warehouse_id'
  const rows = db.prepare(`
    SELECT b.goods_id, b.color_code, b.qty, g.code, g.spec, g.unit,
      (SELECT MAX(m.date) FROM stock_movements m WHERE ${cell} AND m.type = 'SALES_OUT') AS last_sale,
      (SELECT MIN(m.date) FROM stock_movements m WHERE ${cell}) AS first_date,
      (SELECT COALESCE(SUM(-m.qty), 0) FROM stock_movements m
        WHERE ${cell} AND m.type IN ('SALES_OUT', 'SALES_RETURN_IN') AND m.date > ?) AS out30,
      ${batchAverageCostSql('b.goods_id', 'b.color_code')} AS unit_cost
    FROM stock_balances b JOIN goods g ON g.id = b.goods_id
    WHERE b.qty > 0${wh.sql}
  `).all(shiftIsoDate(today, -30), ...wh.params) as Array<Record<string, number | string | null>>

  const cells = rows.map(row => {
    const lastSale = String(row.last_sale ?? '')
    const since = lastSale || String(row.first_date ?? today)
    return {
      goodsId: Number(row.goods_id),
      code: String(row.code ?? ''),
      spec: String(row.spec ?? ''),
      unit: String(row.unit ?? ''),
      colorCode: String(row.color_code ?? 'DF'),
      qty: Math.round(Number(row.qty) * 10000) / 10000,
      lastSaleDate: lastSale,
      idleDays: daysBetween(since, today),
      dailyOut: Math.max(0, Number(row.out30 ?? 0)) / 30,
      unitCost: row.unit_cost == null ? null : Number(row.unit_cost),
    }
  })
  const byGoods = new Map<number, typeof cells>()
  for (const item of cells) byGoods.set(item.goodsId, [...(byGoods.get(item.goodsId) ?? []), item])
  const isRemnant = (item: typeof cells[number]) =>
    item.qty < REMNANT_QTY && (byGoods.get(item.goodsId) ?? []).some(other => other !== item && other.qty >= REMNANT_QTY)
  const base = (item: typeof cells[number]): StockCellRow => ({
    goodsId: item.goodsId, code: item.code, spec: item.spec, unit: item.unit, colorCode: item.colorCode, qty: item.qty,
  })

  const totalQty = cells.reduce((sum, item) => sum + item.qty, 0)
  const dailyAll = cells.reduce((sum, item) => sum + item.dailyOut, 0)
  let value = 0
  let costMissingCells = 0
  for (const item of cells) {
    if (item.unitCost === null) costMissingCells += 1
    else value += item.qty * item.unitCost
  }

  const lowCover = cells
    .filter(item => item.dailyOut > 0 && item.qty / item.dailyOut < LOW_COVER_DAYS && !isRemnant(item))
    .map(item => ({ ...base(item), dailyOut: Math.round(item.dailyOut * 10) / 10, coverDays: item.qty / item.dailyOut }))
    .sort((a, b) => a.coverDays - b.coverDays)

  const remnants = cells
    .filter(isRemnant)
    .map(item => ({
      ...base(item),
      lastSaleDate: item.lastSaleDate,
      siblings: (byGoods.get(item.goodsId) ?? [])
        .filter(other => other !== item && other.qty >= REMNANT_QTY)
        .map(other => ({ colorCode: other.colorCode, qty: other.qty })),
    }))
    .sort((a, b) => a.code.localeCompare(b.code) || a.colorCode.localeCompare(b.colorCode))

  // 编号的库龄 = 所有色号里最近一次出库距今：还有一个色号在卖，编号就不算老
  const goodsAge = [...byGoods.values()].map(list => ({
    idle: Math.min(...list.map(item => item.idleDays)),
    qty: list.reduce((sum, item) => sum + item.qty, 0),
  }))
  const age = AGE_BUCKETS.map(([label, min, max]) => {
    const hit = goodsAge.filter(item => item.idle >= min && item.idle <= max)
    return { label, goods: hit.length, qty: Math.round(hit.reduce((sum, item) => sum + item.qty, 0)) }
  })

  const alerts = getStockAlerts(db, warehouseId)
  const stale = {
    enabled: alerts.rules.staleEnabled,
    days: alerts.rules.staleDays,
    rows: alerts.stale.rows.map(row => ({
      goodsId: row.goodsId, code: row.code, spec: row.spec, unit: row.unit, colorCode: row.colorCode, qty: row.qty,
      idleDays: row.idleDays, lastSaleDate: row.lastSaleDate, valueCents: row.valueCents,
    })),
  }

  return {
    canViewCost: showCost,
    totalQty: Math.round(totalQty * 100) / 100,
    cellCount: cells.length,
    goodsCount: byGoods.size,
    valueCents: showCost ? Math.round(value) : null,
    costMissingCells,
    turnoverDays: dailyAll > 0 ? Math.round(totalQty / dailyAll) : null,
    lowCover,
    stale,
    age,
    flow: weeklyFlow(db, warehouseId, today),
    remnants,
  }
}

/** 最近 13 周（周一开头）每周入库与净出库（出库 − 销售退回） */
function weeklyFlow(db: AppDatabase, warehouseId: number | undefined, today: string) {
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7
  const thisWeek = shiftIsoDate(today, -weekday)
  const first = shiftIsoDate(thisWeek, -7 * 12)
  const wh = whSql(warehouseId, 'warehouse_id')
  const rows = db.prepare(`
    SELECT date,
      COALESCE(SUM(CASE WHEN type = 'PURCHASE_IN' THEN qty ELSE 0 END), 0) AS in_qty,
      COALESCE(SUM(CASE WHEN type IN ('SALES_OUT', 'SALES_RETURN_IN') THEN -qty ELSE 0 END), 0) AS out_qty
    FROM stock_movements WHERE date >= ?${wh.sql} GROUP BY date
  `).all(first, ...wh.params) as Array<{ date: string; in_qty: number; out_qty: number }>
  const weeks = Array.from({ length: 13 }, (_, index) => ({ weekStart: shiftIsoDate(first, index * 7), inQty: 0, outQty: 0 }))
  for (const row of rows) {
    const index = Math.floor(daysBetween(first, row.date) / 7)
    if (index < 0 || index >= weeks.length) continue
    weeks[index].inQty += Number(row.in_qty)
    weeks[index].outQty += Number(row.out_qty)
  }
  return weeks.map(week => ({ ...week, inQty: Math.round(week.inQty), outQty: Math.round(week.outQty) }))
}

/* ── 接口 ─────────────────────────────────────────────────── */

export function getAnalyticsOverview(
  db: AppDatabase,
  range: DateRange,
  previousRange: DateRange,
  warehouseId?: number,
  options: { customerNames?: boolean } = {},
): AnalyticsOverview {
  const cutoff = getEffectiveLk361Cutoff(db)
  const showCost = canViewCost(db)
  const lastYearRange = { from: shiftYear(range.from, -1), to: shiftYear(range.to, -1) }
  const current = toSummary(rawSummary(db, range, warehouseId, cutoff), showCost)
  const previous = toSummary(rawSummary(db, previousRange, warehouseId, cutoff), showCost)
  const lastYear = toSummary(rawSummary(db, lastYearRange, warehouseId, cutoff), showCost)
  const stock = getAnalyticsStock(db, warehouseId)
  return {
    cutoff,
    canViewCost: showCost,
    current,
    previous,
    lastYear,
    daily: {
      current: dailySeries(db, range, warehouseId, cutoff, false),
      lastYear: dailySeries(db, lastYearRange, warehouseId, cutoff, false),
    },
    topGoods: goodsSales(db, range, warehouseId, cutoff, showCost).slice(0, 10),
    insights: buildInsights(db, current, previous, range, previousRange, warehouseId, cutoff, showCost, stock, options.customerNames ?? true),
  }
}

export function getAnalyticsSales(db: AppDatabase, range: DateRange, warehouseId?: number): AnalyticsSales {
  const cutoff = getEffectiveLk361Cutoff(db)
  const showCost = canViewCost(db)
  const { customers, since } = customerSales(db, range, warehouseId, cutoff, showCost)
  return {
    cutoff,
    canViewCost: showCost,
    daily: dailySeries(db, range, warehouseId, cutoff, showCost),
    goods: goodsSales(db, range, warehouseId, cutoff, showCost),
    customers,
    customersSince: since,
  }
}

export function getAnalyticsYoy(db: AppDatabase, warehouseId?: number): AnalyticsYoy {
  const cutoff = getEffectiveLk361Cutoff(db)
  const showCost = canViewCost(db)
  const through = todayLocal()
  const thisYear = Number(through.slice(0, 4))
  const wh = whSql(warehouseId)
  const firstLegacy = (db.prepare('SELECT MIN(date) AS d FROM lk361_sales_daily').get() as { d: string | null }).d
  const firstNew = (db.prepare(`SELECT MIN(o.date) AS d FROM sales_orders o WHERE ${COUNTED}${wh.sql}`).get(...wh.params) as { d: string | null }).d
  const firstDate = [cutoff ? firstLegacy : null, firstNew].filter((d): d is string => Boolean(d)).sort()[0] ?? through
  // 第一年多半不完整（lk361 从 2018-08 开始），同比从第二年起才有意义，但第一年照样列出
  const firstYear = Math.min(thisYear, Number(firstDate.slice(0, 4)))

  const monthly = new Map<string, number>()
  if (cutoff) {
    for (const row of db.prepare(`
      SELECT substr(date, 1, 7) AS month, SUM(out_cents - refund_cents) AS net FROM lk361_sales_daily WHERE date <= ? GROUP BY 1
    `).all(cutoff) as Array<{ month: string; net: number }>) monthly.set(row.month, row.net)
  }
  for (const row of db.prepare(`
    SELECT substr(o.date, 1, 7) AS month, SUM(${SIGN} * ${SALES_CENTS}) AS net FROM sales_orders o
    WHERE ${COUNTED}${cutoff ? ' AND o.date > ?' : ''}${wh.sql} GROUP BY 1
  `).all(...(cutoff ? [cutoff] : []), ...wh.params) as Array<{ month: string; net: number }>) {
    monthly.set(row.month, (monthly.get(row.month) ?? 0) + row.net)
  }

  const years: AnalyticsYoy['years'] = []
  for (let year = thisYear; year >= firstYear; year -= 1) {
    const ytdTo = shiftYear(through, year - thisYear)
    years.push({
      year,
      since: year === firstYear && firstDate > `${year}-01-01` ? firstDate : '',
      ytd: toSummary(rawSummary(db, { from: `${year}-01-01`, to: ytdTo }, warehouseId, cutoff), showCost),
      full: year === thisYear ? null : toSummary(rawSummary(db, { from: `${year}-01-01`, to: `${year}-12-31` }, warehouseId, cutoff), showCost),
      monthlyNetCents: Array.from({ length: 12 }, (_, index) => {
        const month = `${year}-${String(index + 1).padStart(2, '0')}`
        return month > through.slice(0, 7) ? null : (monthly.get(month) ?? 0)
      }),
    })
  }
  return { cutoff, through, canViewCost: showCost, years }
}
