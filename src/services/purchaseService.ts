import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import { currentWarehouseParam } from '../composables/useCurrentWarehouse'
import type { PurchaseRecord, PurchaseSupplierSummary, CreatePurchaseDto, UpdatePurchaseDto, PurchaseFilters, DashboardStats, PagedResult } from '../types'

/*
 * 进货按仓库分（2026-10-05 用户定）：列表、指标只看顶栏的当前仓库，新录入的记录记在当前仓库。
 * 仓库参数统一在这里带，调用方不用管
 */
export async function getPurchaseRecords(filters?: PurchaseFilters): Promise<PagedResult<PurchaseRecord>> {
  const query = { ...filters, warehouseId: await currentWarehouseParam() }
  try { return await apiGet<PagedResult<PurchaseRecord>>(`/api/purchases${toQueryString(query)}`) }
  catch { return { rows: [], total: 0, page: 1, pageSize: 50 } }
}

export async function getDashboardStats(filters?: PurchaseFilters): Promise<DashboardStats | null> {
  const query = { ...filters, warehouseId: await currentWarehouseParam() }
  try { return await apiGet<DashboardStats>(`/api/purchases/dashboard-stats${toQueryString(query)}`) }
  catch { return null }
}

/** 单条记录。不兜底：调用方要打开它来编辑，拿不到就该让用户知道 */
export async function getPurchaseRecord(id: number): Promise<PurchaseRecord> {
  return apiGet<PurchaseRecord>(`/api/purchases/${id}`)
}

export async function createPurchaseRecord(data: CreatePurchaseDto): Promise<PurchaseRecord> {
  return apiPost<PurchaseRecord>('/api/purchases', { ...data, warehouseId: data.warehouseId ?? await currentWarehouseParam() })
}

export async function updatePurchaseRecord(id: number, data: UpdatePurchaseDto): Promise<PurchaseRecord> {
  return apiPut<PurchaseRecord>(`/api/purchases/${id}`, data)
}

export async function deletePurchaseRecord(id: number): Promise<void> {
  return apiDelete<void>(`/api/purchases/${id}`)
}

export async function getPurchaseAddresses(query?: string): Promise<string[]> {
  try { return await apiGet<string[]>(`/api/purchases/addresses${toQueryString({ query })}`) }
  catch { return [] }
}

export interface LastPurchasePrice {
  price: number | null
  date: string | null
  recordId: number | null
}

/** 查询该型号上一次实际录入的调货单价；查不到或失败时返回 null，由界面留空手填 */
export async function getLastPurchasePrice(params: {
  goodsId?: number
  code?: string
  excludeId?: number
}): Promise<LastPurchasePrice> {
  try {
    return await apiGet<LastPurchasePrice>(`/api/purchases/last-price${toQueryString(params)}`)
  } catch {
    return { price: null, date: null, recordId: null }
  }
}


/** Settlement candidates must surface errors rather than treating a failed query as an empty list. */
export async function getPurchasePaymentCandidates(filters: PurchaseFilters) {
  const warehouseId = await currentWarehouseParam()
  if (!warehouseId) throw new Error('请先选择有效仓库')
  return apiGet<PagedResult<PurchaseRecord> & { suppliers: string[], supplierSummaries?: PurchaseSupplierSummary[] }>(`/api/account-entries/purchase-candidates${toQueryString({...filters, warehouseId})}`)
}
