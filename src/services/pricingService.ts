/**
 * 价位字典与商品各档售价。
 *
 * 取价（`resolvePrice`）读接口**不兜底成 0**——取不到价要留空让人手填，
 * 兜成 0 会让一张赠品单和一张「系统没查到价」的单长得一模一样。
 */
import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import type { GoodsPrice, PriceTier, ResolvedPrice } from '../types'

export async function getPriceTiers(includeInactive = false): Promise<PriceTier[]> {
  try { return await apiGet<PriceTier[]>(`/api/price-tiers${toQueryString({ includeInactive })}`) }
  catch { return [] }
}

export async function createPriceTier(data: { code: string; label: string }): Promise<PriceTier> {
  return apiPost<PriceTier>('/api/price-tiers', data)
}

export async function updatePriceTier(
  code: string,
  data: { label?: string; sortOrder?: number; isActive?: boolean },
): Promise<PriceTier> {
  return apiPut<PriceTier>(`/api/price-tiers/${encodeURIComponent(code)}`, data)
}

/** 被商品或客户引用时后端拒绝删除，并提示改用停用 */
export async function deletePriceTier(code: string): Promise<void> {
  return apiDelete<void>(`/api/price-tiers/${encodeURIComponent(code)}`)
}

export async function getGoodsPrices(goodsId: number): Promise<GoodsPrice[]> {
  try { return await apiGet<GoodsPrice[]>(`/api/goods/${goodsId}/prices`) }
  catch { return [] }
}

/** 整体替换。某档传空串或负数 = 删掉该档的行（回到「未维护」），不是存 0 */
export async function setGoodsPrices(
  goodsId: number,
  prices: Array<{ tier: string; price: number | string }>,
): Promise<GoodsPrice[]> {
  return apiPut<GoodsPrice[]>(`/api/goods/${goodsId}/prices`, { prices })
}

/**
 * 按 (客户, 编号) 取价。色号不参与——色号是批次，不影响定价。
 *
 * 失败时返回「没取到」而不是 0：留空手填是合法结局，静默填 0 不是。
 */
export async function resolvePrice(customerId: number, goodsId: number): Promise<ResolvedPrice> {
  try {
    return await apiGet<ResolvedPrice>(
      `/api/sales-orders/resolve-price${toQueryString({ customerId, goodsId })}`,
    )
  } catch {
    return { priceCents: null, source: 'MANUAL', note: '' }
  }
}
