import { apiDelete, apiGet, apiPost, apiPut } from './api'
import type { PurchaseRecord, CreatePurchaseDto, UpdatePurchaseDto, PurchaseFilters, DashboardStats, PagedResult } from '../types'

export async function getPurchaseRecords(filters?: PurchaseFilters): Promise<PagedResult<PurchaseRecord>> {
  try { return await apiGet<PagedResult<PurchaseRecord>>(`/api/purchases${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: 1, pageSize: 50 } }
}

export async function getDashboardStats(): Promise<DashboardStats | null> {
  try { return await apiGet<DashboardStats>('/api/purchases/dashboard-stats') }
  catch { return null }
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

function toQueryString(params?: object) {
  if (!params) return ''
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}
