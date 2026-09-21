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
  writeLog,
} from './log'

export function getPurchases(db: AppDatabase, filters: PurchaseFilters = {}) {
  const pageSize = filters.pageSize ?? 50
  const page = filters.page ?? 1
  const offset = (page - 1) * pageSize
  const limit = pageSize

  // 备货型明细行（order_id 非空）只在采购单视图里出现，不混进直发进货列表。
  let sql = `
    SELECT pr.*, s.type AS supplier_type, g.spec_id AS goods_spec_id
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
  const payStatus = readOptionalStatus(filters.payStatus)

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
  if (stockStatus !== undefined) {
    sql += ' AND pr.stock_status = ?'
    countSql += ' AND pr.stock_status = ?'
    params.push(stockStatus)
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
  const payStatus = readOptionalStatus(filters.payStatus)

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

export function createPurchase(db: AppDatabase, data: PurchaseInput) {
  const createTx = db.transaction((input: PurchaseInput) => {
    const clean = normalizePurchaseInput(input, true)
    const subtotal = clean.qty * clean.price
    const result = db.prepare(`
      INSERT INTO purchase_records
        (date, goods_id, code, spec, spec_unit, color_code, unit, qty, supplier_id, supplier_name, price, subtotal,
         stock_status, pay_status, pay_amount, pay_date, pay_method, address, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      clean.date, clean.goodsId, clean.code, clean.spec, lookupGoodsSpecUnit(db, clean.goodsId),
      clean.colorCode, clean.unit,
      clean.qty, clean.supplierId, clean.supplierName, clean.price, subtotal,
      clean.stockStatus, clean.payStatus, clean.payAmount, clean.payDate, clean.payMethod,
      clean.address, clean.remark,
    )
    const row = getPurchaseRow(db, Number(result.lastInsertRowid))
    writeLog(
      db,
      `新增进货记录：编号 <strong>${escapeHtml(clean.code)}</strong>，规格 ${escapeHtml(clean.spec)}，数量 ${clean.qty}，供应商 ${escapeHtml(clean.supplierName)}`,
      'purchase',
    )
    return rowToPurchase(row)
  })
  return createTx(data)
}

export function updatePurchase(db: AppDatabase, id: number, data: PurchaseInput) {
  const updateTx = db.transaction((purchaseId: number, input: PurchaseInput) => {
    const before = getPurchaseRow(db, purchaseId)
    const fields: string[] = []
    const params: unknown[] = []
    const map: Array<[keyof PurchaseInput, string, (value: unknown) => unknown]> = [
      ['date', 'date', value => String(value ?? '').trim()],
      ['goodsId', 'goods_id', value => readPositiveNumber(value) ?? 0],
      ['code', 'code', value => String(value ?? '').trim()],
      ['spec', 'spec', value => String(value ?? '').trim()],
      ['colorCode', 'color_code', value => String(value ?? '').trim()],
      ['unit', 'unit', value => String(value ?? '').trim()],
      ['qty', 'qty', readNumber],
      ['supplierId', 'supplier_id', value => readPositiveNumber(value) ?? 0],
      ['supplierName', 'supplier_name', value => String(value ?? '').trim()],
      ['price', 'price', readNumber],
      ['subtotal', 'subtotal', readNumber],
      ['stockStatus', 'stock_status', value => readOptionalStatus(value) ?? 0],
      ['payStatus', 'pay_status', value => readOptionalStatus(value) ?? 0],
      ['payAmount', 'pay_amount', readNullableNumber],
      ['payDate', 'pay_date', readNullableString],
      ['payMethod', 'pay_method', readNullableString],
      ['address', 'address', value => String(value ?? '').trim()],
      ['remark', 'remark', value => String(value ?? '').trim()],
    ]

    for (const [key, column, normalize] of map) {
      if (input[key] !== undefined) {
        fields.push(`${column} = ?`)
        params.push(normalize(input[key]))
      }
    }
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
    if (fields.length === 0) return rowToPurchase(before)

    params.push(purchaseId)
    db.prepare(`UPDATE purchase_records SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    const after = getPurchaseRow(db, purchaseId)
    writePurchaseUpdateLog(db, before, after)
    return rowToPurchase(after)
  })
  return updateTx(id, data)
}

export function deletePurchase(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((purchaseId: number) => {
    const row = db.prepare('SELECT date, supplier_name, code, spec FROM purchase_records WHERE id = ?')
      .get(purchaseId) as { date: string; supplier_name: string; code: string; spec?: string } | undefined
    if (!row) throw new Error(`进货记录不存在（ID:${purchaseId}）`)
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
    SELECT pr.*, s.type AS supplier_type, g.spec_id AS goods_spec_id
    FROM purchase_records pr
    LEFT JOIN suppliers s ON s.id = pr.supplier_id
    LEFT JOIN goods g ON g.id = pr.goods_id
    WHERE pr.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error(`进货记录不存在（ID:${id}）`)
  return row
}

export function rowToPurchase(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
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
    payStatus: Number(row.pay_status ?? 0),
    payAmount: row.pay_amount == null ? null : Number(row.pay_amount),
    payDate: row.pay_date == null ? null : String(row.pay_date),
    payMethod: row.pay_method == null ? null : String(row.pay_method),
    address: String(row.address ?? ''),
    remark: String(row.remark ?? ''),
  }
}

export function normalizePurchaseInput(data: PurchaseInput, requireDate: boolean) {
  const date = String(data.date ?? '').trim()
  const code = String(data.code ?? '').trim()
  if (requireDate && !date) throw new Error('进货日期不能为空')
  if (!code) throw new Error('商品编号不能为空')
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
