/**
 * 出库单草稿明细：界面里用元，提交前换成整数分——整张单只在 toItemDto 一处换算，
 * 避免多点换算各自舍入。
 */
import type { PriceSource, SalesOrderItem, SalesOrderItemDto } from '../../types'

export interface SalesDraftItem {
  goodsId: number
  code: string
  spec: string
  colorCode: string
  unit: string
  qty: number
  /** 元 */
  price: number
  priceSource: PriceSource
  priceSourceNote: string
  remark: string
  /** 可用库存（草稿现取），只用于超量提示，不提交 */
  availableQty: number
  /** 批次当前库位，只展示，不提交——过账时后端自己快照 */
  location: string
}

export function draftFromItem(item: SalesOrderItem): SalesDraftItem {
  return {
    goodsId: item.goodsId,
    code: item.code,
    spec: item.spec,
    colorCode: item.colorCode,
    unit: item.unit,
    qty: item.qty,
    price: item.priceCents / 100,
    priceSource: item.priceSource,
    priceSourceNote: item.priceSourceNote,
    remark: item.remark,
    // 后端只给草稿带可用量；拿不到就用开单量兜住，免得整列标红
    availableQty: item.availableQty ?? item.qty,
    location: item.location,
  }
}

export function toItemDto(item: SalesDraftItem): SalesOrderItemDto {
  return {
    goodsId: item.goodsId,
    code: item.code,
    spec: item.spec,
    colorCode: item.colorCode,
    unit: item.unit,
    qty: Number(item.qty),
    priceCents: Math.round(Number(item.price) * 100),
    priceSource: item.priceSource,
    priceSourceNote: item.priceSourceNote,
    remark: item.remark.trim(),
  }
}

/** 行金额（分） */
export function lineCents(item: Pick<SalesDraftItem, 'qty' | 'price'>) {
  return Math.round((Number(item.qty) || 0) * (Number(item.price) || 0) * 100)
}
