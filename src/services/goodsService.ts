import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import type {
  Goods, CreateGoodsDto, UpdateGoodsDto, GoodsFilters, GoodsStats, PagedResult,
  SpecProfile, CreateSpecProfileDto, UpdateSpecProfileDto, SpecSizeCoverage,
} from '../types'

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

// ---- 规格实体（带换算） ----
// 上面的 getGoodsSpecs 是旧的纯文本字典，过渡期两套并存：字典还在被商品建档喂数据，
// 新的选择器走下面这套。等所有写入点切过来后再废弃字典。

export async function getSpecProfiles(filters?: { sizeText?: string; search?: string }): Promise<SpecProfile[]> {
  try { return await apiGet<SpecProfile[]>(`/api/spec-profiles${toQueryString(filters)}`) }
  catch (e) { console.error('[goods:getSpecProfiles] failed:', e); return [] }
}

/**
 * 每个尺寸覆盖多少个商品编号、配了几条箱规。补规格资料时的工作队列：
 * 尺寸只有几十个但编号有几千个，先录覆盖编号最多的那几个尺寸收益最大。
 */
export async function getSpecSizeCoverage(): Promise<SpecSizeCoverage[]> {
  try { return await apiGet<SpecSizeCoverage[]>('/api/spec-profiles/coverage') }
  catch (e) { console.error('[goods:getSpecSizeCoverage] failed:', e); return [] }
}

export async function createSpecProfile(data: CreateSpecProfileDto): Promise<SpecProfile> {
  return apiPost<SpecProfile>('/api/spec-profiles', data)
}

export async function updateSpecProfile(id: number, data: UpdateSpecProfileDto): Promise<SpecProfile> {
  return apiPut<SpecProfile>(`/api/spec-profiles/${id}`, data)
}

/** 把某条规格设为它所属尺寸的默认；该尺寸下 specId = 0 的编号会立刻跟着变。 */
export async function setDefaultSpecProfile(id: number): Promise<SpecProfile> {
  return apiPost<SpecProfile>(`/api/spec-profiles/${id}/default`, {})
}

/** 删除后，显式绑定这条规格的编号会退回「跟随默认」，不会留下悬空引用。 */
export async function deleteSpecProfile(id: number): Promise<void> {
  return apiDelete<void>(`/api/spec-profiles/${id}`)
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

