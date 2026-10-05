import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import { currentWarehouseParam } from '../composables/useCurrentWarehouse'
import type {
  PagedResult,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseOrderDraft,
  PurchaseOrderFilters,
  PurchaseOrderPayCorrectionDraft,
  PurchaseOrderPaymentDraft,
  PurchaseOrderStats,
  PurchasePickupDraft,
} from '../types'

const EMPTY_STATS: PurchaseOrderStats = {
  totalOrders: 0,
  pendingOrders: 0,
  pendingSupplierCount: 0,
  totalQty: 0,
  pickedQty: 0,
  pendingQty: 0,
  pendingAmount: 0,
  totalAmount: 0,
  feeAmount: 0,
  payableAmount: 0,
  paidAmount: 0,
  unpaidAmount: 0,
}

export async function getPurchaseOrders(filters?: PurchaseOrderFilters): Promise<PagedResult<PurchaseOrder>> {
  // 采购单按仓库分：只看顶栏的当前仓库，新开的单记在当前仓库（明细照抄，提货都进这个仓库）
  const query = { ...filters, warehouseId: await currentWarehouseParam() }
  try { return await apiGet<PagedResult<PurchaseOrder>>(`/api/purchase-orders${toQueryString(query)}`) }
  catch { return { rows: [], total: 0, page: 1, pageSize: 20 } }
}

export async function getPurchaseOrderStats(filters?: PurchaseOrderFilters): Promise<PurchaseOrderStats> {
  const query = { ...filters, warehouseId: await currentWarehouseParam() }
  try { return await apiGet<PurchaseOrderStats>(`/api/purchase-orders/stats${toQueryString(query)}`) }
  catch { return { ...EMPTY_STATS } }
}

export async function getNextPurchaseOrderNo(): Promise<string> {
  try { return await apiGet<string>('/api/purchase-orders/next-number') }
  catch { return '' }
}

export async function getPurchaseOrder(id: number): Promise<PurchaseOrderDetail> {
  return apiGet<PurchaseOrderDetail>(`/api/purchase-orders/${id}`)
}

export async function createPurchaseOrder(data: PurchaseOrderDraft): Promise<PurchaseOrderDetail> {
  return apiPost<PurchaseOrderDetail>('/api/purchase-orders', { ...data, warehouseId: await currentWarehouseParam() })
}

export async function updatePurchaseOrder(id: number, data: PurchaseOrderDraft): Promise<PurchaseOrderDetail> {
  return apiPut<PurchaseOrderDetail>(`/api/purchase-orders/${id}`, data)
}

export async function deletePurchaseOrder(id: number): Promise<void> {
  return apiDelete<void>(`/api/purchase-orders/${id}`)
}

export async function payPurchaseOrder(id: number, data: PurchaseOrderPaymentDraft): Promise<PurchaseOrderDetail> {
  return apiPut<PurchaseOrderDetail>(`/api/purchase-orders/${id}/payment`, data)
}

/** 更正累计已付：改写金额，不产生付款流水 */
export async function correctPurchaseOrderPayAmount(
  id: number,
  data: PurchaseOrderPayCorrectionDraft,
): Promise<PurchaseOrderDetail> {
  return apiPut<PurchaseOrderDetail>(`/api/purchase-orders/${id}/payment-correction`, data)
}

export async function createPurchasePickup(data: PurchasePickupDraft): Promise<PurchaseOrderDetail> {
  return apiPost<PurchaseOrderDetail>('/api/purchase-pickups', data)
}

export async function deletePurchasePickup(id: number): Promise<PurchaseOrderDetail | null> {
  return apiDelete<PurchaseOrderDetail | null>(`/api/purchase-pickups/${id}`)
}
