import { apiDelete, apiGet, apiPost, apiPut } from './api'
import type { Goods, CreateGoodsDto, UpdateGoodsDto, GoodsFilters, GoodsStats, PagedResult } from '../types'

export async function getGoods(filters?: GoodsFilters): Promise<Goods[]> {
  try { return await apiGet<Goods[]>(`/api/goods${toQueryString(filters)}`) }
  catch { return [] }
}

export async function getGoodsPaged(filters: GoodsFilters & { page: number; pageSize: number }): Promise<PagedResult<Goods>> {
  try { return await apiGet<PagedResult<Goods>>(`/api/goods${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: filters.page, pageSize: filters.pageSize } }
}

export async function getGoodsStats(): Promise<GoodsStats> {
  try { return await apiGet<GoodsStats>('/api/goods/stats') }
  catch { return { totalGoods: 0, totalCatalogValue: 0, linkedSupplierCount: 0 } }
}

export async function searchByCode(code: string): Promise<Goods[]> {
  try { return await apiGet<Goods[]>(`/api/goods/search${toQueryString({ code })}`) }
  catch { return [] }
}

export async function getGoodsUnits(): Promise<string[]> {
  try { return await apiGet<string[]>('/api/goods-units') }
  catch (e) { console.error('[goods:getUnits] failed:', e); return ['个', '箱', '米'] }
}

export async function addGoodsUnit(name: string): Promise<string> {
  return apiPost<string>('/api/goods-units', { name })
}

export async function deleteGoodsUnit(name: string): Promise<void> {
  return apiDelete<void>(`/api/goods-units/${encodeURIComponent(name)}`)
}

export async function getGoodsSpecs(): Promise<string[]> {
  try { return await apiGet<string[]>('/api/goods-specs') }
  catch (e) { console.error('[goods:getSpecs] failed:', e); return [] }
}

export async function addGoodsSpec(name: string): Promise<string> {
  return apiPost<string>('/api/goods-specs', { name })
}

export async function deleteGoodsSpec(name: string): Promise<void> {
  return apiDelete<void>(`/api/goods-specs/${encodeURIComponent(name)}`)
}

export async function createGoods(data: CreateGoodsDto): Promise<Goods> {
  return apiPost<Goods>('/api/goods', data)
}

export async function updateGoods(id: number, data: UpdateGoodsDto): Promise<Goods> {
  return apiPut<Goods>(`/api/goods/${id}`, data)
}

export async function deleteGoods(id: number): Promise<void> {
  return apiDelete<void>(`/api/goods/${id}`)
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
