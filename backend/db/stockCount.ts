/**
 * 盘点单。**期初库存的唯一来源**——上线那天仓里有多少货，靠一张期初建账单录进来
 * （人工盘点，或从旧系统 lk361 整理后导入）。日常也用它处理盘盈盘亏。
 *
 * 期初建账可以逐行带单位成本（cost_price，2026-10-11）：过账时写进 OPENING 流水，
 * 并参与批次加权平均（见 salesCost.ts），这批货卖出去才有成本、有毛利。日常盘点不带成本。
 *
 * 状态流 DRAFT → POSTED / VOID。过账后不可改也不可删，错了只能再开一张反向盘点单。
 *
 * 依赖方向：goods ← purchase ← stock ← stockCount。
 */
import {
  type StockCountFilters,
  type StockCountOrderInput,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  normalizeIsoDate,
  nowLocal,
  readNumber,
  readPositiveNumber,
} from './core'
import {
  writeLog,
} from './log'
import {
  getDefaultWarehouseId,
  getStockBalanceQty,
  getStockNegativePolicy,
  normalizeColorCode,
  postStockMovement,
} from './stock'
import { displayColorCode } from './stockAlertRules'
import { getBatchAverageCostCents } from './salesCost'

export type StockCountType = 'OPENING' | 'ROUTINE'
export type StockCountStatus = 'DRAFT' | 'POSTED' | 'VOID'

export const STOCK_COUNT_SOURCE_TYPE = 'stock_count_item'

export interface StockCountItem {
  id: number
  goodsId: number
  code: string
  /** 商品档案上现在绑定的供货商（现取，不是快照）。编号会重名，靠它区分 */
  supplierName: string
  spec: string
  colorCode: string
  unit: string
  /** 录入当时的账面数**快照** */
  bookQty: number
  actualQty: number
  /** actualQty - bookQty，不落库，读出来时算 */
  diffQty: number
  /** 期初建账的单位成本（元）；null = 没填，过账时取批次均价 / 档案进价。日常盘点恒为 null */
  costPrice: number | null
  remark: string
}

export interface StockCountOrder {
  reversedAt: string
  id: number
  orderNo: string
  date: string
  countType: StockCountType
  warehouseId: number
  warehouseName: string
  status: StockCountStatus
  remark: string
  createdBy: number
  createdByName: string
  postedBy: number
  postedByName: string
  postedAt: string
  createdAt: string
  updatedAt: string
  itemCount: number
  gainQty: number
  lossQty: number
  items?: StockCountItem[]
}

/* ── 单号 ─────────────────────────────────────────────────── */

/** PD-YYYYMMDD-NNNN，当天顺序递增。人要能念出来，所以不用随机串。 */
export function getNextStockCountNo(db: AppDatabase) {
  const datePart = nowLocal().slice(0, 10).replace(/-/g, '')
  const prefix = `PD-${datePart}-`
  const last = db.prepare(
    'SELECT order_no FROM stock_count_orders WHERE order_no LIKE ? ORDER BY order_no DESC LIMIT 1',
  ).get(`${prefix}%`) as { order_no?: string } | undefined
  let seq = last?.order_no ? Number(last.order_no.slice(prefix.length)) || 0 : 0
  const exists = db.prepare('SELECT 1 FROM stock_count_orders WHERE order_no = ?')
  for (let attempt = 0; attempt < 500; attempt += 1) {
    seq += 1
    const candidate = prefix + String(seq).padStart(4, '0')
    if (!exists.get(candidate)) return candidate
  }
  throw createValidationError('当日盘点单号已用尽')
}

/* ── 查询 ─────────────────────────────────────────────────── */

export function getStockCountOrders(db: AppDatabase, filters: StockCountFilters = {}) {
  const where: string[] = ['1=1']
  const params: unknown[] = []

  if (filters.search) {
    const like = `%${String(filters.search).trim()}%`
    where.push('(o.order_no LIKE ? OR o.remark LIKE ?)')
    params.push(like, like)
  }
  if (filters.status) {
    where.push('o.status = ?')
    params.push(String(filters.status).trim())
  }
  if (filters.countType) {
    where.push('o.count_type = ?')
    params.push(String(filters.countType).trim())
  }
  const warehouseId = readPositiveNumber(filters.warehouseId)
  if (warehouseId) {
    where.push('o.warehouse_id = ?')
    params.push(warehouseId)
  }
  if (filters.dateFrom) {
    where.push('o.date >= ?')
    params.push(String(filters.dateFrom).trim())
  }
  if (filters.dateTo) {
    where.push('o.date <= ?')
    params.push(String(filters.dateTo).trim())
  }

  const whereSql = where.join(' AND ')
  const sql = `
    SELECT o.*, w.name AS warehouse_name,
           cu.display_name AS created_by_name,
           pu.display_name AS posted_by_name,
           COALESCE(agg.item_count, 0) AS item_count,
           COALESCE(agg.gain_qty, 0)   AS gain_qty,
           COALESCE(agg.loss_qty, 0)   AS loss_qty
    FROM stock_count_orders o
    LEFT JOIN warehouses w ON w.id = o.warehouse_id
    LEFT JOIN users cu ON cu.id = o.created_by
    LEFT JOIN users pu ON pu.id = o.posted_by
    LEFT JOIN (
      SELECT order_id,
             COUNT(*) AS item_count,
             SUM(CASE WHEN actual_qty - book_qty > 0 THEN actual_qty - book_qty ELSE 0 END) AS gain_qty,
             SUM(CASE WHEN actual_qty - book_qty < 0 THEN actual_qty - book_qty ELSE 0 END) AS loss_qty
      FROM stock_count_items GROUP BY order_id
    ) agg ON agg.order_id = o.id
    WHERE ${whereSql}
    ORDER BY o.date DESC, o.id DESC`
  const countSql = `SELECT COUNT(*) AS total FROM stock_count_orders o WHERE ${whereSql}`

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToOrder)
    return { rows, total, page, pageSize }
  }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToOrder)
}

export function getStockCountOrder(db: AppDatabase, id: number): StockCountOrder {
  const row = db.prepare(`
    SELECT o.*, w.name AS warehouse_name,
           cu.display_name AS created_by_name,
           pu.display_name AS posted_by_name
    FROM stock_count_orders o
    LEFT JOIN warehouses w ON w.id = o.warehouse_id
    LEFT JOIN users cu ON cu.id = o.created_by
    LEFT JOIN users pu ON pu.id = o.posted_by
    WHERE o.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`盘点单不存在（ID:${id}）`)

  const items = (db.prepare(`
    SELECT i.*, COALESCE(s.name, '') AS supplier_name
    FROM stock_count_items i
    LEFT JOIN goods g ON g.id = i.goods_id
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE i.order_id = ? ORDER BY i.id
  `).all(id) as Record<string, unknown>[]).map(rowToItem)

  const order = rowToOrder(row)
  order.items = items
  order.itemCount = items.length
  order.gainQty = items.reduce((sum, item) => sum + (item.diffQty > 0 ? item.diffQty : 0), 0)
  order.lossQty = items.reduce((sum, item) => sum + (item.diffQty < 0 ? item.diffQty : 0), 0)
  return order
}

/* ── 建单 / 改单 ──────────────────────────────────────────── */

export function createStockCountOrder(db: AppDatabase, input: StockCountOrderInput): StockCountOrder {
  const create = db.transaction((data: StockCountOrderInput) => {
    const countType = readCountType(data.countType)
    const warehouseId = readPositiveNumber(data.warehouseId) ?? getDefaultWarehouseId(db)
    const now = nowLocal()
    const orderNo = getNextStockCountNo(db)

    const result = db.prepare(`
      INSERT INTO stock_count_orders
        (order_no, date, count_type, warehouse_id, status, remark, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?)
    `).run(
      orderNo,
      normalizeIsoDate(data.date),
      countType,
      warehouseId,
      String(data.remark ?? '').trim(),
      readPositiveNumber(data.operatorId) ?? 0,
      now,
      now,
    )
    const orderId = Number(result.lastInsertRowid)
    replaceItems(db, orderId, warehouseId, countType, data.items)

    writeLog(db, `新建盘点单：<strong>${escapeHtml(orderNo)}</strong>`, 'goods')
    return getStockCountOrder(db, orderId)
  })
  return create(input)
}

export function updateStockCountOrder(db: AppDatabase, id: number, input: StockCountOrderInput): StockCountOrder {
  const update = db.transaction((orderId: number, data: StockCountOrderInput) => {
    const before = requireDraft(db, orderId, '修改')
    const warehouseId = readPositiveNumber(data.warehouseId) ?? Number(before.warehouse_id)
    const countType = readCountType(data.countType ?? before.count_type)

    db.prepare(`
      UPDATE stock_count_orders
      SET date = ?, count_type = ?, warehouse_id = ?, remark = ?, updated_at = ?
      WHERE id = ?
    `).run(
      normalizeIsoDate(data.date ?? before.date),
      countType,
      warehouseId,
      String(data.remark ?? before.remark ?? '').trim(),
      nowLocal(),
      orderId,
    )

    if (data.items !== undefined) replaceItems(db, orderId, warehouseId, countType, data.items)
    // 改成日常盘点：已存的期初成本不再有意义，清掉，免得改回期初时冒出旧值
    if (countType !== 'OPENING') db.prepare('UPDATE stock_count_items SET cost_price = NULL WHERE order_id = ?').run(orderId)
    return getStockCountOrder(db, orderId)
  })
  return update(id, input)
}

export function deleteStockCountOrder(db: AppDatabase, id: number) {
  const remove = db.transaction((orderId: number) => {
    const row = requireDraft(db, orderId, '删除')
    db.prepare('DELETE FROM stock_count_orders WHERE id = ?').run(orderId)
    writeLog(db, `删除盘点单草稿：<strong>${escapeHtml(String(row.order_no ?? ''))}</strong>`, 'goods')
  })
  remove(id)
}

/* ── 过账 ─────────────────────────────────────────────────── */

export interface StockCountPostResult {
  order: StockCountOrder
  /** 实际产生流水的行数。差异为 0 的行不写流水——没有变动就没有事实可记 */
  postedLines: number
  skippedLines: number
}

/** 商品档案上的进价（分）；没填或找不到商品为 0 */
function goodsPriceCents(db: AppDatabase, goodsId: number): number {
  const row = db.prepare('SELECT price FROM goods WHERE id = ?').get(goodsId) as { price: number } | undefined
  return Math.round(Number(row?.price ?? 0) * 100)
}

/**
 * 过账时账面怎么取：
 * · 不传 —— 先检查：若有行的当前结存与录入时的 book_qty 不同，拒绝过账（409），
 *   把这些行交给界面让人选，不替人做决定
 * · 'current'  —— 按当前结存重算差额，过账后结存 = 实盘数（推荐）
 * · 'snapshot' —— 仍按录入时的账面算差额（旧行为）
 */
export type StockCountBookMode = 'current' | 'snapshot'

export interface StockCountBookDrift {
  itemId: number
  code: string
  colorCode: string
  bookQty: number
  currentQty: number
  actualQty: number
}

/**
 * 盘点过账：把「实盘 − 账面」的差额写成库存流水。
 *
 * · **录入后账面变了要先问人。** 以前固定按录入时的 book_qty 快照算差额，注释说这是
 *   「以实物为准」，其实不是：录入时账面 10，之后卖出 3（结存 7、货架剩 5），
 *   盘点员数到 5 并过账，差额 5 − 10 = −5，结存变成 2，和货架对不上。
 *   现在发现账面变化就拒绝过账，由界面让人选按当前结存重算（结存 = 实盘数）还是照旧。
 * · 差额为 0 的行**跳过不写流水**：没有变动就没有事实可记，写进去只是噪音。
 */
export function postStockCountOrder(
  db: AppDatabase,
  id: number,
  operatorId?: number,
  options: { bookMode?: unknown } = {},
): StockCountPostResult {
  const bookMode = options.bookMode === 'current' || options.bookMode === 'snapshot'
    ? options.bookMode as StockCountBookMode
    : undefined
  const post = db.transaction((orderId: number) => {
    const row = requireDraft(db, orderId, '过账')
    const items = db.prepare('SELECT * FROM stock_count_items WHERE order_id = ? ORDER BY id')
      .all(orderId) as Record<string, unknown>[]
    if (items.length === 0) throw createValidationError('盘点单没有明细，无法过账')

    const countType = readCountType(row.count_type)
    const movementType = countType === 'OPENING' ? 'OPENING' : 'COUNT_ADJUST'
    const warehouseId = Number(row.warehouse_id)
    const date = String(row.date)
    const operator = readPositiveNumber(operatorId) ?? 0

    const drift = findBookDrift(db, items, warehouseId)
    if (drift.length > 0 && !bookMode) {
      const error = createValidationError(
        `录入后有 ${drift.length} 行的账面库存发生了变化（期间有出入库），请确认按哪个账面过账`,
        { drift },
      ) as Error & { statusCode: number; code: string }
      error.statusCode = 409
      error.code = 'STOCK_COUNT_BOOK_CHANGED'
      throw error
    }
    if (bookMode === 'current' && drift.length > 0) {
      // 账面改记成当前结存，盘盈亏统计也按重算后的差额
      const updateBook = db.prepare('UPDATE stock_count_items SET book_qty = ? WHERE id = ?')
      for (const line of drift) updateBook.run(line.currentQty, line.itemId)
      for (const item of items) {
        const hit = drift.find(line => line.itemId === Number(item.id))
        if (hit) item.book_qty = hit.currentQty
      }
    }

    let postedLines = 0
    for (const item of items) {
      const diff = roundQty(Number(item.actual_qty ?? 0) - Number(item.book_qty ?? 0))
      if (diff === 0) continue
      postStockMovement(db, {
        date,
        type: movementType,
        goodsId: Number(item.goods_id),
        code: item.code,
        spec: item.spec,
        colorCode: item.color_code,
        unit: item.unit,
        warehouseId,
        qty: diff,
        costCents: countCostCents(db, countType, item),
        sourceType: STOCK_COUNT_SOURCE_TYPE,
        sourceLineId: Number(item.id),
        operatorId: operator,
        remark: String(item.remark ?? ''),
      })
      postedLines += 1
    }

    const now = nowLocal()
    db.prepare(`
      UPDATE stock_count_orders
      SET status = 'POSTED', posted_by = ?, posted_at = ?, updated_at = ?
      WHERE id = ?
    `).run(operator, now, now, orderId)

    writeLog(
      db,
      `盘点单过账：<strong>${escapeHtml(String(row.order_no ?? ''))}</strong>，`
      + `${postedLines} 行产生库存变动，${items.length - postedLines} 行无差异`
      + (drift.length > 0
        ? `；${drift.length} 行录入后账面有变化，${bookMode === 'current' ? '按当前结存重算' : '仍按录入时账面'}`
        : ''),
      'goods',
    )

    return {
      order: getStockCountOrder(db, orderId),
      postedLines,
      skippedLines: items.length - postedLines,
    }
  })
  return post(id)
}

/** 冲回原过账流水；本事务内按最新库存重新计算负库存确认内容。 */
export function reverseStockCountOrder(db: AppDatabase, id: number, operatorId: number, confirmation?: unknown) {
  return db.transaction(() => {
    const order = getStockCountOrder(db, id)
    if (order.status !== 'POSTED') throw createValidationError('只有已过账的盘点单可以红冲')
    if (order.reversedAt) return order
    const moves = db.prepare(`
      SELECT m.* FROM stock_count_items i JOIN stock_movements m
        ON m.source_type = 'stock_count_item' AND m.source_line_id = i.id
      WHERE i.order_id = ? ORDER BY i.id
    `).all(id) as Array<{source_line_id: number; goods_id: number; warehouse_id: number; code: string;
      spec: string; unit: string; color_code: string; qty: number; cost_cents: number; type: 'OPENING' | 'COUNT_ADJUST'}>
    if (!moves.length) throw createValidationError('原单没有库存变动，无需红冲')
    if (getStockNegativePolicy(db) === 'WARN') {
      const shortages = moves.filter(m => m.qty > 0).flatMap(m => {
        const before = getStockBalanceQty(db, m.goods_id, m.color_code, m.warehouse_id)
        const after = roundQty(before - m.qty)
        return after < 0 ? [{ id: m.source_line_id, code: m.code, color: m.color_code, before, after }] : []
      })
      const token = JSON.stringify(shortages)
      if (shortages.length && confirmation !== token) {
        const message = shortages.map(s => `${s.code} / ${s.color}：${s.before} → ${s.after}`).join('；')
        throw Object.assign(createValidationError(message, { confirmation: token }), {
          statusCode: 409, code: 'COUNT_REVERSAL_NEGATIVE',
        })
      }
    }
    const now = nowLocal()
    for (const m of moves) {
      postStockMovement(db, {
        date: now.slice(0, 10), type: m.type, goodsId: m.goods_id, warehouseId: m.warehouse_id,
        code: m.code, spec: m.spec, unit: m.unit, colorCode: m.color_code, qty: -m.qty,
        costCents: m.cost_cents, sourceType: 'stock_count_reversal', sourceLineId: m.source_line_id,
        operatorId, remark: `红冲盘点单 ${order.orderNo}`,
      })
    }
    db.prepare('UPDATE stock_count_orders SET reversed_at = ?, updated_at = ? WHERE id = ?').run(now, now, id)
    writeLog(db, `红冲盘点单：<strong>${escapeHtml(order.orderNo)}</strong>，${moves.length} 行库存流水`, 'goods')
    return getStockCountOrder(db, id)
  }).immediate()
}

/** 作废草稿。已过账的单不能作废——它已经影响了库存，只能再开一张反向盘点单。 */
/** 录入后账面（当前结存）变了的行 */
function findBookDrift(db: AppDatabase, items: Record<string, unknown>[], warehouseId: number): StockCountBookDrift[] {
  const drift: StockCountBookDrift[] = []
  for (const item of items) {
    const bookQty = roundQty(Number(item.book_qty ?? 0))
    const currentQty = roundQty(getStockBalanceQty(db, Number(item.goods_id), String(item.color_code ?? 'DF'), warehouseId))
    if (bookQty === currentQty) continue
    drift.push({
      itemId: Number(item.id),
      code: String(item.code ?? ''),
      colorCode: String(item.color_code ?? ''),
      bookQty,
      currentQty,
      actualQty: roundQty(Number(item.actual_qty ?? 0)),
    })
  }
  return drift
}

export function voidStockCountOrder(db: AppDatabase, id: number): StockCountOrder {
  const voidTx = db.transaction((orderId: number) => {
    const row = requireDraft(db, orderId, '作废')
    db.prepare("UPDATE stock_count_orders SET status = 'VOID', updated_at = ? WHERE id = ?")
      .run(nowLocal(), orderId)
    writeLog(db, `作废盘点单：<strong>${escapeHtml(String(row.order_no ?? ''))}</strong>`, 'goods')
    return getStockCountOrder(db, orderId)
  })
  return voidTx(id)
}

/* ── Excel / CSV 导入预检 ─────────────────────────────────── */

export interface StockCountImportRow {
  /** 已知是哪件商品时直接给 id（弹窗里从档案加）。编号会重名，只凭编号可能找到别家的 */
  goodsId?: unknown
  code?: unknown
  /** 编号会重名，靠它区分。可留空：编号没重名时照常匹配 */
  supplierName?: unknown
  colorCode?: unknown
  actualQty?: unknown
  /** 期初成本（元），可留空 */
  costPrice?: unknown
}

interface ImportGoodsRow { id: number; code: string; spec: string; unit: string; supplier_name: string }

export interface StockCountImportPreview {
  matched: Array<{
    goodsId: number
    code: string
    supplierName: string
    spec: string
    colorCode: string
    unit: string
    bookQty: number
    actualQty: number
    diffQty: number
    /** 期初成本（元）；文件里没有这一列或留空为 null */
    costPrice: number | null
  }>
  /** 编号（+ 供货商）在商品档案里找不到。**不静默丢弃**——丢掉就等于期初直接少货 */
  unknownCodes: Array<{ code: string; supplierName: string; colorCode: string; actualQty: number }>
  /**
   * 编号重名、供货商没填或填得不够区分，对上了不止一件商品。同样不导入、不替用户猜——
   * 猜错了就是把 A 家的货记到 B 家头上。candidates 是这些商品的供货商，提示用户该填什么。
   */
  ambiguous: Array<{ code: string; supplierName: string; colorCode: string; candidates: string[] }>
  /** 同一商品的同一色号在文件里出现多次，只保留第一次 */
  duplicates: Array<{ code: string; colorCode: string }>
  /** 数量非法（非数字/负数） */
  invalidQty: Array<{ code: string; colorCode: string; raw: string }>
  /** 成本填了但不是不小于 0 的数字。整行不导入——成本错了毛利跟着错 */
  invalidCost: Array<{ code: string; colorCode: string; raw: string }>
  /** 色号留空，已归入 DF 混池 */
  defaultedColorCount: number
}

/**
 * 导入预检。期初那一张有 344 行，手工录必然录错，所以导入是主力路径——
 * 但**不匹配的行绝不静默丢弃**，必须列出来让用户决定。
 */
export function previewStockCountImport(
  db: AppDatabase,
  rows: unknown,
  warehouseId?: number,
): StockCountImportPreview {
  if (!Array.isArray(rows)) throw createValidationError('导入数据格式无效')
  const wh = readPositiveNumber(warehouseId) ?? getDefaultWarehouseId(db)

  const preview: StockCountImportPreview = {
    matched: [],
    unknownCodes: [],
    ambiguous: [],
    duplicates: [],
    invalidQty: [],
    invalidCost: [],
    defaultedColorCount: 0,
  }
  const seen = new Set<string>()
  const goodsSql = `
    SELECT g.id, g.code, g.spec, g.unit, COALESCE(s.name, '') AS supplier_name
    FROM goods g LEFT JOIN suppliers s ON s.id = g.supplier_id`
  const findGoodsByCode = db.prepare(`${goodsSql} WHERE g.code = ? COLLATE NOCASE ORDER BY g.id`)
  const findGoodsById = db.prepare(`${goodsSql} WHERE g.id = ?`)

  for (const raw of rows as StockCountImportRow[]) {
    const code = String(raw?.code ?? '').trim()
    if (!code) continue

    const rawColor = String(raw?.colorCode ?? '').trim()
    if (!rawColor) preview.defaultedColorCount += 1
    const colorCode = normalizeColorCode(rawColor, db)

    const rawQty = String(raw?.actualQty ?? '').trim()
    const actualQty = Number(rawQty)
    if (!rawQty || !Number.isFinite(actualQty) || actualQty < 0) {
      preview.invalidQty.push({ code, colorCode, raw: rawQty })
      continue
    }

    const rawCost = String(raw?.costPrice ?? '').trim()
    const costPrice = rawCost === '' ? null : Number(rawCost)
    if (costPrice !== null && (!Number.isFinite(costPrice) || costPrice < 0)) {
      preview.invalidCost.push({ code, colorCode, raw: rawCost })
      continue
    }

    const supplierName = String(raw?.supplierName ?? '').trim()
    const goodsId = readPositiveNumber(raw?.goodsId)
    const candidates = goodsId
      ? [findGoodsById.get(goodsId) as ImportGoodsRow | undefined].filter((g): g is ImportGoodsRow => Boolean(g))
      : narrowBySupplier(findGoodsByCode.all(code) as ImportGoodsRow[], supplierName)
    if (candidates.length === 0) {
      preview.unknownCodes.push({ code, supplierName, colorCode, actualQty })
      continue
    }
    if (candidates.length > 1) {
      preview.ambiguous.push({
        code, supplierName, colorCode,
        candidates: [...new Set(candidates.map(g => g.supplier_name || '未绑供货商'))],
      })
      continue
    }
    const goods = candidates[0]

    // 去重按匹配到的商品算：编号相同、供货商不同的两行是两件货，不算重复
    const key = `${goods.id}|${colorCode}`
    if (seen.has(key)) {
      preview.duplicates.push({ code, colorCode })
      continue
    }
    seen.add(key)

    const bookQty = getStockBalanceQty(db, goods.id, colorCode, wh)
    preview.matched.push({
      goodsId: goods.id,
      code: goods.code,
      supplierName: goods.supplier_name,
      spec: goods.spec,
      colorCode,
      unit: goods.unit,
      bookQty,
      actualQty,
      diffQty: roundQty(actualQty - bookQty),
      costPrice,
    })
  }

  return preview
}

/**
 * 同编号的商品按供货商收窄。没填供货商就原样返回（只有一件时直接匹配，多件交给调用方报重名）。
 * 先认全名；全名对不上再认「名字里包含它」，方便填简称（「宏宇」→「佛山宏宇陶瓷」）。
 */
function narrowBySupplier(goods: ImportGoodsRow[], supplierName: string): ImportGoodsRow[] {
  const wanted = supplierName.toLowerCase()
  if (!wanted) return goods
  const exact = goods.filter(g => g.supplier_name.toLowerCase() === wanted)
  if (exact.length > 0) return exact
  return goods.filter(g => g.supplier_name.toLowerCase().includes(wanted))
}

/* ── 内部 ─────────────────────────────────────────────────── */

/**
 * 盘点流水的单位成本（分）：
 * · 期初建账填了成本 → 就用它（迁移库存时带的进价，会参与加权平均）；
 * · 否则按批次当前的加权平均入库成本，报表据此算盘亏损失；
 * · 批次还没有任何带成本的入库（没填成本的期初、没有流水的编号盘盈）→ 退而用商品档案上的进价，
 *   档案也没填才记 0。0 不进加权平均，这批货卖出去会显示「找不到成本」。
 * 日常盘点的成本是按均价记的，加权平均不认 COUNT_ADJUST，不会反过来污染它。
 */
function countCostCents(db: AppDatabase, countType: StockCountType, item: Record<string, unknown>): number {
  if (countType === 'OPENING' && item.cost_price != null) return Math.round(Number(item.cost_price) * 100)
  return Math.round(
    getBatchAverageCostCents(db, Number(item.goods_id), String(item.color_code ?? 'DF'))
      ?? goodsPriceCents(db, Number(item.goods_id)),
  )
}

/** 期初成本：空 = 没填（null）；填了必须是不小于 0 的数字 */
function readCostPrice(value: unknown, code: string): number | null {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const cost = Number(value)
  if (!Number.isFinite(cost) || cost < 0) throw createValidationError(`期初成本无效：${code}`)
  return Math.round(cost * 10000) / 10000
}

function requireDraft(db: AppDatabase, orderId: number, action: string) {
  const row = db.prepare('SELECT * FROM stock_count_orders WHERE id = ?')
    .get(orderId) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`盘点单不存在（ID:${orderId}）`)
  const status = String(row.status ?? '')
  if (status !== 'DRAFT') {
    const label = status === 'POSTED' ? '已过账' : '已作废'
    throw createValidationError(
      `盘点单${label}，不能${action}。已影响库存的单据不可撤销，如需更正请另开一张盘点单。`,
    )
  }
  return row
}

/**
 * 整体替换明细。account 那边行级 patch 是为了并发编辑，盘点单没有这个需求——
 * 草稿一次一个人改，整体替换简单且不会漏删。
 */
function replaceItems(db: AppDatabase, orderId: number, warehouseId: number, countType: StockCountType, items: unknown) {
  if (items === undefined) return
  if (!Array.isArray(items)) throw createValidationError('盘点明细格式无效')

  db.prepare('DELETE FROM stock_count_items WHERE order_id = ?').run(orderId)
  const insert = db.prepare(`
    INSERT INTO stock_count_items
      (order_id, goods_id, code, spec, color_code, unit, book_qty, actual_qty, cost_price, remark)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const findGoods = db.prepare('SELECT id, code, spec, unit FROM goods WHERE id = ?')

  const seen = new Set<string>()
  for (const raw of items as Array<Record<string, unknown>>) {
    const goodsId = readPositiveNumber(raw?.goodsId)
    if (!goodsId) throw createValidationError('盘点明细必须关联商品')
    const goods = findGoods.get(goodsId) as { code: string; spec: string; unit: string } | undefined
    if (!goods) throw createValidationError(`商品不存在（ID:${goodsId}）`)

    const colorCode = normalizeColorCode(raw?.colorCode, db)
    const key = `${goodsId}|${colorCode}`
    if (seen.has(key)) {
      throw createValidationError(`同一张盘点单里「${goods.code} / 色号 ${displayColorCode(db, colorCode)}」重复出现`)
    }
    seen.add(key)

    const actualQty = readNumber(raw?.actualQty)
    if (actualQty < 0) throw createValidationError(`实盘数量不能为负：${goods.code}`)

    // 账面数在**录入时**定格。过账时不再现取，保证盘点员核对过的差异就是落账的差异
    const bookQty = raw?.bookQty !== undefined
      ? readNumber(raw.bookQty)
      : getStockBalanceQty(db, goodsId, colorCode, warehouseId)

    insert.run(
      orderId, goodsId,
      // 编号、规格、单位取商品档案，不用客户端传的（与销售单同一原则）
      String(goods.code ?? ''),
      String(goods.spec ?? ''),
      colorCode,
      String(goods.unit ?? ''),
      bookQty, actualQty,
      // 只有期初建账带成本
      countType === 'OPENING' ? readCostPrice(raw?.costPrice, String(goods.code ?? '')) : null,
      String(raw?.remark ?? '').trim(),
    )
  }
}

function readCountType(value: unknown): StockCountType {
  const raw = String(value ?? 'ROUTINE').trim().toUpperCase()
  if (raw === 'OPENING' || raw === 'ROUTINE') return raw
  throw createValidationError('盘点类型无效，应为 OPENING 或 ROUTINE')
}

function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}

function rowToOrder(row: Record<string, unknown>): StockCountOrder {
  return {
    id: Number(row.id),
    orderNo: String(row.order_no ?? ''),
    date: String(row.date ?? ''),
    countType: String(row.count_type ?? 'ROUTINE') as StockCountType,
    warehouseId: Number(row.warehouse_id ?? 0),
    warehouseName: String(row.warehouse_name ?? ''),
    reversedAt: String(row.reversed_at ?? ''),
    status: String(row.status ?? 'DRAFT') as StockCountStatus,
    remark: String(row.remark ?? ''),
    createdBy: Number(row.created_by ?? 0),
    createdByName: String(row.created_by_name ?? ''),
    postedBy: Number(row.posted_by ?? 0),
    postedByName: String(row.posted_by_name ?? ''),
    postedAt: String(row.posted_at ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    itemCount: Number(row.item_count ?? 0),
    gainQty: Number(row.gain_qty ?? 0),
    lossQty: Number(row.loss_qty ?? 0),
  }
}

function rowToItem(row: Record<string, unknown>): StockCountItem {
  const bookQty = Number(row.book_qty ?? 0)
  const actualQty = Number(row.actual_qty ?? 0)
  return {
    id: Number(row.id),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    supplierName: String(row.supplier_name ?? ''),
    spec: String(row.spec ?? ''),
    colorCode: String(row.color_code ?? 'DF'),
    unit: String(row.unit ?? ''),
    bookQty,
    actualQty,
    diffQty: roundQty(actualQty - bookQty),
    costPrice: row.cost_price == null ? null : Number(row.cost_price),
    remark: String(row.remark ?? ''),
  }
}
