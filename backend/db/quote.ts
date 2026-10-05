/** 报价单（quotes / quote_items）。单号 BJ-YYYYMMDD-NN，当天顺序递增。 */
import crypto from 'node:crypto'
import {
  type QuoteFilters,
  type QuoteInput,
  type QuoteItemInput,
  type QuoteStatus,
} from '../models'
import {
  type AppDatabase,
  createConflictError,
  escapeHtml,
  nowLocal,
  readNumber,
  readPositiveNumber,
  roundMoney,
  createValidationError,
} from './core'
import {
  getGoodsRow,
} from './goods'
import {
  writeLog,
} from './log'

export const QUOTE_STATUSES: QuoteStatus[] = ['DRAFT', 'SENT', 'CONFIRMED', 'VOID']
export const QUOTE_PDF_COLUMNS = new Set(['area', 'brand', 'model', 'specification', 'unit', 'qty', 'unitPrice', 'amount', 'remark'])

export function getQuotes(db: AppDatabase, filters: QuoteFilters = {}) {
  let where = ' WHERE 1=1'
  const params: unknown[] = []
  const search = String(filters.search ?? '').trim()
  if (search) {
    where += ' AND (q.quote_no LIKE ? OR q.customer_name LIKE ? OR q.contact LIKE ? OR q.address LIKE ? OR q.contact_phone LIKE ?)'
    const pattern = '%' + search + '%'
    params.push(pattern, pattern, pattern, pattern, pattern)
  }
  if (filters.status && QUOTE_STATUSES.includes(filters.status as QuoteStatus)) {
    where += ' AND q.status = ?'
    params.push(filters.status)
  }
  if (filters.dateFrom) {
    where += ' AND q.quote_date >= ?'
    params.push(String(filters.dateFrom))
  }
  if (filters.dateTo) {
    where += ' AND q.quote_date <= ?'
    params.push(String(filters.dateTo))
  }
  const baseSql = ' FROM quotes q' + where
  const total = (db.prepare('SELECT COUNT(*) AS total' + baseSql).get(...params) as { total: number }).total
  const page = Math.max(1, Number(filters.page) || 1)
  const pageSize = Math.max(1, Math.min(200, Number(filters.pageSize) || 20))
  const rows = db.prepare('SELECT q.*, (SELECT COUNT(*) FROM quote_items qi WHERE qi.quote_id = q.id) AS item_count' + baseSql + ' ORDER BY q.quote_date DESC, q.id DESC LIMIT ? OFFSET ?')
    .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[]
  return { rows: rows.map(rowToQuote), total, page, pageSize }
}

export function getQuote(db: AppDatabase, id: number) {
  const row = db.prepare('SELECT * FROM quotes WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('报价单不存在')
  const quote = rowToQuote(row)
  const items = db.prepare('SELECT * FROM quote_items WHERE quote_id = ? ORDER BY sort_order, id').all(id) as Record<string, unknown>[]
  return { ...quote, items: items.map(rowToQuoteItem) }
}

export function createQuote(db: AppDatabase, data: QuoteInput) {
  const createTx = db.transaction((input: QuoteInput) => {
    const draft = normalizeQuoteInput(db, input)
    const quoteNo = getAvailableQuoteNo(db, draft.quoteNo)
    const now = nowLocal()
    const result = db.prepare(
      'INSERT INTO quotes (quote_no, status, customer_name, contact, contact_phone, address, customer_remark, quote_date, valid_until, prepared_by, remark, freight_desc, freight_amount, other_desc, other_amount, fee_items, item_subtotal, total_amount, pdf_columns, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(quoteNo, draft.status, draft.customerName, draft.contact, draft.contactPhone, draft.address, draft.customerRemark, draft.quoteDate, draft.validUntil, draft.preparedBy, draft.remark, draft.freightDesc, draft.freightAmount, draft.otherDesc, draft.otherAmount, JSON.stringify(draft.feeItems), draft.itemSubtotal, draft.totalAmount, JSON.stringify(draft.pdfColumns), now, now)
    const quoteId = Number(result.lastInsertRowid)
    insertQuoteItems(db, quoteId, draft.items)
    writeLog(db, '新增报价单：<strong>' + escapeHtml(quoteNo) + '</strong>', 'other')
    return getQuote(db, quoteId)
  })
  return createTx(data)
}

export function updateQuote(db: AppDatabase, id: number, data: QuoteInput) {
  const updateTx = db.transaction((quoteId: number, input: QuoteInput) => {
    const current = db.prepare('SELECT quote_no, updated_at FROM quotes WHERE id = ?').get(quoteId) as { quote_no?: string, updated_at?: string } | undefined
    if (!current) throw createValidationError('报价单不存在')
    const expectedUpdatedAt = String(input.expectedUpdatedAt ?? '').trim()
    if (expectedUpdatedAt && expectedUpdatedAt !== String(current.updated_at ?? '')) {
      throw createConflictError('该报价单已被其他客户端更新，请重新打开后再编辑')
    }
    const draft = normalizeQuoteInput(db, input)
    const now = nowLocal()
    db.prepare(
      'UPDATE quotes SET status = ?, customer_name = ?, contact = ?, contact_phone = ?, address = ?, customer_remark = ?, quote_date = ?, valid_until = ?, prepared_by = ?, remark = ?, freight_desc = ?, freight_amount = ?, other_desc = ?, other_amount = ?, fee_items = ?, item_subtotal = ?, total_amount = ?, pdf_columns = ?, updated_at = ? WHERE id = ?',
    ).run(draft.status, draft.customerName, draft.contact, draft.contactPhone, draft.address, draft.customerRemark, draft.quoteDate, draft.validUntil, draft.preparedBy, draft.remark, draft.freightDesc, draft.freightAmount, draft.otherDesc, draft.otherAmount, JSON.stringify(draft.feeItems), draft.itemSubtotal, draft.totalAmount, JSON.stringify(draft.pdfColumns), now, quoteId)
    db.prepare('DELETE FROM quote_items WHERE quote_id = ?').run(quoteId)
    insertQuoteItems(db, quoteId, draft.items)
    writeLog(db, '更新报价单：<strong>' + escapeHtml(String(current.quote_no ?? '')) + '</strong>', 'other')
    return getQuote(db, quoteId)
  })
  return updateTx(id, data)
}

export function updateQuoteStatus(db: AppDatabase, id: number, status: unknown) {
  const nextStatus = QUOTE_STATUSES.includes(status as QuoteStatus) ? status as QuoteStatus : null
  if (!nextStatus) throw createValidationError('无效的报价单状态')
  const row = db.prepare('SELECT quote_no FROM quotes WHERE id = ?').get(id) as { quote_no?: string } | undefined
  if (!row) throw createValidationError('报价单不存在')
  db.prepare('UPDATE quotes SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, nowLocal(), id)
  writeLog(db, '更新报价单状态：<strong>' + escapeHtml(String(row.quote_no ?? '')) + '</strong> → ' + nextStatus, 'other')
  return getQuote(db, id)
}

export function deleteQuote(db: AppDatabase, id: number) {
  const row = db.prepare('SELECT quote_no FROM quotes WHERE id = ?').get(id) as { quote_no?: string } | undefined
  if (!row) throw createValidationError('报价单不存在')
  const deleteTx = db.transaction((quoteId: number) => {
    db.prepare('DELETE FROM quote_items WHERE quote_id = ?').run(quoteId)
    db.prepare('DELETE FROM quotes WHERE id = ?').run(quoteId)
  })
  deleteTx(id)
  writeLog(db, '删除报价单：<strong>' + escapeHtml(String(row.quote_no ?? '')) + '</strong>', 'other')
}

/** 报价单顶部统计条：全量口径，不受列表筛选影响 */
export function getQuoteStats(db: AppDatabase) {
  const row = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN substr(created_at, 1, 7) = strftime('%Y-%m', 'now', 'localtime') THEN 1 ELSE 0 END) AS monthNew,
      SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END) AS sent,
      SUM(CASE WHEN status = 'CONFIRMED' THEN 1 ELSE 0 END) AS confirmed,
      SUM(CASE WHEN status = 'VOID' THEN 1 ELSE 0 END) AS voided,
      SUM(CASE WHEN status = 'DRAFT' THEN 1 ELSE 0 END) AS draft
    FROM quotes
  `).get() as Record<string, number | null>
  return {
    total: Number(row.total || 0),
    monthNew: Number(row.monthNew || 0),
    draft: Number(row.draft || 0),
    sent: Number(row.sent || 0),
    confirmed: Number(row.confirmed || 0),
    voided: Number(row.voided || 0),
  }
}

export function getNextQuoteNo(db: AppDatabase) {
  return getAvailableQuoteNo(db)
}

export function getAvailableQuoteNo(db: AppDatabase, requestedQuoteNo = '') {
  const requested = String(requestedQuoteNo ?? '').trim().toUpperCase()
  if (/^BJ-\d{8}-[A-Z0-9]{4}$/.test(requested) && !db.prepare('SELECT 1 FROM quotes WHERE quote_no = ?').get(requested)) {
    return requested
  }

  const datePart = nowLocal().slice(0, 10).replace(/-/g, '')
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const exists = db.prepare('SELECT 1 FROM quotes WHERE quote_no = ?')
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const bytes = crypto.randomBytes(4)
    const suffix = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('')
    const quoteNo = 'BJ-' + datePart + '-' + suffix
    if (!exists.get(quoteNo)) return quoteNo
  }
  throw new Error('报价单编号生成失败，请重试')
}

export function normalizeQuoteInput(db: AppDatabase, data: QuoteInput) {
  const customerName = String(data.customerName ?? '').trim()
  if (!customerName) throw createValidationError('客户名称不能为空')
  const itemsRaw = Array.isArray(data.items) ? data.items : []
  if (itemsRaw.length === 0) throw createValidationError('请至少添加一条报价明细')
  const items = itemsRaw.map((item, index) => normalizeQuoteItem(db, item as QuoteItemInput, index))
  const itemSubtotal = roundMoney(items.reduce((sum, item) => sum + item.amount, 0))
  const feeItems = normalizeQuoteFeeItems(data)
  const freightAmount = feeItems[0]?.amount ?? 0
  const otherAmount = feeItems[1]?.amount ?? 0
  const quoteDate = String(data.quoteDate ?? '').trim() || nowLocal().slice(0, 10)
  const validUntil = String(data.validUntil ?? '').trim() || quoteDate
  const status = QUOTE_STATUSES.includes(data.status as QuoteStatus) ? data.status as QuoteStatus : 'DRAFT'
  const pdfColumns = normalizePdfColumns(data.pdfColumns)
  return {
    quoteNo: String(data.quoteNo ?? '').trim(),
    status,
    customerName,
    contact: String(data.contact ?? '').trim(),
    contactPhone: String(data.contactPhone ?? '').trim(),
    address: String(data.address ?? '').trim(),
    customerRemark: String(data.customerRemark ?? '').trim(),
    quoteDate,
    validUntil,
    preparedBy: String(data.preparedBy ?? '').trim(),
    remark: String(data.remark ?? '').trim(),
    freightDesc: feeItems[0]?.description ?? '',
    freightAmount,
    otherDesc: feeItems[1]?.description ?? '',
    otherAmount,
    feeItems,
    itemSubtotal,
    totalAmount: roundMoney(itemSubtotal + feeItems.reduce((sum, item) => sum + item.amount, 0)),
    pdfColumns,
    items,
  }
}

export function normalizeQuoteFeeItems(data: QuoteInput) {
  const source = Array.isArray(data.feeItems)
    ? data.feeItems
    : [
        { description: data.freightDesc, amount: data.freightAmount },
        { description: data.otherDesc, amount: data.otherAmount },
      ]
  return source
    .map(item => {
      const record = item as Record<string, unknown>
      return { description: String(record.description ?? '').trim(), amount: roundMoney(readNumber(record.amount)) }
    })
    .filter(item => item.description || item.amount !== 0)
    .slice(0, 20)
}

export function normalizeQuoteItem(db: AppDatabase, data: QuoteItemInput, sortOrder: number) {
  const goodsId = readPositiveNumber(data.goodsId)
  if (!goodsId) throw createValidationError('报价明细缺少型号')
  const goods = getGoodsRow(db, goodsId)
  const qty = readNumber(data.qty)
  if (qty <= 0) throw createValidationError('报价数量必须大于 0')
  const unitPrice = data.unitPrice === undefined ? Number(goods.price ?? 0) : readNumber(data.unitPrice)
  if (unitPrice < 0) throw createValidationError('报价单价不能小于 0')
  return {
    sortOrder,
    area: String(data.area ?? '').trim(),
    goodsId,
    brand: String(goods.brand ?? ''),
    model: String(goods.code ?? ''),
    specification: String(goods.spec ?? ''),
    specUnit: String(goods.spec_unit ?? ''),
    unit: String(goods.unit ?? ''),
    qty,
    unitPrice,
    remark: String(data.remark ?? '').trim(),
    amount: roundMoney(qty * unitPrice),
  }
}

export function insertQuoteItems(db: AppDatabase, quoteId: number, items: Array<ReturnType<typeof normalizeQuoteItem>>) {
  const insert = db.prepare('INSERT INTO quote_items (quote_id, sort_order, area, goods_id, brand, model, specification, spec_unit, unit, qty, unit_price, remark, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  for (const item of items) insert.run(quoteId, item.sortOrder, item.area, item.goodsId, item.brand, item.model, item.specification, item.specUnit, item.unit, item.qty, item.unitPrice, item.remark, item.amount)
}

export function normalizePdfColumns(value: unknown) {
  const list = Array.isArray(value) ? value : []
  const columns = list.map(item => String(item)).filter(item => QUOTE_PDF_COLUMNS.has(item))
  return columns.length > 0 ? columns : ['area', 'brand', 'model', 'specification', 'unit', 'qty', 'unitPrice', 'amount', 'remark']
}

export function rowToQuote(row: Record<string, unknown>) {
  let pdfColumns: string[] = []
  let feeItems: Array<{ description: string, amount: number }> = []
  try {
    const parsed = JSON.parse(String(row.pdf_columns ?? '[]'))
    if (Array.isArray(parsed)) pdfColumns = parsed.map(item => String(item)).filter(item => QUOTE_PDF_COLUMNS.has(item))
  } catch {}
  try {
    const parsed = JSON.parse(String(row.fee_items ?? '[]'))
    if (Array.isArray(parsed)) feeItems = parsed
      .map(item => item as Record<string, unknown>)
      .map(item => ({ description: String(item.description ?? '').trim(), amount: Number(item.amount ?? 0) || 0 }))
      .filter(item => item.description || item.amount !== 0)
  } catch {}
  if (feeItems.length === 0) {
    const legacy = [
      { description: String(row.freight_desc ?? '').trim(), amount: Number(row.freight_amount ?? 0) || 0 },
      { description: String(row.other_desc ?? '').trim(), amount: Number(row.other_amount ?? 0) || 0 },
    ]
    feeItems = legacy.filter(item => item.description || item.amount !== 0)
  }
  return {
    id: Number(row.id),
    quoteNo: String(row.quote_no ?? ''),
    status: String(row.status ?? 'DRAFT'),
    customerName: String(row.customer_name ?? ''),
    contact: String(row.contact ?? ''),
    contactPhone: String(row.contact_phone ?? ''),
    address: String(row.address ?? ''),
    customerRemark: String(row.customer_remark ?? ''),
    quoteDate: String(row.quote_date ?? ''),
    validUntil: String(row.valid_until ?? ''),
    preparedBy: String(row.prepared_by ?? ''),
    remark: String(row.remark ?? ''),
    freightDesc: String(row.freight_desc ?? ''),
    freightAmount: Number(row.freight_amount ?? 0),
    otherDesc: String(row.other_desc ?? ''),
    otherAmount: Number(row.other_amount ?? 0),
    feeItems,
    itemSubtotal: Number(row.item_subtotal ?? 0),
    totalAmount: Number(row.total_amount ?? 0),
    itemCount: Number(row.item_count ?? 0),
    pdfColumns: pdfColumns.length > 0 ? pdfColumns : ['area', 'brand', 'model', 'specification', 'unit', 'qty', 'unitPrice', 'amount', 'remark'],
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

export function rowToQuoteItem(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    goodsId: Number(row.goods_id ?? 0),
    area: String(row.area ?? ''),
    brand: String(row.brand ?? ''),
    model: String(row.model ?? ''),
    specification: String(row.specification ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    unit: String(row.unit ?? ''),
    qty: Number(row.qty ?? 0),
    unitPrice: Number(row.unit_price ?? 0),
    remark: String(row.remark ?? ''),
    amount: Number(row.amount ?? 0),
    sortOrder: Number(row.sort_order ?? 0),
  }
}
