/** 数据分析看板（登录后首页）。类型与 backend/db/analytics.ts 对应；金额都是整数分 */
import { apiGet, apiPut, toQueryString } from './api'

export interface DateRange {
  from: string
  to: string
}

export interface SalesSummary {
  outCents: number
  refundCents: number
  netCents: number
  orders: number
  avgOrderCents: number
  returnRate: number
  profitCents: number | null
  marginRate: number | null
  costMissingLines: number
  legacyDays: number
}

export interface DailyPoint {
  date: string
  netCents: number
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

export interface AnalyticsInsight {
  level: 'good' | 'warn' | 'danger' | 'info'
  title: string
  detail: string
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
  type: string
  orders: number
  netCents: number
  marginRate: number | null
  lastDate: string
  totalOrders: number
  sleeping: boolean
}

export interface AnalyticsSales {
  cutoff: string
  canViewCost: boolean
  daily: DailyPoint[]
  goods: GoodsSalesRow[]
  customers: CustomerSalesRow[]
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
  valueCents: number | null
  costMissingCells: number
  turnoverDays: number | null
  lowCover: Array<StockCellRow & { dailyOut: number; coverDays: number }>
  stale: {
    enabled: boolean
    days: number
    rows: Array<StockCellRow & { idleDays: number; lastSaleDate: string; valueCents: number | null }>
  }
  age: Array<{ label: string; goods: number; qty: number }>
  flow: Array<{ weekStart: string; inQty: number; outQty: number }>
  remnants: Array<StockCellRow & { lastSaleDate: string; siblings: Array<{ colorCode: string; qty: number }> }>
}

export interface AnalyticsYoy {
  cutoff: string
  through: string
  canViewCost: boolean
  /** since：这一年的数据从哪天起（第一年往往不完整），完整年份为空串 */
  years: Array<{ year: number; since: string; ytd: SalesSummary; full: SalesSummary | null; monthlyNetCents: Array<number | null> }>
}

export interface Lk361SalesStatus {
  firstDate: string
  lastDate: string
  days: number
  importedAt: string
  cutoffSetting: string
  effectiveCutoff: string
}

export function getAnalyticsOverview(range: DateRange, previous: DateRange, warehouseId?: number) {
  return apiGet<AnalyticsOverview>(`/api/analytics/overview${toQueryString({
    from: range.from, to: range.to, prevFrom: previous.from, prevTo: previous.to, warehouseId: warehouseId || undefined,
  })}`)
}

export function getAnalyticsSales(range: DateRange, warehouseId?: number) {
  return apiGet<AnalyticsSales>(`/api/analytics/sales${toQueryString({ ...range, warehouseId: warehouseId || undefined })}`)
}

export function getAnalyticsStock(warehouseId?: number) {
  return apiGet<AnalyticsStock>(`/api/analytics/stock${toQueryString({ warehouseId: warehouseId || undefined })}`)
}

export function getAnalyticsYoy(warehouseId?: number) {
  return apiGet<AnalyticsYoy>(`/api/analytics/yoy${toQueryString({ warehouseId: warehouseId || undefined })}`)
}

export function getLk361SalesStatus() {
  return apiGet<Lk361SalesStatus>('/api/analytics/lk361')
}

export function setLk361Cutoff(cutoffDate: string) {
  return apiPut<Lk361SalesStatus>('/api/analytics/lk361/cutoff', { cutoffDate })
}
