/**
 * 销售出库单前端接口层。
 *
 * 读接口兜底成空值（面板抖一下不该白屏），**写接口一律不兜底**——
 * 静默吞掉一次过账失败，库存就开始漂了。
 */
import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import { currentWarehouseParam } from '../composables/useCurrentWarehouse'
import type {
  DirectTrackPool,
  DirectTrackTab,
  SalesMoreInfoDto,
  SalesCashierValue,
  PagedResult,
  LedgerReturnable,
  ReversalDto,
  SalesGoodsOption,
  SalesLedgerOption,
  SalesOrder,
  SalesOrderDto,
  SalesOrderFilters,
  SalesPostResult,
  SalesReturnDto,
  SalesReversalPreview,
  SalesStats,
} from '../types'

/* 销售单据按仓库分（2026-10-05 用户定）：列表、统计只看顶栏的当前仓库，仓库参数统一在这里带 */
export async function getSalesOrders(filters?: SalesOrderFilters): Promise<SalesOrder[]> {
  const query = { ...filters, warehouseId: await currentWarehouseParam() }
  try { return await apiGet<SalesOrder[]>(`/api/sales-orders${toQueryString(query)}`) }
  catch { return [] }
}

export async function getSalesOrdersPaged(
  filters: SalesOrderFilters & { page: number; pageSize: number },
): Promise<PagedResult<SalesOrder>> {
  const query = { ...filters, warehouseId: await currentWarehouseParam() }
  try { return await apiGet<PagedResult<SalesOrder>>(`/api/sales-orders${toQueryString(query)}`) }
  catch { return { rows: [], total: 0, page: filters.page, pageSize: filters.pageSize } }
}

/** 单据详情不兜底：拿不到详情就不该让用户在一张空单上继续操作 */
export async function getSalesOrder(id: number): Promise<SalesOrder> {
  return apiGet<SalesOrder>(`/api/sales-orders/${id}`)
}

export async function getSalesStats(): Promise<SalesStats> {
  const warehouseId = await currentWarehouseParam()
  try { return await apiGet<SalesStats>(`/api/sales-orders/stats${toQueryString({ warehouseId })}`) }
  catch {
    return {
      monthOrders: 0, monthQty: 0, monthAmountCents: 0,
      monthOutCount: 0, monthOutReversedCount: 0, monthReturnCount: 0, monthReversalCount: 0,
      monthSalesCents: 0, monthRefundCents: 0, monthGrossProfitCents: null, monthCostMissingLines: 0,
      draftCount: 0, outDraftCount: 0, returnDraftCount: 0,
      debtAttentionCount: 0, debtAttentionOutCount: 0, debtAttentionReturnCount: 0,
      debtPendingCount: 0, debtPendingOutCount: 0, debtPendingReturnCount: 0,
      trackOverdueCount: 0, trackDays: 3,
    }
  }
}

/* ── 调货开单追踪：销售单列表页横幅点进去的清单 ── */
export async function getTrackPool(
  tab: DirectTrackTab,
  options?: { page?: number; pageSize?: number },
): Promise<DirectTrackPool> {
  const warehouseId = await currentWarehouseParam()
  return apiGet<DirectTrackPool>(`/api/sales-orders/track-pool${toQueryString({
    tab,
    warehouseId,
    page: options?.page,
    pageSize: options?.pageSize,
  })}`)
}

export async function ignoreTrack(id: number): Promise<void> {
  await apiPost(`/api/sales-orders/track-pool/${id}/ignore`, {})
}

export async function restoreTrack(id: number): Promise<void> {
  await apiPost(`/api/sales-orders/track-pool/${id}/restore`, {})
}

export async function dismissTrack(id: number): Promise<void> {
  await apiPost(`/api/sales-orders/track-pool/${id}/dismiss`, {})
}

/**
 * 开单时按编号搜可售的 (编号 × 色号)。
 * 带 `customerId` 才能算出该客户的价——不传就只有全局最近成交价。
 */
export interface SalesGoodsFilters {
  code?: string
  brand?: string
  supplier?: string
  spec?: string
  colorCode?: string
  inStock?: boolean
}

/** 高级搜索：按编号 / 品牌 / 供货商 / 规格 / 色号过滤，至少填一项。失败要让弹窗说清楚，不吞掉 */
export async function searchSalesGoodsAdvanced(
  filters: SalesGoodsFilters,
  customerId?: number,
  warehouseId?: number,
): Promise<SalesGoodsOption[]> {
  return apiGet<SalesGoodsOption[]>(`/api/sales-orders/goods${toQueryString({
    code: filters.code?.trim() || undefined,
    brand: filters.brand?.trim() || undefined,
    supplier: filters.supplier?.trim() || undefined,
    spec: filters.spec?.trim() || undefined,
    colorCode: filters.colorCode?.trim() || undefined,
    inStock: filters.inStock ? '1' : undefined,
    customerId,
    warehouseId,
  })}`)
}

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

/**
 * 搜送货地址（开单、退货用）。**只回前 limit 条**，地址账本会有几百上千个，不整表下发。
 * 地址 / 收货人 / 电话 / 客户名都能搜；已归档的默认不回。
 */
export async function searchSalesLedgers(query: {
  keyword?: string
  customerId?: number
  includeArchived?: boolean
  /** 不列系统内置的「散客」地址（出库单的地址下拉另有散客入口） */
  excludeWalkIn?: boolean
  limit?: number
}): Promise<SalesLedgerOption[]> {
  try {
    return await apiGet<SalesLedgerOption[]>(`/api/sales-orders/ledgers${toQueryString({
      keyword: query.keyword?.trim(),
      customerId: query.customerId,
      includeArchived: query.includeArchived ? 1 : undefined,
      excludeWalkIn: query.excludeWalkIn ? 1 : undefined,
      limit: query.limit,
    })}`)
  } catch { return [] }
}

/** 按 id 取一个地址（不受归档过滤影响），回显草稿已经挂着的地址、或 ?ledgerId= 预填 */
export async function getSalesLedger(ledgerId: number): Promise<SalesLedgerOption | null> {
  try {
    const rows = await apiGet<SalesLedgerOption[]>(`/api/sales-orders/ledgers${toQueryString({ ledgerId })}`)
    return rows[0] ?? null
  } catch { return null }
}

/** 系统内置的「散客」地址账本（首次调用时后端建档）。不兜底：取不到要让用户看到原因，而不是悄悄没有散客入口 */
export async function getWalkInLedger(): Promise<SalesLedgerOption> {
  return apiGet<SalesLedgerOption>('/api/sales-orders/walk-in')
}

export async function createSalesOrder(data: SalesOrderDto): Promise<SalesOrder> {
  return apiPost<SalesOrder>('/api/sales-orders', data)
}

export async function updateSalesOrder(id: number, data: SalesOrderDto): Promise<SalesOrder> {
  return apiPut<SalesOrder>(`/api/sales-orders/${id}`, data)
}

/** 只改「更多信息」（业务员、送货）：草稿、已过账的单都能改，作废的不能。没传的字段不改 */
export async function updateSalesOrderMoreInfo(id: number, data: Partial<SalesMoreInfoDto>): Promise<SalesOrder> {
  return apiPut<SalesOrder>(`/api/sales-orders/${id}/more-info`, data)
}

export async function deleteSalesOrder(id: number): Promise<void> {
  return apiDelete<void>(`/api/sales-orders/${id}`)
}

/** 过账出库。需要 stock.outbound.create 权限，无权限后端返 403 */
export async function postSalesOrder(id: number): Promise<SalesPostResult> {
  return apiPost<SalesPostResult>(`/api/sales-orders/${id}/post`)
}

/** 已过账的未付款单补登「已付款（已退款）」：只改收款登记，不动库存、不写欠款流水 */
export async function markSalesOrderPaid(
  id: number,
  payload: SalesCashierValue & { paidDate?: string },
): Promise<SalesOrder> {
  return apiPost<SalesOrder>(`/api/sales-orders/${id}/payment`, payload)
}

export async function voidSalesOrder(id: number): Promise<SalesOrder> {
  return apiPost<SalesOrder>(`/api/sales-orders/${id}/void`)
}

/* ── 退货与红冲 ─────────────────────────────────────────────── */

/**
 * 取一个地址的可退清单：这个地址卖出过、还能退的「编号 × 色号」，附来源原单。
 * **不兜底**——拿不到可退量就不该让人在一张空单上填退货量，填出来的数没有任何校验依据。
 */
/** code：只列编号含这段文字的（散客地址上的出库记录量大，按编号查，不整表载入） */
export async function prepareLedgerReturn(ledgerId: number, code?: string, warehouseId?: number): Promise<LedgerReturnable> {
  return apiGet<LedgerReturnable>(`/api/sales-returns/returnable${toQueryString({ ledgerId, code: code?.trim() || undefined, warehouseId })}`)
}

/** 建退货草稿。需要 stock.outbound.create（和开出库单同一个权限） */
export async function createSalesReturn(data: SalesReturnDto): Promise<SalesOrder> {
  return apiPost<SalesOrder>('/api/sales-returns', data)
}

/** 改退货草稿（数量、单价、日期、原因、备注）。地址不能改。权限同建单 */
export async function updateSalesReturn(id: number, data: Omit<SalesReturnDto, 'ledgerId'>): Promise<SalesOrder> {
  return apiPut<SalesOrder>(`/api/sales-returns/${id}`, data)
}

/** 红冲预检，列出库存变动及将撤销的账本和资金流水。 */
export async function previewSalesReversal(id: number): Promise<SalesReversalPreview> {
  return apiGet<SalesReversalPreview>(`/api/sales-orders/${id}/reversal-preview`)
}

/** 整单红冲。需要 stock.reverse 权限，无权限后端返 403 */
export async function reverseSalesOrder(
  id: number,
  data: ReversalDto,
): Promise<{ reversal: SalesOrder; original: SalesOrder; paymentDates: string[]; deletedDebtCount: number }> {
  // paymentDates：红冲时删掉的收款流水所在日期（没生成过收款流水为空）
  return apiPost<{ reversal: SalesOrder; original: SalesOrder; paymentDates: string[]; deletedDebtCount: number }>(`/api/sales-orders/${id}/reverse`, data)
}
