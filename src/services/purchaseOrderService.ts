import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import { currentWarehouseParam } from '../composables/useCurrentWarehouse'
import type {
  PagedResult,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseOrderDraft,
  PurchaseOrderExportRow,
  PurchaseOrderFilters,
  PurchaseOrderPayCorrectionDraft,
  PurchaseOrderPaymentDraft,
  PurchaseOrderStats,
  PurchasePickupBatchDraft,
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

/** 确认开单：草稿按正式规则校验后分配单号，明细写进进货明细 */
export async function openPurchaseOrder(id: number): Promise<PurchaseOrderDetail> {
  return apiPost<PurchaseOrderDetail>(`/api/purchase-orders/${id}/open`, {})
}

/** 批量提货（行内只提一个编号也走这里）：一个事务，任一行超出未提量整批不保存 */
export async function createPurchasePickupBatch(orderId: number, data: PurchasePickupBatchDraft): Promise<PurchaseOrderDetail> {
  return apiPost<PurchaseOrderDetail>(`/api/purchase-orders/${orderId}/pickups`, data)
}

/** 撤销整批（一车）提货 */
export async function deletePurchasePickupBatch(batchKey: string): Promise<PurchaseOrderDetail | null> {
  return apiDelete<PurchaseOrderDetail | null>(`/api/purchase-pickup-batches/${encodeURIComponent(batchKey)}`)
}

/** 「导出明细」：按列表筛选条件取已开单的明细行，草稿不导出 */
export async function getPurchaseOrderItemsForExport(
  filters?: PurchaseOrderFilters,
): Promise<{ rows: PurchaseOrderExportRow[]; truncated: boolean }> {
  const { page: _page, pageSize: _pageSize, ...rest } = filters ?? {}
  const query = { ...rest, warehouseId: await currentWarehouseParam() }
  return apiGet(`/api/purchase-orders/items/export${toQueryString(query)}`)
}

/** 只能删草稿；已开单的用 voidPurchaseOrder 作废 */
export async function deletePurchaseOrder(id: number): Promise<void> {
  return apiDelete<void>(`/api/purchase-orders/${id}`)
}

/** 作废已开单的采购单：有货入库、已付款的不能作废（后端拦） */
export async function voidPurchaseOrder(id: number): Promise<PurchaseOrderDetail> {
  return apiPost<PurchaseOrderDetail>(`/api/purchase-orders/${id}/void`, {})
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

/** 撤销付款：整张单退回未付款，已付金额、付款日期、付款方式清空 */
export async function undoPurchaseOrderPayment(id: number): Promise<PurchaseOrderDetail> {
  return apiDelete<PurchaseOrderDetail>(`/api/purchase-orders/${id}/payment`)
}

export async function createPurchasePickup(data: PurchasePickupDraft): Promise<PurchaseOrderDetail> {
  return apiPost<PurchaseOrderDetail>('/api/purchase-pickups', data)
}

export async function deletePurchasePickup(id: number): Promise<PurchaseOrderDetail | null> {
  return apiDelete<PurchaseOrderDetail | null>(`/api/purchase-pickups/${id}`)
}
