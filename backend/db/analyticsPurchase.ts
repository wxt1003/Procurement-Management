/**
 * 数据分析 › 采购分析（db/analyticsPurchase.ts）。
 *
 * 将进货管理页的两套并行口径统一汇总，并把已生效的入库运费分摊计入采购总成本：
 * · 调货记录（purchase_records.order_id IS NULL）：qty > 0 为调货进货，qty < 0 为调货退货；
 * · 备货型采购单（purchase_orders.status = 'OPEN'）：草稿和作废不计；应付 = 货款 + 行级费用 + 整单费用；
 * · 入库后采购退货（stock_inbound_orders.doc_type = 'RETURN' 且 source_order_id > 0）：排除由调货退货生成的入库退货单（source_order_id = 0），避免与调货退货重复扣减；
 * · 运费分摊（freight_allocation_lines 关联已过账且未红冲的入库单 stock_inbound_orders）：只算已关联生效的分摊行，重复试算未挂单的历史分摊不重复计入，日期按入库单日期归集。
 *
 * 严格区分两类数字：
 * · 区间统计（current / previous / daily / supplierTypes / topSuppliers / specs / priceAlerts）：随所选时间段变化；
 * · 实时存量（snapshot / payables / pendingPickups）：截至今天的应付账款、未提货压货、退货待退款、待审核积压，不受时间筛选截断。
 */
import { type AppDatabase } from './core'
import { type DateRange } from './analytics'
import { SUBMIT_STATUS } from './inboundStatus'
import {
  PURCHASE_ORDER_FEE_ROLLUP_SQL,
  PURCHASE_ORDER_ITEM_ROLLUP_SQL,
  PURCHASE_ORDER_JOIN_SQL,
} from './purchaseOrder'
import { getSpecProfiles } from './specProfile'
import { daysBetween, shiftIsoDate, todayLocal } from './stock'
import { profileHandlesUnit } from '../../src/domain/specProfile'
import type { SpecProfile } from '../../src/types'

/* ── 类型 ─────────────────────────────────────────────────── */

export interface PurchasePeriodSummary {
  directInCents: number
  directInCount: number
  directReturnCents: number
  directReturnCount: number
  /** 入库后退货中归属调货原单的部分 */
  inboundDirectReturnCents: number
  /** 入库后退货中归属备货采购单原单的部分 */
  inboundOrderReturnCents: number
  inboundReturnCents: number
  inboundReturnCount: number
  /** 总退货额 = 调货退货 + 入库后采购退货 */
  returnCents: number
  returnCount: number
  orderGoodsCents: number
  orderFeeCents: number
  /** 已开单采购单应付总额 = 货款 + 行级费用 + 整单费用 */
  orderTotalCents: number
  orderCount: number
  /** 已入库且未红冲的运费分摊成本 */
  freightCents: number
  freightDirectCents: number
  freightOrderCents: number
  freightCount: number
  /** 进货毛额（调货进货 + 采购单应付），作退货率分母 */
  grossGoodsCents: number
  /** 净采购总成本 = 调货进货 + 采购单应付 + 运费分摊 − 总退货 */
  netCostCents: number
  returnRate: number
}

export interface PurchaseSnapshot {
  unpaidDirectCents: number
  unpaidDirectCount: number
  unpaidOrderCents: number
  unpaidOrderCount: number
  unpaidTotalCents: number
  unpaidSupplierCount: number
  unpaidOver30Cents: number
  unpaidOver30Count: number
  unrefundedCents: number
  unrefundedCount: number
  /** 全部未提完采购单的剩余货值 */
  pendingPickupAmountCents: number
  /** 其中已付全款（pay_status = 1）但尚未提完的货值（资金风险重点） */
  pendingPickupPaidAmountCents: number
  pendingPickupOrderCount: number
  pendingPickupPaidOrderCount: number
  pendingPickupSupplierCount: number
  /** 调货待入库审核积压 */
  pendingInboundCount: number
  pendingInboundCents: number
  /** 采购单草稿数（弱提示，不计入任何金额） */
  draftOrderCount: number
}

export interface PurchaseDailyPoint {
  date: string
  /** 调货净额（进货 − 退货） */
  directNetCents: number
  /** 采购单应付（货款 + 费用 − 入库后退货） */
  orderNetCents: number
  /** 已入库运费分摊 */
  freightCents: number
  /** 当天总退货（正数表示退货额） */
  returnCents: number
}

export interface PurchaseSupplierTypeRow {
  type: string
  directCents: number
  orderCents: number
  freightCents: number
  totalCents: number
  supplierCount: number
}

export interface PurchasePayableRow {
  supplierId: number
  supplierName: string
  supplierType: string
  directUnpaidCents: number
  directUnpaidCount: number
  orderUnpaidCents: number
  orderUnpaidCount: number
  totalUnpaidCents: number
  /** 同供货商的退货待退款，结款时可抵扣 */
  unrefundedCents: number
  oldestUnpaidDate: string
  maxAgingDays: number
}

export interface PurchasePendingPickupRow {
  orderId: number
  orderNo: string
  date: string
  ageDays: number
  supplierName: string
  supplierType: string
  totalQty: number
  pickedQty: number
  remainingQty: number
  pickRate: number
  pendingAmountCents: number
  payableCents: number
  paidCents: number
  payStatus: number
}

export interface PurchaseTopSupplierRow {
  supplierId: number
  supplierName: string
  supplierType: string
  directCents: number
  orderCents: number
  freightCents: number
  totalCents: number
  returnCents: number
  returnRate: number
  unpaidCents: number
}

export interface PurchaseSpecRow {
  spec: string
  goodsCents: number
  freightCents: number
  totalCents: number
  recordCount: number
}

export interface PurchasePriceAlertRow {
  goodsId: number
  code: string
  spec: string
  /** 参与对比的统一单位（同单位比较时等于两次原单位；经规格换算时为子单位） */
  unit: string
  prevUnit: string
  latestUnit: string
  supplierName: string
  /** 上次进货原价（按 prevUnit 计） */
  prevPriceCents: number
  /** 换算到 unit 后的上次单价（未换算时等于 prevPriceCents） */
  prevNormPriceCents: number
  prevDate: string
  /** 最新进货原价（按 latestUnit 计） */
  latestPriceCents: number
  /** 换算到 unit 后的最新单价（未换算时等于 latestPriceCents） */
  latestNormPriceCents: number
  latestDate: string
  /** 两次单位不同且经明确规格换算后参与比较 */
  converted: boolean
  /** (latestNorm - prevNorm) / prevNorm，正为涨价、负为降价 */
  changeRate: number
  latestRecordId: number
  latestOrderId: number | null
  rangeCount: number
}

export interface AnalyticsPurchase {
  today: string
  current: PurchasePeriodSummary
  previous: PurchasePeriodSummary
  snapshot: PurchaseSnapshot
  daily: PurchaseDailyPoint[]
  supplierTypes: PurchaseSupplierTypeRow[]
  payables: PurchasePayableRow[]
  pendingPickups: PurchasePendingPickupRow[]
  topSuppliers: PurchaseTopSupplierRow[]
  specs: PurchaseSpecRow[]
  priceAlerts: PurchasePriceAlertRow[]
}

/* ── 工具 ─────────────────────────────────────────────────── */

const roundQty = (value: unknown) => Math.round(Number(value ?? 0) * 10000) / 10000
const toCents = (yuan: unknown) => Math.round(Number(yuan ?? 0) * 100)
const cleanText = (value: unknown, fallback = '') => String(value ?? '').trim() || fallback

function whSql(warehouseId: number | undefined, column: string) {
  return warehouseId ? { sql: ` AND ${column} = ?`, params: [warehouseId] } : { sql: '', params: [] as number[] }
}

function supplierKey(supplierId: number, supplierName: string) {
  return supplierId > 0 ? `id:${supplierId}` : `name:${supplierName}`
}

/* ── 区间汇总（本期 / 上期复用） ───────────────────────────── */

function buildPeriodSummary(db: AppDatabase, range: DateRange, warehouseId: number | undefined): PurchasePeriodSummary {
  const whPr = whSql(warehouseId, 'pr.warehouse_id')
  const direct = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN pr.qty > 0 THEN ROUND(pr.subtotal * 100) ELSE 0 END), 0) AS in_cents,
      COALESCE(SUM(CASE WHEN pr.qty > 0 THEN 1 ELSE 0 END), 0) AS in_count,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN ROUND(ABS(pr.subtotal) * 100) ELSE 0 END), 0) AS ret_cents,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN 1 ELSE 0 END), 0) AS ret_count
    FROM purchase_records pr
    WHERE pr.order_id IS NULL AND pr.date BETWEEN ? AND ?${whPr.sql}
  `).get(range.from, range.to, ...whPr.params) as Record<string, number>

  const whOrder = whSql(warehouseId, 'o.warehouse_id')
  const orders = db.prepare(`
    SELECT
      COUNT(*) AS order_count,
      COALESCE(SUM(ROUND(COALESCE(agg.total_amount, 0) * 100)), 0) AS goods_cents,
      COALESCE(SUM(ROUND((COALESCE(agg.item_fee_amount, 0) + COALESCE(ofee.order_fee_amount, 0)) * 100)), 0) AS fee_cents
    ${PURCHASE_ORDER_JOIN_SQL}
    WHERE o.status = 'OPEN' AND o.date BETWEEN ? AND ?${whOrder.sql}
  `).get(range.from, range.to, ...whOrder.params) as Record<string, number>

  const whIo = whSql(warehouseId, 'io.warehouse_id')
  // 入库后退货单（CGTHD，source_order_id > 0）：排除 source_order_id = 0 的调货退货入库单，避免重复统计；
  // 同时按原进货记录区分归属调货还是采购单，保证与趋势、供货商结构口径完全一致
  const inboundRet = db.prepare(`
    SELECT
      COUNT(DISTINCT io.id) AS ret_count,
      COALESCE(SUM(CASE WHEN COALESCE(NULLIF(i.purchase_order_id, 0), pr.order_id, 0) = 0 THEN ROUND(i.received_qty * i.price * 100) ELSE 0 END), 0) AS direct_ret_cents,
      COALESCE(SUM(CASE WHEN COALESCE(NULLIF(i.purchase_order_id, 0), pr.order_id, 0) > 0 THEN ROUND(i.received_qty * i.price * 100) ELSE 0 END), 0) AS order_ret_cents
    FROM stock_inbound_orders io
    JOIN stock_inbound_items i ON i.order_id = io.id
    LEFT JOIN purchase_records pr ON pr.id = i.record_id
    WHERE io.doc_type = 'RETURN' AND io.source_order_id > 0 AND io.reversed_by_id = 0
      AND io.date BETWEEN ? AND ?${whIo.sql}
  `).get(range.from, range.to, ...whIo.params) as Record<string, number>

  // 有效入库运费分摊：仅计已关联到未红冲入库单的分摊行
  const freight = db.prepare(`
    SELECT
      COUNT(DISTINCT l.allocation_id) AS alloc_count,
      COALESCE(SUM(l.share_cents + l.own_cents), 0) AS total_cents,
      COALESCE(SUM(CASE WHEN pr.order_id IS NULL THEN l.share_cents + l.own_cents ELSE 0 END), 0) AS direct_cents,
      COALESCE(SUM(CASE WHEN pr.order_id IS NOT NULL THEN l.share_cents + l.own_cents ELSE 0 END), 0) AS order_cents
    FROM freight_allocation_lines l
    JOIN stock_inbound_orders io ON io.id = l.inbound_order_id
    LEFT JOIN purchase_records pr ON pr.id = l.record_id
    WHERE l.inbound_order_id > 0 AND io.doc_type = 'IN' AND io.reversed_by_id = 0
      AND io.date BETWEEN ? AND ?${whIo.sql}
  `).get(range.from, range.to, ...whIo.params) as Record<string, number>

  const directInCents = Math.round(Number(direct.in_cents ?? 0))
  const directInCount = Number(direct.in_count ?? 0)
  const directReturnCents = Math.round(Number(direct.ret_cents ?? 0))
  const directReturnCount = Number(direct.ret_count ?? 0)
  const inboundDirectReturnCents = Math.round(Number(inboundRet.direct_ret_cents ?? 0))
  const inboundOrderReturnCents = Math.round(Number(inboundRet.order_ret_cents ?? 0))
  const inboundReturnCents = inboundDirectReturnCents + inboundOrderReturnCents
  const inboundReturnCount = Number(inboundRet.ret_count ?? 0)
  const returnCents = directReturnCents + inboundReturnCents
  const returnCount = directReturnCount + inboundReturnCount
  const orderGoodsCents = Math.round(Number(orders.goods_cents ?? 0))
  const orderFeeCents = Math.round(Number(orders.fee_cents ?? 0))
  const orderTotalCents = orderGoodsCents + orderFeeCents
  const orderCount = Number(orders.order_count ?? 0)
  const freightCents = Math.round(Number(freight.total_cents ?? 0))
  const freightDirectCents = Math.round(Number(freight.direct_cents ?? 0))
  const freightOrderCents = Math.round(Number(freight.order_cents ?? 0))
  const freightCount = Number(freight.alloc_count ?? 0)
  const grossGoodsCents = directInCents + orderTotalCents
  const netCostCents = grossGoodsCents + freightCents - returnCents

  return {
    directInCents,
    directInCount,
    directReturnCents,
    directReturnCount,
    inboundDirectReturnCents,
    inboundOrderReturnCents,
    inboundReturnCents,
    inboundReturnCount,
    returnCents,
    returnCount,
    orderGoodsCents,
    orderFeeCents,
    orderTotalCents,
    orderCount,
    freightCents,
    freightDirectCents,
    freightOrderCents,
    freightCount,
    grossGoodsCents,
    netCostCents,
    returnRate: grossGoodsCents > 0 ? returnCents / grossGoodsCents : 0,
  }
}

/* ── 按天趋势（调货净额 / 采购单净额 / 运费分摊） ──────────── */

function buildDailySeries(db: AppDatabase, range: DateRange, warehouseId: number | undefined): PurchaseDailyPoint[] {
  const byDate = new Map<string, PurchaseDailyPoint>()
  for (let date = range.from; date <= range.to; date = shiftIsoDate(date, 1)) {
    byDate.set(date, { date, directNetCents: 0, orderNetCents: 0, freightCents: 0, returnCents: 0 })
  }

  const whPr = whSql(warehouseId, 'pr.warehouse_id')
  for (const row of db.prepare(`
    SELECT pr.date,
      COALESCE(SUM(CASE WHEN pr.qty > 0 THEN ROUND(pr.subtotal * 100) ELSE 0 END), 0) AS in_cents,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN ROUND(ABS(pr.subtotal) * 100) ELSE 0 END), 0) AS ret_cents
    FROM purchase_records pr
    WHERE pr.order_id IS NULL AND pr.date BETWEEN ? AND ?${whPr.sql}
    GROUP BY pr.date
  `).all(range.from, range.to, ...whPr.params) as Array<{ date: string; in_cents: number; ret_cents: number }>) {
    const point = byDate.get(row.date)
    if (!point) continue
    const inCents = Math.round(Number(row.in_cents ?? 0))
    const retCents = Math.round(Number(row.ret_cents ?? 0))
    point.directNetCents += inCents - retCents
    point.returnCents += retCents
  }

  const whOrder = whSql(warehouseId, 'o.warehouse_id')
  for (const row of db.prepare(`
    SELECT o.date,
      COALESCE(SUM(ROUND((COALESCE(agg.total_amount, 0) + COALESCE(agg.item_fee_amount, 0) + COALESCE(ofee.order_fee_amount, 0)) * 100)), 0) AS order_cents
    ${PURCHASE_ORDER_JOIN_SQL}
    WHERE o.status = 'OPEN' AND o.date BETWEEN ? AND ?${whOrder.sql}
    GROUP BY o.date
  `).all(range.from, range.to, ...whOrder.params) as Array<{ date: string; order_cents: number }>) {
    const point = byDate.get(row.date)
    if (point) point.orderNetCents += Math.round(Number(row.order_cents ?? 0))
  }

  const whIo = whSql(warehouseId, 'io.warehouse_id')
  for (const row of db.prepare(`
    SELECT io.date,
      COALESCE(SUM(CASE WHEN COALESCE(NULLIF(i.purchase_order_id, 0), pr.order_id, 0) = 0 THEN ROUND(i.received_qty * i.price * 100) ELSE 0 END), 0) AS direct_ret,
      COALESCE(SUM(CASE WHEN COALESCE(NULLIF(i.purchase_order_id, 0), pr.order_id, 0) > 0 THEN ROUND(i.received_qty * i.price * 100) ELSE 0 END), 0) AS order_ret
    FROM stock_inbound_orders io
    JOIN stock_inbound_items i ON i.order_id = io.id
    LEFT JOIN purchase_records pr ON pr.id = i.record_id
    WHERE io.doc_type = 'RETURN' AND io.source_order_id > 0 AND io.reversed_by_id = 0
      AND io.date BETWEEN ? AND ?${whIo.sql}
    GROUP BY io.date
  `).all(range.from, range.to, ...whIo.params) as Array<{ date: string; direct_ret: number; order_ret: number }>) {
    const point = byDate.get(row.date)
    if (!point) continue
    const dRet = Math.round(Number(row.direct_ret ?? 0))
    const oRet = Math.round(Number(row.order_ret ?? 0))
    point.directNetCents -= dRet
    point.orderNetCents -= oRet
    point.returnCents += dRet + oRet
  }

  for (const row of db.prepare(`
    SELECT io.date, COALESCE(SUM(l.share_cents + l.own_cents), 0) AS freight_cents
    FROM freight_allocation_lines l
    JOIN stock_inbound_orders io ON io.id = l.inbound_order_id
    WHERE l.inbound_order_id > 0 AND io.doc_type = 'IN' AND io.reversed_by_id = 0
      AND io.date BETWEEN ? AND ?${whIo.sql}
    GROUP BY io.date
  `).all(range.from, range.to, ...whIo.params) as Array<{ date: string; freight_cents: number }>) {
    const point = byDate.get(row.date)
    if (point) point.freightCents += Math.round(Number(row.freight_cents ?? 0))
  }

  return [...byDate.values()]
}

/* ── 实时存量：应付账款、未提货压货、待审核积压 ──────────────── */

function buildSnapshotAndRisks(db: AppDatabase, warehouseId: number | undefined, today: string) {
  const over30Cutoff = shiftIsoDate(today, -30)
  const whPr = whSql(warehouseId, 'pr.warehouse_id')
  const whOrder = whSql(warehouseId, 'o.warehouse_id')

  // 1. 调货未付 + 退货待退款（按供货商聚合 + 总账龄）
  const directUnpaidRows = db.prepare(`
    SELECT
      COALESCE(pr.supplier_id, 0) AS supplier_id,
      COALESCE(NULLIF(TRIM(s.name), ''), NULLIF(TRIM(pr.supplier_name), ''), '未填供货商') AS supplier_name,
      COALESCE(NULLIF(TRIM(s.type), ''), '未分类') AS supplier_type,
      COALESCE(SUM(CASE WHEN pr.qty > 0 THEN ROUND(pr.subtotal * 100) ELSE 0 END), 0) AS unpaid_cents,
      COALESCE(SUM(CASE WHEN pr.qty > 0 THEN 1 ELSE 0 END), 0) AS unpaid_count,
      COALESCE(SUM(CASE WHEN pr.qty > 0 AND pr.date < ? THEN ROUND(pr.subtotal * 100) ELSE 0 END), 0) AS over30_cents,
      COALESCE(SUM(CASE WHEN pr.qty > 0 AND pr.date < ? THEN 1 ELSE 0 END), 0) AS over30_count,
      MIN(CASE WHEN pr.qty > 0 THEN pr.date END) AS oldest_date,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN ROUND(ABS(pr.subtotal) * 100) ELSE 0 END), 0) AS unrefunded_cents,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN 1 ELSE 0 END), 0) AS unrefunded_count
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    WHERE pr.order_id IS NULL AND pr.pay_status = 0 AND pr.qty <> 0${whPr.sql}
    GROUP BY 1, 2, 3
  `).all(over30Cutoff, over30Cutoff, ...whPr.params) as Array<Record<string, unknown>>

  // 2. 采购单未结清（已开单）
  const orderUnpaidRows = db.prepare(`
    SELECT
      COALESCE(o.supplier_id, 0) AS supplier_id,
      COALESCE(NULLIF(TRIM(sup.name), ''), NULLIF(TRIM(o.supplier_name), ''), '未填供货商') AS supplier_name,
      COALESCE(NULLIF(TRIM(sup.type), ''), '未分类') AS supplier_type,
      o.date,
      COALESCE(o.pay_status, 0) AS pay_status,
      ROUND((COALESCE(agg.total_amount, 0) + COALESCE(agg.item_fee_amount, 0) + COALESCE(ofee.order_fee_amount, 0)) * 100) AS payable_cents,
      ROUND(COALESCE(o.pay_amount, 0) * 100) AS paid_cents
    ${PURCHASE_ORDER_JOIN_SQL}
    WHERE o.status = 'OPEN'${whOrder.sql}
  `).all(...whOrder.params) as Array<Record<string, unknown>>

  const payableMap = new Map<string, PurchasePayableRow>()
  let unpaidDirectCents = 0
  let unpaidDirectCount = 0
  let unpaidOrderCents = 0
  let unpaidOrderCount = 0
  let unpaidOver30Cents = 0
  let unpaidOver30Count = 0
  let unrefundedCents = 0
  let unrefundedCount = 0

  const ensurePayable = (supplierId: number, supplierName: string, supplierType: string) => {
    const key = supplierKey(supplierId, supplierName)
    let entry = payableMap.get(key)
    if (!entry) {
      entry = {
        supplierId,
        supplierName,
        supplierType,
        directUnpaidCents: 0,
        directUnpaidCount: 0,
        orderUnpaidCents: 0,
        orderUnpaidCount: 0,
        totalUnpaidCents: 0,
        unrefundedCents: 0,
        oldestUnpaidDate: '',
        maxAgingDays: 0,
      }
      payableMap.set(key, entry)
    }
    return entry
  }

  for (const row of directUnpaidRows) {
    const uCents = Math.round(Number(row.unpaid_cents ?? 0))
    const uCount = Number(row.unpaid_count ?? 0)
    const rCents = Math.round(Number(row.unrefunded_cents ?? 0))
    const rCount = Number(row.unrefunded_count ?? 0)
    unpaidDirectCents += uCents
    unpaidDirectCount += uCount
    unpaidOver30Cents += Math.round(Number(row.over30_cents ?? 0))
    unpaidOver30Count += Number(row.over30_count ?? 0)
    unrefundedCents += rCents
    unrefundedCount += rCount

    const entry = ensurePayable(Number(row.supplier_id ?? 0), String(row.supplier_name), String(row.supplier_type))
    entry.directUnpaidCents += uCents
    entry.directUnpaidCount += uCount
    entry.totalUnpaidCents += uCents
    entry.unrefundedCents += rCents
    const oldest = String(row.oldest_date ?? '')
    if (oldest && (!entry.oldestUnpaidDate || oldest < entry.oldestUnpaidDate)) entry.oldestUnpaidDate = oldest
  }

  for (const row of orderUnpaidRows) {
    if (Number(row.pay_status ?? 0) === 1) continue
    const unpaid = Math.max(0, Math.round(Number(row.payable_cents ?? 0)) - Math.round(Number(row.paid_cents ?? 0)))
    if (unpaid <= 0) continue
    unpaidOrderCents += unpaid
    unpaidOrderCount += 1
    const date = String(row.date ?? '')
    if (date && date < over30Cutoff) {
      unpaidOver30Cents += unpaid
      unpaidOver30Count += 1
    }
    const entry = ensurePayable(Number(row.supplier_id ?? 0), String(row.supplier_name), String(row.supplier_type))
    entry.orderUnpaidCents += unpaid
    entry.orderUnpaidCount += 1
    entry.totalUnpaidCents += unpaid
    if (date && (!entry.oldestUnpaidDate || date < entry.oldestUnpaidDate)) entry.oldestUnpaidDate = date
  }

  const payables = [...payableMap.values()]
    .filter(item => item.totalUnpaidCents > 0 || item.unrefundedCents > 0)
    .map(item => ({
      ...item,
      maxAgingDays: item.oldestUnpaidDate ? Math.max(0, daysBetween(item.oldestUnpaidDate, today)) : 0,
    }))
    .sort((a, b) => b.totalUnpaidCents - a.totalUnpaidCents || b.unrefundedCents - a.unrefundedCents)

  const unpaidSupplierCount = payables.filter(item => item.totalUnpaidCents > 0).length

  // 3. 未提完采购单（压货跟踪）
  const pendingOrderRows = db.prepare(`
    SELECT
      o.id AS order_id,
      o.order_no,
      o.date,
      COALESCE(o.supplier_id, 0) AS supplier_id,
      COALESCE(NULLIF(TRIM(sup.name), ''), NULLIF(TRIM(o.supplier_name), ''), '未填供货商') AS supplier_name,
      COALESCE(NULLIF(TRIM(sup.type), ''), '未分类') AS supplier_type,
      COALESCE(agg.total_qty, 0) AS total_qty,
      COALESCE(agg.picked_qty, 0) AS picked_qty,
      COALESCE(pend.pending_amount, 0) AS pending_amount,
      COALESCE(agg.total_amount, 0) + COALESCE(agg.item_fee_amount, 0) + COALESCE(ofee.order_fee_amount, 0) AS payable_amount,
      COALESCE(o.pay_amount, 0) AS paid_amount,
      COALESCE(o.pay_status, 0) AS pay_status
    FROM purchase_orders o
    LEFT JOIN (${PURCHASE_ORDER_ITEM_ROLLUP_SQL}) agg ON agg.order_id = o.id
    LEFT JOIN (${PURCHASE_ORDER_FEE_ROLLUP_SQL}) ofee ON ofee.order_id = o.id
    LEFT JOIN (
      SELECT order_id, COALESCE(SUM((qty - picked_qty) * price), 0) AS pending_amount
      FROM purchase_records
      WHERE order_id IS NOT NULL AND qty > picked_qty
      GROUP BY order_id
    ) pend ON pend.order_id = o.id
    LEFT JOIN suppliers sup ON sup.id = o.supplier_id
    WHERE o.status = 'OPEN' AND COALESCE(agg.total_qty, 0) - COALESCE(agg.picked_qty, 0) > 0${whOrder.sql}
  `).all(...whOrder.params) as Array<Record<string, unknown>>

  let pendingPickupAmountCents = 0
  let pendingPickupPaidAmountCents = 0
  let pendingPickupPaidOrderCount = 0
  const pendingSupplierKeys = new Set<string>()

  const pendingPickups: PurchasePendingPickupRow[] = pendingOrderRows.map(row => {
    const totalQty = roundQty(row.total_qty)
    const pickedQty = roundQty(row.picked_qty)
    const remainingQty = roundQty(Math.max(0, totalQty - pickedQty))
    const pendingAmountCents = toCents(row.pending_amount)
    const payableCents = toCents(row.payable_amount)
    const paidCents = toCents(row.paid_amount)
    const payStatus = Number(row.pay_status ?? 0)
    const date = String(row.date ?? '')
    const supplierName = String(row.supplier_name)
    pendingPickupAmountCents += pendingAmountCents
    pendingSupplierKeys.add(supplierKey(Number(row.supplier_id ?? 0), supplierName))
    if (payStatus === 1) {
      pendingPickupPaidAmountCents += pendingAmountCents
      pendingPickupPaidOrderCount += 1
    }
    return {
      orderId: Number(row.order_id),
      orderNo: String(row.order_no ?? ''),
      date,
      ageDays: date ? Math.max(0, daysBetween(date, today)) : 0,
      supplierName,
      supplierType: String(row.supplier_type),
      totalQty,
      pickedQty,
      remainingQty,
      pickRate: totalQty > 0 ? Math.min(1, pickedQty / totalQty) : 0,
      pendingAmountCents,
      payableCents,
      paidCents,
      payStatus,
    }
  }).sort((a, b) => (b.payStatus - a.payStatus) || (b.pendingAmountCents - a.pendingAmountCents) || (b.ageDays - a.ageDays))

  // 4. 待入库审核积压（复用采购入库审核队列口径：submit_status = PENDING，含调货 + 已提货的备货采购单明细，
  //    金额按本次可审核量计算）+ 采购单草稿数
  const pendingInbound = db.prepare(`
    SELECT
      COUNT(*) AS cnt,
      COALESCE(SUM(ROUND(
        MAX(0, (CASE WHEN pr.order_id IS NULL THEN ABS(pr.qty) ELSE pr.picked_qty END) - pr.received_qty - pr.short_qty)
        * pr.price * 100
      )), 0) AS cents
    FROM purchase_records pr
    LEFT JOIN purchase_orders o ON o.id = pr.order_id
    WHERE pr.submit_status = ?
      AND (pr.order_id IS NULL OR o.status = 'OPEN')${whPr.sql}
  `).get(SUBMIT_STATUS.PENDING, ...whPr.params) as { cnt: number; cents: number }

  const draftOrders = db.prepare(`
    SELECT COUNT(*) AS cnt FROM purchase_orders o WHERE o.status = 'DRAFT'${whOrder.sql}
  `).get(...whOrder.params) as { cnt: number }

  const snapshot: PurchaseSnapshot = {
    unpaidDirectCents,
    unpaidDirectCount,
    unpaidOrderCents,
    unpaidOrderCount,
    unpaidTotalCents: unpaidDirectCents + unpaidOrderCents,
    unpaidSupplierCount,
    unpaidOver30Cents,
    unpaidOver30Count,
    unrefundedCents,
    unrefundedCount,
    pendingPickupAmountCents,
    pendingPickupPaidAmountCents,
    pendingPickupOrderCount: pendingPickups.length,
    pendingPickupPaidOrderCount,
    pendingPickupSupplierCount: pendingSupplierKeys.size,
    pendingInboundCount: Number(pendingInbound.cnt ?? 0),
    pendingInboundCents: Math.round(Number(pendingInbound.cents ?? 0)),
    draftOrderCount: Number(draftOrders.cnt ?? 0),
  }

  return { snapshot, payables, pendingPickups }
}

/* ── 供货商排行 Top 10 & 供货商类型结构（含运费分摊） ──────── */

function buildSupplierStats(
  db: AppDatabase,
  range: DateRange,
  warehouseId: number | undefined,
  payables: PurchasePayableRow[],
) {
  const whPr = whSql(warehouseId, 'pr.warehouse_id')
  const whOrder = whSql(warehouseId, 'o.warehouse_id')
  const whIo = whSql(warehouseId, 'io.warehouse_id')

  const unpaidByKey = new Map<string, number>()
  for (const row of payables) unpaidByKey.set(supplierKey(row.supplierId, row.supplierName), row.totalUnpaidCents)

  interface SupplierAcc {
    supplierId: number
    supplierName: string
    supplierType: string
    directInCents: number
    directRetCents: number
    orderCents: number
    inboundDirectRetCents: number
    inboundOrderRetCents: number
    freightCents: number
  }
  const map = new Map<string, SupplierAcc>()
  const ensure = (supplierId: number, supplierName: string, supplierType: string) => {
    const key = supplierKey(supplierId, supplierName)
    let acc = map.get(key)
    if (!acc) {
      acc = {
        supplierId,
        supplierName,
        supplierType,
        directInCents: 0,
        directRetCents: 0,
        orderCents: 0,
        inboundDirectRetCents: 0,
        inboundOrderRetCents: 0,
        freightCents: 0,
      }
      map.set(key, acc)
    }
    return acc
  }

  for (const row of db.prepare(`
    SELECT
      COALESCE(pr.supplier_id, 0) AS supplier_id,
      COALESCE(NULLIF(TRIM(s.name), ''), NULLIF(TRIM(pr.supplier_name), ''), '未填供货商') AS supplier_name,
      COALESCE(NULLIF(TRIM(s.type), ''), '未分类') AS supplier_type,
      COALESCE(SUM(CASE WHEN pr.qty > 0 THEN ROUND(pr.subtotal * 100) ELSE 0 END), 0) AS in_cents,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN ROUND(ABS(pr.subtotal) * 100) ELSE 0 END), 0) AS ret_cents
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    WHERE pr.order_id IS NULL AND pr.date BETWEEN ? AND ?${whPr.sql}
    GROUP BY 1, 2, 3
  `).all(range.from, range.to, ...whPr.params) as Array<Record<string, unknown>>) {
    const acc = ensure(Number(row.supplier_id ?? 0), String(row.supplier_name), String(row.supplier_type))
    acc.directInCents += Math.round(Number(row.in_cents ?? 0))
    acc.directRetCents += Math.round(Number(row.ret_cents ?? 0))
  }

  for (const row of db.prepare(`
    SELECT
      COALESCE(o.supplier_id, 0) AS supplier_id,
      COALESCE(NULLIF(TRIM(sup.name), ''), NULLIF(TRIM(o.supplier_name), ''), '未填供货商') AS supplier_name,
      COALESCE(NULLIF(TRIM(sup.type), ''), '未分类') AS supplier_type,
      COALESCE(SUM(ROUND((COALESCE(agg.total_amount, 0) + COALESCE(agg.item_fee_amount, 0) + COALESCE(ofee.order_fee_amount, 0)) * 100)), 0) AS order_cents
    ${PURCHASE_ORDER_JOIN_SQL}
    WHERE o.status = 'OPEN' AND o.date BETWEEN ? AND ?${whOrder.sql}
    GROUP BY 1, 2, 3
  `).all(range.from, range.to, ...whOrder.params) as Array<Record<string, unknown>>) {
    const acc = ensure(Number(row.supplier_id ?? 0), String(row.supplier_name), String(row.supplier_type))
    acc.orderCents += Math.round(Number(row.order_cents ?? 0))
  }

  for (const row of db.prepare(`
    SELECT
      COALESCE(io.supplier_id, pr.supplier_id, 0) AS supplier_id,
      COALESCE(NULLIF(TRIM(s.name), ''), NULLIF(TRIM(io.supplier_name), ''), NULLIF(TRIM(pr.supplier_name), ''), '未填供货商') AS supplier_name,
      COALESCE(NULLIF(TRIM(s.type), ''), '未分类') AS supplier_type,
      COALESCE(SUM(CASE WHEN COALESCE(NULLIF(i.purchase_order_id, 0), pr.order_id, 0) = 0 THEN ROUND(i.received_qty * i.price * 100) ELSE 0 END), 0) AS direct_ret_cents,
      COALESCE(SUM(CASE WHEN COALESCE(NULLIF(i.purchase_order_id, 0), pr.order_id, 0) > 0 THEN ROUND(i.received_qty * i.price * 100) ELSE 0 END), 0) AS order_ret_cents
    FROM stock_inbound_orders io
    JOIN stock_inbound_items i ON i.order_id = io.id
    LEFT JOIN purchase_records pr ON pr.id = i.record_id
    LEFT JOIN suppliers s ON s.id = COALESCE(NULLIF(io.supplier_id, 0), pr.supplier_id)
    WHERE io.doc_type = 'RETURN' AND io.source_order_id > 0 AND io.reversed_by_id = 0
      AND io.date BETWEEN ? AND ?${whIo.sql}
    GROUP BY 1, 2, 3
  `).all(range.from, range.to, ...whIo.params) as Array<Record<string, unknown>>) {
    const acc = ensure(Number(row.supplier_id ?? 0), String(row.supplier_name), String(row.supplier_type))
    acc.inboundDirectRetCents += Math.round(Number(row.direct_ret_cents ?? 0))
    acc.inboundOrderRetCents += Math.round(Number(row.order_ret_cents ?? 0))
  }

  for (const row of db.prepare(`
    SELECT
      COALESCE(pr.supplier_id, 0) AS supplier_id,
      COALESCE(NULLIF(TRIM(s.name), ''), NULLIF(TRIM(pr.supplier_name), ''), NULLIF(TRIM(l.supplier_name), ''), '未填供货商') AS supplier_name,
      COALESCE(NULLIF(TRIM(s.type), ''), '未分类') AS supplier_type,
      COALESCE(SUM(l.share_cents + l.own_cents), 0) AS freight_cents
    FROM freight_allocation_lines l
    JOIN stock_inbound_orders io ON io.id = l.inbound_order_id
    LEFT JOIN purchase_records pr ON pr.id = l.record_id
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    WHERE l.inbound_order_id > 0 AND io.doc_type = 'IN' AND io.reversed_by_id = 0
      AND io.date BETWEEN ? AND ?${whIo.sql}
    GROUP BY 1, 2, 3
  `).all(range.from, range.to, ...whIo.params) as Array<Record<string, unknown>>) {
    const acc = ensure(Number(row.supplier_id ?? 0), String(row.supplier_name), String(row.supplier_type))
    acc.freightCents += Math.round(Number(row.freight_cents ?? 0))
  }

  const allSuppliers: PurchaseTopSupplierRow[] = [...map.values()].map(acc => {
    const directCents = acc.directInCents - acc.directRetCents - acc.inboundDirectRetCents
    const orderCents = acc.orderCents - acc.inboundOrderRetCents
    const returnCents = acc.directRetCents + acc.inboundDirectRetCents + acc.inboundOrderRetCents
    const grossCents = acc.directInCents + acc.orderCents
    const totalCents = directCents + orderCents + acc.freightCents
    return {
      supplierId: acc.supplierId,
      supplierName: acc.supplierName,
      supplierType: acc.supplierType,
      directCents,
      orderCents,
      freightCents: acc.freightCents,
      totalCents,
      returnCents,
      returnRate: grossCents > 0 ? returnCents / grossCents : 0,
      unpaidCents: unpaidByKey.get(supplierKey(acc.supplierId, acc.supplierName)) ?? 0,
    }
  })

  const topSuppliers = [...allSuppliers]
    .filter(item => item.totalCents > 0 || item.returnCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents)
    .slice(0, 10)

  const typeMap = new Map<string, PurchaseSupplierTypeRow>()
  for (const item of allSuppliers) {
    if (item.totalCents === 0 && item.directCents === 0 && item.orderCents === 0 && item.freightCents === 0) continue
    const existing = typeMap.get(item.supplierType) ?? {
      type: item.supplierType,
      directCents: 0,
      orderCents: 0,
      freightCents: 0,
      totalCents: 0,
      supplierCount: 0,
    }
    existing.directCents += item.directCents
    existing.orderCents += item.orderCents
    existing.freightCents += item.freightCents
    existing.totalCents += item.totalCents
    existing.supplierCount += 1
    typeMap.set(item.supplierType, existing)
  }
  const supplierTypes = [...typeMap.values()].sort((a, b) => b.totalCents - a.totalCents)

  return { topSuppliers, supplierTypes }
}

/* ── 主力规格结构（调货 + 采购单明细 + 运费分摊） ──────────── */

function buildSpecStats(db: AppDatabase, range: DateRange, warehouseId: number | undefined): PurchaseSpecRow[] {
  const whPr = whSql(warehouseId, 'pr.warehouse_id')
  const whIo = whSql(warehouseId, 'io.warehouse_id')
  const map = new Map<string, PurchaseSpecRow>()
  const ensure = (rawSpec: unknown) => {
    const spec = cleanText(rawSpec, '未填规格')
    let row = map.get(spec)
    if (!row) {
      row = { spec, goodsCents: 0, freightCents: 0, totalCents: 0, recordCount: 0 }
      map.set(spec, row)
    }
    return row
  }

  // 调货记录（含退货净额）+ 已开单采购单明细（含行级上车费）
  for (const row of db.prepare(`
    SELECT
      COALESCE(NULLIF(TRIM(pr.spec), ''), '未填规格') AS spec,
      COALESCE(SUM(ROUND((pr.subtotal + COALESCE(pr.fee_amount, 0)) * 100)), 0) AS goods_cents,
      COUNT(*) AS cnt
    FROM purchase_records pr
    LEFT JOIN purchase_orders o ON o.id = pr.order_id
    WHERE ((pr.order_id IS NULL AND pr.date BETWEEN ? AND ?)
        OR (pr.order_id IS NOT NULL AND o.status = 'OPEN' AND o.date BETWEEN ? AND ?))${whPr.sql}
    GROUP BY 1
  `).all(range.from, range.to, range.from, range.to, ...whPr.params) as Array<{ spec: string; goods_cents: number; cnt: number }>) {
    const target = ensure(row.spec)
    target.goodsCents += Math.round(Number(row.goods_cents ?? 0))
    target.recordCount += Number(row.cnt ?? 0)
  }

  // 扣除入库后采购退货
  for (const row of db.prepare(`
    SELECT
      COALESCE(NULLIF(TRIM(i.spec), ''), '未填规格') AS spec,
      COALESCE(SUM(ROUND(i.received_qty * i.price * 100)), 0) AS ret_cents
    FROM stock_inbound_orders io
    JOIN stock_inbound_items i ON i.order_id = io.id
    WHERE io.doc_type = 'RETURN' AND io.source_order_id > 0 AND io.reversed_by_id = 0
      AND io.date BETWEEN ? AND ?${whIo.sql}
    GROUP BY 1
  `).all(range.from, range.to, ...whIo.params) as Array<{ spec: string; ret_cents: number }>) {
    const target = ensure(row.spec)
    target.goodsCents -= Math.round(Number(row.ret_cents ?? 0))
  }

  // 加上有效入库运费分摊
  for (const row of db.prepare(`
    SELECT
      COALESCE(NULLIF(TRIM(pr.spec), ''), NULLIF(TRIM(l.spec), ''), '未填规格') AS spec,
      COALESCE(SUM(l.share_cents + l.own_cents), 0) AS freight_cents
    FROM freight_allocation_lines l
    JOIN stock_inbound_orders io ON io.id = l.inbound_order_id
    LEFT JOIN purchase_records pr ON pr.id = l.record_id
    WHERE l.inbound_order_id > 0 AND io.doc_type = 'IN' AND io.reversed_by_id = 0
      AND io.date BETWEEN ? AND ?${whIo.sql}
    GROUP BY 1
  `).all(range.from, range.to, ...whIo.params) as Array<{ spec: string; freight_cents: number }>) {
    const target = ensure(row.spec)
    target.freightCents += Math.round(Number(row.freight_cents ?? 0))
  }

  return [...map.values()]
    .map(row => ({ ...row, totalCents: row.goodsCents + row.freightCents }))
    .filter(row => row.totalCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents)
}

/* ── 进价异动监控：区间内最新进价 vs 紧邻上一次历史进价 ──────── */

/**
 * 解析一条进货记录对应的明确规格换算规则（仅在无歧义时返回，宁可不换算也绝不猜）：
 * · 商品显式绑定 spec_id > 0 且该规格管得着当前单位 → 用绑定规格；
 * · 否则在「同尺寸 + isDefault + 管得着当前单位」里必须唯一命中（避免同一尺寸下
 *   按片/箱与按平方/箱两条默认规则抢同一个包装单位产生歧义）。
 */
function resolveUnambiguousPriceProfile(
  profiles: SpecProfile[],
  spec: string,
  goodsSpecId: number,
  unit: string,
): SpecProfile | null {
  const cleanUnit = unit.trim()
  if (!cleanUnit) return null
  const isConvertible = (p: SpecProfile) =>
    p.subPerBase > 0 && Boolean(p.subUnit.trim()) && Boolean(p.baseUnit.trim()) && profileHandlesUnit(p, cleanUnit)

  if (goodsSpecId > 0) {
    const bound = profiles.find(p => p.id === goodsSpecId)
    if (bound && isConvertible(bound)) return bound
  }
  const cleanSpec = spec.trim()
  if (!cleanSpec) return null
  const defaults = profiles.filter(p => p.sizeText.trim() === cleanSpec && p.isDefault && isConvertible(p))
  return defaults.length === 1 ? defaults[0] : null
}

function buildPriceAlerts(db: AppDatabase, range: DateRange, warehouseId: number | undefined): PurchasePriceAlertRow[] {
  const whPr = whSql(warehouseId, 'pr.warehouse_id')
  const profiles = getSpecProfiles(db)
  // 截至 range.to 的所有有效正向进货（调货 + 已开单采购单明细），一次扫出按时间排序
  const rows = db.prepare(`
    SELECT
      pr.id,
      pr.order_id,
      COALESCE(o.date, pr.date) AS eff_date,
      COALESCE(pr.goods_id, 0) AS goods_id,
      COALESCE(g.spec_id, 0) AS goods_spec_id,
      TRIM(pr.code) AS code,
      COALESCE(NULLIF(TRIM(pr.spec), ''), NULLIF(TRIM(g.spec), ''), '') AS spec,
      COALESCE(NULLIF(TRIM(pr.unit), ''), '') AS unit,
      COALESCE(NULLIF(TRIM(s.name), ''), NULLIF(TRIM(pr.supplier_name), ''), '') AS supplier_name,
      pr.price
    FROM purchase_records pr
    LEFT JOIN purchase_orders o ON o.id = pr.order_id
    LEFT JOIN goods g ON g.id = pr.goods_id
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    WHERE pr.qty > 0 AND pr.price > 0
      AND (pr.order_id IS NULL OR o.status = 'OPEN')
      AND COALESCE(o.date, pr.date) <= ?${whPr.sql}
    ORDER BY eff_date ASC, pr.id ASC
  `).all(range.to, ...whPr.params) as Array<Record<string, unknown>>

  interface HistRow {
    id: number
    orderId: number | null
    date: string
    goodsId: number
    code: string
    spec: string
    unit: string
    compareUnit: string
    supplierName: string
    priceCents: number
    normPriceCents: number
  }
  const byGoodsUnit = new Map<string, HistRow[]>()
  for (const row of rows) {
    const goodsId = Number(row.goods_id ?? 0)
    const goodsSpecId = Number(row.goods_spec_id ?? 0)
    const code = String(row.code ?? '')
    const spec = String(row.spec ?? '')
    const unit = String(row.unit ?? '')
    const supplierName = String(row.supplier_name ?? '')
    const rawPrice = Number(row.price ?? 0)
    if (!code || !(rawPrice > 0)) continue

    const priceCents = toCents(rawPrice)
    const profile = resolveUnambiguousPriceProfile(profiles, spec, goodsSpecId, unit)
    let compareUnit = unit
    let normPriceCents = priceCents
    let unitBucket = `u:${unit}`
    if (profile) {
      const subUnit = profile.subUnit.trim()
      const baseUnit = profile.baseUnit.trim()
      compareUnit = subUnit
      unitBucket = `p:${profile.id}`
      if (unit === baseUnit) {
        normPriceCents = Math.round((rawPrice * 100) / profile.subPerBase)
      }
    }

    const baseKey = goodsId > 0 ? `g:${goodsId}` : `cs:${code}\u0000${supplierName}`
    const key = `${baseKey}\u0000${unitBucket}`
    const list = byGoodsUnit.get(key)
    const item: HistRow = {
      id: Number(row.id),
      orderId: row.order_id == null ? null : Number(row.order_id),
      date: String(row.eff_date ?? ''),
      goodsId,
      code,
      spec,
      unit,
      compareUnit,
      supplierName,
      priceCents,
      normPriceCents,
    }
    if (list) list.push(item)
    else byGoodsUnit.set(key, [item])
  }

  const alerts: PurchasePriceAlertRow[] = []
  for (const history of byGoodsUnit.values()) {
    if (history.length < 2) continue
    const inRange = history.filter(item => item.date >= range.from && item.date <= range.to)
    if (inRange.length === 0) continue
    const latest = inRange[inRange.length - 1]
    const latestIdx = history.lastIndexOf(latest)
    if (latestIdx <= 0) continue
    const prev = history[latestIdx - 1]
    if (prev.normPriceCents <= 0 || latest.normPriceCents === prev.normPriceCents) continue
    const changeRate = (latest.normPriceCents - prev.normPriceCents) / prev.normPriceCents
    // 过滤 1% 以内的浮点/四舍五入抖动，前端提供 ≥5% / ≥1% 切换
    if (Math.abs(changeRate) < 0.01) continue
    alerts.push({
      goodsId: latest.goodsId,
      code: latest.code,
      spec: latest.spec,
      unit: latest.compareUnit,
      prevUnit: prev.unit,
      latestUnit: latest.unit,
      supplierName: latest.supplierName || prev.supplierName,
      prevPriceCents: prev.priceCents,
      prevNormPriceCents: prev.normPriceCents,
      prevDate: prev.date,
      latestPriceCents: latest.priceCents,
      latestNormPriceCents: latest.normPriceCents,
      latestDate: latest.date,
      converted: prev.unit !== latest.unit,
      changeRate,
      latestRecordId: latest.id,
      latestOrderId: latest.orderId,
      rangeCount: inRange.length,
    })
  }

  return alerts
    .sort((a, b) => Math.abs(b.changeRate) - Math.abs(a.changeRate) || b.latestDate.localeCompare(a.latestDate))
    .slice(0, 40)
}

/* ── 主入口 ─────────────────────────────────────────────────── */

export function getAnalyticsPurchase(
  db: AppDatabase,
  range: DateRange,
  previousRange: DateRange,
  warehouseId?: number,
): AnalyticsPurchase {
  const today = todayLocal()
  const current = buildPeriodSummary(db, range, warehouseId)
  const previous = buildPeriodSummary(db, previousRange, warehouseId)
  const { snapshot, payables, pendingPickups } = buildSnapshotAndRisks(db, warehouseId, today)
  const daily = buildDailySeries(db, range, warehouseId)
  const { topSuppliers, supplierTypes } = buildSupplierStats(db, range, warehouseId, payables)
  const specs = buildSpecStats(db, range, warehouseId)
  const priceAlerts = buildPriceAlerts(db, range, warehouseId)

  return {
    today,
    current,
    previous,
    snapshot,
    daily,
    supplierTypes,
    payables,
    pendingPickups,
    topSuppliers,
    specs,
    priceAlerts,
  }
}
