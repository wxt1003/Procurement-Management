/**
 * 进销存 · 库存与权限的前端接口层（M0 只读）。
 *
 * 写入口随 M1 的过账统一入口一起开——所有单据的库存变动都要经过后端的
 * postStockMovement()，负库存策略校验挂在那里，前端不绕过它自己算。
 *
 * 读接口一律 try/catch 兜底成空值：库存面板是信息展示，接口抖一下不该让整页白屏。
 * 但**写接口不兜底**，失败必须抛给调用方——静默吞掉一次过账失败，账就开始漂了。
 */
import { apiGet, apiPost, apiPut, toQueryString } from './api'
import type {
  PermissionDefinition,
  PermissionKey,
  StockBalance,
  StockBalanceFilters,
  StockBalancePage,
  StockMovement,
  StockMovementFilters,
  StockMovementPage,
  StockNegativePolicy,
  StockStats,
  StockAlertRules,
  StockAlerts,
  StockSummaryFilters,
  StockSummaryReport,
  Warehouse,
  ManagedWarehouse,
} from '../types'

const EMPTY_STATS: StockStats = {
  activeGoodsCount: 0,
  activeBalanceRows: 0,
  totalQty: 0,
  dfQty: 0,
  dfRatio: 0,
  negativeRows: 0,
  staleEnabled: true,
  staleDays: 90,
  staleRows: 0,
  staleQty: 0,
  staleValueCents: null,
  staleCostMissingRows: 0,
}

/* ── 仓库 ─────────────────────────────────────────────────── */

export async function getWarehouses(): Promise<Warehouse[]> {
  try { return await apiGet<Warehouse[]>('/api/warehouses') }
  catch (e) { console.error('[stock:getWarehouses] failed:', e); return [] }
}

/* 仓库管理（只给系统管理员）。不兜底：管理页要把失败原因（重名、还有结存不能停用……）原样告诉用户 */

export async function getManagedWarehouses(): Promise<ManagedWarehouse[]> {
  return apiGet<ManagedWarehouse[]>('/api/admin/warehouses')
}

export async function createWarehouse(input: { name: string; organizationIds: number[] }): Promise<ManagedWarehouse> {
  return apiPost<ManagedWarehouse>('/api/admin/warehouses', input)
}

export async function updateWarehouse(
  id: number,
  input: Partial<{ name: string; isActive: boolean; isDefault: boolean; organizationIds: number[] }>,
): Promise<ManagedWarehouse> {
  return apiPut<ManagedWarehouse>(`/api/admin/warehouses/${id}`, input)
}

/* ── 结存 ─────────────────────────────────────────────────── */

export async function getStockBalances(filters?: StockBalanceFilters): Promise<StockBalance[]> {
  try { return await apiGet<StockBalance[]>(`/api/stock/balances${toQueryString(filters)}`) }
  catch { return [] }
}

export async function getStockBalancesPaged(
  filters: StockBalanceFilters & { page: number; pageSize: number },
): Promise<StockBalancePage> {
  try { return await apiGet<StockBalancePage>(`/api/stock/balances${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: filters.page, pageSize: filters.pageSize } }
}

export async function getStockStats(warehouseId?: number): Promise<StockStats> {
  try { return await apiGet<StockStats>(`/api/stock/stats${toQueryString(warehouseId ? { warehouseId } : undefined)}`) }
  catch { return { ...EMPTY_STATS } }
}

/** 改批次库位，location 传空串 = 清掉。返回落库后的库位 */
export async function updateBatchLocation(input: {
  goodsId: number
  colorCode: string
  warehouseId: number
  location: string
}): Promise<string> {
  return apiPut<string>('/api/stock/batch-location', input)
}

/** 禁用 / 启用批次（编号 × 色号 × 仓库）。只有结存为 0 才能禁用。返回落库后的状态 */
export async function setBatchDisabled(input: {
  goodsId: number
  colorCode: string
  warehouseId: number
  disabled: boolean
}): Promise<boolean> {
  return apiPut<boolean>('/api/stock/batch-disabled', input)
}

/* ── 流水 ─────────────────────────────────────────────────── */

export async function getStockMovements(filters?: StockMovementFilters): Promise<StockMovement[]> {
  try { return await apiGet<StockMovement[]>(`/api/stock/movements${toQueryString(filters)}`) }
  catch { return [] }
}

export async function getStockMovementsPaged(
  filters: StockMovementFilters & { page: number; pageSize: number },
): Promise<StockMovementPage> {
  try { return await apiGet<StockMovementPage>(`/api/stock/movements${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: filters.page, pageSize: filters.pageSize } }
}

/* ── 进销存汇总（M6） ─────────────────────────────────────── */

/** 报表不兜底：日期范围非法等错误要原样告诉用户，而不是显示一张空表 */
export async function getStockSummaryReport(filters: StockSummaryFilters): Promise<StockSummaryReport> {
  return apiGet<StockSummaryReport>(`/api/stock/report/summary${toQueryString(filters)}`)
}

/* ── 库存预警（M6） ───────────────────────────────────────── */

/** 不兜底：取不到就让页签显示错误，比显示「没有负库存」的假象安全 */
export async function getStockAlerts(warehouseId?: number): Promise<StockAlerts> {
  return apiGet<StockAlerts>(`/api/stock/alerts${toQueryString(warehouseId ? { warehouseId } : undefined)}`)
}

/** 预警规则（含 DF 的显示名称）。不兜底，由调用方决定取不到时怎么办 */
export async function getStockAlertRules(): Promise<StockAlertRules> {
  return apiGet<StockAlertRules>('/api/stock/alert-rules')
}

/** 只有管理员能改；只传要改的字段，其余沿用原值 */
export async function saveStockAlertRules(rules: Partial<StockAlertRules>): Promise<StockAlertRules> {
  return apiPut<StockAlertRules>('/api/stock/alert-rules', rules)
}

/* ── 负库存策略 ───────────────────────────────────────────── */

/**
 * 取不到时降级为 WARN 而不是 FORBID：接口抖一下就把开单全拦下来，
 * 比放行一笔可能的负库存危害大得多。
 */
export async function getStockNegativePolicy(): Promise<StockNegativePolicy> {
  try { return await apiGet<StockNegativePolicy>('/api/stock/settings/negative-policy') }
  catch { return 'WARN' }
}

export async function setStockNegativePolicy(policy: StockNegativePolicy): Promise<StockNegativePolicy> {
  return apiPut<StockNegativePolicy>('/api/stock/settings/negative-policy', { policy })
}

/* ── 权限 ─────────────────────────────────────────────────── */

export async function getPermissionDefinitions(): Promise<PermissionDefinition[]> {
  try { return await apiGet<PermissionDefinition[]>('/api/permissions/definitions') }
  catch (e) { console.error('[stock:getPermissionDefinitions] failed:', e); return [] }
}

/** 当前登录用户自己的权限。管理员返回全集。 */
export async function getMyPermissions(): Promise<PermissionKey[]> {
  try { return await apiGet<PermissionKey[]>('/api/auth/me/permissions') }
  catch (e) { console.error('[stock:getMyPermissions] failed:', e); return [] }
}

export async function getUserPermissions(userId: number): Promise<PermissionKey[]> {
  try { return await apiGet<PermissionKey[]>(`/api/users/${userId}/permissions`) }
  catch (e) { console.error('[stock:getUserPermissions] failed:', e); return [] }
}

/** 整体替换某用户的权限集合。写操作不兜底，失败要让调用方看见。 */
export async function setUserPermissions(userId: number, permissions: PermissionKey[]): Promise<PermissionKey[]> {
  return apiPut<PermissionKey[]>(`/api/users/${userId}/permissions`, { permissions })
}
