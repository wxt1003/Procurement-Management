/**
 * 采购单据页（PurchaseOrderDocView）的编辑态数据：明细行、整单费用、合计。
 *
 * 金额口径跟后端一致：应付 = 货款（数量 × 单价）+ 上车费（数量 × 上车费单价）+ 整单费用。
 * 整单费用沿用销售单的 SalesFeeDraft（名称 + 金额文本），和 SalesFeeEditor 共用。
 */
import { feeCentsOf, type SalesFeeDraft } from '../sales/salesDraft'
import type { Goods, PurchaseOrderFee, PurchaseOrderFeeDraft, PurchaseOrderItem, PurchaseOrderItemDraft } from '../../types'

export interface PurchaseDraftItem {
  /** 前端行号，v-for 用；草稿行和新加的行没有 id */
  key: number
  /** purchase_records.id；草稿明细和新加的行是 undefined */
  id?: number
  goodsId: number
  code: string
  spec: string
  specUnit: string
  /** 商品绑定的规格，换算 / 重量用 */
  specId: number
  colorCode: string
  unit: string
  qty: number | null
  price: number | null
  feeRate: number | null
  remark: string
  /** 已开单的行才有：已提、已入库 */
  pickedQty: number
  receivedQty: number
}

let keySeed = 0
export const nextRowKey = () => ++keySeed

export function draftFromItem(item: PurchaseOrderItem): PurchaseDraftItem {
  return {
    key: nextRowKey(),
    id: item.id > 0 ? item.id : undefined,
    goodsId: item.goodsId,
    code: item.code,
    spec: item.spec,
    specUnit: item.specUnit ?? '',
    specId: item.goodsSpecId ?? 0,
    colorCode: item.colorCode ?? '',
    unit: item.unit,
    // 草稿里还没填的数量、单价是 0，编辑时显示成空，省得用户先删一个 0
    qty: item.qty || null,
    price: item.price || null,
    feeRate: item.feeRate || null,
    remark: item.remark ?? '',
    pickedQty: item.pickedQty ?? 0,
    receivedQty: item.receivedQty ?? 0,
  }
}

export function draftFromGoods(goods: Goods, feeRate: number | null): PurchaseDraftItem {
  return {
    key: nextRowKey(),
    goodsId: goods.id,
    code: goods.code,
    spec: goods.spec,
    specUnit: goods.specUnit ?? '',
    specId: goods.specId ?? 0,
    colorCode: '',
    unit: goods.unit,
    qty: null,
    price: goods.price || null,
    feeRate,
    remark: '',
    pickedQty: 0,
    receivedQty: 0,
  }
}

export const num = (value: unknown) => Number(value) || 0
export const round2 = (value: number) => Math.round(value * 100) / 100
export const lineGoods = (item: PurchaseDraftItem) => round2(num(item.qty) * num(item.price))
export const lineFee = (item: PurchaseDraftItem) => round2(num(item.qty) * num(item.feeRate))

export function toItemDraft(item: PurchaseDraftItem): PurchaseOrderItemDraft {
  return {
    id: item.id,
    goodsId: item.goodsId || undefined,
    code: item.code,
    spec: item.spec,
    specUnit: item.specUnit,
    colorCode: item.colorCode.trim(),
    unit: item.unit,
    qty: num(item.qty),
    price: num(item.price),
    feeRate: num(item.feeRate),
    remark: item.remark.trim(),
  }
}

/**
 * 保存前合并：同编号 + 同色号 + 同单价 + 同上车费 → 一行（弹窗时代的规则）。
 * 色号不同是不同批次（有色差），不合并。已开单的行（有 id）优先留下，新加的行并进去。
 */
export function mergeDuplicateRows(items: PurchaseDraftItem[]): PurchaseDraftItem[] {
  const result: PurchaseDraftItem[] = []
  const keyOf = (item: PurchaseDraftItem) =>
    [item.goodsId || item.code.toLowerCase(), item.colorCode.trim(), num(item.price), num(item.feeRate)].join('|')
  const indexByKey = new Map<string, number>()
  for (const item of items) {
    const key = keyOf(item)
    const at = indexByKey.get(key)
    const kept = at === undefined ? undefined : result[at]
    // 两行都已经在库里不能合并：会删掉其中一行和它的提货流水
    if (at === undefined || !kept || (item.id && kept.id)) {
      if (at === undefined) indexByKey.set(key, result.length)
      result.push({ ...item })
      continue
    }
    const base = kept.id ? kept : item.id ? item : kept
    result[at] = { ...base, qty: round2(num(kept.qty) + num(item.qty)), remark: kept.remark || item.remark }
  }
  return result
}

/* ── 整单费用：沿用销售单的 SalesFeeDraft，金额落库按元 ── */

export function feeDraftFromPurchase(fee: PurchaseOrderFee): SalesFeeDraft {
  return { name: fee.name, amount: fee.amount.toFixed(2) }
}

export function toPurchaseFeeDrafts(fees: SalesFeeDraft[]): PurchaseOrderFeeDraft[] {
  return fees.map(fee => ({ name: fee.name, amount: feeCentsOf(fee) / 100, remark: '' }))
}

/** 编辑态合计；有问题的费用行不计入，另由 feeErrors 报出来 */
export function draftTotals(items: PurchaseDraftItem[], fees: SalesFeeDraft[]) {
  const goods = round2(items.reduce((sum, item) => sum + lineGoods(item), 0))
  const itemFee = round2(items.reduce((sum, item) => sum + lineFee(item), 0))
  const orderFee = round2(fees.reduce((sum, fee) => {
    const cents = feeCentsOf(fee)
    return Number.isFinite(cents) ? sum + cents / 100 : sum
  }, 0))
  const qty = Math.round(items.reduce((sum, item) => sum + num(item.qty), 0) * 10000) / 10000
  const picked = Math.round(items.reduce((sum, item) => sum + num(item.pickedQty), 0) * 10000) / 10000
  return { goods, itemFee, orderFee, payable: round2(goods + itemFee + orderFee), qty, picked }
}

/** 确认开单 / 保存已开单前的校验，口径同后端 normalizePurchaseOrderItem；草稿只校验负数 */
export function itemErrors(items: PurchaseDraftItem[], strict: boolean): string[] {
  const list: string[] = []
  if (strict && !items.length) list.push('至少录入一个编号')
  for (const item of items) {
    if (num(item.qty) < 0 || num(item.price) < 0) list.push(`编号 ${item.code} 的数量、单价不能为负数`)
    if (num(item.feeRate) < 0) list.push(`编号 ${item.code} 的上车费不能为负数`)
    if (!strict) continue
    if (!(num(item.qty) > 0)) list.push(`编号 ${item.code} 的开单数量必须大于 0`)
    if (!(num(item.price) > 0)) list.push(`编号 ${item.code} 的单价必须大于 0`)
    if (num(item.qty) < item.pickedQty) list.push(`编号 ${item.code} 已提货 ${item.pickedQty}，开单量不能小于已提量`)
  }
  return list
}
