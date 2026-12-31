/**
 * 进货记录（purchase_records）与采购看板统计。
 *
 * 注意：进货记录**不会**自动生成欠款账本或欠款流水（见 db.ts 中那段被禁用的
 * migrateDebtFromPurchaseRecords）。本模块不引用 account / debt / deposit 任何符号。
 */
import {
  type PurchaseFilters,
  type PurchaseInput,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  readNullableNumber,
  readNullableString,
  readNumber,
  readOptionalStatus,
  readPositiveNumber,
} from './core'
import {
  lookupGoodsSpecUnit,
} from './goods'
import {
  hasReceivedStock,
  syncInboundStatus,
} from './inboundStatus'
import {
  writeLog,
} from './log'
import { findLinkedPurchaseAccountEntry, guardLinkedPurchaseUpdate } from './money/accountExpenses'
import { assertPurchasePaymentPermission } from './permission'
import { purchasePaymentSourcesSqlForEntry } from './money/purchaseOrderPayments'
import { isPurchasePaymentDiffReason } from '../../src/domain/accountExpense'
import { storedColorCode } from './stockAlertRules'
import { getStockNegativePolicy, resolveWarehouseId } from './stock'

/**
 * 已入库或已付款后**不能再改**的业务字段：日期、商品、编号、规格、单位、色号、数量、供应商、单价、小计。
 * · 已入库：库存流水已经按原值记过账，改了会与库存对不上（要更正走采购退货或红冲）。
 * · 已付款：结算金额与凭证已锁定（要改核心字段需先撤销付款）。
 *
 * 收货地址、备注说明始终允许修改；付款字段仍由付款权限与每日流水关联守卫单独控制。
 */
const LOCKED_AFTER_RECEIPT: Array<{ column: string; label: string; kind: 'text' | 'number' | 'color' }> = [
  { column: 'date', label: '进货日期', kind: 'text' },
  { column: 'goods_id', label: '商品', kind: 'number' },
  { column: 'code', label: '编号', kind: 'text' },
  { column: 'spec', label: '规格', kind: 'text' },
  { column: 'unit', label: '单位', kind: 'text' },
  { column: 'color_code', label: '色号', kind: 'color' },
  { column: 'qty', label: '数量', kind: 'number' },
  { column: 'supplier_id', label: '供应商', kind: 'number' },
  { column: 'supplier_name', label: '供应商', kind: 'text' },
  { column: 'price', label: '单价', kind: 'number' },
  { column: 'subtotal', label: '小计', kind: 'number' },
]

/**
 * 被驳回的记录，改了这些字段才算「修正过」，才回到待审核。
 * 只改付款状态、备注、地址不算——否则标一下「已付款」或改个备注就会让它原样回到队列。
 */
const CORRECTION_COLUMNS = new Set(LOCKED_AFTER_RECEIPT.map(item => item.column))

/** 前端提交整行时会把没改的字段也带上，所以按值比较，而不是看字段有没有出现 */
function sameValue(kind: 'text' | 'number' | 'color', before: unknown, after: unknown) {
  if (kind === 'number') return Number(before ?? 0) === Number(after ?? 0)
  if (kind === 'color') {
    // 色号留空即 DF（哨兵批次），两种写法是同一个值
    const norm = (value: unknown) => String(value ?? '').trim() || 'DF'
    return norm(before) === norm(after)
  }
  return String(before ?? '').trim() === String(after ?? '').trim()
}

/** 若调货记录是通过每日流水「货款」登记付款/退款的，取对应流水日期（否则为 NULL）。 */
const LINKED_ACCOUNT_DATE_SQL = `COALESCE(
  (SELECT ae.date FROM account_entry_purchase_items aepi JOIN account_entries ae ON ae.id = aepi.entry_id WHERE aepi.purchase_record_id = pr.id LIMIT 1),
  (SELECT ae.date FROM account_entries ae WHERE ae.purchase_record_id = pr.id LIMIT 1)
)`

export function getPurchases(db: AppDatabase, filters: PurchaseFilters = {}) {
  const pageSize = filters.pageSize ?? 50
  const page = filters.page ?? 1
  const offset = (page - 1) * pageSize
  const limit = pageSize

  // 备货型明细行（order_id 非空）只在采购单视图里出现，不混进直发进货列表。
  let sql = `
    SELECT pr.*, s.type AS supplier_type, g.spec_id AS goods_spec_id,
      ${LINKED_ACCOUNT_DATE_SQL} AS linked_account_date
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    LEFT JOIN goods g ON g.id = pr.goods_id
    WHERE pr.order_id IS NULL`
  let countSql = `
    SELECT COUNT(*) AS total
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    WHERE pr.order_id IS NULL`
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)
  const stockStatus = readOptionalStatus(filters.stockStatus)
  // 审核状态：表格快选「待审核」按它筛，不按录入时的 stock_status（待审核的进货行 stock_status 还是 0）
  const submitStatus = readPositiveNumber(filters.submitStatus)
  const payStatus = readOptionalStatus(filters.payStatus)
  const warehouseId = readPositiveNumber(filters.warehouseId)

  if (warehouseId) {
    sql += ' AND pr.warehouse_id = ?'
    countSql += ' AND pr.warehouse_id = ?'
    params.push(warehouseId)
  }
  if (filters.dateFrom) {
    sql += ' AND pr.date >= ?'
    countSql += ' AND pr.date >= ?'
    params.push(filters.dateFrom)
  }
  if (filters.dateTo) {
    sql += ' AND pr.date <= ?'
    countSql += ' AND pr.date <= ?'
    params.push(filters.dateTo)
  }
  if (supplierId) {
    sql += ' AND pr.supplier_id = ?'
    countSql += ' AND pr.supplier_id = ?'
    params.push(supplierId)
  }
  if (filters.supplierName?.trim()) {
    sql += ' AND TRIM(pr.supplier_name) = ?'
    countSql += ' AND TRIM(pr.supplier_name) = ?'
    params.push(filters.supplierName.trim())
  }
  if (stockStatus !== undefined) {
    sql += ' AND pr.stock_status = ?'
    countSql += ' AND pr.stock_status = ?'
    params.push(stockStatus)
  }
  // 调货记录只留两个状态（2026-10-14）：2 = 已入库，含进销存上线前的历史记录（9）；1 = 待审核，其余还没过账的都算
  if (submitStatus) {
    const clause = submitStatus === 2 ? ' AND pr.submit_status IN (2, 9)' : ' AND pr.submit_status NOT IN (2, 9)'
    sql += clause
    countSql += clause
  }
  if (payStatus !== undefined) {
    sql += ' AND pr.pay_status = ?'
    countSql += ' AND pr.pay_status = ?'
    params.push(payStatus)
  }
  if (filters.qtyDirection === 'in') {
    sql += ' AND pr.qty > 0'
    countSql += ' AND pr.qty > 0'
  }
  if (filters.qtyDirection === 'out') {
    sql += ' AND pr.qty < 0'
    countSql += ' AND pr.qty < 0'
  }
  if (filters.search) {
    const clause = ' AND (pr.code LIKE ? OR pr.spec LIKE ? OR pr.supplier_name LIKE ? OR pr.address LIKE ? OR pr.remark LIKE ?)'
    sql += clause
    countSql += clause
    params.push(...Array(5).fill(`%${filters.search}%`))
  }

  const total = (db.prepare(countSql).get(...params) as { total: number }).total
  const rows = (db.prepare(`${sql} ORDER BY pr.date DESC, pr.id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as Record<string, unknown>[])
    .map(rowToPurchase)
  return { rows, total, page, pageSize }
}

/** Supplier summaries and candidates include transfers and whole unpaid purchase orders. */
export function getPurchasePaymentCandidates(db: AppDatabase, filters: PurchaseFilters = {}) {
  const pageSize = filters.pageSize ?? 50
  const page = filters.page ?? 1
  const offset = (page - 1) * pageSize
  const warehouseId = readPositiveNumber(filters.warehouseId)
  const includeEntrySyncKey = String(filters.includeEntrySyncKey ?? '').trim()

  const { sql: sourcesInnerSql, params: sourceParams } = purchasePaymentSourcesSqlForEntry(includeEntrySyncKey)
  const baseParams: unknown[] = [...sourceParams]
  const sourceSql = `(${sourcesInnerSql})`
  let baseWhere = ' WHERE 1=1'
  if (warehouseId) {
    baseWhere += ' AND pr.warehouse_id = ?'
    baseParams.push(warehouseId)
  }
  if (includeEntrySyncKey) {
    baseWhere += ` AND (pr.pay_status = 0
      OR EXISTS (
        SELECT 1 FROM account_entry_purchase_order_items i
        JOIN account_entries ae ON ae.id = i.entry_id
        WHERE i.purchase_order_id = pr.purchase_order_id AND ae.sync_key = ?
      )
      OR EXISTS (
        SELECT 1 FROM account_entry_purchase_items aepi
        JOIN account_entries ae ON ae.id = aepi.entry_id
        WHERE aepi.purchase_record_id = pr.id AND ae.sync_key = ?
      )
      OR EXISTS (
        SELECT 1 FROM account_entries ae
        WHERE ae.purchase_record_id = pr.id AND ae.sync_key = ?
      ))`
    baseParams.push(includeEntrySyncKey, includeEntrySyncKey, includeEntrySyncKey)
    baseWhere += ` AND (pr.purchase_order_id IS NULL OR pr.subtotal > 0 OR EXISTS (
      SELECT 1 FROM account_entry_purchase_order_items i
      JOIN account_entries ae ON ae.id = i.entry_id
      WHERE i.purchase_order_id = pr.purchase_order_id AND ae.sync_key = ?
    ))`
    baseParams.push(includeEntrySyncKey)
  } else {
    baseWhere += ' AND pr.pay_status = 0'
    baseWhere += ' AND (pr.purchase_order_id IS NULL OR pr.subtotal > 0)'
  }

  const summaryRows = db.prepare(`
    SELECT
      TRIM(pr.supplier_name) AS name,
      SUM(CASE WHEN pr.qty > 0 THEN 1 ELSE 0 END) AS payCount,
      SUM(CASE WHEN pr.qty < 0 THEN 1 ELSE 0 END) AS refundCount,
      COALESCE(SUM(CASE WHEN pr.qty > 0 THEN ABS(pr.subtotal) ELSE 0 END), 0) AS payDue,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN ABS(pr.subtotal) ELSE 0 END), 0) AS refundDue,
      MAX(pr.date) AS latestDate,
      COUNT(*) AS totalCount
    FROM ${sourceSql} pr
    ${baseWhere} AND TRIM(pr.supplier_name) <> ''
    GROUP BY TRIM(pr.supplier_name)
    ORDER BY latestDate DESC, totalCount DESC, name COLLATE NOCASE
  `).all(...baseParams) as Array<Record<string, unknown>>

  const supplierSummaries = summaryRows.map(row => ({
    name: String(row.name ?? ''),
    payCount: Number(row.payCount ?? 0),
    refundCount: Number(row.refundCount ?? 0),
    payDue: Math.round(Number(row.payDue ?? 0) * 100) / 100,
    refundDue: Math.round(Number(row.refundDue ?? 0) * 100) / 100,
    latestDate: String(row.latestDate ?? ''),
    totalCount: Number(row.totalCount ?? 0),
  }))

  let where = baseWhere
  const params = [...baseParams]
  if (filters.supplierName?.trim()) {
    where += ' AND TRIM(pr.supplier_name) = ?'
    params.push(filters.supplierName.trim())
  }
  if (filters.qtyDirection === 'in') where += ' AND pr.qty > 0'
  if (filters.qtyDirection === 'out') where += ' AND pr.qty < 0'
  if (filters.search) {
    where += ` AND (pr.code LIKE ? OR pr.spec LIKE ? OR pr.supplier_name LIKE ? OR pr.address LIKE ? OR pr.remark LIKE ?
      OR EXISTS (SELECT 1 FROM purchase_records line WHERE line.order_id = pr.purchase_order_id AND (line.code LIKE ? OR line.spec LIKE ?)))`
    params.push(...Array(7).fill(`%${filters.search}%`))
  }

  const total = (db.prepare(`SELECT COUNT(*) AS total FROM ${sourceSql} pr ${where}`).get(...params) as { total: number }).total
  const rows = (db.prepare(`
    SELECT pr.*, s.type AS supplier_type, g.spec_id AS goods_spec_id
    FROM ${sourceSql} pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    LEFT JOIN goods g ON g.id = pr.goods_id
    ${where}
    ORDER BY pr.date DESC, pr.id DESC LIMIT ? OFFSET ?
  `).all(...params, pageSize, offset) as Record<string, unknown>[]).map(rowToPurchase)

  return { rows, total, page, pageSize, suppliers: supplierSummaries.map(s => s.name), supplierSummaries }
}

export interface LastPurchasePrice {
  price: number | null
  date: string | null
  recordId: number | null
}

/**
 * 查询该型号上一次实际录入的调货单价（供新增调货记录自动带出默认单价，不再使用商品资料单价）。
 *
 * · 只取直发调货记录（`order_id IS NULL`）且正向进货（`qty > 0`、`price > 0`），按 `date DESC, id DESC` 取最近一条；
 * · 不按色号、仓库过滤：同型号进价不随色号批次或存放仓库变化；
 * · 优先按 `goods_id` 精确匹配；若未命中，仅在历史未挂档案或原档案已删/合并的行中按编号（及兼容供货商）回退查找，
 *   避免同编号不同供货商的在用商品互相串价；
 * · 查不到返回 `price: null`，由前端留空手填，不回退到商品资料单价。
 */
export function getLastPurchasePrice(
  db: AppDatabase,
  params: { goodsId?: unknown; code?: unknown; excludeId?: unknown } = {},
): LastPurchasePrice {
  const goodsId = readPositiveNumber(params.goodsId) ?? 0
  const excludeId = readPositiveNumber(params.excludeId) ?? 0
  let code = String(params.code ?? '').trim()
  let supplierId = 0

  if (goodsId > 0) {
    const goods = db.prepare('SELECT code, supplier_id FROM goods WHERE id = ?')
      .get(goodsId) as { code?: string; supplier_id?: number } | undefined
    if (goods) {
      if (!code) code = String(goods.code ?? '').trim()
      supplierId = readPositiveNumber(goods.supplier_id) ?? 0
    }

    const row = db.prepare(`
      SELECT id, date, price
      FROM purchase_records
      WHERE order_id IS NULL
        AND qty > 0
        AND price > 0
        AND goods_id = ?
        ${excludeId > 0 ? 'AND id <> ?' : ''}
      ORDER BY date DESC, id DESC
      LIMIT 1
    `).get(...(excludeId > 0 ? [goodsId, excludeId] : [goodsId])) as { id: number; date: string; price: number } | undefined

    if (row) {
      return {
        price: Number(row.price),
        date: String(row.date ?? ''),
        recordId: Number(row.id),
      }
    }
  }

  if (code) {
    const queryParams: unknown[] = [code]
    let supplierClause = ''
    if (supplierId > 0) {
      supplierClause = 'AND (pr.supplier_id = ? OR pr.supplier_id = 0)'
      queryParams.push(supplierId)
    }
    let excludeClause = ''
    if (excludeId > 0) {
      excludeClause = 'AND pr.id <> ?'
      queryParams.push(excludeId)
    }
    const orphanClause = goodsId > 0
      ? 'AND (pr.goods_id = 0 OR NOT EXISTS (SELECT 1 FROM goods g WHERE g.id = pr.goods_id))'
      : ''

    const fallbackRow = db.prepare(`
      SELECT pr.id, pr.date, pr.price
      FROM purchase_records pr
      WHERE pr.order_id IS NULL
        AND pr.qty > 0
        AND pr.price > 0
        AND LOWER(TRIM(pr.code)) = LOWER(?)
        ${orphanClause}
        ${supplierClause}
        ${excludeClause}
      ORDER BY pr.date DESC, pr.id DESC
      LIMIT 1
    `).get(...queryParams) as { id: number; date: string; price: number } | undefined

    if (fallbackRow) {
      return {
        price: Number(fallbackRow.price),
        date: String(fallbackRow.date ?? ''),
        recordId: Number(fallbackRow.id),
      }
    }
  }

  return { price: null, date: null, recordId: null }
}

export function getPurchaseAddresses(db: AppDatabase, query?: unknown) {
  const q = String(query ?? '').trim()
  if (q) {
    return (db.prepare(`
      SELECT address, MAX(date) AS last_used, COUNT(*) AS uses
      FROM purchase_records
      WHERE address <> '' AND address LIKE ?
      GROUP BY address
      ORDER BY last_used DESC, uses DESC
      LIMIT 50
    `).all(`%${q}%`) as { address: string }[]).map(row => row.address)
  }
  return (db.prepare(`
    SELECT address, MAX(date) AS last_used, COUNT(*) AS uses
    FROM purchase_records
    WHERE address <> ''
    GROUP BY address
    ORDER BY last_used DESC, uses DESC
    LIMIT 50
  `).all() as { address: string }[]).map(row => row.address)
}

export function getDashboardStats(db: AppDatabase, filters: PurchaseFilters = {}) {
  const now = new Date()
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`

  let where = ' WHERE pr.order_id IS NULL'
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)
  const stockStatus = readOptionalStatus(filters.stockStatus)
  // 审核状态：表格快选「待审核」按它筛，不按录入时的 stock_status（待审核的进货行 stock_status 还是 0）
  const submitStatus = readPositiveNumber(filters.submitStatus)
  const payStatus = readOptionalStatus(filters.payStatus)
  const warehouseId = readPositiveNumber(filters.warehouseId)

  if (warehouseId) {
    where += ' AND pr.warehouse_id = ?'
    params.push(warehouseId)
  }
  if (filters.dateFrom) {
    where += ' AND pr.date >= ?'
    params.push(filters.dateFrom)
  }
  if (filters.dateTo) {
    where += ' AND pr.date <= ?'
    params.push(filters.dateTo)
  }
  if (supplierId) {
    where += ' AND pr.supplier_id = ?'
    params.push(supplierId)
  }
  if (stockStatus !== undefined) {
    where += ' AND pr.stock_status = ?'
    params.push(stockStatus)
  }
  if (submitStatus) {
    where += submitStatus === 2 ? ' AND pr.submit_status IN (2, 9)' : ' AND pr.submit_status NOT IN (2, 9)'
  }
  if (payStatus !== undefined) {
    where += ' AND pr.pay_status = ?'
    params.push(payStatus)
  }
  if (filters.qtyDirection === 'in') {
    where += ' AND pr.qty > 0'
  }
  if (filters.qtyDirection === 'out') {
    where += ' AND pr.qty < 0'
  }
  if (filters.search) {
    where += ' AND (pr.code LIKE ? OR pr.spec LIKE ? OR pr.supplier_name LIKE ? OR pr.address LIKE ? OR pr.remark LIKE ?)'
    params.push(...Array(5).fill(`%${filters.search}%`))
  }

  const hasDateFilter = Boolean(filters.dateFrom || filters.dateTo)

  const statsSql = `
    SELECT
      COALESCE(SUM(CASE WHEN ${hasDateFilter ? '1=1' : 'pr.date >= ?'} AND pr.qty > 0 THEN pr.subtotal ELSE 0 END), 0) AS monthlyAmount,
      SUM(CASE WHEN pr.stock_status = 0 THEN 1 ELSE 0 END) AS unstockedCount,
      SUM(CASE WHEN pr.stock_status = 1 THEN 1 ELSE 0 END) AS uninvoicedCount,
      COALESCE(SUM(CASE WHEN pr.pay_status = 0 AND pr.qty > 0 THEN pr.subtotal ELSE 0 END), 0) AS unpaidAmount,
      COUNT(DISTINCT CASE WHEN pr.pay_status = 0 AND pr.qty > 0 THEN pr.supplier_id END) AS unpaidSupplierCount,
      COUNT(*) AS totalRecords,
      SUM(CASE WHEN ${hasDateFilter ? '1=1' : 'pr.date >= ?'} AND pr.qty > 0 THEN 1 ELSE 0 END) AS monthlyRecords,
      COALESCE(SUM(CASE WHEN pr.qty < 0 AND pr.pay_status = 0 THEN ABS(pr.subtotal) ELSE 0 END), 0) AS unrefundedAmount,
      COALESCE(SUM(CASE WHEN pr.qty < 0 AND pr.pay_status = 0 THEN 1 ELSE 0 END), 0) AS unrefundedCount,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN ABS(pr.subtotal) ELSE 0 END), 0) AS totalReturnAmount,
      COALESCE(SUM(CASE WHEN pr.qty < 0 THEN 1 ELSE 0 END), 0) AS totalReturnCount
    FROM purchase_records pr
    ${where}
  `

  const statsParams = hasDateFilter ? params : [monthStart, monthStart, ...params]
  const row = db.prepare(statsSql).get(...statsParams) as {
    monthlyAmount: number | null
    unstockedCount: number | null
    uninvoicedCount: number | null
    unpaidAmount: number | null
    unpaidSupplierCount: number | null
    totalRecords: number | null
    monthlyRecords: number | null
    unrefundedAmount: number | null
    unrefundedCount: number | null
    totalReturnAmount: number | null
    totalReturnCount: number | null
  }

  // Top 3 suppliers in this filtered period
  const topSuppliersSql = `
    SELECT COALESCE(s.name, pr.supplier_name) AS supplier, COALESCE(SUM(pr.subtotal), 0) AS amount
    FROM purchase_records pr
    LEFT JOIN suppliers s ON pr.supplier_id = s.id
    ${where} ${where.includes('pr.qty') ? '' : 'AND pr.qty > 0'}
    GROUP BY COALESCE(s.name, pr.supplier_name)
    HAVING amount > 0
    ORDER BY amount DESC
    LIMIT 3
  `
  const topSuppliers = (db.prepare(topSuppliersSql).all(...params) as { supplier: string; amount: number }[])
    .filter(item => item.supplier && item.amount > 0)

  return {
    monthlyAmount: row.monthlyAmount ?? 0,
    unstockedCount: row.unstockedCount ?? 0,
    uninvoicedCount: row.uninvoicedCount ?? 0,
    unpaidAmount: row.unpaidAmount ?? 0,
    unpaidSupplierCount: row.unpaidSupplierCount ?? 0,
    totalRecords: row.totalRecords ?? 0,
    monthlyRecords: row.monthlyRecords ?? 0,
    unrefundedAmount: row.unrefundedAmount ?? 0,
    unrefundedCount: row.unrefundedCount ?? 0,
    totalReturnAmount: row.totalReturnAmount ?? 0,
    totalReturnCount: row.totalReturnCount ?? 0,
    topSuppliers,
  }
}

/** Recording a return does not post stock: check the code total in its warehouse, across batches. */
function assertReturnStockAvailable(
  db: AppDatabase,
  input: ReturnType<typeof normalizePurchaseInput>,
  warehouseId: number,
  confirmed: unknown,
) {
  if (input.qty >= 0) return
  const policy = getStockNegativePolicy(db)
  if (policy === 'OFF') return
  const row = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_balances
    WHERE goods_id = ? AND warehouse_id = ?
  `).get(input.goodsId, warehouseId) as { qty: number }
  const availableQty = Math.round(Number(row.qty) * 10000) / 10000
  const returnQty = Math.round(Math.abs(input.qty) * 10000) / 10000
  if (availableQty >= returnQty) return
  if (policy === 'WARN' && confirmed === true) return

  const detail = `编号 ${input.code} 当前仓库库存 ${availableQty}${input.unit}，本次退货 ${returnQty}${input.unit}，库存不足。`
  const error = createValidationError(
    detail + (policy === 'FORBID'
      ? '负库存规则为「严格禁止」，不能保存，请减少退货数量或先补充库存。'
      : '负库存规则为「警告放行」，请确认是否仍要保存。'),
    { goodsId: input.goodsId, code: input.code, warehouseId, availableQty, returnQty, unit: input.unit, policy },
  )
  error.code = policy === 'FORBID' ? 'PURCHASE_RETURN_STOCK_INSUFFICIENT' : 'PURCHASE_RETURN_STOCK_CONFIRM_REQUIRED'
  if (policy === 'WARN') error.statusCode = 409
  throw error
}

export function createPurchase(db: AppDatabase, data: PurchaseInput) {
  const createTx = db.transaction((input: PurchaseInput) => {
    const clean = normalizePurchaseInput(input, true)
    if (clean.payStatus !== 0 || clean.payAmount != null || clean.payDate || clean.payMethod) assertPurchasePaymentPermission(db)
    clean.colorCode = storedColorCode(db, clean.colorCode)
    const subtotal = clean.qty * clean.price
    const warehouseId = resolveWarehouseId(db, input.warehouseId)
    assertReturnStockAvailable(db, clean, warehouseId, input.confirmStockShortage)
    const result = db.prepare(`
      INSERT INTO purchase_records
        (date, goods_id, code, spec, spec_unit, color_code, unit, qty, supplier_id, supplier_name, price, subtotal,
         stock_status, pay_status, pay_amount, pay_date, pay_method, address, remark, warehouse_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      clean.date, clean.goodsId, clean.code, clean.spec, lookupGoodsSpecUnit(db, clean.goodsId),
      clean.colorCode, clean.unit,
      clean.qty, clean.supplierId, clean.supplierName, clean.price, subtotal,
      clean.stockStatus, clean.payStatus, clean.payAmount, clean.payDate, clean.payMethod,
      clean.address, clean.remark, warehouseId,
    )
    const newId = Number(result.lastInsertRowid)
    // 没有「提交」这一步：有可入库量就直接进待入库审核队列
    syncInboundStatus(db, newId)
    const row = getPurchaseRow(db, newId)
    writeLog(
      db,
      `新增进货记录：编号 <strong>${escapeHtml(clean.code)}</strong>，规格 ${escapeHtml(clean.spec)}，数量 ${clean.qty}，供应商 ${escapeHtml(clean.supplierName)}`,
      'purchase',
    )
    return rowToPurchase(row)
  })
  return createTx(data)
}

/**
 * 采购单的明细行（备货型，order_id 非空）只能在采购单里操作：已开单的采购单锁定（2026-10-14 用户定），
 * 不能绕过采购单从进货记录接口单改、单删
 */
function assertNotOrderLine(row: { order_id?: unknown; code?: unknown }) {
  if (row.order_id == null) return
  throw createValidationError(`编号 ${String(row.code ?? '')} 是采购单的明细，已开单的采购单不能修改、删除明细，只能登记提货`)
}

const PURCHASE_PAYMENT_FIELDS: Array<[keyof PurchaseInput, string, (value: unknown) => unknown]> = [
  ['payStatus', 'pay_status', value => readOptionalStatus(value) ?? 0],
  ['payAmount', 'pay_amount', readNullableNumber],
  ['payDate', 'pay_date', readNullableString],
  ['payMethod', 'pay_method', readNullableString],
]

export function updatePurchase(db: AppDatabase, id: number, data: PurchaseInput) {
  const updateTx = db.transaction((purchaseId: number, input: PurchaseInput) => {
    const before = getPurchaseRow(db, purchaseId)
    assertNotOrderLine(before)
    if (PURCHASE_PAYMENT_FIELDS.some(([key, column, normalize]) => input[key] !== undefined && normalize(input[key]) !== normalize(before[column]))) {
      assertPurchasePaymentPermission(db)
    }
    guardLinkedPurchaseUpdate(db, before, input as Record<string, unknown>)
    const fields: string[] = []
    const params: unknown[] = []
    const map: Array<[keyof PurchaseInput, string, (value: unknown) => unknown]> = [
      ['date', 'date', value => String(value ?? '').trim()],
      ['goodsId', 'goods_id', value => readPositiveNumber(value) ?? 0],
      ['code', 'code', value => String(value ?? '').trim()],
      ['spec', 'spec', value => String(value ?? '').trim()],
      ['colorCode', 'color_code', value => storedColorCode(db, value)],
      ['unit', 'unit', value => String(value ?? '').trim()],
      ['qty', 'qty', readNumber],
      ['supplierId', 'supplier_id', value => readPositiveNumber(value) ?? 0],
      ['supplierName', 'supplier_name', value => String(value ?? '').trim()],
      ['price', 'price', readNumber],
      ['subtotal', 'subtotal', readNumber],
      ['stockStatus', 'stock_status', value => readOptionalStatus(value) ?? 0],
      ...PURCHASE_PAYMENT_FIELDS,
      ['address', 'address', value => String(value ?? '').trim()],
      ['remark', 'remark', value => String(value ?? '').trim()],
    ]

    const changed = new Map<string, unknown>()
    for (const [key, column, normalize] of map) {
      if (input[key] !== undefined) {
        const value = normalize(input[key])
        fields.push(`${column} = ?`)
        params.push(value)
        changed.set(column, value)
      }
    }

    /* 已入库或已付款的记录锁住核心业务字段，仅允许修改收货地址和备注说明（付款字段另受权限/流水守卫控制）。
       前端编辑区已锁定这些控件，后端必须再挡一次，防止绕过界面篡改数据。 */
    const lockedViolations = () => LOCKED_AFTER_RECEIPT.filter(item =>
      changed.has(item.column) && !sameValue(item.kind, before[item.column], changed.get(item.column)),
    )
    if (hasReceivedStock(before)) {
      const violated = lockedViolations()
      if (violated.length > 0) {
        const labels = [...new Set(violated.map(item => item.label))].join('、')
        throw createValidationError(
          `编号 ${String(before.code ?? '')} 已入库，${labels}不能再修改——库存已经按原值记过账了，仅允许修改收货地址和备注说明。`
          + '如需更正请走采购退货或红冲。',
        )
      }
    }
    if (Number(before.pay_status ?? 0) === 1) {
      const violated = lockedViolations()
      if (violated.length > 0) {
        const labels = [...new Set(violated.map(item => item.label))].join('、')
        const payLabel = Number(before.qty ?? 0) < 0 ? '已退款' : '已付款'
        throw createValidationError(
          `编号 ${String(before.code ?? '')} ${payLabel}，${labels}不能再修改，仅允许修改收货地址和备注说明。如需修改请先撤销${Number(before.qty ?? 0) < 0 ? '退款' : '付款'}。`,
        )
      }
    }

    // 被驳回的记录改了关键字段才算修正过，才回到待审核
    const corrected = [...changed.keys()].some(column => {
      if (!CORRECTION_COLUMNS.has(column)) return false
      const kind = LOCKED_AFTER_RECEIPT.find(item => item.column === column)?.kind
        ?? (column === 'price' ? 'number' : 'text')
      return !sameValue(kind, before[column], changed.get(column))
    })
    // 换了编号就换了商品，规格单位快照要跟着重取；spec 文本单独改不影响这一列。
    if (input.goodsId !== undefined) {
      fields.push('spec_unit = ?')
      params.push(lookupGoodsSpecUnit(db, input.goodsId))
    }
    if ((input.qty !== undefined || input.price !== undefined) && input.subtotal === undefined) {
      const qty = input.qty !== undefined ? readNumber(input.qty) : Number(before.qty ?? 0)
      const price = input.price !== undefined ? readNumber(input.price) : Number(before.price ?? 0)
      fields.push('subtotal = ?')
      params.push(qty * price)
    }
    if (input.payStatus !== undefined && (readOptionalStatus(input.payStatus) ?? 0) === 0) {
      fields.push("pay_diff_reason = ''", "pay_diff_note = ''")
    }
    if (fields.length === 0) return rowToPurchase(before)

    params.push(purchaseId)
    db.prepare(`UPDATE purchase_records SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    // 已入库并进入调货开单追踪池的记录，修改收货地址时同步更新追踪池展示地址
    if (changed.has('address') && !sameValue('text', before.address, changed.get('address'))) {
      db.prepare('UPDATE direct_track_pool SET address = ? WHERE record_id = ?').run(changed.get('address'), purchaseId)
    }
    // 数量变了可入库量就变了；被驳回的记录修正后回到待审核
    syncInboundStatus(db, purchaseId, corrected)
    const after = getPurchaseRow(db, purchaseId)
    writePurchaseUpdateLog(db, before, after)
    return rowToPurchase(after)
  })
  return updateTx(id, data)
}

export function deletePurchase(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((purchaseId: number) => {
    const linkedEntry = findLinkedPurchaseAccountEntry(db, purchaseId)
    if (linkedEntry) {
      const ledgerRef = linkedEntry.date ? `每日流水（${linkedEntry.date}）` : '每日流水'
      throw createValidationError(`此调货已关联${ledgerRef}「货款」流水，请先在每日流水中撤销付款`)
    }
    const row = db.prepare(`
      SELECT date, supplier_name, code, spec, qty, received_qty, submit_status, pay_status, order_id
      FROM purchase_records WHERE id = ?
    `).get(purchaseId) as {
      date: string; supplier_name: string; code: string; spec?: string
      qty?: number; received_qty?: number; submit_status?: number; pay_status?: number; order_id?: number | null
    } | undefined
    if (!row) throw createValidationError(`进货记录不存在（ID:${purchaseId}）`)
    assertNotOrderLine(row)
    // 已入库的记录删掉，库存里那批货就没了来源——流水还在，单据却找不到了
    if (hasReceivedStock(row)) {
      throw createValidationError(
        `编号 ${row.code} 已入库，不能删除——库存已经按它记过账了。如需更正请走采购退货或红冲。`,
      )
    }
    if (Number(row.pay_status ?? 0) === 1) {
      const isReturn = Number(row.qty ?? 0) < 0
      throw createValidationError(
        `编号 ${row.code} ${isReturn ? '已退款' : '已付款'}，不能删除。请先撤销${isReturn ? '退款' : '付款'}。`,
      )
    }
    // 入过库但已红冲的调货记录：原入库单与红冲单已保存完整快照，恢复未入库且未付款后允许删除
    db.prepare('DELETE FROM purchase_records WHERE id = ?').run(purchaseId)
    writeLog(
      db,
      `删除进货记录：${escapeHtml(row.date)} <strong>${escapeHtml(row.code)}</strong>，${escapeHtml(row.spec ?? '')}，${escapeHtml(row.supplier_name ?? '')}`,
      'purchase',
    )
  })
  deleteTx(id)
}

export function getPurchaseRow(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT pr.*, s.type AS supplier_type, g.spec_id AS goods_spec_id,
      ${LINKED_ACCOUNT_DATE_SQL} AS linked_account_date
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    LEFT JOIN goods g ON g.id = pr.goods_id
    WHERE pr.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`进货记录不存在（ID:${id}）`)
  return row
}

/** 单条进货记录。待入库审核页「到进货管理修改」按 id 打开编辑时用 */
export function getPurchase(db: AppDatabase, id: number) {
  return rowToPurchase(getPurchaseRow(db, id))
}

export function rowToPurchase(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    ...(row.purchase_order_id == null ? {} : { purchaseOrderId: Number(row.purchase_order_id) }),
    orderId: row.order_id == null ? null : Number(row.order_id),
    date: String(row.date ?? ''),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    // 下单当时的快照，不再随商品档案变
    specUnit: String(row.spec_unit ?? ''),
    // 色号（批次号）：同编号不同色号有色差，是这一笔进货的事实，不来自商品档案
    colorCode: String(row.color_code ?? ''),
    // 该编号当前绑定的规格（0 = 跟随尺寸默认）。换算显示用，不是单据事实，见备忘录 4.3
    goodsSpecId: Number(row.goods_spec_id ?? 0),
    unit: String(row.unit ?? ''),
    qty: Number(row.qty ?? 0),
    pickedQty: Number(row.picked_qty ?? 0),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    supplierType: row.supplier_type == null ? null : String(row.supplier_type),
    price: Number(row.price ?? 0),
    subtotal: Number(row.subtotal ?? 0),
    feeRate: Number(row.fee_rate ?? 0),
    feeUnit: String(row.fee_unit ?? ''),
    feeAmount: Number(row.fee_amount ?? 0),
    stockStatus: Number(row.stock_status ?? 0),
    // ── M2 入库审核流 ──
    // 0草稿 1待审核 2已入库 3已驳回 9历史冻结（进销存上线前的存量记录）
    submitStatus: Number(row.submit_status ?? 0),
    receivedQty: Number(row.received_qty ?? 0),
    submittedBy: Number(row.submitted_by ?? 0),
    submittedAt: String(row.submitted_at ?? ''),
    rejectReason: String(row.reject_reason ?? ''),
    /** 「这批货是哪个客户要的」——address 是线索，绑定后以这个外键为准 */
    intendedLedgerId: row.intended_ledger_id == null ? null : Number(row.intended_ledger_id),
    /** 进哪个仓库（录入时的当前仓库；备货型照抄采购单） */
    warehouseId: Number(row.warehouse_id ?? 0),
    paymentVersion: Number(row.payment_version ?? 1),
    payStatus: Number(row.pay_status ?? 0),
    payAmount: row.pay_amount == null ? null : Number(row.pay_amount),
    payDate: row.pay_date == null ? null : String(row.pay_date),
    payMethod: row.pay_method == null ? null : String(row.pay_method),
    payDiffReason: isPurchasePaymentDiffReason(row.pay_diff_reason) ? row.pay_diff_reason : '',
    payDiffNote: isPurchasePaymentDiffReason(row.pay_diff_reason) && row.pay_diff_reason === 'OTHER'
      ? String(row.pay_diff_note ?? '').trim()
      : '',
    payLinkedAccountDate: row.linked_account_date ? String(row.linked_account_date) : null,
    ...(row.order_payable_amount == null ? {} : { orderPayableAmount: Number(row.order_payable_amount) }),
    address: String(row.address ?? ''),
    remark: String(row.remark ?? ''),
  }
}

export function normalizePurchaseInput(data: PurchaseInput, requireDate: boolean) {
  const date = String(data.date ?? '').trim()
  const code = String(data.code ?? '').trim()
  if (requireDate && !date) throw createValidationError('进货日期不能为空')
  if (!code) throw createValidationError('商品编号不能为空')
  return {
    date,
    goodsId: readPositiveNumber(data.goodsId) ?? 0,
    code,
    spec: String(data.spec ?? '').trim(),
    // 色号是选填的：很多货没有色号，留空是常态，不做任何校验
    colorCode: String(data.colorCode ?? '').trim(),
    unit: String(data.unit ?? '').trim(),
    qty: readNumber(data.qty),
    supplierId: readPositiveNumber(data.supplierId) ?? 0,
    supplierName: String(data.supplierName ?? '').trim(),
    price: readNumber(data.price),
    stockStatus: readOptionalStatus(data.stockStatus) ?? 0,
    payStatus: readOptionalStatus(data.payStatus) ?? 0,
    payAmount: readNullableNumber(data.payAmount),
    payDate: readNullableString(data.payDate),
    payMethod: readNullableString(data.payMethod),
    address: String(data.address ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
  }
}

export function writePurchaseUpdateLog(db: AppDatabase, before: Record<string, unknown>, after: Record<string, unknown>) {
  const money = (value: unknown) => value == null ? '' : `¥${Number(value).toFixed(2)}`
  const plain = (value: unknown) => value == null ? '' : String(value)
  const stockLabels = ['未入库', '已入库', '已打单']
  const payLabels = ['未付款', '已付款']
  const changeDefs = [
    { label: '进货日期', before: before.date, after: after.date },
    { label: '商品编号', before: before.code, after: after.code },
    { label: '规格', before: before.spec, after: after.spec },
    { label: '色号', before: before.color_code, after: after.color_code },
    { label: '单位', before: before.unit, after: after.unit },
    { label: '数量', before: plain(before.qty), after: plain(after.qty) },
    { label: '供货商', before: before.supplier_name, after: after.supplier_name },
    { label: '单价', before: money(before.price), after: money(after.price) },
    { label: '小计', before: money(before.subtotal), after: money(after.subtotal) },
    { label: '入库状态', before: stockLabels[Number(before.stock_status)] ?? before.stock_status, after: stockLabels[Number(after.stock_status)] ?? after.stock_status },
    { label: '付款状态', before: payLabels[Number(before.pay_status)] ?? before.pay_status, after: payLabels[Number(after.pay_status)] ?? after.pay_status },
    { label: '付款金额', before: money(before.pay_amount), after: money(after.pay_amount) },
    { label: '付款日期', before: before.pay_date, after: after.pay_date },
    { label: '付款方式', before: before.pay_method ?? '', after: after.pay_method ?? '' },
    { label: '客户地址', before: before.address, after: after.address },
    { label: '备注', before: before.remark, after: after.remark },
  ]
  const changes = changeDefs
    .filter(item => String(item.before ?? '') !== String(item.after ?? ''))
    .map(item => `${item.label}：修改前「${escapeHtml(String(item.before ?? ''))}」→ 修改后「${escapeHtml(String(item.after ?? ''))}」`)
  const tag = `<strong>${escapeHtml(String(before.code ?? ''))}</strong> ${escapeHtml(String(before.spec ?? ''))}`
  writeLog(
    db,
    changes.length > 0
      ? `更新进货记录：${tag}；${changes.join('；')}`
      : `更新进货记录：${tag}；字段值未变化`,
    'purchase',
  )
}
