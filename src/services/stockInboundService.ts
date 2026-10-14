/**
 * 采购入库审核流的前端接口层。
 *
 * 读接口兜底成空值（队列抖一下不该白屏），**写接口一律不兜底**——
 * 过账失败必须让调用方看见，静默吞掉一次入库，账就开始漂了。
 */
import { currentWarehouseParam } from '../composables/useCurrentWarehouse'
import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import type {
  FreightAllocation,
  FreightAllocationDto,
  FreightAllocationStatus,
  FreightAllocationSummary,
  InboundReturnablePrepared,
  InboundReversalPreview,
  InboundReversalResult,
  PagedResult,
  PendingInboundGroup,
  PendingInboundStats,
  PurchaseReturnDto,
  PurchaseReturnResult,
  ReversalDto,
  StockInboundFilters,
  StockInboundLineDto,
  StockInboundOrder,
} from '../types'

const EMPTY_STATS: PendingInboundStats = {
  groupCount: 0, lineCount: 0, pendingQty: 0,
  awaitingPickupLines: 0, legacyLines: 0, cutoverDate: '',
}

/* ── 待审队列 ─────────────────────────────────────────────────
   没有「提交 / 撤回」：进货记录一有可入库量就自动进队列（2026-09-23 去掉） */

export async function getPendingInbound(filters?: StockInboundFilters): Promise<PendingInboundGroup[]> {
  try { return await apiGet<PendingInboundGroup[]>(`/api/stock-inbound/pending${toQueryString(filters)}`) }
  catch { return [] }
}

export async function getPendingInboundStats(): Promise<PendingInboundStats> {
  // 待审统计只算当前仓库的进货记录（和待审队列同口径）
  const warehouseId = await currentWarehouseParam()
  try { return await apiGet<PendingInboundStats>(`/api/stock-inbound/pending/stats${toQueryString({ warehouseId })}`) }
  catch { return { ...EMPTY_STATS } }
}

/* ── 审核过账 ─────────────────────────────────────────────
   没有驳回（2026-09-23 去掉）：录错了到进货管理改，改完队列自动更新 */

export interface ApproveInboundDto {
  warehouseId?: number
  remark?: string
  lines: StockInboundLineDto[]
}

/** 过账。需要 stock.inbound.approve，持有即可审，包括自己录的单 */
export async function approveInbound(data: ApproveInboundDto): Promise<StockInboundOrder> {
  return apiPost<StockInboundOrder>('/api/stock-inbound/approve', data)
}

/* ── 入库单 ───────────────────────────────────────────────── */

export async function getInboundOrders(filters?: StockInboundFilters): Promise<StockInboundOrder[]> {
  try { return await apiGet<StockInboundOrder[]>(`/api/stock-inbound/orders${toQueryString(filters)}`) }
  catch { return [] }
}

export async function getInboundOrdersPaged(
  filters: StockInboundFilters & { page: number; pageSize: number },
): Promise<PagedResult<StockInboundOrder>> {
  try { return await apiGet<PagedResult<StockInboundOrder>>(`/api/stock-inbound/orders${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: filters.page, pageSize: filters.pageSize } }
}

/** 详情不兜底：拿不到就不该让用户对着一张空单操作 */
export async function getInboundOrder(id: number): Promise<StockInboundOrder> {
  return apiGet<StockInboundOrder>(`/api/stock-inbound/orders/${id}`)
}

/* ── 采购退货与红冲入库单 ─────────────────────────────────── */

/** 取原入库单的可退明细，附当前结存。不兜底——没有可退量就无从校验 */
export async function preparePurchaseReturn(sourceOrderId: number): Promise<InboundReturnablePrepared> {
  return apiGet<InboundReturnablePrepared>(`/api/stock-inbound/orders/${sourceOrderId}/returnable`)
}

/**
 * 开采购退货单并立即过账。和入库单一样没有草稿态。
 * 需要 stock.outbound.create（货出库，和开销售出库单同一类权力）。
 */
export async function createPurchaseReturn(data: PurchaseReturnDto): Promise<PurchaseReturnResult> {
  return apiPost<PurchaseReturnResult>('/api/purchase-returns', data)
}

/**
 * 红冲入库单预检。
 * 逐行给出当前结存与「会不会转负」——货已卖出后冲销当初的入库单必然打负，
 * 这是最容易被忽略的一种，必须先摆出来。
 */
export async function previewInboundReversal(id: number): Promise<InboundReversalPreview> {
  return apiGet<InboundReversalPreview>(`/api/stock-inbound/orders/${id}/reversal-preview`)
}

/** 整单红冲入库单。需要 stock.reverse 权限 */
export async function reverseInboundOrder(id: number, data: ReversalDto): Promise<InboundReversalResult> {
  return apiPost<InboundReversalResult>(`/api/stock-inbound/orders/${id}/reverse`, data)
}

/* ── 费用分摊记录（2026-10-14）：「采用」时存，审核入库后后端自动挂上入库单 ── */

export async function getFreightAllocations(filters: { search?: string; status?: FreightAllocationStatus } = {}): Promise<FreightAllocationSummary[]> {
  const warehouseId = await currentWarehouseParam()
  return apiGet<FreightAllocationSummary[]>(`/api/stock-inbound/freight-allocations${toQueryString({ warehouseId, ...filters })}`)
}

export function getFreightAllocation(id: number): Promise<FreightAllocation> {
  return apiGet<FreightAllocation>(`/api/stock-inbound/freight-allocations/${id}`)
}

export async function createFreightAllocation(dto: FreightAllocationDto): Promise<FreightAllocation> {
  const warehouseId = dto.warehouseId ?? await currentWarehouseParam()
  return apiPost<FreightAllocation>('/api/stock-inbound/freight-allocations', { ...dto, warehouseId })
}

export function updateFreightAllocationNote(id: number, note: string): Promise<FreightAllocation> {
  return apiPut<FreightAllocation>(`/api/stock-inbound/freight-allocations/${id}/note`, { note })
}

export function deleteFreightAllocation(id: number): Promise<{ id: number }> {
  return apiDelete<{ id: number }>(`/api/stock-inbound/freight-allocations/${id}`)
}
