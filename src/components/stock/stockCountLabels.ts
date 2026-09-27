import type { StockCountStatus, StockCountType } from '../../types'

/** 盘点单列表与盘点单页面共用的状态 / 类型文案。草稿用中性灰：红色在库存页已经表示盘亏 */
export const STOCK_COUNT_STATUS_LABEL: Record<StockCountStatus, string> = {
  DRAFT: '草稿', POSTED: '已过账', VOID: '已作废',
}

export const STOCK_COUNT_STATUS_TONE: Record<StockCountStatus, string> = {
  DRAFT: 'draft', POSTED: 'done', VOID: 'void',
}

export const STOCK_COUNT_TYPE_LABEL: Record<StockCountType, string> = {
  OPENING: '期初建账', ROUTINE: '日常盘点',
}
