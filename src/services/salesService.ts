/**
 * 销售出库单前端接口层。
 *
 * 读接口兜底成空值（面板抖一下不该白屏），**写接口一律不兜底**——
 * 静默吞掉一次过账失败，库存就开始漂了。
 */
import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import type {
  PagedResult,
  SalesGoodsOption,
  SalesOrder,
  SalesOrderDto,
  SalesOrderFilters,
  SalesPostResult,
  SalesStats,
} from '../types'

export async function getSalesOrders(filters?: SalesOrderFilters): Promise<SalesOrder[]> {
  try { return await apiGet<SalesOrder[]>(`/api/sales-orders${toQueryString(filters)}`) }
  catch { return [] }
}

export async function getSalesOrdersPaged(
  filters: SalesOrderFilters & { page: number; pageSize: number },
): Promise<PagedResult<SalesOrder>> {
  try { return await apiGet<PagedResult<SalesOrder>>(`/api/sales-orders${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: filters.page, pageSize: filters.pageSize } }
}

/** 单据详情不兜底：拿不到详情就不该让用户在一张空单上继续操作 */
export async function getSalesOrder(id: number): Promise<SalesOrder> {
  return apiGet<SalesOrder>(`/api/sales-orders/${id}`)
}

export async function getSalesStats(): Promise<SalesStats> {
  try { return await apiGet<SalesStats>('/api/sales-orders/stats') }
  catch { return { monthOrders: 0, monthQty: 0, monthAmountCents: 0, draftCount: 0 } }
}

/**
 * 开单时按编号搜可售的 (编号 × 色号)。
 * 带 `customerId` 才能算出该客户的价——不传就只有全局最近成交价。
 */
export async function searchSalesGoods(
  code: string,
  customerId?: number,
  warehouseId?: number,
): Promise<SalesGoodsOption[]> {
  if (!code.trim()) return []
  try {
    return await apiGet<SalesGoodsOption[]>(
      `/api/sales-orders/goods${toQueryString({ code, customerId, warehouseId })}`,
    )
  } catch { return [] }
}

export async function createSalesOrder(data: SalesOrderDto): Promise<SalesOrder> {
  return apiPost<SalesOrder>('/api/sales-orders', data)
}

export async function updateSalesOrder(id: number, data: SalesOrderDto): Promise<SalesOrder> {
  return apiPut<SalesOrder>(`/api/sales-orders/${id}`, data)
}

export async function deleteSalesOrder(id: number): Promise<void> {
  return apiDelete<void>(`/api/sales-orders/${id}`)
}

/** 过账出库。需要 stock.outbound.create 权限，无权限后端返 403 */
export async function postSalesOrder(id: number): Promise<SalesPostResult> {
  return apiPost<SalesPostResult>(`/api/sales-orders/${id}/post`)
}

export async function voidSalesOrder(id: number): Promise<SalesOrder> {
  return apiPost<SalesOrder>(`/api/sales-orders/${id}/void`)
}
