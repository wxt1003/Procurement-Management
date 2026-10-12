/**
 * 备货型采购单：单头（purchase_orders）+ 明细（复用 purchase_records）
 * + 整单费用（purchase_order_fees）+ 提货流水（purchase_pickups）。
 *
 * 已提量的口径是 recalcPickedQty —— **从流水重算，不做累加**，避免漂移。
 * 应付 = 货款 + 行级费用 + 整单费用，三者都不单独存在单头上，靠子查询聚合。
 */
import { randomUUID } from 'node:crypto'
import {
  type PurchaseOrderFeeInput,
  type PurchaseOrderFilters,
  type PurchaseOrderInput,
  type PurchaseOrderItemInput,
  type PurchaseOrderPayCorrectionInput,
  type PurchaseOrderPaymentInput,
  type PurchasePickupBatchInput,
  type PurchasePickupInput,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  normalizeIsoDate,
  nowLocal,
  readNullableString,
  readNumber,
  readOptionalStatus,
  readPositiveNumber,
  roundMoney,
} from './core'
import {
  lookupGoodsSpecUnit,
} from './goods'
import {
  inboundCapOf,
  syncInboundStatus,
} from './inboundStatus'
import {
  writeLog,
} from './log'
import { assertPurchaseFeeNames } from './purchaseFee'
import { storedColorCode } from './stockAlertRules'
import { resolveWarehouseId } from './stock'
import {
  rowToPurchase,
} from './purchase'

/* ─── 备货型采购单 ──────────────────────────────────────────────────────
   一次向供货商开单多个编号，货先存在供货商处，按需分批提货，整单结算。
   单头在 purchase_orders，明细复用 purchase_records（order_id 挂靠），
   每次提货写一条 purchase_pickups 流水并回写明细的 picked_qty。         */

/** 明细行聚合子查询：单据的编号数、开单总量、已提总量、货款、行级费用。 */
export const PURCHASE_ORDER_ITEM_ROLLUP_SQL = `
  SELECT order_id,
    COUNT(*)              AS item_count,
    COALESCE(SUM(qty), 0)        AS total_qty,
    COALESCE(SUM(picked_qty), 0) AS picked_qty,
    COALESCE(SUM(subtotal), 0)   AS total_amount,
    COALESCE(SUM(fee_amount), 0) AS item_fee_amount
  FROM purchase_records
  WHERE order_id IS NOT NULL
  GROUP BY order_id`

/** 整单费用（送货费等）聚合子查询。 */
export const PURCHASE_ORDER_FEE_ROLLUP_SQL = `
  SELECT order_id, COALESCE(SUM(amount), 0) AS order_fee_amount
  FROM purchase_order_fees
  GROUP BY order_id`

/** 单头三张表的连接：单头 + 明细汇总 + 整单费用汇总。 */
export const PURCHASE_ORDER_JOIN_SQL = `
    FROM purchase_orders o
    LEFT JOIN (${PURCHASE_ORDER_ITEM_ROLLUP_SQL}) agg ON agg.order_id = o.id
    LEFT JOIN (${PURCHASE_ORDER_FEE_ROLLUP_SQL}) ofee ON ofee.order_id = o.id
    LEFT JOIN suppliers sup ON sup.id = o.supplier_id`

/** 金额三件套：货款、费用（行级 + 整单）、应付。列表、明细、统计共用一套口径。 */
export const PURCHASE_ORDER_AMOUNT_COLUMNS_SQL = `
      sup.type AS supplier_type,
      COALESCE(agg.total_amount, 0)    AS total_amount,
      COALESCE(agg.item_fee_amount, 0) AS item_fee_amount,
      COALESCE(ofee.order_fee_amount, 0) AS order_fee_amount`

export function buildPurchaseOrderWhere(filters: PurchaseOrderFilters) {
  let where = ' WHERE 1=1'
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)
  const payStatus = readOptionalStatus(filters.payStatus)
  const search = String(filters.search ?? '').trim()
  const warehouseId = readPositiveNumber(filters.warehouseId)

  if (warehouseId) {
    where += ' AND o.warehouse_id = ?'
    params.push(warehouseId)
  }
  if (filters.dateFrom) {
    where += ' AND o.date >= ?'
    params.push(String(filters.dateFrom))
  }
  if (filters.dateTo) {
    where += ' AND o.date <= ?'
    params.push(String(filters.dateTo))
  }
  if (supplierId) {
    where += ' AND o.supplier_id = ?'
    params.push(supplierId)
  }
  if (payStatus !== undefined) {
    where += ' AND o.pay_status = ?'
    params.push(payStatus)
  }
  if (search) {
    // 按编号搜索要能命中「含该编号的单」，所以走明细表的 EXISTS；草稿的明细在 draft_items（JSON）里，直接 LIKE。
    // 草稿的占位单号 DRAFT-<id> 对外不显示，不参与单号匹配
    where += ` AND ((o.status IN ('OPEN', 'VOID') AND o.order_no LIKE ?) OR o.supplier_name LIKE ? OR o.remark LIKE ?
      OR EXISTS (SELECT 1 FROM purchase_records r WHERE r.order_id = o.id AND (r.code LIKE ? OR r.spec LIKE ?))
      OR (o.status = 'DRAFT' AND o.draft_items LIKE ?))`
    params.push(...Array(6).fill(`%${search}%`))
  }
  if (filters.status === 'DRAFT' || filters.status === 'OPEN' || filters.status === 'VOID') {
    where += ' AND o.status = ?'
    params.push(filters.status)
  }
  // 提货状态只对已开单有意义：草稿没有明细行，开单量是 0，不能算成「已提完」
  if (filters.pickState === 'pending') {
    where += " AND o.status = 'OPEN' AND COALESCE(agg.total_qty, 0) - COALESCE(agg.picked_qty, 0) > 0"
  }
  if (filters.pickState === 'done') {
    where += " AND o.status = 'OPEN' AND COALESCE(agg.total_qty, 0) - COALESCE(agg.picked_qty, 0) <= 0"
  }
  return { where, params }
}

export function getPurchaseOrders(db: AppDatabase, filters: PurchaseOrderFilters = {}) {
  const page = Math.max(1, Number(filters.page) || 1)
  const pageSize = Math.max(1, Math.min(200, Number(filters.pageSize) || 20))
  const { where, params } = buildPurchaseOrderWhere(filters)
  const fromSql = `${PURCHASE_ORDER_JOIN_SQL}
    ${where}`

  const total = (db.prepare(`SELECT COUNT(*) AS total ${fromSql}`).get(...params) as { total: number }).total
  const rows = db.prepare(`
    SELECT o.*,
      COALESCE(agg.item_count, 0)   AS item_count,
      COALESCE(agg.total_qty, 0)    AS total_qty,
      COALESCE(agg.picked_qty, 0)   AS picked_qty,
${PURCHASE_ORDER_AMOUNT_COLUMNS_SQL}
    ${fromSql}
    ORDER BY o.date DESC, o.id DESC
    LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[]

  return { rows: rows.map(rowToPurchaseOrder), total, page, pageSize }
}

/** 采购单视图顶部指标。未提货量/金额是这个页面的核心数字。 */
export function getPurchaseOrderStats(db: AppDatabase, filters: PurchaseOrderFilters = {}) {
  // 草稿不进指标：还没向供货商开单，既不欠货也不欠钱
  const { where, params } = buildPurchaseOrderWhere({ ...filters, status: 'OPEN' })
  const row = db.prepare(`
    SELECT
      COUNT(*) AS totalOrders,
      COALESCE(SUM(CASE WHEN COALESCE(agg.total_qty, 0) - COALESCE(agg.picked_qty, 0) > 0 THEN 1 ELSE 0 END), 0) AS pendingOrders,
      COUNT(DISTINCT CASE WHEN COALESCE(agg.total_qty, 0) - COALESCE(agg.picked_qty, 0) > 0 THEN o.supplier_id END) AS pendingSupplierCount,
      COALESCE(SUM(agg.total_qty), 0)    AS totalQty,
      COALESCE(SUM(agg.picked_qty), 0)   AS pickedQty,
      COALESCE(SUM(agg.total_amount), 0) AS totalAmount,
      COALESCE(SUM(agg.item_fee_amount), 0)   AS itemFeeAmount,
      COALESCE(SUM(ofee.order_fee_amount), 0) AS orderFeeAmount,
      COALESCE(SUM(o.pay_amount), 0)     AS paidAmount
${PURCHASE_ORDER_JOIN_SQL}
    ${where}`).get(...params) as Record<string, number | null>

  // 未提货金额按各明细行的剩余量×单价算，不能用总金额比例估。
  const pendingAmountRow = db.prepare(`
    SELECT COALESCE(SUM((r.qty - r.picked_qty) * r.price), 0) AS pendingAmount
    FROM purchase_records r
    WHERE r.order_id IN (
      SELECT o.id
${PURCHASE_ORDER_JOIN_SQL}
      ${where}
    ) AND r.qty > r.picked_qty`).get(...params) as { pendingAmount: number | null }

  const totalQty = Number(row.totalQty || 0)
  const pickedQty = Number(row.pickedQty || 0)
  const totalAmount = roundMoney(Number(row.totalAmount || 0))
  const feeAmount = roundMoney(Number(row.itemFeeAmount || 0) + Number(row.orderFeeAmount || 0))
  const payableAmount = roundMoney(totalAmount + feeAmount)
  const paidAmount = roundMoney(Number(row.paidAmount || 0))
  return {
    totalOrders: Number(row.totalOrders || 0),
    pendingOrders: Number(row.pendingOrders || 0),
    pendingSupplierCount: Number(row.pendingSupplierCount || 0),
    totalQty,
    pickedQty,
    pendingQty: totalQty - pickedQty,
    pendingAmount: roundMoney(Number(pendingAmountRow.pendingAmount || 0)),
    totalAmount,
    feeAmount,
    payableAmount,
    paidAmount,
    unpaidAmount: roundMoney(Math.max(0, payableAmount - paidAmount)),
  }
}

export function getPurchaseOrder(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT o.*,
      COALESCE(agg.item_count, 0)   AS item_count,
      COALESCE(agg.total_qty, 0)    AS total_qty,
      COALESCE(agg.picked_qty, 0)   AS picked_qty,
${PURCHASE_ORDER_AMOUNT_COLUMNS_SQL}
${PURCHASE_ORDER_JOIN_SQL}
    WHERE o.id = ?`).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`采购单不存在（ID:${id}）`)
  if (row.status === 'DRAFT') {
    const fees = db.prepare('SELECT * FROM purchase_order_fees WHERE order_id = ? ORDER BY id')
      .all(id) as Record<string, unknown>[]
    return {
      ...rowToPurchaseOrder(row),
      fees: fees.map(rowToPurchaseOrderFee),
      items: readDraftItems(row.draft_items).map(draftItemToOrderItem),
      pickups: [],
    }
  }
  if (row.status === 'VOID') {
    const fees = db.prepare('SELECT * FROM purchase_order_fees WHERE order_id = ? ORDER BY id')
      .all(id) as Record<string, unknown>[]
    const snapshot = readVoidSnapshot(row.void_snapshot)
    return { ...rowToPurchaseOrder(row), fees: fees.map(rowToPurchaseOrderFee), items: snapshot.items, pickups: snapshot.pickups }
  }

  const items = db.prepare(`
    SELECT pr.*, g.spec_id AS goods_spec_id
    FROM purchase_records pr
    LEFT JOIN goods g ON g.id = pr.goods_id
    WHERE pr.order_id = ?
    ORDER BY pr.id`).all(id) as Record<string, unknown>[]

  const pickups = db.prepare(`
    SELECT p.*
    FROM purchase_pickups p
    JOIN purchase_records r ON r.id = p.record_id
    WHERE r.order_id = ?
    ORDER BY p.date DESC, p.id DESC`).all(id) as Record<string, unknown>[]

  const fees = db.prepare('SELECT * FROM purchase_order_fees WHERE order_id = ? ORDER BY id')
    .all(id) as Record<string, unknown>[]

  return {
    ...rowToPurchaseOrder(row),
    fees: fees.map(rowToPurchaseOrderFee),
    items: items.map(item => {
      const purchase = rowToPurchase(item)
      return {
        ...purchase,
        remainingQty: purchase.qty - purchase.pickedQty,
        /**
         * 可入库的数量 = 已提货 − 已入库 − 已结清的短收。
         * 直接用 inboundCapOf 算，不在这里另写一遍公式——两处口径一旦分叉，
         * 采购单上显示的可入库量就和待入库队列对不上。
         */
        inboundableQty: inboundCapOf(item).remaining,
      }
    }),
    pickups: pickups.map(rowToPurchasePickup),
  }
}

export function getNextPurchaseOrderNo(db: AppDatabase) {
  return buildPurchaseOrderNo(db)
}

/** CG-YYYYMMDD-NN，当天顺序递增。人要能念出来，所以不用随机串。 */
export function buildPurchaseOrderNo(db: AppDatabase, requested = '') {
  const wanted = String(requested ?? '').trim().toUpperCase()
  const exists = db.prepare('SELECT 1 FROM purchase_orders WHERE order_no = ?')
  if (wanted && !exists.get(wanted)) return wanted

  const datePart = nowLocal().slice(0, 10).replace(/-/g, '')
  const prefix = `CG-${datePart}-`
  const last = db.prepare(
    'SELECT order_no FROM purchase_orders WHERE order_no LIKE ? ORDER BY order_no DESC LIMIT 1',
  ).get(`${prefix}%`) as { order_no?: string } | undefined
  let seq = last?.order_no ? Number(last.order_no.slice(prefix.length)) || 0 : 0
  for (let attempt = 0; attempt < 200; attempt += 1) {
    seq += 1
    const candidate = prefix + String(seq).padStart(2, '0')
    if (!exists.get(candidate)) return candidate
  }
  throw new Error('采购单号生成失败，请稍后重试')
}

export function normalizePurchaseOrderItem(item: PurchaseOrderItemInput, index: number) {
  const code = String(item.code ?? '').trim()
  if (!code) throw createValidationError(`第 ${index + 1} 行商品编号不能为空`)
  const qty = readNumber(item.qty)
  if (!(qty > 0)) throw createValidationError(`编号 ${code} 的开单数量必须大于 0`)
  const price = readNumber(item.price)
  if (!(price > 0)) throw createValidationError(`编号 ${code} 的单价必须大于 0`)
  const unit = String(item.unit ?? '').trim()
  // 上车费按开单量收：金额在这里算死存库，之后即使单位口径变了，历史单也不会被重算。
  const feeRate = readNumber(item.feeRate)
  if (feeRate < 0) throw createValidationError(`编号 ${code} 的上车费不能为负数`)
  const feeUnit = String(item.feeUnit ?? '').trim() || unit
  return {
    id: readPositiveNumber(item.id) ?? 0,
    goodsId: readPositiveNumber(item.goodsId) ?? 0,
    code,
    spec: String(item.spec ?? '').trim(),
    // 色号选填，同一个编号不同色号是不同批次
    colorCode: String(item.colorCode ?? '').trim(),
    unit,
    qty,
    price,
    feeRate,
    feeUnit,
    feeAmount: roundMoney(qty * feeRate),
    remark: String(item.remark ?? '').trim(),
  }
}

/** 整单费用行：名目 + 金额，金额允许为负（抹零、优惠）。 */
export function normalizePurchaseOrderFee(fee: PurchaseOrderFeeInput, index: number) {
  const name = String(fee.name ?? '').trim()
  const amount = roundMoney(readNumber(fee.amount))
  if (!name) throw createValidationError(`第 ${index + 1} 条费用还没填名目`)
  return { name, amount, remark: String(fee.remark ?? '').trim() }
}

export function normalizePurchaseOrderInput(data: PurchaseOrderInput) {
  const date = String(data.date ?? '').trim()
  if (!date) throw createValidationError('开单日期不能为空')
  const supplierId = readPositiveNumber(data.supplierId) ?? 0
  const supplierName = String(data.supplierName ?? '').trim()
  if (!supplierName) throw createValidationError('供货商不能为空')
  const rawItems = Array.isArray(data.items) ? data.items as PurchaseOrderItemInput[] : []
  if (rawItems.length === 0) throw createValidationError('采购单至少需要一个编号')
  const items = rawItems.map(normalizePurchaseOrderItem)
  // 没传 fees 字段 = 这次调用不涉及整单费用，保持原样；传了空数组才是「清空」。
  // 名目和金额都空的行是 UI 里没填完的空行，直接丢掉，不当成错误。
  const fees = Array.isArray(data.fees)
    ? (data.fees as PurchaseOrderFeeInput[])
        .filter(fee => String(fee?.name ?? '').trim() !== '' || readNumber(fee?.amount) !== 0)
        .map(normalizePurchaseOrderFee)
    : null
  return { date, supplierId, supplierName, remark: String(data.remark ?? '').trim(), items, fees }
}

/** 整单费用整体重写：条目少、没有外部引用，删掉重插比逐条 diff 简单可靠。 */
export function replacePurchaseOrderFees(
  db: AppDatabase,
  orderId: number,
  fees: { name: string; amount: number; remark: string }[],
) {
  db.prepare('DELETE FROM purchase_order_fees WHERE order_id = ?').run(orderId)
  const insert = db.prepare('INSERT INTO purchase_order_fees (order_id, name, amount, remark) VALUES (?, ?, ?, ?)')
  for (const fee of fees) insert.run(orderId, fee.name, fee.amount, fee.remark)
}

export type NormalizedOrderItem = ReturnType<typeof normalizePurchaseOrderItem>

/** 明细行的仓库照抄采购单头：整张单的提货都进同一个仓库（2026-10-05 用户定） */
export function insertPurchaseOrderItem(
  db: AppDatabase,
  orderId: number,
  order: { date: string; supplierId: number; supplierName: string; warehouseId: number },
  item: NormalizedOrderItem,
) {
  db.prepare(`
    INSERT INTO purchase_records
      (order_id, date, goods_id, code, spec, spec_unit, color_code, unit, qty, picked_qty, supplier_id, supplier_name,
       price, subtotal, fee_rate, fee_unit, fee_amount,
       stock_status, pay_status, pay_amount, pay_date, pay_method, address, remark, warehouse_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, '', ?, ?)`).run(
    orderId, order.date, item.goodsId, item.code, item.spec,
    lookupGoodsSpecUnit(db, item.goodsId), item.colorCode, item.unit, item.qty,
    order.supplierId, order.supplierName, item.price, roundMoney(item.qty * item.price),
    item.feeRate, item.feeUnit, item.feeAmount, item.remark, order.warehouseId,
  )
}

/* ─── 草稿 ──────────────────────────────────────────────────────────────
   草稿（status = DRAFT）不占单号、不能提货付款，也不进指标和待入库审核。
   明细存在 purchase_orders.draft_items（JSON），确认开单（openPurchaseOrder）时才写进 purchase_records；
   整单费用照常写 purchase_order_fees，那张表只在采购单自己的汇总里用。
   草稿只要求选了供货商、编号不为空：数量、单价可以先空着，开单时再按正式规则校验。 */

export interface PurchaseDraftItem {
  goodsId: number
  code: string
  spec: string
  specUnit: string
  colorCode: string
  unit: string
  qty: number
  price: number
  feeRate: number
  feeUnit: string
  remark: string
}

function normalizeDraftItem(item: PurchaseOrderItemInput & { specUnit?: unknown }, index: number): PurchaseDraftItem {
  const code = String(item.code ?? '').trim()
  if (!code) throw createValidationError(`第 ${index + 1} 行商品编号不能为空`)
  const qty = readNumber(item.qty)
  const price = readNumber(item.price)
  const feeRate = readNumber(item.feeRate)
  if (qty < 0) throw createValidationError(`编号 ${code} 的开单数量不能为负数`)
  if (price < 0) throw createValidationError(`编号 ${code} 的单价不能为负数`)
  if (feeRate < 0) throw createValidationError(`编号 ${code} 的上车费不能为负数`)
  const unit = String(item.unit ?? '').trim()
  return {
    goodsId: readPositiveNumber(item.goodsId) ?? 0,
    code,
    spec: String(item.spec ?? '').trim(),
    specUnit: String(item.specUnit ?? '').trim(),
    colorCode: String(item.colorCode ?? '').trim(),
    unit,
    qty,
    price,
    feeRate,
    feeUnit: String(item.feeUnit ?? '').trim() || unit,
    remark: String(item.remark ?? '').trim(),
  }
}

/** 读 draft_items：坏数据当空明细，不让一张草稿把整个列表拖垮 */
export function readDraftItems(raw: unknown): PurchaseDraftItem[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(String(raw))
    return Array.isArray(parsed) ? parsed.map((item, index) => normalizeDraftItem(item ?? {}, index)) : []
  } catch {
    return []
  }
}

/** 草稿明细转成和已开单明细同一个形状，前端不用分两套。id = 0：草稿行没有 purchase_records 行 */
function draftItemToOrderItem(item: PurchaseDraftItem) {
  return {
    ...rowToPurchase({
      id: 0, order_id: null, goods_id: item.goodsId, code: item.code, spec: item.spec, spec_unit: item.specUnit,
      color_code: item.colorCode, unit: item.unit, qty: item.qty, picked_qty: 0, price: item.price,
      subtotal: roundMoney(item.qty * item.price), fee_rate: item.feeRate, fee_unit: item.feeUnit,
      fee_amount: roundMoney(item.qty * item.feeRate), remark: item.remark,
    }),
    remainingQty: item.qty,
    inboundableQty: 0,
  }
}

function normalizeDraftInput(data: PurchaseOrderInput) {
  const supplierId = readPositiveNumber(data.supplierId) ?? 0
  const supplierName = String(data.supplierName ?? '').trim()
  if (!supplierId || !supplierName) throw createValidationError('请先选择供货商')
  const date = String(data.date ?? '').trim()
  if (!date) throw createValidationError('开单日期不能为空')
  const rawItems = Array.isArray(data.items) ? data.items as PurchaseOrderItemInput[] : []
  const fees = Array.isArray(data.fees)
    ? (data.fees as PurchaseOrderFeeInput[])
        .filter(fee => String(fee?.name ?? '').trim() !== '' || readNumber(fee?.amount) !== 0)
        .map(normalizePurchaseOrderFee)
    : null
  return {
    date, supplierId, supplierName, remark: String(data.remark ?? '').trim(),
    items: rawItems.map(normalizeDraftItem), fees,
  }
}

function assertStatus(db: AppDatabase, orderId: number, expected: 'DRAFT' | 'OPEN', action: string) {
  const row = db.prepare('SELECT status FROM purchase_orders WHERE id = ?').get(orderId) as { status?: string } | undefined
  if (!row) throw createValidationError(`采购单不存在（ID:${orderId}）`)
  if (row.status === 'VOID') throw createValidationError(`采购单已作废，不能${action}`)
  if (row.status !== expected) {
    throw createValidationError(expected === 'OPEN' ? `草稿还没开单，不能${action}` : `采购单已开单，不能${action}`)
  }
}

export function createPurchaseOrderDraft(db: AppDatabase, data: PurchaseOrderInput) {
  const createTx = db.transaction((input: PurchaseOrderInput) => {
    const draft = normalizeDraftInput(input)
    assertPurchaseFeeNames(db, draft.fees)
    const warehouseId = resolveWarehouseId(db, input.warehouseId)
    const now = nowLocal()
    // order_no 列 NOT NULL UNIQUE：先放一个不会撞的临时值，拿到 id 再换成 DRAFT-<id>
    const result = db.prepare(`
      INSERT INTO purchase_orders
        (order_no, date, supplier_id, supplier_name, pay_status, pay_amount, pay_date, pay_method, remark, created_at, updated_at,
         warehouse_id, status, draft_items)
      VALUES (?, ?, ?, ?, 0, 0, NULL, NULL, ?, ?, ?, ?, 'DRAFT', ?)`).run(
      `DRAFT-${randomUUID()}`, draft.date, draft.supplierId, draft.supplierName, draft.remark, now, now,
      warehouseId, JSON.stringify(draft.items),
    )
    const orderId = Number(result.lastInsertRowid)
    db.prepare('UPDATE purchase_orders SET order_no = ? WHERE id = ?').run(`DRAFT-${orderId}`, orderId)
    replacePurchaseOrderFees(db, orderId, draft.fees ?? [])
    writeLog(db, `新增采购单草稿：供货商 ${escapeHtml(draft.supplierName)}，${draft.items.length} 个编号`, 'purchase')
    return getPurchaseOrder(db, orderId)
  })
  return createTx(data)
}

function updatePurchaseOrderDraft(db: AppDatabase, orderId: number, input: PurchaseOrderInput) {
  const draft = normalizeDraftInput(input)
  assertPurchaseFeeNames(db, draft.fees)
  db.prepare(`
    UPDATE purchase_orders
    SET date = ?, supplier_id = ?, supplier_name = ?, remark = ?, draft_items = ?, updated_at = ?
    WHERE id = ?`).run(
    draft.date, draft.supplierId, draft.supplierName, draft.remark, JSON.stringify(draft.items), nowLocal(), orderId,
  )
  if (draft.fees) replacePurchaseOrderFees(db, orderId, draft.fees)
  writeLog(db, `更新采购单草稿：供货商 ${escapeHtml(draft.supplierName)}，${draft.items.length} 个编号`, 'purchase')
  return getPurchaseOrder(db, orderId)
}

/**
 * 确认开单：按正式规则校验草稿 → 分配单号 → 明细写进 purchase_records → status = OPEN。一个事务。
 * 开单后的修改走 updatePurchaseOrder 原来那套（已提货的行不能删、开单量不能小于已提量）。
 */
export function openPurchaseOrder(db: AppDatabase, id: number) {
  const openTx = db.transaction((orderId: number) => {
    const row = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined
    if (!row) throw createValidationError(`采购单不存在（ID:${orderId}）`)
    if (row.status !== 'DRAFT') throw createValidationError('这张采购单已经开过单了')
    const fees = db.prepare('SELECT name, amount, remark FROM purchase_order_fees WHERE order_id = ? ORDER BY id')
      .all(orderId) as { name: string; amount: number; remark: string }[]
    const order = normalizePurchaseOrderInput({
      date: row.date, supplierId: row.supplier_id, supplierName: row.supplier_name, remark: row.remark,
      items: readDraftItems(row.draft_items), fees,
    })
    if (!order.supplierId) throw createValidationError('请先选择供货商')
    assertPurchaseFeeNames(db, order.fees)
    for (const item of order.items) item.colorCode = storedColorCode(db, item.colorCode)
    const warehouseId = Number(row.warehouse_id ?? 0) || resolveWarehouseId(db, undefined)
    const orderNo = buildPurchaseOrderNo(db)
    const now = nowLocal()
    for (const item of order.items) insertPurchaseOrderItem(db, orderId, { ...order, warehouseId }, item)
    db.prepare(`
      UPDATE purchase_orders
      SET order_no = ?, status = 'OPEN', draft_items = '', opened_at = ?, updated_at = ?
      WHERE id = ?`).run(orderNo, now, now, orderId)
    syncPurchaseOrderPayStatus(db, orderId)
    const totalQty = order.items.reduce((sum, item) => sum + item.qty, 0)
    writeLog(
      db,
      `采购单开单：<strong>${escapeHtml(orderNo)}</strong>，供货商 ${escapeHtml(order.supplierName)}，${order.items.length} 个编号共 ${totalQty}`,
      'purchase',
    )
    return getPurchaseOrder(db, orderId)
  })
  return openTx(id)
}

/** draft = true 存草稿；否则直接开单（老接口口径，测试和别处调用照旧） */
export function createPurchaseOrder(db: AppDatabase, data: PurchaseOrderInput) {
  if (data?.draft === true) return createPurchaseOrderDraft(db, data)
  const createTx = db.transaction((input: PurchaseOrderInput) => {
    const draft = normalizePurchaseOrderInput(input)
    assertPurchaseFeeNames(db, draft.fees)
    for (const item of draft.items) item.colorCode = storedColorCode(db, item.colorCode)
    const orderNo = buildPurchaseOrderNo(db, String(input.orderNo ?? ''))
    const warehouseId = resolveWarehouseId(db, input.warehouseId)
    const now = nowLocal()
    const result = db.prepare(`
      INSERT INTO purchase_orders
        (order_no, date, supplier_id, supplier_name, pay_status, pay_amount, pay_date, pay_method, remark, created_at, updated_at,
         warehouse_id, status, opened_at)
      VALUES (?, ?, ?, ?, 0, 0, NULL, NULL, ?, ?, ?, ?, 'OPEN', ?)`).run(
      orderNo, draft.date, draft.supplierId, draft.supplierName, draft.remark, now, now, warehouseId, now,
    )
    const orderId = Number(result.lastInsertRowid)
    for (const item of draft.items) insertPurchaseOrderItem(db, orderId, { ...draft, warehouseId }, item)
    replacePurchaseOrderFees(db, orderId, draft.fees ?? [])
    const totalQty = draft.items.reduce((sum, item) => sum + item.qty, 0)
    writeLog(
      db,
      `新增采购单：<strong>${escapeHtml(orderNo)}</strong>，供货商 ${escapeHtml(draft.supplierName)}，${draft.items.length} 个编号共 ${totalQty}`,
      'purchase',
    )
    return getPurchaseOrder(db, orderId)
  })
  return createTx(data)
}

export function updatePurchaseOrder(db: AppDatabase, id: number, data: PurchaseOrderInput) {
  const updateTx = db.transaction((orderId: number, input: PurchaseOrderInput) => {
    const current = db.prepare('SELECT order_no, warehouse_id, status FROM purchase_orders WHERE id = ?')
      .get(orderId) as { order_no?: string; warehouse_id?: number; status?: string } | undefined
    if (!current) throw createValidationError(`采购单不存在（ID:${orderId}）`)
    if (current.status === 'DRAFT') return updatePurchaseOrderDraft(db, orderId, input)
    if (current.status === 'VOID') throw createValidationError('采购单已作废，不能修改')
    // 仓库开单时定了就不改；新加的明细行照抄单头
    const warehouseId = Number(current.warehouse_id ?? 0) || resolveWarehouseId(db, undefined)
    const draft = normalizePurchaseOrderInput(input)
    assertPurchaseFeeNames(db, draft.fees)
    for (const item of draft.items) item.colorCode = storedColorCode(db, item.colorCode)

    const existing = db.prepare(`
      SELECT id, goods_id, code, color_code, unit, qty, picked_qty, received_qty, supplier_id, submit_status
      FROM purchase_records WHERE order_id = ?
    `).all(orderId) as Array<{
      id: number; goods_id: number; code: string; color_code: string; unit: string
      qty: number; picked_qty: number; received_qty: number; supplier_id: number; submit_status: number
    }>
    const existingById = new Map(existing.map(row => [row.id, row]))
    const keptIds = new Set<number>()

    /* 有货已经入了库的明细，商品身份和供应商不能再改——库存流水已经按原值记过账了。
       开单量可以改大（多订的那部分以后还能提货入库），不能改到低于已提量（下面有校验）。 */
    const received = existing.filter(row => Number(row.received_qty ?? 0) > 0)
    if (received.length > 0 && draft.supplierId !== received[0].supplier_id) {
      throw createValidationError(
        `采购单里有 ${received.length} 个编号已经入库，供应商不能再改。如需更正请走采购退货或红冲。`,
      )
    }
    const sameColor = (a: unknown, b: unknown) =>
      (String(a ?? '').trim() || 'DF') === (String(b ?? '').trim() || 'DF')

    for (const item of draft.items) {
      const prior = item.id ? existingById.get(item.id) : undefined
      if (!prior) {
        insertPurchaseOrderItem(db, orderId, { ...draft, warehouseId }, item)
        continue
      }
      // 已经提过货的编号不能把开单量改到低于已提量，否则剩余量会变成负数。
      if (item.qty < prior.picked_qty) {
        throw createValidationError(`编号 ${item.code} 已提货 ${prior.picked_qty}，开单量不能小于已提量`)
      }
      if (Number(prior.received_qty ?? 0) > 0) {
        const identityChanged = item.goodsId !== prior.goods_id
          || item.code !== prior.code
          || item.unit !== prior.unit
          || !sameColor(item.colorCode, prior.color_code)
        if (identityChanged) {
          throw createValidationError(
            `编号 ${prior.code} 已入库 ${prior.received_qty}，编号、色号、单位不能再改——`
            + '库存已经按原值记过账了。如需更正请走采购退货或红冲。',
          )
        }
      }
      keptIds.add(prior.id)
      db.prepare(`
        UPDATE purchase_records
        SET date = ?, goods_id = ?, code = ?, spec = ?, spec_unit = ?, color_code = ?, unit = ?, qty = ?,
            supplier_id = ?, supplier_name = ?, price = ?, subtotal = ?,
            fee_rate = ?, fee_unit = ?, fee_amount = ?, remark = ?
        WHERE id = ?`).run(
        draft.date, item.goodsId, item.code, item.spec,
        lookupGoodsSpecUnit(db, item.goodsId), item.colorCode, item.unit, item.qty,
        draft.supplierId, draft.supplierName, item.price, roundMoney(item.qty * item.price),
        item.feeRate, item.feeUnit, item.feeAmount, item.remark, prior.id,
      )
      /* 开单量改大后，已入满的行要重新打开，否则多订的那部分永远入不了库。
         改了编号/色号/数量的被驳回行算「修正过」，回到待审核。 */
      const corrected = item.goodsId !== prior.goods_id
        || item.code !== prior.code
        || !sameColor(item.colorCode, prior.color_code)
        || item.qty !== prior.qty
      syncInboundStatus(db, prior.id, corrected)
    }

    for (const prior of existing) {
      if (keptIds.has(prior.id)) continue
      if (prior.picked_qty > 0) {
        throw createValidationError(`编号 ${prior.code} 已提货 ${prior.picked_qty}，不能从采购单中移除`)
      }
      db.prepare('DELETE FROM purchase_records WHERE id = ?').run(prior.id)
    }

    db.prepare(`
      UPDATE purchase_orders
      SET date = ?, supplier_id = ?, supplier_name = ?, remark = ?, updated_at = ?
      WHERE id = ?`).run(draft.date, draft.supplierId, draft.supplierName, draft.remark, nowLocal(), orderId)
    if (draft.fees) replacePurchaseOrderFees(db, orderId, draft.fees)

    syncPurchaseOrderPayStatus(db, orderId)
    writeLog(db, `更新采购单：<strong>${escapeHtml(String(current.order_no ?? ''))}</strong>`, 'purchase')
    return getPurchaseOrder(db, orderId)
  })
  return updateTx(id, data)
}

/** 删除只给草稿：草稿没有单号、没进任何统计，删了不留记录。已开单的只能作废（voidPurchaseOrder） */
export function deletePurchaseOrder(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((orderId: number) => {
    const row = db.prepare('SELECT supplier_name, status FROM purchase_orders WHERE id = ?')
      .get(orderId) as { supplier_name?: string; status?: string } | undefined
    if (!row) throw createValidationError(`采购单不存在（ID:${orderId}）`)
    if (row.status !== 'DRAFT') throw createValidationError('已开单的采购单不能删除，只能作废')
    db.prepare('DELETE FROM purchase_order_fees WHERE order_id = ?').run(orderId)
    db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(orderId)
    writeLog(db, `删除采购单草稿：供货商 ${escapeHtml(String(row.supplier_name ?? ''))}`, 'purchase')
  })
  deleteTx(id)
}

/**
 * 作废已开单的采购单。单头、单号、整单费用留着，单据还能打开查看（只读）；
 * 明细和提货流水搬进 void_snapshot 后从 purchase_records / purchase_pickups 删掉，
 * 这样待提货、待入库审核、进货明细、最近进价、指标都自动不再算它。
 * · 有编号已经入库的不能作废：库存已经按它记过账了，走采购退货或红冲；
 * · 已付过款的不能作废：付款只记在单头上，作废后这笔钱就对不上了，先把已付更正为 0。
 */
export function voidPurchaseOrder(db: AppDatabase, id: number) {
  const voidTx = db.transaction((orderId: number) => {
    const row = db.prepare('SELECT order_no, supplier_name, status, pay_amount FROM purchase_orders WHERE id = ?')
      .get(orderId) as { order_no?: string; supplier_name?: string; status?: string; pay_amount?: number } | undefined
    if (!row) throw createValidationError(`采购单不存在（ID:${orderId}）`)
    if (row.status === 'DRAFT') throw createValidationError('草稿还没开单，直接删除即可')
    if (row.status === 'VOID') throw createValidationError('这张采购单已经作废了')
    const orderNo = String(row.order_no ?? '')
    const received = db.prepare('SELECT COUNT(*) AS c FROM purchase_records WHERE order_id = ? AND received_qty > 0')
      .get(orderId) as { c: number }
    if (Number(received.c ?? 0) > 0) {
      throw createValidationError(
        `采购单 ${orderNo} 已有 ${received.c} 个编号入库，不能作废——库存已经按它记过账了。如需更正请走采购退货或红冲。`,
      )
    }
    const paid = roundMoney(Number(row.pay_amount ?? 0))
    if (paid > 0) {
      throw createValidationError(`采购单 ${orderNo} 已付 ¥${paid.toFixed(2)}，不能作废。请先在「修改付款」里把已付更正为 0。`)
    }

    const detail = getPurchaseOrder(db, orderId)
    const snapshot = JSON.stringify({ items: detail.items, pickups: detail.pickups })
    db.prepare('DELETE FROM purchase_pickups WHERE record_id IN (SELECT id FROM purchase_records WHERE order_id = ?)').run(orderId)
    db.prepare('DELETE FROM purchase_records WHERE order_id = ?').run(orderId)
    const now = nowLocal()
    db.prepare(`
      UPDATE purchase_orders SET status = 'VOID', void_snapshot = ?, voided_at = ?, pay_status = 0, updated_at = ?
      WHERE id = ?`).run(snapshot, now, now, orderId)
    writeLog(
      db,
      `作废采购单：<strong>${escapeHtml(orderNo)}</strong>，供货商 ${escapeHtml(String(row.supplier_name ?? ''))}`
        + (detail.pickedQty > 0 ? `，已提货 ${detail.pickedQty} 一并撤下` : ''),
      'purchase',
    )
    return getPurchaseOrder(db, orderId)
  })
  return voidTx(id)
}

type VoidSnapshotItem = ReturnType<typeof rowToPurchase> & { remainingQty: number; inboundableQty: number }
type VoidSnapshotPickup = ReturnType<typeof rowToPurchasePickup>

/** 作废快照：作废那一刻的明细和提货流水，形状和已开单时 getPurchaseOrder 返回的一样 */
function readVoidSnapshot(raw: unknown): { items: VoidSnapshotItem[]; pickups: VoidSnapshotPickup[] } {
  try {
    const parsed = JSON.parse(String(raw || '{}')) as { items?: unknown; pickups?: unknown }
    return {
      items: Array.isArray(parsed.items) ? parsed.items as VoidSnapshotItem[] : [],
      pickups: Array.isArray(parsed.pickups) ? parsed.pickups as VoidSnapshotPickup[] : [],
    }
  } catch {
    return { items: [], pickups: [] }
  }
}

/**
 * 从流水重算某个明细行的已提量，避免累加漂移。
 *
 * **提货变动的唯一汇合点**，所以入库状态也在这里同步：登记提货后有了可入库量，
 * 这一行就自动出现在待入库审核队列里——没有「提交」这一步。
 * 被驳回的行，重新登记/撤销提货就算修正过了，回到待审核。
 */
export function recalcPickedQty(db: AppDatabase, recordId: number) {
  db.prepare(`
    UPDATE purchase_records
    SET picked_qty = COALESCE((SELECT SUM(qty) FROM purchase_pickups WHERE record_id = ?), 0)
    WHERE id = ?`).run(recordId, recordId)
  syncInboundStatus(db, recordId, true)
}

export function createPurchasePickup(db: AppDatabase, data: PurchasePickupInput) {
  const createTx = db.transaction((input: PurchasePickupInput) => {
    const recordId = readPositiveNumber(input.recordId) ?? 0
    if (!recordId) throw createValidationError('提货登记缺少明细行')
    const record = db.prepare('SELECT id, order_id, code, qty, picked_qty FROM purchase_records WHERE id = ?')
      .get(recordId) as { id: number; order_id: number | null; code: string; qty: number; picked_qty: number } | undefined
    if (!record) throw createValidationError(`进货明细不存在（ID:${recordId}）`)
    if (record.order_id == null) throw createValidationError('直发型进货记录不需要登记提货')

    const qty = readNumber(input.qty)
    if (!(qty > 0)) throw createValidationError('提货数量必须大于 0')
    const remaining = record.qty - record.picked_qty
    if (qty > remaining) {
      throw createValidationError(`编号 ${record.code} 只剩 ${remaining} 未提，提货数量不能超出`)
    }

    const date = normalizeIsoDate(input.date)
    db.prepare('INSERT INTO purchase_pickups (record_id, date, qty, remark, created_at, batch_key) VALUES (?, ?, ?, ?, ?, ?)')
      .run(recordId, date, qty, String(input.remark ?? '').trim(), nowLocal(), randomUUID())
    recalcPickedQty(db, recordId)
    db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(nowLocal(), record.order_id)
    writeLog(
      db,
      `采购单提货：<strong>${escapeHtml(record.code)}</strong> 提货 ${qty}，剩余 ${remaining - qty}`,
      'purchase',
    )
    return getPurchaseOrder(db, record.order_id)
  })
  return createTx(data)
}

export function deletePurchasePickup(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((pickupId: number) => {
    const row = db.prepare(`
      SELECT p.record_id, p.qty, p.date, r.order_id, r.code, r.picked_qty, r.received_qty
      FROM purchase_pickups p
      JOIN purchase_records r ON r.id = p.record_id
      WHERE p.id = ?`).get(pickupId) as {
        record_id: number; qty: number; date: string; order_id: number | null; code: string
        picked_qty: number; received_qty: number
      } | undefined
    if (!row) throw createValidationError(`提货记录不存在（ID:${pickupId}）`)
    // 撤销后已提量不能低于已入库量：入了库的货一定是提到手的，否则账上多出一批没来源的货
    const pickedAfter = Math.round((Number(row.picked_qty) - Number(row.qty)) * 10000) / 10000
    if (pickedAfter < Number(row.received_qty ?? 0)) {
      throw createValidationError(
        `编号 ${row.code} 已入库 ${row.received_qty}，撤销这笔提货后已提量只剩 ${pickedAfter}，`
        + '会少于已入库量。已入库的货只能走采购退货或红冲。',
      )
    }
    db.prepare('DELETE FROM purchase_pickups WHERE id = ?').run(pickupId)
    recalcPickedQty(db, row.record_id)
    writeLog(
      db,
      `撤销提货记录：<strong>${escapeHtml(row.code)}</strong> ${escapeHtml(row.date)} 提货 ${row.qty}`,
      'purchase',
    )
    return row.order_id == null ? null : getPurchaseOrder(db, row.order_id)
  })
  return deleteTx(id)
}

/**
 * 批量提货：一车拉回来的几个编号一次提交。一个事务写入，任一行超出未提量整批不保存；
 * 这一批的流水带同一个 batch_key，提货记录按它分组、可以整批撤销。行内只提一个编号也走这里。
 */
export function createPurchasePickupBatch(db: AppDatabase, orderId: number, data: PurchasePickupBatchInput) {
  const createTx = db.transaction((id: number, input: PurchasePickupBatchInput) => {
    assertStatus(db, id, 'OPEN', '登记提货')
    const date = normalizeIsoDate(input.date)
    const remark = String(input.remark ?? '').trim()
    const rawLines = Array.isArray(input.lines) ? input.lines as Array<{ recordId?: unknown; qty?: unknown }> : []
    const lines = rawLines
      .map(line => ({ recordId: readPositiveNumber(line?.recordId) ?? 0, qty: readNumber(line?.qty) }))
      .filter(line => line.qty !== 0)
    if (lines.length === 0) throw createValidationError('还没填本次提货的数量')
    const seen = new Set<number>()
    const batchKey = randomUUID()
    const now = nowLocal()
    const insert = db.prepare('INSERT INTO purchase_pickups (record_id, date, qty, remark, created_at, batch_key) VALUES (?, ?, ?, ?, ?, ?)')
    const summary: string[] = []
    for (const line of lines) {
      if (!line.recordId) throw createValidationError('提货登记缺少明细行')
      if (seen.has(line.recordId)) throw createValidationError('同一个编号在一次提货里只能出现一次')
      seen.add(line.recordId)
      const record = db.prepare('SELECT id, order_id, code, qty, picked_qty FROM purchase_records WHERE id = ?')
        .get(line.recordId) as { id: number; order_id: number | null; code: string; qty: number; picked_qty: number } | undefined
      if (!record || record.order_id !== id) throw createValidationError(`明细行不属于这张采购单（ID:${line.recordId}）`)
      if (!(line.qty > 0)) throw createValidationError(`编号 ${record.code} 的提货数量必须大于 0`)
      const remaining = Math.round((record.qty - record.picked_qty) * 10000) / 10000
      if (line.qty > remaining) {
        throw createValidationError(`编号 ${record.code} 只剩 ${remaining} 未提，提货数量不能超出`)
      }
      insert.run(record.id, date, line.qty, remark, now, batchKey)
      recalcPickedQty(db, record.id)
      summary.push(`${escapeHtml(record.code)} ${line.qty}`)
    }
    const order = db.prepare('SELECT order_no FROM purchase_orders WHERE id = ?').get(id) as { order_no: string }
    db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(now, id)
    writeLog(
      db,
      `采购单提货：<strong>${escapeHtml(order.order_no)}</strong> ${summary.join('、')}${remark ? `（${escapeHtml(remark)}）` : ''}`,
      'purchase',
    )
    return getPurchaseOrder(db, id)
  })
  return createTx(orderId, data)
}

/** 整批撤销：同 deletePurchasePickup 的规则，每个编号撤销后的已提量都不能低于已入库量，否则整批不撤 */
export function deletePurchasePickupBatch(db: AppDatabase, batchKey: string) {
  const deleteTx = db.transaction((key: string) => {
    const clean = String(key ?? '').trim()
    if (!clean) throw createValidationError('缺少提货批次')
    const rows = db.prepare(`
      SELECT p.id, p.record_id, p.qty, p.date, r.order_id, r.code, r.picked_qty, r.received_qty
      FROM purchase_pickups p
      JOIN purchase_records r ON r.id = p.record_id
      WHERE p.batch_key = ?`).all(clean) as Array<{
        id: number; record_id: number; qty: number; date: string; order_id: number | null; code: string
        picked_qty: number; received_qty: number
      }>
    if (rows.length === 0) throw createValidationError('提货记录不存在，可能已经撤销过了')
    const undoByRecord = new Map<number, number>()
    for (const row of rows) undoByRecord.set(row.record_id, (undoByRecord.get(row.record_id) ?? 0) + Number(row.qty))
    for (const row of rows) {
      const pickedAfter = Math.round((Number(row.picked_qty) - (undoByRecord.get(row.record_id) ?? 0)) * 10000) / 10000
      if (pickedAfter < Number(row.received_qty ?? 0)) {
        throw createValidationError(
          `编号 ${row.code} 已入库 ${row.received_qty}，整批撤销后已提量只剩 ${pickedAfter}，会少于已入库量。`
          + '请逐条撤销没入库的部分；已入库的货只能走采购退货或红冲。',
        )
      }
    }
    db.prepare('DELETE FROM purchase_pickups WHERE batch_key = ?').run(clean)
    for (const recordId of undoByRecord.keys()) recalcPickedQty(db, recordId)
    writeLog(
      db,
      `撤销整批提货：${rows.map(row => `<strong>${escapeHtml(row.code)}</strong> ${row.qty}`).join('、')}（${escapeHtml(rows[0].date)}）`,
      'purchase',
    )
    const orderId = rows[0].order_id
    return orderId == null ? null : getPurchaseOrder(db, orderId)
  })
  return deleteTx(batchKey)
}

/**
 * 「导出明细」：按列表的筛选条件取已开单的明细行（草稿不导出），一行一个编号。
 * 上限 20000 行；超过说明筛选条件太宽，返回 truncated 让前端提示缩小范围。
 */
export const PURCHASE_ORDER_EXPORT_LIMIT = 20000
export function getPurchaseOrderItemsForExport(db: AppDatabase, filters: PurchaseOrderFilters = {}) {
  const { where, params } = buildPurchaseOrderWhere({ ...filters, status: 'OPEN' })
  const rows = db.prepare(`
    SELECT o.order_no, o.date AS order_date, o.supplier_name AS order_supplier_name, r.*
    FROM purchase_records r
    JOIN purchase_orders o ON o.id = r.order_id
    WHERE r.order_id IN (SELECT o.id ${PURCHASE_ORDER_JOIN_SQL} ${where})
    ORDER BY o.date DESC, o.id DESC, r.id
    LIMIT ?`).all(...params, PURCHASE_ORDER_EXPORT_LIMIT + 1) as Record<string, unknown>[]
  return {
    truncated: rows.length > PURCHASE_ORDER_EXPORT_LIMIT,
    rows: rows.slice(0, PURCHASE_ORDER_EXPORT_LIMIT).map(row => {
      const purchase = rowToPurchase(row)
      return {
        ...purchase,
        orderNo: String(row.order_no ?? ''),
        orderDate: String(row.order_date ?? ''),
        supplierName: String(row.order_supplier_name ?? ''),
        remainingQty: purchase.qty - purchase.pickedQty,
      }
    }),
  }
}

/** 已付累计 >= 应付即视为结清。应付 = 货款 + 行级费用 + 整单费用，都不单独存在单头上。 */
export function syncPurchaseOrderPayStatus(db: AppDatabase, orderId: number) {
  const row = db.prepare(`
    SELECT o.pay_amount,
      COALESCE((SELECT SUM(subtotal + fee_amount) FROM purchase_records WHERE order_id = o.id), 0)
        + COALESCE((SELECT SUM(amount) FROM purchase_order_fees WHERE order_id = o.id), 0) AS payable_amount
    FROM purchase_orders o WHERE o.id = ?`).get(orderId) as { pay_amount: number; payable_amount: number } | undefined
  if (!row) return
  const paid = roundMoney(Number(row.pay_amount ?? 0))
  const total = roundMoney(Number(row.payable_amount ?? 0))
  const payStatus = total > 0 && paid >= total ? 1 : 0
  db.prepare('UPDATE purchase_orders SET pay_status = ? WHERE id = ?').run(payStatus, orderId)
}

export function payPurchaseOrder(db: AppDatabase, id: number, data: PurchaseOrderPaymentInput) {
  const payTx = db.transaction((orderId: number, input: PurchaseOrderPaymentInput) => {
    assertStatus(db, orderId, 'OPEN', '登记付款')
    // 应付按明细现算：pay_status 有可能是改单前留下的旧值，不能拿它判断结清
    const order = db.prepare(`
      SELECT o.order_no, o.pay_amount,
        COALESCE((SELECT SUM(subtotal + fee_amount) FROM purchase_records WHERE order_id = o.id), 0)
          + COALESCE((SELECT SUM(amount) FROM purchase_order_fees WHERE order_id = o.id), 0) AS payable_amount
      FROM purchase_orders o WHERE o.id = ?`)
      .get(orderId) as { order_no: string; pay_amount: number; payable_amount: number } | undefined
    if (!order) throw createValidationError(`采购单不存在（ID:${orderId}）`)

    // 金额 0 = 只改付款方式/日期。已结清的单子还要能纠正结算信息，
    // 不能被「付款金额不能为 0」堵死。
    const amount = roundMoney(readNumber(input.amount))
    const paidBefore = roundMoney(Number(order.pay_amount ?? 0))
    const payable = roundMoney(Number(order.payable_amount ?? 0))
    // 已结清的单子再记一笔金额只会记成多付，一定是误操作：只放过金额 0。
    // 要继续付款得先把应付改上去（改单 / 加费用），那时它自然不再是结清状态。
    if (amount !== 0 && payable > 0 && paidBefore >= payable) {
      throw createValidationError('本单已结清，只能修改付款方式与付款日期')
    }
    const paid = roundMoney(paidBefore + amount)
    if (paid < 0) throw createValidationError('累计已付金额不能为负数')

    db.prepare('UPDATE purchase_orders SET pay_amount = ?, pay_date = ?, pay_method = ?, updated_at = ? WHERE id = ?')
      .run(paid, normalizeIsoDate(input.date), readNullableString(input.method), nowLocal(), orderId)
    syncPurchaseOrderPayStatus(db, orderId)
    writeLog(
      db,
      amount === 0
        ? `采购单结算信息更新：<strong>${escapeHtml(order.order_no)}</strong>，累计已付 ${paid}`
        : `采购单付款：<strong>${escapeHtml(order.order_no)}</strong> 本次 ${amount}，累计已付 ${paid}`,
      'purchase',
    )
    return getPurchaseOrder(db, orderId)
  })
  return payTx(id, data)
}

/**
 * 更正累计已付：直接改写 pay_amount，不走累加，也不产生付款流水。
 * 专门给「金额录错了」用——已结清的单子 payPurchaseOrder 只收金额 0，
 * 录错的数字没有别的地方能改回来。
 */
export function correctPurchaseOrderPayAmount(
  db: AppDatabase,
  id: number,
  data: PurchaseOrderPayCorrectionInput,
) {
  const correctTx = db.transaction((orderId: number, input: PurchaseOrderPayCorrectionInput) => {
    assertStatus(db, orderId, 'OPEN', '更正已付')
    const order = db.prepare('SELECT order_no, pay_amount FROM purchase_orders WHERE id = ?')
      .get(orderId) as { order_no: string; pay_amount: number } | undefined
    if (!order) throw createValidationError(`采购单不存在（ID:${orderId}）`)

    const paidBefore = roundMoney(Number(order.pay_amount ?? 0))
    const paid = roundMoney(readNumber(input.paidAmount))
    if (paid < 0) throw createValidationError('累计已付金额不能为负数')

    db.prepare('UPDATE purchase_orders SET pay_amount = ?, pay_date = ?, pay_method = ?, updated_at = ? WHERE id = ?')
      .run(paid, normalizeIsoDate(input.date), readNullableString(input.method), nowLocal(), orderId)
    syncPurchaseOrderPayStatus(db, orderId)
    // 改写金额这种事必须留痕：原值和新值都写进日志
    writeLog(
      db,
      `采购单累计已付更正：<strong>${escapeHtml(order.order_no)}</strong>，${paidBefore} → ${paid}`,
      'purchase',
    )
    return getPurchaseOrder(db, orderId)
  })
  return correctTx(id, data)
}

export function rowToPurchaseOrder(row: Record<string, unknown>) {
  const isDraft = row.status === 'DRAFT'
  const isVoid = row.status === 'VOID'
  // 草稿明细不在 purchase_records 里，汇总从 draft_items 现算；作废单从作废快照现算
  const draftItems = isDraft ? readDraftItems(row.draft_items) : []
  const voidItems = isVoid ? readVoidSnapshot(row.void_snapshot).items : []
  const itemCount = isDraft ? draftItems.length : isVoid ? voidItems.length : Number(row.item_count ?? 0)
  const totalQty = isDraft ? draftItems.reduce((sum, item) => sum + item.qty, 0)
    : isVoid ? voidItems.reduce((sum, item) => sum + item.qty, 0) : Number(row.total_qty ?? 0)
  const pickedQty = isDraft ? 0
    : isVoid ? voidItems.reduce((sum, item) => sum + item.pickedQty, 0) : Number(row.picked_qty ?? 0)
  const totalAmount = roundMoney(isDraft
    ? draftItems.reduce((sum, item) => sum + roundMoney(item.qty * item.price), 0)
    : isVoid ? voidItems.reduce((sum, item) => sum + item.subtotal, 0) : Number(row.total_amount ?? 0))
  const itemFeeAmount = roundMoney(isDraft
    ? draftItems.reduce((sum, item) => sum + roundMoney(item.qty * item.feeRate), 0)
    : isVoid ? voidItems.reduce((sum, item) => sum + item.feeAmount, 0) : Number(row.item_fee_amount ?? 0))
  const feeAmount = roundMoney(itemFeeAmount + Number(row.order_fee_amount ?? 0))
  const payableAmount = roundMoney(totalAmount + feeAmount)
  const payAmount = roundMoney(Number(row.pay_amount ?? 0))
  return {
    id: Number(row.id),
    /** 草稿的 order_no 是占位的 DRAFT-<id>，对外一律空串：单号开单时才分配 */
    orderNo: isDraft ? '' : String(row.order_no ?? ''),
    status: isDraft ? 'DRAFT' as const : isVoid ? 'VOID' as const : 'OPEN' as const,
    date: String(row.date ?? ''),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    warehouseId: Number(row.warehouse_id ?? 0),
    // 未建档的供货商（supplier_id = 0）没有类型，前端不显示胶囊
    supplierType: row.supplier_type == null ? null : String(row.supplier_type),
    itemCount,
    totalQty,
    pickedQty,
    remainingQty: totalQty - pickedQty,
    totalAmount,
    itemFeeAmount,
    orderFeeAmount: roundMoney(Number(row.order_fee_amount ?? 0)),
    feeAmount,
    payableAmount,
    payStatus: Number(row.pay_status ?? 0),
    payAmount,
    unpaidAmount: roundMoney(Math.max(0, payableAmount - payAmount)),
    payDate: row.pay_date == null ? null : String(row.pay_date),
    payMethod: row.pay_method == null ? null : String(row.pay_method),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
    /** 确认开单的时间；草稿和这一列上线前开的单是空串 */
    openedAt: String(row.opened_at ?? ''),
    /** 作废时间；没作废是空串 */
    voidedAt: String(row.voided_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

export function rowToPurchaseOrderFee(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    orderId: Number(row.order_id ?? 0),
    name: String(row.name ?? ''),
    amount: roundMoney(Number(row.amount ?? 0)),
    remark: String(row.remark ?? ''),
  }
}

export function rowToPurchasePickup(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    recordId: Number(row.record_id ?? 0),
    date: String(row.date ?? ''),
    qty: Number(row.qty ?? 0),
    remark: String(row.remark ?? ''),
    /** 同一次提交的流水同一个值；老流水没有，用 p<id> 让它自成一批 */
    batchKey: String(row.batch_key ?? '') || `p${Number(row.id)}`,
    createdAt: String(row.created_at ?? ''),
  }
}
