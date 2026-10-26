/**
 * 出库单草稿明细：界面里用元，提交前换成整数分——整张单只在 toItemDto 一处换算，
 * 避免多点换算各自舍入。
 */
import { moneyToCents, tryMoneyToCents } from '../../utils/money'
import type { PriceSource, SalesOrderFee, SalesOrderItem, SalesOrderItemDto } from '../../types'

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
  /** 可用库存（草稿现取）：选了库位是那一处的数量，没选是整批结存。只用于提示，不提交 */
  availableQty: number
  /** 整批结存（不分库位，草稿现取）。超量拦截按它，不提交 */
  batchQty: number
  /** 开单时选的库位（同一批货分放几处时按处选），提交；过账先从这一处扣。空串 = 不指定，按先进先出 */
  location: string
  /** 没选库位的老草稿：这批货现在分在哪，只展示，不提交 */
  locationSummary: string
  /** 商品绑定的规格 id（0 = 跟随尺寸默认），只用于显示折合，不提交 */
  specId: number
  /** 商品档案上的规格（不含品牌），折合按它匹配尺寸；spec 是「规格 + 品牌」。只展示，不提交 */
  goodsSpec: string
}

/** 折合换算要用的那几个字段：按档案规格匹配尺寸（老数据没带就退回 spec） */
export function conversionRowOf(item: { goodsSpec?: string; spec: string; unit: string; qty: unknown; specId?: number }) {
  return { spec: item.goodsSpec || item.spec, unit: item.unit, qty: item.qty, specId: item.specId ?? 0 }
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
    batchQty: item.batchQty ?? item.availableQty ?? item.qty,
    location: item.location,
    locationSummary: item.locationSummary ?? '',
    specId: item.specId ?? 0,
    goodsSpec: item.goodsSpec ?? '',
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
    priceCents: tryMoneyToCents(item.price) ?? 0,
    priceSource: item.priceSource,
    priceSourceNote: item.priceSourceNote,
    remark: item.remark.trim(),
    location: item.location,
  }
}

/** 一个「编号 × 色号」开单量超过了整批结存 */
export interface SalesBatchShortage {
  goodsId: number
  code: string
  colorCode: string
  unit: string
  /** 同一「编号 × 色号」各行（各库位）合计 */
  qty: number
  batchQty: number
}

/**
 * 超出结存的批次：同一「编号 × 色号」按库位分了几行时，几行合计和整批结存比——
 * 选的那一处不够，过账会先进先出从别处补，只有整批都不够才是真的缺货（拦不拦由负库存策略定）
 */
export function batchShortages(items: SalesDraftItem[]): SalesBatchShortage[] {
  const groups = new Map<string, SalesBatchShortage>()
  for (const item of items) {
    const key = `${item.goodsId}|${item.colorCode}`
    const group = groups.get(key)
    if (group) group.qty = roundQty(group.qty + Number(item.qty || 0))
    else groups.set(key, {
      goodsId: item.goodsId, code: item.code, colorCode: item.colorCode, unit: item.unit,
      qty: roundQty(Number(item.qty || 0)), batchQty: item.batchQty,
    })
  }
  return [...groups.values()].filter(group => group.qty > group.batchQty)
}

/**
 * 选了库位、但那一处不够的：只提醒，不拦——过账时不足的部分先进先出从别处补。
 * 同一商品可以开几行（2026-10-25），同色号同库位的几行合计了再比，每处一条，qty 是合计。
 * 整批都不够的不算在这里（batchShortages 已经报了）
 */
export function locationShortLines(items: SalesDraftItem[]): SalesDraftItem[] {
  const short = new Set(batchShortages(items).map(group => `${group.goodsId}|${group.colorCode}`))
  const groups = new Map<string, SalesDraftItem>()
  for (const item of items) {
    if (!item.location || short.has(`${item.goodsId}|${item.colorCode}`)) continue
    const key = `${item.goodsId}|${item.colorCode}|${item.location}`
    const group = groups.get(key)
    if (group) group.qty = roundQty(group.qty + Number(item.qty || 0))
    else groups.set(key, { ...item, qty: roundQty(Number(item.qty || 0)) })
  }
  return [...groups.values()].filter(group => group.qty > group.availableQty)
}

/**
 * 退货单各行里「无出货记录」的数量（老系统时期卖的货、超出可退量的部分，2026-10-24）。
 * 同一「编号 × 色号」按库位分了几行时，可退量按行的先后分，分不到的就是无出货记录——
 * 口径同后端 salesReturn.ts resolveReturnLines。这个地址没卖过的行 returnableQty 传 0。
 */
export function untrackedReturnQty(
  lines: Array<{ key: string; colorKey: string; qty: number; returnableQty: number }>,
): Map<string, number> {
  const used = new Map<string, number>()
  const result = new Map<string, number>()
  for (const line of lines) {
    const qty = Math.max(0, Number(line.qty) || 0)
    const before = used.get(line.colorKey) ?? 0
    const tracked = Math.max(0, Math.min(qty, Math.max(0, line.returnableQty) - before))
    used.set(line.colorKey, roundQty(before + tracked))
    result.set(line.key, roundQty(qty - tracked))
  }
  return result
}

function roundQty(value: number) {
  return Math.round(value * 10000) / 10000
}

/**
 * 行金额（分）。口径和后端 replaceItems 完全一致：先把单价换成整数分，再乘数量取整。
 * 以前是 round(数量 × 单价 × 100)：数量 3、单价 1.115 时预览 335 分，后端存 336 分
 */
export function lineCents(item: Pick<SalesDraftItem, 'qty' | 'price'>) {
  return Math.round((tryMoneyToCents(item.price) ?? 0) * (Number(item.qty) || 0))
}

/** 明细行色号下拉（SalesColorSelect）的一项 */
export interface SalesColorChoice<V> {
  colorCode: string
  /** 右侧说明：库位、可用量、可退量等 */
  side: string
  /** 右侧说明标红（可用量为 0 之类） */
  warn?: boolean
  /** 不能选（比如已退完） */
  disabled?: boolean
  /** 同一色号分放几处时每处一项，用它区分；不传按色号 */
  key?: string
  /** 是不是这一行现在的那一项；不传按色号相同判断 */
  current?: boolean
  value: V
}

/* ── 单据费用 ── */

/** 费用行草稿。金额原样保存输入（元），这样才能先敲一个负号；提交前换成整数分 */
export interface SalesFeeDraft {
  name: string
  amount: string
  /** 定金抵扣行：抵扣哪笔定金。金额跟着定金走、不能手改 */
  depositId?: number | null
  /** 定金抵扣行：定金的订单号，标在名称后面 */
  depositOrderNo?: string
  /** 定金抵扣行：定金登记的地址，跟订单号一起标在名称后面 */
  depositAddress?: string
}

/** 内置的费用名，和后端 db/salesDeposit.ts 的 SALES_DEPOSIT_FEE_NAME 一致；不在「单据费用名称」字典里 */
export const SALES_DEPOSIT_FEE_NAME = '定金抵扣'

export function feeDraftFrom(fee: SalesOrderFee): SalesFeeDraft {
  const draft: SalesFeeDraft = { name: fee.name, amount: (fee.amountCents / 100).toFixed(2) }
  if (fee.depositId) {
    draft.depositId = fee.depositId
    draft.depositOrderNo = fee.depositOrderNo ?? ''
    draft.depositAddress = fee.depositAddress ?? ''
  }
  return draft
}

/** 金额（分）。空、格式不对、为 0 都返回 NaN——都不能提交 */
export function feeCentsOf(fee: SalesFeeDraft): number {
  try {
    const cents = moneyToCents(fee.amount)
    return cents === 0 ? Number.NaN : cents
  } catch {
    return Number.NaN
  }
}

/** 可以计入合计的费用（分）。有问题的行不算，另由 feeErrors 报出来 */
export function feeTotalCents(fees: SalesFeeDraft[]) {
  return fees.reduce((sum, fee) => {
    const cents = feeCentsOf(fee)
    return Number.isFinite(cents) ? sum + cents : sum
  }, 0)
}

export function feeErrors(fees: SalesFeeDraft[]): string[] {
  const list: string[] = []
  fees.forEach((fee, index) => {
    const label = fee.name || `第 ${index + 1} 行费用`
    if (!fee.name) list.push(`第 ${index + 1} 行费用没有选名称`)
    // depositId === null：选了「定金抵扣」还没挑定金（采购单的字典里碰巧有同名费用时 depositId 是 undefined，不算）
    if (fee.depositId === null) list.push(`第 ${index + 1} 行定金抵扣还没有选定金`)
    else if (!Number.isFinite(feeCentsOf(fee))) list.push(`「${label}」的金额要填一个不为 0 的数`)
  })
  return list
}

export function toFeeDtos(fees: SalesFeeDraft[]): SalesOrderFee[] {
  return fees.map(fee => (fee.depositId
    ? { name: fee.name, amountCents: feeCentsOf(fee), depositId: fee.depositId }
    : { name: fee.name, amountCents: feeCentsOf(fee) }))
}
