import { apiDelete, apiGet, apiPost, apiPut } from './api'
import type { Supplier, CreateSupplierDto, UpdateSupplierDto, SupplierFilters, PagedResult } from '../types'

export async function getSuppliers(filters?: SupplierFilters): Promise<Supplier[]> {
  const plain = filters ? { type: filters.type || undefined, name: filters.name || undefined } : undefined
  try { return await apiGet<Supplier[]>(`/api/suppliers${toQueryString(plain)}`) }
  catch (e) { console.error('[supplier:getAll] failed:', e); return [] }
}

export async function getSuppliersPaged(filters: SupplierFilters & { page: number; pageSize: number }): Promise<PagedResult<Supplier>> {
  const plain = {
    type: filters.type || undefined,
    name: filters.name || undefined,
    page: filters.page,
    pageSize: filters.pageSize,
  }
  try { return await apiGet<PagedResult<Supplier>>(`/api/suppliers${toQueryString(plain)}`) }
  catch (e) { console.error('[supplier:getAll] paged failed:', e); return { rows: [], total: 0, page: filters.page, pageSize: filters.pageSize } }
}

export async function getSupplierTypes(): Promise<string[]> {
  try { return await apiGet<string[]>('/api/supplier-types') }
  catch (e) { console.error('[supplier:getTypes] failed:', e); return ['生产厂家', '代理商', '经销商'] }
}

export async function addSupplierType(name: string): Promise<string> {
  try { return await apiPost<string>('/api/supplier-types', { name }) }
  catch (e) { console.error('[supplier:addType] failed:', e); throw e }
}

export async function deleteSupplierType(name: string): Promise<void> {
  try { return await apiDelete<void>(`/api/supplier-types/${encodeURIComponent(name)}`) }
  catch (e) { console.error('[supplier:deleteType] failed:', e); throw e }
}

export async function createSupplier(data: CreateSupplierDto): Promise<Supplier> {
  const plain = { name: data.name, type: data.type, address: data.address, phone: data.phone, remark: data.remark }
  try { return await apiPost<Supplier>('/api/suppliers', plain) }
  catch (e) { console.error('[supplier:create] failed:', e); throw e }
}

export async function updateSupplier(id: number, data: UpdateSupplierDto): Promise<Supplier> {
  const plain = { name: data.name, type: data.type, address: data.address, phone: data.phone, remark: data.remark }
  try { return await apiPut<Supplier>(`/api/suppliers/${id}`, plain) }
  catch (e) { console.error('[supplier:update] failed:', e); throw e }
}

export async function deleteSupplier(id: number): Promise<void> {
  try { return await apiDelete<void>(`/api/suppliers/${id}`) }
  catch (e) { console.error('[supplier:delete] failed:', e); throw e }
}

function toQueryString(params?: Record<string, unknown>) {
  if (!params) return ''
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}
