/**
 * 老系统（lk361）单据查询，全部只读。类型与 backend/db/lk361History.ts 对应；金额是元（老系统原样），不是分。
 * 浮窗的打开 / 推送条件见 legacyWindow.ts。
 */
import { apiGet, toQueryString } from './api'
import type {
  LegacyBillDetail,
  LegacyBillPage,
  LegacyGoodsOption,
  LegacyGoodsPrices,
  LegacyMatch,
  LegacyStatus,
} from '../../backend/db/lk361History'

export type {
  LegacyBillDetail,
  LegacyBillLine,
  LegacyBillPage,
  LegacyBillRow,
  LegacyGoodsOption,
  LegacyGoodsPrices,
  LegacyMatch,
  LegacyMatchHit,
  LegacyPriceRow,
  LegacySegment,
  LegacyStatus,
} from '../../backend/db/lk361History'

export interface LegacyBillFilters extends LegacyMatch {
  segment?: string
  from?: string
  to?: string
  showRed?: boolean
  search?: string
  page?: number
  pageSize?: number
}

let statusPromise: Promise<LegacyStatus> | null = null

/** 本门店有没有老系统数据：一次会话只问一次（换门店会整页刷新） */
export function getLegacyStatus(force = false): Promise<LegacyStatus> {
  if (!statusPromise || force) {
    statusPromise = apiGet<LegacyStatus>('/api/legacy/status').catch((error) => {
      statusPromise = null
      throw error
    })
  }
  return statusPromise
}

export function listLegacyBills(filters: LegacyBillFilters) {
  return apiGet<LegacyBillPage>(`/api/legacy/bills${toQueryString({ ...filters, showRed: filters.showRed ? 1 : undefined })}`)
}

export function getLegacyBill(id: number) {
  return apiGet<LegacyBillDetail>(`/api/legacy/bills/${id}`)
}

/** 开单页按钮上的张数；门店没有老系统数据时为 null */
export async function countLegacyMatches(match: LegacyMatch) {
  return (await apiGet<{ count: number | null }>(`/api/legacy/match-count${toQueryString(match)}`)).count
}

export function searchLegacyGoods(search: string) {
  return apiGet<LegacyGoodsOption[]>(`/api/legacy/goods${toQueryString({ search })}`)
}

/** 新系统商品对应的老商品（一个新编号可能由几个老商品合并而来） */
export function legacyGoodsForNew(goodsIds: number[]) {
  if (!goodsIds.length) return Promise.resolve([] as LegacyGoodsOption[])
  return apiGet<LegacyGoodsOption[]>(`/api/legacy/goods${toQueryString({ goodsIds: goodsIds.join(',') })}`)
}

export function getLegacyGoodsPrices(gid: number, match: LegacyMatch) {
  return apiGet<LegacyGoodsPrices>(`/api/legacy/goods/${gid}/prices${toQueryString(match)}`)
}
