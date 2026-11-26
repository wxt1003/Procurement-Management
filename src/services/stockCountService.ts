import { notifyLocalStockChange } from './dataSync'
/**
 * 盘点单前端接口层。
 *
 * 读接口兜底成空值（面板抖一下不该白屏），**写接口一律不兜底**——
 * 静默吞掉一次过账失败，账就开始漂了。
 */
import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import type {
  PagedResult,
  StockCountFilters,
  StockCountImportPreview,
  StockCountOrder,
  StockCountOrderDto,
  StockCountPostResult,
} from '../types'

export async function getStockCountOrders(filters?: StockCountFilters): Promise<StockCountOrder[]> {
  try { return await apiGet<StockCountOrder[]>(`/api/stock-counts${toQueryString(filters)}`) }
  catch { return [] }
}

export async function getStockCountOrdersPaged(
  filters: StockCountFilters & { page: number; pageSize: number },
): Promise<PagedResult<StockCountOrder>> {
  try { return await apiGet<PagedResult<StockCountOrder>>(`/api/stock-counts${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: filters.page, pageSize: filters.pageSize } }
}

/** 单据详情不兜底：拿不到详情就不该让用户在一张空单上继续操作 */
export async function getStockCountOrder(id: number): Promise<StockCountOrder> {
  return apiGet<StockCountOrder>(`/api/stock-counts/${id}`)
}

export async function getNextStockCountNo(): Promise<string> {
  try { return await apiGet<string>('/api/stock-counts/next-number') }
  catch { return '' }
}

export async function createStockCountOrder(data: StockCountOrderDto): Promise<StockCountOrder> {
  return apiPost<StockCountOrder>('/api/stock-counts', data)
}

export async function updateStockCountOrder(id: number, data: StockCountOrderDto): Promise<StockCountOrder> {
  return apiPut<StockCountOrder>(`/api/stock-counts/${id}`, data)
}

export async function deleteStockCountOrder(id: number): Promise<void> {
  return apiDelete<void>(`/api/stock-counts/${id}`)
}

/** 过账。需要 stock.count.approve 权限，无权限后端返 403 */
/** 录入后账面变了时服务端返回 409 STOCK_COUNT_BOOK_CHANGED，由界面选 bookMode 后重新过账 */
export type StockCountBookMode = 'current' | 'snapshot'

export interface StockCountBookDrift {
  itemId: number
  code: string
  colorCode: string
  bookQty: number
  currentQty: number
  actualQty: number
}

export async function postStockCountOrder(id: number, bookMode?: StockCountBookMode): Promise<StockCountPostResult> {
  return apiPost<StockCountPostResult>(`/api/stock-counts/${id}/post`, bookMode ? { bookMode } : undefined)
}

export async function reverseStockCountOrder(id: number, confirmation?: string) {
  const order = await apiPost<StockCountOrder>(`/api/stock-counts/${id}/reverse`, { confirmation })
  notifyLocalStockChange()
  return order
}

export async function voidStockCountOrder(id: number): Promise<StockCountOrder> {
  return apiPost<StockCountOrder>(`/api/stock-counts/${id}/void`)
}

/**
 * 导入预检。不匹配的编号会原样返回，由界面列出来让用户决定，
 * **不在这一层静默过滤** —— 丢掉就等于期初直接少货。
 */
export async function previewStockCountImport(
  /** goodsId 可选：已知是哪件商品时给上，编号重名时才不会找错 */
  rows: Array<{ goodsId?: number; code: string; supplierName?: string; colorCode: string; actualQty: string; costPrice?: string }>,
  warehouseId?: number,
): Promise<StockCountImportPreview> {
  return apiPost<StockCountImportPreview>('/api/stock-counts/import-preview', { rows, warehouseId })
}
