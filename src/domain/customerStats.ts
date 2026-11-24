/* ─── 客户往来统计（纯计算模块） ─────────────────────────────────────────────
   供 CustomerView.vue 展示 5 项统计指标：
   1. >60 天逾期风险汇总（金额、占比、客户数、其中 90 天+ 严重逾期）
   2. 停动欠款预警（有欠款且超 60 天无任何往来的客户数与金额）
   3. 当前筛选小计（随筛选条件动态汇总待收与预存结余）
   4. 欠款集中度（Top 5 大客户占比、合计与户均欠款）
   5. 客户结构与预存结余（预存结余总额、净应收、本月新增客户、按类型欠款分布） */

import { bucketOf } from '../utils/debtAging'
import { centsToMoney, moneyToCents } from '../utils/money'
import type { Customer, CustomerType, Ledger } from '../types'

/** 有欠款且名下全部账本最近一次往来距今超过该天数，视为「停动欠款」预警对象 */
export const DORMANT_DEBT_DAYS = 60

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function extractIsoDate(value?: string | null): string {
  const date = (value || '').slice(0, 10)
  return ISO_DATE_RE.test(date) ? date : ''
}

function daysElapsed(date: string, nowMs: number): number | null {
  if (!ISO_DATE_RE.test(date)) return null
  const time = new Date(`${date}T00:00:00`).getTime()
  if (!Number.isFinite(time)) return null
  const diff = Math.floor((nowMs - time) / 86_400_000)
  return diff >= 0 ? diff : 0
}

export function formatSharePct(partCents: number, totalCents: number): string {
  if (partCents <= 0 || totalCents <= 0) return '0%'
  const pct = Math.round((partCents / totalCents) * 100)
  return pct === 0 ? '<1%' : `${Math.min(100, pct)}%`
}

export interface OverdueSummary {
  count: number
  amountCents: number
  amount: number
  shareText: string
  severeCount: number
  severeAmountCents: number
  severeAmount: number
}

export function computeOverdueSummary(
  customers: readonly Customer[],
  nowMs = Date.now(),
): OverdueSummary {
  let totalDebtCents = 0
  let count = 0
  let amountCents = 0
  let severeCount = 0
  let severeAmountCents = 0

  for (const c of customers) {
    if (c.status === 'INACTIVE') continue
    const cents = moneyToCents(c.totalDebt)
    if (cents <= 0) continue
    totalDebtCents += cents

    const days = daysElapsed(extractIsoDate(c.debtSince), nowMs)
    const bk = bucketOf(c.totalDebt, days)
    if (bk?.key === 'b3' || bk?.key === 'b4') {
      count += 1
      amountCents += cents
      if (bk.key === 'b4') {
        severeCount += 1
        severeAmountCents += cents
      }
    }
  }

  return {
    count,
    amountCents,
    amount: centsToMoney(amountCents),
    shareText: formatSharePct(amountCents, totalDebtCents),
    severeCount,
    severeAmountCents,
    severeAmount: centsToMoney(severeAmountCents),
  }
}

export interface DormantDebtSummary {
  ids: Set<number>
  count: number
  amountCents: number
  amount: number
  shareText: string
}

/** 取客户名下全部账本的最近往来日（含最近赊销日兜底），判断客户是否长期停动 */
export function customerLastActivityDate(
  customer: Customer,
  ledgers?: readonly Ledger[],
): string {
  let latest = extractIsoDate(customer.lastDebtDate)
  if (ledgers) {
    for (const l of ledgers) {
      const txDate = extractIsoDate(l.lastTx)
      if (txDate && txDate > latest) latest = txDate
    }
  }
  return latest
}

export function computeDormantDebtSummary(
  customers: readonly Customer[],
  ledgersByCustomer: ReadonlyMap<number, readonly Ledger[]>,
  nowMs = Date.now(),
  thresholdDays = DORMANT_DEBT_DAYS,
): DormantDebtSummary {
  const ids = new Set<number>()
  let totalDebtCents = 0
  let amountCents = 0

  for (const c of customers) {
    if (c.status === 'INACTIVE') continue
    const cents = moneyToCents(c.totalDebt)
    if (cents <= 0) continue
    totalDebtCents += cents

    const lastDate = customerLastActivityDate(c, ledgersByCustomer.get(c.id))
    const idleDays = daysElapsed(lastDate, nowMs)
    if (idleDays !== null && idleDays > thresholdDays) {
      ids.add(c.id)
      amountCents += cents
    }
  }

  return {
    ids,
    count: ids.size,
    amountCents,
    amount: centsToMoney(amountCents),
    shareText: formatSharePct(amountCents, totalDebtCents),
  }
}

export interface FilteredSummary {
  count: number
  debtCents: number
  debtTotal: number
  creditCents: number
  creditTotal: number
}

export function computeFilteredSummary(customers: readonly Customer[]): FilteredSummary {
  let debtCents = 0
  let creditCents = 0
  for (const c of customers) {
    const cents = moneyToCents(c.totalDebt)
    if (cents > 0) debtCents += cents
    else if (cents < 0) creditCents += -cents
  }
  return {
    count: customers.length,
    debtCents,
    debtTotal: centsToMoney(debtCents),
    creditCents,
    creditTotal: centsToMoney(creditCents),
  }
}

export interface TopDebtorItem {
  id: number
  name: string
  amountCents: number
  amount: number
  shareText: string
}

export interface DebtConcentrationSummary {
  debtorCount: number
  topCount: number
  topAmountCents: number
  topAmount: number
  topShareText: string
  avgDebt: number
  topItems: TopDebtorItem[]
}

export function computeDebtConcentration(
  customers: readonly Customer[],
  topN = 5,
): DebtConcentrationSummary {
  const debtors: Array<{ id: number; name: string; cents: number }> = []
  let totalDebtCents = 0

  for (const c of customers) {
    if (c.status === 'INACTIVE') continue
    const cents = moneyToCents(c.totalDebt)
    if (cents <= 0) continue
    totalDebtCents += cents
    debtors.push({ id: c.id, name: c.name, cents })
  }

  debtors.sort((a, b) => b.cents - a.cents || a.id - b.id)

  const sliced = debtors.slice(0, topN)
  let topAmountCents = 0
  const topItems: TopDebtorItem[] = sliced.map((item) => {
    topAmountCents += item.cents
    return {
      id: item.id,
      name: item.name,
      amountCents: item.cents,
      amount: centsToMoney(item.cents),
      shareText: formatSharePct(item.cents, totalDebtCents),
    }
  })

  return {
    debtorCount: debtors.length,
    topCount: topItems.length,
    topAmountCents,
    topAmount: centsToMoney(topAmountCents),
    topShareText: formatSharePct(topAmountCents, totalDebtCents),
    avgDebt: debtors.length > 0 ? centsToMoney(Math.round(totalDebtCents / debtors.length)) : 0,
    topItems,
  }
}

export interface CreditAndGrowthSummary {
  creditCount: number
  creditCents: number
  creditAmount: number
  netReceivableCents: number
  netReceivable: number
  monthNewCount: number
}

export function computeCreditAndGrowthSummary(
  customers: readonly Customer[],
  currentMonth: string,
): CreditAndGrowthSummary {
  let totalDebtCents = 0
  let creditCount = 0
  let creditCents = 0
  let monthNewCount = 0

  for (const c of customers) {
    if (extractIsoDate(c.createdAt).slice(0, 7) === currentMonth) {
      monthNewCount += 1
    }
    if (c.status === 'INACTIVE') continue
    const cents = moneyToCents(c.totalDebt)
    if (cents > 0) {
      totalDebtCents += cents
    } else if (cents < 0) {
      creditCount += 1
      creditCents += -cents
    }
  }

  const netReceivableCents = totalDebtCents - creditCents
  return {
    creditCount,
    creditCents,
    creditAmount: centsToMoney(creditCents),
    netReceivableCents,
    netReceivable: centsToMoney(netReceivableCents),
    monthNewCount,
  }
}

export interface CustomerTypeStat {
  count: number
  amountCents: number
  amount: number
  shareText: string
}

export interface CustomerTypeBreakdown {
  all: CustomerTypeStat
  COMPANY: CustomerTypeStat
  INDIVIDUAL: CustomerTypeStat
  RETAIL: CustomerTypeStat
}

export function computeCustomerTypeBreakdown(
  scopedCustomers: readonly Customer[],
  mode: 'debt' | 'credit' = 'debt',
): CustomerTypeBreakdown {
  const buckets: Record<CustomerType, { count: number; cents: number }> = {
    COMPANY: { count: 0, cents: 0 },
    INDIVIDUAL: { count: 0, cents: 0 },
    RETAIL: { count: 0, cents: 0 },
  }

  let totalCents = 0
  for (const c of scopedCustomers) {
    const slot = buckets[c.type] ?? buckets.INDIVIDUAL
    slot.count += 1
    const rawCents = moneyToCents(c.totalDebt)
    const relevantCents = mode === 'credit'
      ? (rawCents < 0 ? -rawCents : 0)
      : (rawCents > 0 ? rawCents : 0)
    slot.cents += relevantCents
    totalCents += relevantCents
  }

  const build = (type: CustomerType): CustomerTypeStat => ({
    count: buckets[type].count,
    amountCents: buckets[type].cents,
    amount: centsToMoney(buckets[type].cents),
    shareText: formatSharePct(buckets[type].cents, totalCents),
  })

  return {
    all: {
      count: scopedCustomers.length,
      amountCents: totalCents,
      amount: centsToMoney(totalCents),
      shareText: totalCents > 0 ? '100%' : '0%',
    },
    COMPANY: build('COMPANY'),
    INDIVIDUAL: build('INDIVIDUAL'),
    RETAIL: build('RETAIL'),
  }
}
