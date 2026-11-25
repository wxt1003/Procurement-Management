/** 数据分析看板（登录后首页）。类型与 backend/db/analytics.ts 对应；金额都是整数分 */
import { apiGet, apiPost, apiPut, LONG_REQUEST_TIMEOUT_MS, toQueryString } from './api'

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
  addresses: string[]
  type: string
  orders: number
  netCents: number
  profitCents: number | null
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

export interface PurchasePeriodSummary {
  directInCents: number
  directInCount: number
  directReturnCents: number
  directReturnCount: number
  inboundDirectReturnCents: number
  inboundOrderReturnCents: number
  inboundReturnCents: number
  inboundReturnCount: number
  returnCents: number
  returnCount: number
  orderGoodsCents: number
  orderFeeCents: number
  orderTotalCents: number
  orderCount: number
  freightCents: number
  freightDirectCents: number
  freightOrderCents: number
  freightCount: number
  grossGoodsCents: number
  netCostCents: number
  returnRate: number
}

export interface PurchaseSnapshot {
  unpaidDirectCents: number
  unpaidDirectCount: number
  unpaidOrderCents: number
  unpaidOrderCount: number
  unpaidTotalCents: number
  unpaidSupplierCount: number
  unpaidOver30Cents: number
  unpaidOver30Count: number
  unrefundedCents: number
  unrefundedCount: number
  pendingPickupAmountCents: number
  pendingPickupPaidAmountCents: number
  pendingPickupOrderCount: number
  pendingPickupPaidOrderCount: number
  pendingPickupSupplierCount: number
  pendingInboundCount: number
  pendingInboundCents: number
  draftOrderCount: number
}

export interface PurchaseDailyPoint {
  date: string
  directNetCents: number
  orderNetCents: number
  freightCents: number
  returnCents: number
}

export interface PurchaseSupplierTypeRow {
  type: string
  directCents: number
  orderCents: number
  freightCents: number
  totalCents: number
  supplierCount: number
}

export interface PurchasePayableRow {
  supplierId: number
  supplierName: string
  supplierType: string
  directUnpaidCents: number
  directUnpaidCount: number
  orderUnpaidCents: number
  orderUnpaidCount: number
  totalUnpaidCents: number
  unrefundedCents: number
  oldestUnpaidDate: string
  maxAgingDays: number
}

export interface PurchasePendingPickupRow {
  orderId: number
  orderNo: string
  date: string
  ageDays: number
  supplierName: string
  supplierType: string
  totalQty: number
  pickedQty: number
  remainingQty: number
  pickRate: number
  pendingAmountCents: number
  payableCents: number
  paidCents: number
  payStatus: number
}

export interface PurchaseTopSupplierRow {
  supplierId: number
  supplierName: string
  supplierType: string
  directCents: number
  orderCents: number
  freightCents: number
  totalCents: number
  returnCents: number
  returnRate: number
  unpaidCents: number
}

export interface PurchaseSpecRow {
  spec: string
  goodsCents: number
  freightCents: number
  totalCents: number
  recordCount: number
}

export interface PurchasePriceAlertRow {
  goodsId: number
  code: string
  spec: string
  unit: string
  prevUnit: string
  latestUnit: string
  supplierName: string
  prevPriceCents: number
  prevNormPriceCents: number
  prevDate: string
  latestPriceCents: number
  latestNormPriceCents: number
  latestDate: string
  converted: boolean
  changeRate: number
  latestRecordId: number
  latestOrderId: number | null
  rangeCount: number
}

export interface AnalyticsPurchase {
  today: string
  current: PurchasePeriodSummary
  previous: PurchasePeriodSummary
  snapshot: PurchaseSnapshot
  daily: PurchaseDailyPoint[]
  supplierTypes: PurchaseSupplierTypeRow[]
  payables: PurchasePayableRow[]
  pendingPickups: PurchasePendingPickupRow[]
  topSuppliers: PurchaseTopSupplierRow[]
  specs: PurchaseSpecRow[]
  priceAlerts: PurchasePriceAlertRow[]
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

export function getAnalyticsPurchase(range: DateRange, previous: DateRange, warehouseId?: number) {
  return apiGet<AnalyticsPurchase>(`/api/analytics/purchase${toQueryString({
    from: range.from, to: range.to, prevFrom: previous.from, prevTo: previous.to, warehouseId: warehouseId || undefined,
  })}`)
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

/* ── AI（第二期）。类型与 backend/db/aiSettings.ts、backend/ai/analyticsAi.ts 对应 ── */

export type AiLevel = 'cost' | 'basic'

export interface AiStatus {
  enabled: boolean
  ready: boolean
  level: AiLevel
  model: string
  usedToday: number
  dailyLimit: number
  allowCost: boolean
}

export interface AiBriefContent {
  lead: string
  focus: string[]
  actions: string[]
}

export interface AiBrief {
  date: string
  level: AiLevel
  content: AiBriefContent
  payload: unknown
  model: string
  inputTokens: number
  outputTokens: number
  createdAt: string
}

export interface AiBriefState {
  status: AiStatus
  brief: AiBrief | null
}

export interface AskToolCall {
  name: string
  label: string
  args: Record<string, unknown>
  ok: boolean
  error: string
}

export interface AskResult {
  answer: string
  toolCalls: AskToolCall[]
  inputTokens: number
  outputTokens: number
}

export interface AiSettingsView {
  enabled: boolean
  provider: 'openai' | 'anthropic'
  baseUrl: string
  model: string
  timeoutSec: number
  dailyLimit: number
  allowGoodsCodes: boolean
  allowCost: boolean
  allowCustomerNames: boolean
  keySet: boolean
  keyTail: string
  usedToday: number
}

export interface AiCallLog {
  id: number
  createdAt: string
  userName: string
  purpose: 'brief' | 'ask' | 'test'
  model: string
  inputTokens: number
  outputTokens: number
  durationMs: number
  ok: boolean
  error: string
}

export function getAiBrief() {
  return apiGet<AiBriefState>('/api/analytics/ai/brief')
}

/** 生成要 10–30 秒，用长超时；后端同一天同一级别只生成一份 */
export function generateAiBrief(warehouseId: number | undefined, force = false) {
  return apiPost<AiBrief>('/api/analytics/ai/brief', { warehouseId: warehouseId || undefined, force }, { timeoutMs: LONG_REQUEST_TIMEOUT_MS })
}

export function askAi(question: string, history: Array<{ role: 'user' | 'assistant'; text: string }>, warehouseId?: number) {
  return apiPost<AskResult>('/api/analytics/ai/ask', { question, history, warehouseId: warehouseId || undefined }, { timeoutMs: LONG_REQUEST_TIMEOUT_MS })
}

export function getAiSettings() {
  return apiGet<AiSettingsView>('/api/analytics/ai/settings')
}

/** apiKey：不传 = 不动；'' = 清除 */
export function saveAiSettings(input: Partial<Omit<AiSettingsView, 'keySet' | 'keyTail' | 'usedToday'>> & { apiKey?: string }) {
  return apiPut<AiSettingsView>('/api/analytics/ai/settings', input)
}

export function getAiCallLogs() {
  return apiGet<AiCallLog[]>('/api/analytics/ai/logs')
}

export function testAiConnection() {
  return apiPost<{ ok: boolean; reply: string; durationMs: number; model: string }>('/api/analytics/ai/test', {}, { timeoutMs: LONG_REQUEST_TIMEOUT_MS })
}
