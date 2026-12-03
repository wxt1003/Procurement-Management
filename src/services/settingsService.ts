import { LONG_REQUEST_TIMEOUT_MS, apiDelete, apiGet, apiPost, apiPut } from './api'
import type { DocPrintSettings, QuoteCompanyInfo } from '../types'
import {
  defaultDotMatrixLayout,
  normalizeDotMatrixLayout,
  normalizeDotMatrixPresets,
  type DotMatrixKind,
  type DotMatrixLayout,
  type DotMatrixPreset,
} from '../domain/dotMatrixLayout'

export const defaultQuoteCompanyInfo: QuoteCompanyInfo = {
  name: '1+1 瓷砖仓库集合店',
  contact: '专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
  address: '重庆市渝北区云枣路 1 号（导航：云枣路 1 号）',
  footerContact: '唐晨，专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
}

export async function getQuoteCompanyInfo(): Promise<QuoteCompanyInfo> {
  try { return await apiGet<QuoteCompanyInfo>('/api/settings/quote-company-info') }
  catch { return { ...defaultQuoteCompanyInfo } }
}

export async function setQuoteCompanyInfo(companyInfo: QuoteCompanyInfo): Promise<QuoteCompanyInfo> {
  return apiPut<QuoteCompanyInfo>('/api/settings/quote-company-info', companyInfo)
}

/* ── 单据打印设置：与后端 DEFAULT_DOC_PRINT_SETTINGS 一致，读不到时照这个打 ── */
export const defaultDocPrintSettings: DocPrintSettings = {
  paper: 'A4',
  minRows: 5,
  copies: 2,
  showAmountInWords: true,
  salesNotes: '请当场核对编号、色号与数量，签收后视为验收合格。\n同一编号不同色号存在色差属正常现象，请一次性备足用量。',
}

export async function getDocPrintSettings(): Promise<DocPrintSettings> {
  try { return await apiGet<DocPrintSettings>('/api/settings/doc-print') }
  catch { return { ...defaultDocPrintSettings } }
}

export async function setDocPrintSettings(settings: Partial<DocPrintSettings>): Promise<DocPrintSettings> {
  return apiPut<DocPrintSettings>('/api/settings/doc-print', settings)
}

/* ── 针式打印四联排版（销售出库单 / 退货单各一套）：读不到时按默认排版打 ── */
export async function getDotMatrixLayout(kind: DotMatrixKind): Promise<DotMatrixLayout> {
  try { return normalizeDotMatrixLayout(kind, await apiGet<unknown>(`/api/settings/dot-matrix/${kind}`)) }
  catch { return defaultDotMatrixLayout(kind) }
}

export async function setDotMatrixLayout(kind: DotMatrixKind, layout: DotMatrixLayout): Promise<DotMatrixLayout> {
  return apiPut<DotMatrixLayout>(`/api/settings/dot-matrix/${kind}`, layout)
}

/* 格式库：另存的命名排版。写接口都返回最新清单 */
export async function listDotMatrixPresets(kind: DotMatrixKind): Promise<DotMatrixPreset[]> {
  return normalizeDotMatrixPresets(kind, await apiGet<unknown>(`/api/settings/dot-matrix/${kind}/presets`))
}

export async function saveDotMatrixPreset(kind: DotMatrixKind, name: string, layout: DotMatrixLayout): Promise<DotMatrixPreset[]> {
  return normalizeDotMatrixPresets(kind, await apiPost<unknown>(`/api/settings/dot-matrix/${kind}/presets`, { name, layout }))
}

export async function deleteDotMatrixPreset(kind: DotMatrixKind, name: string): Promise<DotMatrixPreset[]> {
  return normalizeDotMatrixPresets(kind, await apiDelete<unknown>(`/api/settings/dot-matrix/${kind}/presets`, { name }))
}

export async function getPaymentMethods(): Promise<string[]> {
  try { return await apiGet<string[]>('/api/settings/payment-methods') }
  catch (e) { console.error('[settings:getPaymentMethods] failed:', e); return ['微信', '支付宝', '现金', '农业银行'] }
}

/** 含停用的完整列表，只给设置页用；新记录的选项一律用 getPaymentMethods（只有启用的） */
export async function getAllPaymentMethods(): Promise<string[]> {
  return apiGet<string[]>('/api/settings/payment-methods/all')
}

/** 停用 / 重新启用：被记录引用着删不掉、又不想再用的付款方式就停用 */
export async function setPaymentMethodActive(name: string, active: boolean): Promise<void> {
  return apiPut<void>('/api/settings/payment-methods/active', { name, active })
}

export async function addPaymentMethod(name: string): Promise<string> {
  return apiPost<string>('/api/settings/payment-methods', { name })
}

/**
 * 按给定顺序保存付款方式，返回落库后的完整顺序。
 * 这个顺序决定全系统各处付款方式的显示次序，以及新记录的默认付款方式。
 */
export async function reorderPaymentMethods(names: string[]): Promise<string[]> {
  return apiPut<string[]>('/api/settings/payment-methods/order', { names })
}

export async function deletePaymentMethod(name: string): Promise<void> {
  return apiDelete<void>(`/api/settings/payment-methods/${encodeURIComponent(name)}`)
}

export interface PaymentMethodUsageItem {
  label: string
  /** 正常可见的记录数 */
  count: number
  /** 已软删除、但仍留在库里的记录数 */
  deletedCount: number
}

export interface PaymentMethodUsage {
  name: string
  /** 任意一处有引用（含期初余额）即为 true，此时不允许删除 */
  inUse: boolean
  items: PaymentMethodUsageItem[]
  initialBalance: number
  /** 服务端拼好的说明，如「每日流水 12 条、期初余额 1200.00 元」 */
  summary: string
  /** 已停用：新记录里不能再选 */
  disabled: boolean
}

/**
 * 查每个付款方式被哪些业务记录引用着。设置页用它把还在用的付款方式锁住，
 * 真正的拦截仍在服务端（deletePaymentMethod），这里只是提前告诉用户原因。
 * 读不到时返回 null，表示「使用情况未知」，此时不该假装它可以删。
 */
export async function getPaymentMethodUsage(): Promise<Record<string, PaymentMethodUsage> | null> {
  try { return await apiGet<Record<string, PaymentMethodUsage>>('/api/settings/payment-methods/usage') }
  catch (e) { console.error('[settings:getPaymentMethodUsage] failed:', e); return null }
}

/* ── 库位字典：入库审核时给每行选一个 ── */

export async function getStorageLocations(): Promise<string[]> {
  try { return await apiGet<string[]>('/api/settings/storage-locations') }
  catch (e) { console.error('[settings:getStorageLocations] failed:', e); return [] }
}

export async function addStorageLocation(name: string): Promise<string> {
  return apiPost<string>('/api/settings/storage-locations', { name })
}

export async function reorderStorageLocations(names: string[]): Promise<string[]> {
  return apiPut<string[]>('/api/settings/storage-locations/order', { names })
}

export async function deleteStorageLocation(name: string): Promise<void> {
  return apiDelete<void>(`/api/settings/storage-locations/${encodeURIComponent(name)}`)
}

export interface StorageLocationUsage {
  name: string
  inboundItems: number
  batches: number
  /** 入库明细或批次引用过就为 true，此时不允许删除 */
  inUse: boolean
  /** 服务端拼好的说明，如「入库明细 12 行、批次 3 个」 */
  summary: string
}

/** 读不到时返回 null = 使用情况未知，不假装可以删 */
export async function getStorageLocationUsage(): Promise<Record<string, StorageLocationUsage> | null> {
  try { return await apiGet<Record<string, StorageLocationUsage>>('/api/settings/storage-locations/usage') }
  catch (e) { console.error('[settings:getStorageLocationUsage] failed:', e); return null }
}

/* ── 单据费用名称：销售出库单 / 退货单的「单据费用」从这里选 ── */

/* ── 采购单费用名称：采购单「整单费用」从这里选，和销售分开一组 ── */

export async function getPurchaseFeeNames(): Promise<string[]> {
  try { return await apiGet<string[]>('/api/settings/purchase-fee-names') }
  catch (e) { console.error('[settings:getPurchaseFeeNames] failed:', e); return [] }
}

export async function addPurchaseFeeName(name: string): Promise<string> {
  return apiPost<string>('/api/settings/purchase-fee-names', { name })
}

export async function reorderPurchaseFeeNames(names: string[]): Promise<string[]> {
  return apiPut<string[]>('/api/settings/purchase-fee-names/order', { names })
}

export async function deletePurchaseFeeName(name: string): Promise<void> {
  return apiDelete<void>(`/api/settings/purchase-fee-names/${encodeURIComponent(name)}`)
}

export async function getPurchaseFeeNameUsage(): Promise<Record<string, SalesFeeNameUsage> | null> {
  try { return await apiGet<Record<string, SalesFeeNameUsage>>('/api/settings/purchase-fee-names/usage') }
  catch (e) { console.error('[settings:getPurchaseFeeNameUsage] failed:', e); return null }
}

export async function getSalesFeeNames(): Promise<string[]> {
  try { return await apiGet<string[]>('/api/settings/sales-fee-names') }
  catch (e) { console.error('[settings:getSalesFeeNames] failed:', e); return [] }
}

export async function addSalesFeeName(name: string): Promise<string> {
  return apiPost<string>('/api/settings/sales-fee-names', { name })
}

export async function reorderSalesFeeNames(names: string[]): Promise<string[]> {
  return apiPut<string[]>('/api/settings/sales-fee-names/order', { names })
}

export async function deleteSalesFeeName(name: string): Promise<void> {
  return apiDelete<void>(`/api/settings/sales-fee-names/${encodeURIComponent(name)}`)
}

export interface SalesFeeNameUsage {
  name: string
  feeLines: number
  /** 单据费用里用过就为 true，此时不允许删除 */
  inUse: boolean
  /** 服务端拼好的说明，如「单据费用 12 行」 */
  summary: string
}

/** 读不到时返回 null = 使用情况未知，不假装可以删 */
export async function getSalesFeeNameUsage(): Promise<Record<string, SalesFeeNameUsage> | null> {
  try { return await apiGet<Record<string, SalesFeeNameUsage>>('/api/settings/sales-fee-names/usage') }
  catch (e) { console.error('[settings:getSalesFeeNameUsage] failed:', e); return null }
}

export async function getPaymentInitialBalances(): Promise<Record<string, number>> {
  try { return await apiGet<Record<string, number>>('/api/settings/payment-initial-balances') }
  catch { return {} }
}

export async function getPaymentInitialBalanceStatus(): Promise<{ initialized: boolean; balances: Record<string, number> }> {
  try { return await apiGet<{ initialized: boolean; balances: Record<string, number> }>('/api/settings/payment-initial-balances/status') }
  catch { return { initialized: false, balances: {} } }
}

export async function setPaymentInitialBalances(balances: Record<string, number>): Promise<Record<string, number>> {
  return apiPut<Record<string, number>>('/api/settings/payment-initial-balances', { balances })
}

export async function getDatabaseRebuildStatus(): Promise<{ passwordSet: boolean }> {
  return apiGet<{ passwordSet: boolean }>('/api/settings/database-rebuild/status')
}

export async function setDatabaseRebuildPassword(password: string): Promise<void> {
  return apiPost<void>('/api/settings/database-rebuild/password', { password })
}

export async function rebuildDatabase(password: string): Promise<boolean> {
  return apiPost<boolean>('/api/settings/database-rebuild', { password }, { timeoutMs: LONG_REQUEST_TIMEOUT_MS })
}

export interface DatabaseBackupResult {
  fileName: string
  path: string
  size: number
  createdAt: string
  /** 自动备份因「当天已备且数据没变」而跳过 */
  skipped: boolean
  /** 本次清理掉的旧备份份数 */
  removed: number
}

export async function backupDatabase(): Promise<DatabaseBackupResult> {
  return apiPost<DatabaseBackupResult>('/api/settings/database-backup', undefined, { timeoutMs: LONG_REQUEST_TIMEOUT_MS })
}

export interface DatabaseBackupConfig {
  defaultDir: string
  customDir: string
  dir: string
  keep: number
  fileCount: number
  totalSize: number
  latest: { fileName: string; size: number; createdAt: string } | null
}

export async function getDatabaseBackupConfig(): Promise<DatabaseBackupConfig> {
  return apiGet<DatabaseBackupConfig>('/api/settings/database-backup/config')
}

export async function saveDatabaseBackupConfig(input: { dir?: string; keep?: number }): Promise<DatabaseBackupConfig> {
  return apiPost<DatabaseBackupConfig>('/api/settings/database-backup/config', input)
}

/* ── 升级数据核对快照（仅系统管理员） ── */

export type UpgradeSnapshotTrigger = 'manual' | 'backup' | 'auto-shutdown'
export type UpgradeDiffKind = 'money' | 'qty' | 'count'
export type UpgradeDiffGroup = 'debt' | 'sales' | 'accounts' | 'stock' | 'deposits' | 'counts'

export interface UpgradeSnapshotAccountItem {
  name: string
  balanceCents: number
  active: boolean
}

export interface UpgradeSnapshotMetrics {
  businessDate: string
  businessMonth: string
  debt: {
    totalDebtCents: number
    totalCreditCents: number
    netDebtCents: number
    debtorLedgerCount: number
    activeTxCount: number
  }
  sales: {
    dayNetCents: number
    dayOutOrderCount: number
    monthNetCents: number
    monthOutOrderCount: number
    allTimeNetCents: number
    allTimeOutOrderCount: number
    allTimeReturnOrderCount: number
  }
  accounts: {
    totalBalanceCents: number
    entriesCount: number
    entriesNetCents: number
    items: UpgradeSnapshotAccountItem[]
  }
  stock: {
    positiveValueCents: number | null
    positiveCostedRows: number
    positiveCostMissingRows: number
    totalQty: number
    activeGoodsCount: number
    activeBalanceRows: number
    negativeRows: number
    movementCount: number
  }
  deposits: {
    pendingRemainingCents: number
    pendingCount: number
  }
  counts: {
    goodsCount: number
    customerCount: number
    purchaseRecordCount: number
    purchaseOrderCount: number
  }
}

export interface UpgradeReconcileSnapshot {
  id: string
  createdAt: string
  appVersion: string
  schemaVersion: number
  trigger: UpgradeSnapshotTrigger
  note: string
  createdBy: string
  metrics: UpgradeSnapshotMetrics
}

export interface UpgradeDiffItem {
  key: string
  group: UpgradeDiffGroup
  label: string
  kind: UpgradeDiffKind
  before: number | null
  after: number | null
  diff: number | null
  matched: boolean
}

export interface UpgradeCompareResult {
  baselineId: string
  baselineCreatedAt: string
  baselineAppVersion: string
  baselineSchemaVersion: number
  baselineTrigger: UpgradeSnapshotTrigger
  baselineNote: string
  businessDate: string
  businessMonth: string
  comparedAt: string
  currentAppVersion: string
  currentSchemaVersion: number
  status: 'MATCH' | 'DIFF'
  diffCount: number
  totalChecked: number
  items: UpgradeDiffItem[]
}

export interface UpgradeReconcileReport extends UpgradeCompareResult {
  id: string
  migrationBackupPath: string | null
  acknowledgedAt: string
}

export interface UpgradeReconcileOverview {
  currentAppVersion: string
  currentSchemaVersion: number
  live: UpgradeSnapshotMetrics
  latestAutoReport: UpgradeReconcileReport | null
  reports: UpgradeReconcileReport[]
  snapshots: UpgradeReconcileSnapshot[]
  liveComparison: UpgradeCompareResult | null
}

export async function getUpgradeReconcileOverview(baselineId?: string): Promise<UpgradeReconcileOverview> {
  const qs = baselineId ? `?baselineId=${encodeURIComponent(baselineId)}` : ''
  return apiGet<UpgradeReconcileOverview>(`/api/settings/upgrade-reconcile${qs}`)
}

export async function createUpgradeSnapshot(note = ''): Promise<{
  snapshot: UpgradeReconcileSnapshot
  overview: UpgradeReconcileOverview
}> {
  return apiPost('/api/settings/upgrade-reconcile/snapshots', { note })
}

export async function deleteUpgradeSnapshot(snapshotId: string): Promise<UpgradeReconcileOverview> {
  return apiDelete<UpgradeReconcileOverview>(`/api/settings/upgrade-reconcile/snapshots/${encodeURIComponent(snapshotId)}`)
}

export async function acknowledgeUpgradeReport(reportId: string): Promise<UpgradeReconcileReport> {
  return apiPost<UpgradeReconcileReport>(`/api/settings/upgrade-reconcile/reports/${encodeURIComponent(reportId)}/acknowledge`)
}
