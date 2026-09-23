import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import type { PurchaseRecord, CreatePurchaseDto, UpdatePurchaseDto, PurchaseFilters, DashboardStats, PagedResult } from '../types'

export async function getPurchaseRecords(filters?: PurchaseFilters): Promise<PagedResult<PurchaseRecord>> {
  try { return await apiGet<PagedResult<PurchaseRecord>>(`/api/purchases${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: 1, pageSize: 50 } }
}

export async function getDashboardStats(filters?: PurchaseFilters): Promise<DashboardStats | null> {
  try { return await apiGet<DashboardStats>(`/api/purchases/dashboard-stats${toQueryString(filters)}`) }
  catch { return null }
}

/** 单条记录。不兜底：调用方要打开它来编辑，拿不到就该让用户知道 */
export async function getPurchaseRecord(id: number): Promise<PurchaseRecord> {
  return apiGet<PurchaseRecord>(`/api/purchases/${id}`)
}

export async function createPurchaseRecord(data: CreatePurchaseDto): Promise<PurchaseRecord> {
  return apiPost<PurchaseRecord>('/api/purchases', data)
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

