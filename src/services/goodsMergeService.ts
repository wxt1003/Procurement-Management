/** 编号合并（库存台账「编号合并工具」，只有管理员）。后端见 backend/db/goodsMerge.ts */
import { apiGet, apiPost, toQueryString } from './api'
import type { GoodsMergeCandidate, GoodsMergeHistoryRow, GoodsMergeInput, GoodsMergePreview, GoodsMergeResult, PagedResult } from '../types'

/** 第 1 步的候选：没输入时列有结存的编号，输入了在全部商品档案里找 */
export function getGoodsMergeCandidates(search = ''): Promise<GoodsMergeCandidate[]> {
  return apiGet<GoodsMergeCandidate[]>(`/api/goods-merge/candidates${toQueryString({ search: search || undefined })}`)
}

/** 选中编号的批次明细、未完成单据、已发出的报价单 */
export function previewGoodsMerge(goodsIds: number[]): Promise<GoodsMergePreview> {
  return apiGet<GoodsMergePreview>(`/api/goods-merge/preview${toQueryString({ ids: goodsIds.join(',') })}`)
}

export function mergeGoods(input: GoodsMergeInput): Promise<GoodsMergeResult> {
  return apiPost<GoodsMergeResult>('/api/goods-merge', input)
}

/** 合并记录（库存管理「合并记录」页签），最新的在前；搜编号 / 被合并编号 / 供货商 / 操作人 */
export function getGoodsMergeHistory(params: { search?: string; page: number; pageSize: number }): Promise<PagedResult<GoodsMergeHistoryRow>> {
  return apiGet<PagedResult<GoodsMergeHistoryRow>>(`/api/goods-merge/history${toQueryString({ search: params.search || undefined, page: params.page, pageSize: params.pageSize })}`)
}
