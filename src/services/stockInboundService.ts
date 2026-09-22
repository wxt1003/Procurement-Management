/**
 * 采购入库审核流的前端接口层。
 *
 * 读接口兜底成空值（队列抖一下不该白屏），**写接口一律不兜底**——
 * 过账失败必须让调用方看见，静默吞掉一次入库，账就开始漂了。
 */
import { apiGet, apiPost, apiPut, toQueryString } from './api'
import type {
  InboundReturnablePrepared,
  InboundReversalPreview,
  InboundReversalResult,
  LedgerSuggestion,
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
  groupCount: 0, lineCount: 0, pendingQty: 0, rejectedLines: 0,
  draftLines: 0, legacyLines: 0, cutoverDate: '',
}

/* ── 角色 A：提交 / 撤回 ──────────────────────────────────── */

export interface SubmitResult {
  submitted: number
  /** 除自己之外的可审核账号数。为 0 时该单没人能审，界面要提示 */
  otherApprovers: number
}

export async function submitForInbound(recordIds: number[]): Promise<SubmitResult> {
  return apiPost<SubmitResult>('/api/stock-inbound/submit', { recordIds })
}

export async function withdrawInbound(recordIds: number[]): Promise<{ withdrawn: number }> {
  return apiPost<{ withdrawn: number }>('/api/stock-inbound/withdraw', { recordIds })
}

/* ── 待审队列 ─────────────────────────────────────────────── */

export async function getPendingInbound(filters?: StockInboundFilters): Promise<PendingInboundGroup[]> {
  try { return await apiGet<PendingInboundGroup[]>(`/api/stock-inbound/pending${toQueryString(filters)}`) }
  catch { return [] }
}

export async function getPendingInboundStats(): Promise<PendingInboundStats> {
  try { return await apiGet<PendingInboundStats>('/api/stock-inbound/pending/stats') }
  catch { return { ...EMPTY_STATS } }
}

/* ── 角色 B：审核 ─────────────────────────────────────────── */

export interface ApproveInboundDto {
  warehouseId?: number
  remark?: string
  lines: StockInboundLineDto[]
}

/** 过账。需要 stock.inbound.approve；提交人审自己的单会被后端返 403 */
export async function approveInbound(data: ApproveInboundDto): Promise<StockInboundOrder> {
  return apiPost<StockInboundOrder>('/api/stock-inbound/approve', data)
}

export async function rejectInbound(recordIds: number[], reason: string): Promise<{ rejected: number }> {
  return apiPost<{ rejected: number }>('/api/stock-inbound/reject', { recordIds, reason })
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

/* ── 要货客户绑定 ─────────────────────────────────────────── */

export async function suggestLedgers(address: string): Promise<LedgerSuggestion[]> {
  try { return await apiGet<LedgerSuggestion[]>(`/api/stock-inbound/ledger-suggestions${toQueryString({ address })}`) }
  catch { return [] }
}

export async function bindIntendedLedger(recordId: number, ledgerId: number | null) {
  return apiPut<{ recordId: number; ledgerId: number | null }>(
    `/api/stock-inbound/records/${recordId}/ledger`, { ledgerId },
  )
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
