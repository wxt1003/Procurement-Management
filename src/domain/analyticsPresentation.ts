/**
 * 数据分析看板的纯函数：时间段、按日 / 周 / 月汇总、ABC 分级、数字格式。
 * 不碰 DOM、不调接口，单测见 analyticsPresentation.test.ts。日期一律 'YYYY-MM-DD' 字符串。
 */
import type { DailyPoint, DateRange, GoodsSalesRow, PurchaseDailyPoint } from '../services/analyticsService'

export type PeriodKey = 'd7' | 'd30' | 'mtd' | 'lm' | 'd90'

export const PERIOD_OPTIONS: Array<{ value: PeriodKey; label: string }> = [
  { value: 'd7', label: '近 7 天' },
  { value: 'd30', label: '近 30 天' },
  { value: 'mtd', label: '本月' },
  { value: 'lm', label: '上月' },
  { value: 'd90', label: '近 90 天' },
]

export interface Period {
  range: DateRange
  previous: DateRange
  label: string
  /** 「较上期」里的上期叫什么：本月对比的是上月同期 */
  previousLabel: string
}

export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
}

/** 同一日历日的去年；2-29 退到 2-28（同比按日历日对齐，2026-10-12 用户定） */
export function shiftYear(date: string, years: number): string {
  const md = date.slice(4) === '-02-29' ? '-02-28' : date.slice(4)
  return `${Number(date.slice(0, 4)) + years}${md}`
}

function monthStart(date: string) {
  return `${date.slice(0, 7)}-01`
}

function monthEnd(date: string) {
  const [y, m] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

/** 上个月同一天；没有这一天（3-31 → 2 月）就取上月最后一天 */
function sameDayLastMonth(date: string) {
  const prevEnd = shiftDate(monthStart(date), -1)
  const day = date.slice(8)
  return day > prevEnd.slice(8) ? prevEnd : `${prevEnd.slice(0, 8)}${day}`
}

export function periodOf(key: PeriodKey, today: string): Period {
  const span = (days: number, label: string): Period => ({
    range: { from: shiftDate(today, -(days - 1)), to: today },
    previous: { from: shiftDate(today, -(days * 2 - 1)), to: shiftDate(today, -days) },
    label,
    previousLabel: '上期',
  })
  if (key === 'd7') return span(7, '近 7 天')
  if (key === 'd90') return span(90, '近 90 天')
  if (key === 'mtd') {
    const prevFrom = monthStart(shiftDate(monthStart(today), -1))
    return { range: { from: monthStart(today), to: today }, previous: { from: prevFrom, to: sameDayLastMonth(today) }, label: '本月', previousLabel: '上月同期' }
  }
  if (key === 'lm') {
    const last = shiftDate(monthStart(today), -1)
    const before = shiftDate(monthStart(last), -1)
    return { range: { from: monthStart(last), to: last }, previous: { from: monthStart(before), to: monthEnd(before) }, label: '上月', previousLabel: '前一个月' }
  }
  return span(30, '近 30 天')
}

export type Granularity = 'day' | 'week' | 'month'

export interface TrendBucket {
  label: string
  from: string
  netCents: number
  /** 毛利率；没有权限或这一段没有带成本的货款时为 null */
  marginRate: number | null
}

/** 按日 / 周（周一开头）/ 月汇总。周、月的第一段可能不完整，标签用这一段实际的起始日 */
export function bucketDaily(points: DailyPoint[], granularity: Granularity): TrendBucket[] {
  const keyOf = (date: string) => {
    if (granularity === 'month') return date.slice(0, 7)
    if (granularity === 'week') {
      const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7
      return shiftDate(date, -weekday)
    }
    return date
  }
  const buckets = new Map<string, { from: string; net: number; profit: number; costed: number; hasCost: boolean }>()
  for (const point of points) {
    const key = keyOf(point.date)
    const bucket = buckets.get(key) ?? { from: point.date, net: 0, profit: 0, costed: 0, hasCost: false }
    bucket.net += point.netCents
    if (point.profitCents !== null && point.costedCents !== null) {
      bucket.profit += point.profitCents
      bucket.costed += point.costedCents
      bucket.hasCost = true
    }
    buckets.set(key, bucket)
  }
  return [...buckets.values()].map(bucket => ({
    label: granularity === 'month' ? `${Number(bucket.from.slice(5, 7))}月` : bucket.from.slice(5),
    from: bucket.from,
    netCents: bucket.net,
    marginRate: bucket.hasCost && bucket.costed ? bucket.profit / bucket.costed : null,
  }))
}

export interface PurchaseTrendBucket {
  label: string
  from: string
  directNetCents: number
  orderNetCents: number
  freightCents: number
  returnCents: number
  totalNetCents: number
}

/** 采购趋势按日 / 周（周一开头）/ 月汇总 */
export function bucketPurchaseDaily(points: PurchaseDailyPoint[], granularity: Granularity): PurchaseTrendBucket[] {
  const keyOf = (date: string) => {
    if (granularity === 'month') return date.slice(0, 7)
    if (granularity === 'week') {
      const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7
      return shiftDate(date, -weekday)
    }
    return date
  }
  const buckets = new Map<string, { from: string; direct: number; order: number; freight: number; ret: number }>()
  for (const point of points) {
    const key = keyOf(point.date)
    const bucket = buckets.get(key) ?? { from: point.date, direct: 0, order: 0, freight: 0, ret: 0 }
    bucket.direct += point.directNetCents
    bucket.order += point.orderNetCents
    bucket.freight += point.freightCents
    bucket.ret += point.returnCents
    buckets.set(key, bucket)
  }
  return [...buckets.values()].map(bucket => ({
    label: granularity === 'month' ? `${Number(bucket.from.slice(5, 7))}月` : bucket.from.slice(5),
    from: bucket.from,
    directNetCents: bucket.direct,
    orderNetCents: bucket.order,
    freightCents: bucket.freight,
    returnCents: bucket.ret,
    totalNetCents: bucket.direct + bucket.order + bucket.freight,
  }))
}

export type AbcClass = 'A' | 'B' | 'C'

/** ABC 分级：按净销售额从高到低累计，前 70% 为 A，70–90% 为 B，其余 C。只算净额为正的编号 */
export function classifyAbc(goods: GoodsSalesRow[]) {
  const rows = goods.filter(row => row.netCents > 0).sort((a, b) => b.netCents - a.netCents)
  const total = rows.reduce((sum, row) => sum + row.netCents, 0)
  let acc = 0
  return rows.map(row => {
    const before = total ? acc / total : 0
    acc += row.netCents
    const cls: AbcClass = before < 0.7 ? 'A' : before < 0.9 ? 'B' : 'C'
    return { ...row, cumulative: total ? acc / total : 0, cls }
  })
}

/* ── 格式 ── */

export function yuan(cents: number): string {
  const rounded = Math.round(cents / 100)
  return `${rounded < 0 ? '−' : ''}¥${Math.abs(rounded).toLocaleString('zh-CN')}`
}

/** 坐标轴用：不带 ¥，整元带千分位。金额一律写全，不折成「万」（用户要求） */
export function axisYuan(cents: number): string {
  return Math.round(cents / 100).toLocaleString('zh-CN')
}

export function percent(rate: number, digits = 1): string {
  return `${(rate * 100).toFixed(digits)}%`
}

export interface DeltaView {
  text: string
  /** good / bad 按「涨了是好事吗」判断；flat 是持平或没有可比数据 */
  tone: 'good' | 'bad' | 'flat'
  arrow: '▲' | '▼' | ''
}

/** 环比 / 同比。isRate：两个比率相减，写成「个点」 */
export function deltaOf(current: number | null, previous: number | null, options: { upIsGood?: boolean; isRate?: boolean } = {}): DeltaView {
  const upIsGood = options.upIsGood ?? true
  if (current === null || previous === null) return { text: '—', tone: 'flat', arrow: '' }
  if (!options.isRate && !previous) return { text: '无可比数据', tone: 'flat', arrow: '' }
  const diff = options.isRate ? current - previous : current / previous - 1
  if (Math.abs(diff) < 0.0005) return { text: '持平', tone: 'flat', arrow: '' }
  const up = diff > 0
  return {
    text: options.isRate ? `${(Math.abs(diff) * 100).toFixed(1)} 个点` : percent(Math.abs(diff)),
    tone: up === upIsGood ? 'good' : 'bad',
    arrow: up ? '▲' : '▼',
  }
}
