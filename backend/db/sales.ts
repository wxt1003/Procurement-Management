/**
 * 销售出库单。**库存能出，进销存闭环成立。**
 *
 * 结构照抄 `backend/db/purchaseOrder.ts`（单头 + 明细 + 汇总），那套形状已在生产验证。
 * 与采购单的三处差别：
 *
 * · 挂 `debt_ledgers`（地址账本）而不是客户——本业务里「城东工地」比「张三」
 *   更能唯一标识一笔生意，而且欠款是按地址记的，挂地址账本才对得上。
 * · 单价有来源（见 pricing.ts 的取价链），来源要落到单据行上，事后查账要用。
 * · 过账扣库存，走 `postStockMovement()` 统一入口——负库存策略挂在那里。
 *
 * **草稿不占单号**：号在过账那一刻才分配，保证 XSCKD 号段连续无空洞，
 * 废弃的草稿不会在序列里留坑。
 *
 * 依赖方向：goods ← stock ← pricing ← sales。
 */
import {
  type SalesOrderFilters,
  type SalesOrderInput,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  moneyToCents,
  normalizeIsoDate,
  nowLocal,
  readNumber,
  readPositiveNumber,
} from './core'
import {
  writeLog,
} from './log'
import {
  resolvePrice,
  type PriceSource,
} from './pricing'
import {
  getDefaultWarehouseId,
  getStockBalanceQty,
  normalizeColorCode,
  postStockMovement,
} from './stock'

export const SALES_SOURCE_TYPE = 'sales_order_item'

/** 沿用已经跑了 3 个月的号段 */
const SALES_OUT_PREFIX = 'XSCKD'
/** 销售退货。`getDebtSalesOrders` 已经在认这个前缀，欠款那边不用改 */
export const SALES_RETURN_PREFIX = 'XSTHD'

export type SalesOrderStatus = 'DRAFT' | 'POSTED' | 'VOID'

/** OUT=出库 · RETURN=销售退货 · REVERSAL=红冲 */
export type SalesDocType = 'OUT' | 'RETURN' | 'REVERSAL'

/**
 * 每种单据过账时的库存方向、流水类型与号段。
 *
 * **红冲写 `SALES_RETURN_IN` 而不是自造一个流水类型**：流水只表达库存方向，
 * 业务语义（退货计入销售额、红冲不计入）由单据的 `doc_type` 表达。
 * 报表要区分两者时去 join 单据，而不是看流水——单据才是业务事实的载体。
 */
const SALES_POST_PLAN: Record<SalesDocType, {
  movementType: 'SALES_OUT' | 'SALES_RETURN_IN'
  /** 库存方向：出库为 -1，回补为 +1 */
  sign: 1 | -1
  prefix: string
  label: string
}> = {
  OUT: { movementType: 'SALES_OUT', sign: -1, prefix: SALES_OUT_PREFIX, label: '销售出库' },
  RETURN: { movementType: 'SALES_RETURN_IN', sign: 1, prefix: SALES_RETURN_PREFIX, label: '销售退货' },
  REVERSAL: { movementType: 'SALES_RETURN_IN', sign: 1, prefix: SALES_OUT_PREFIX, label: '销售单红冲' },
}

export interface SalesOrderItem {
  id: number
  goodsId: number
  code: string
  spec: string
  colorCode: string
  unit: string
  qty: number
  priceCents: number
  amountCents: number
  priceSource: PriceSource
  priceSourceNote: string
  remark: string
  /** 开单/查看时带出的当前可用库存，不落库 */
  availableQty?: number
  /** 旧版（按单退货）遗留的原单行 id；按地址退货后恒为 0，以 allocations 为准 */
  sourceItemId: number
  /** 退货行才有：这一行分摊到了哪几张原单、各退多少、按什么价 */
  allocations?: SalesReturnAllocation[]
}

export interface SalesReturnAllocation {
  sourceItemId: number
  orderNo: string
  date: string
  qty: number
  priceCents: number
  amountCents: number
}

export interface SalesOrder {
  id: number
  orderNo: string
  date: string
  status: SalesOrderStatus
  docType: SalesDocType
  /** 退货/红冲引用的原单 id，0 = 本单就是原单 */
  sourceOrderId: number
  sourceOrderNo: string
  /** 本单被哪张冲销单红冲了。> 0 = 已红冲，永久只读 */
  reversedById: number
  reversedByNo: string
  /** 退货原因 / 红冲原因 */
  reason: string
  /** 退货单涉及的原出库单号。按地址退货会跨多张单，打印时列在底部 */
  returnSourceNos: string[]
  customerId: number
  customerName: string
  ledgerId: number
  address: string
  recipient: string
  recipientPhone: string
  warehouseId: number
  warehouseName: string
  totalCents: number
  totalQty: number
  remark: string
  createdBy: number
  createdByName: string
  postedBy: number
  postedByName: string
  postedAt: string
  createdAt: string
  updatedAt: string
  itemCount: number
  items?: SalesOrderItem[]
}

/* ── 查询 ─────────────────────────────────────────────────── */

export function getSalesOrders(db: AppDatabase, filters: SalesOrderFilters = {}) {
  const where: string[] = ['1=1']
  const params: unknown[] = []

  if (filters.search) {
    where.push(`(o.order_no LIKE ? OR o.customer_name LIKE ? OR o.address LIKE ?
      OR EXISTS (SELECT 1 FROM sales_order_items i WHERE i.order_id = o.id AND i.code LIKE ?))`)
    const like = `%${String(filters.search).trim()}%`
    params.push(like, like, like, like)
  }
  if (filters.status) {
    where.push('o.status = ?')
    params.push(String(filters.status).trim())
  }
  // 缺省只看出库单：退货和红冲各有自己的列表，混在一起会让「本月出库」这类口径失真
  if (filters.docType !== 'ALL') {
    where.push('o.doc_type = ?')
    params.push(String(filters.docType ?? 'OUT').trim())
  }
  const customerId = readPositiveNumber(filters.customerId)
  if (customerId) {
    where.push('o.customer_id = ?')
    params.push(customerId)
  }
  const ledgerId = readPositiveNumber(filters.ledgerId)
  if (ledgerId) {
    where.push('o.ledger_id = ?')
    params.push(ledgerId)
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
           src.order_no AS source_order_no,
           rev.order_no AS reversed_by_no,
           (SELECT GROUP_CONCAT(DISTINCT so.order_no)
              FROM sales_return_allocations a
              JOIN sales_order_items ri ON ri.id = a.return_item_id
              JOIN sales_order_items si ON si.id = a.source_item_id
              JOIN sales_orders so ON so.id = si.order_id
             WHERE ri.order_id = o.id) AS return_source_nos,
           (SELECT COUNT(*) FROM sales_order_items i WHERE i.order_id = o.id) AS item_count
    FROM sales_orders o
    LEFT JOIN warehouses w ON w.id = o.warehouse_id
    LEFT JOIN users cu ON cu.id = o.created_by
    LEFT JOIN users pu ON pu.id = o.posted_by
    LEFT JOIN sales_orders src ON src.id = o.source_order_id
    LEFT JOIN sales_orders rev ON rev.id = o.reversed_by_id
    WHERE ${whereSql}
    ORDER BY o.date DESC, o.id DESC`
  const countSql = `SELECT COUNT(*) AS total FROM sales_orders o WHERE ${whereSql}`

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

export function getSalesOrder(db: AppDatabase, id: number): SalesOrder {
  const row = db.prepare(`
    SELECT o.*, w.name AS warehouse_name,
           cu.display_name AS created_by_name,
           pu.display_name AS posted_by_name,
           src.order_no AS source_order_no,
           rev.order_no AS reversed_by_no,
           (SELECT GROUP_CONCAT(DISTINCT so.order_no)
              FROM sales_return_allocations a
              JOIN sales_order_items ri ON ri.id = a.return_item_id
              JOIN sales_order_items si ON si.id = a.source_item_id
              JOIN sales_orders so ON so.id = si.order_id
             WHERE ri.order_id = o.id) AS return_source_nos
    FROM sales_orders o
    LEFT JOIN sales_orders src ON src.id = o.source_order_id
    LEFT JOIN sales_orders rev ON rev.id = o.reversed_by_id
    LEFT JOIN warehouses w ON w.id = o.warehouse_id
    LEFT JOIN users cu ON cu.id = o.created_by
    LEFT JOIN users pu ON pu.id = o.posted_by
    WHERE o.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`销售单不存在（ID:${id}）`)

  const order = rowToOrder(row)
  const items = (db.prepare('SELECT * FROM sales_order_items WHERE order_id = ? ORDER BY id')
    .all(id) as Record<string, unknown>[]).map(rowToItem)

  // 草稿要带出当前可用库存，开单员才知道够不够；已过账的单是历史事实，不必现取
  if (order.status === 'DRAFT') {
    for (const item of items) {
      item.availableQty = getStockBalanceQty(db, item.goodsId, item.colorCode, order.warehouseId)
    }
  }

  // 退货单每一行带出分摊明细：这一行退的货出自哪几张原单、各按什么价退
  if (order.docType === 'RETURN') {
    const allocations = db.prepare(`
      SELECT a.return_item_id, a.source_item_id, a.qty, a.price_cents, a.amount_cents,
             so.order_no, so.date
      FROM sales_return_allocations a
      JOIN sales_order_items ri ON ri.id = a.return_item_id
      JOIN sales_order_items si ON si.id = a.source_item_id
      JOIN sales_orders so ON so.id = si.order_id
      WHERE ri.order_id = ?
      ORDER BY so.date DESC, so.id DESC
    `).all(id) as Record<string, unknown>[]
    for (const item of items) {
      item.allocations = allocations
        .filter(row => Number(row.return_item_id) === item.id)
        .map(row => ({
          sourceItemId: Number(row.source_item_id),
          orderNo: String(row.order_no ?? ''),
          date: String(row.date ?? ''),
          qty: Number(row.qty ?? 0),
          priceCents: Number(row.price_cents ?? 0),
          amountCents: Number(row.amount_cents ?? 0),
        }))
    }
  }
  order.items = items
  order.itemCount = items.length
  return order
}

export interface SalesStats {
  monthOrders: number
  monthQty: number
  monthAmountCents: number
  draftCount: number
}

/**
 * 本月销售口径。**退货计入（负数），红冲不计入。**
 *
 * 这是退货与红冲最重要的business差别：退货是「货真的出去过又回来了」，
 * 销售额该减掉；红冲是「这张单从头到尾就是个错误」，原单与冲销单在报表里
 * 互相抵消——所以两张都不计，而不是各计一次正负。
 *
 * 已被红冲的原单（`reversed_by_id > 0`）同样排除，否则红冲就只抵消了一半。
 */
export function getSalesStats(db: AppDatabase): SalesStats {
  const month = nowLocal().slice(0, 7)
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN counted THEN 1 ELSE 0 END), 0) AS monthOrders,
      COALESCE(SUM(CASE WHEN counted THEN signed_qty ELSE 0 END), 0) AS monthQty,
      COALESCE(SUM(CASE WHEN counted THEN signed_cents ELSE 0 END), 0) AS monthAmount,
      COALESCE(SUM(CASE WHEN status = 'DRAFT' THEN 1 ELSE 0 END), 0) AS draftCount
    FROM (
      SELECT status,
             status = 'POSTED' AND date LIKE ?
               AND doc_type IN ('OUT', 'RETURN') AND reversed_by_id = 0 AS counted,
             CASE WHEN doc_type = 'RETURN' THEN -total_qty ELSE total_qty END AS signed_qty,
             CASE WHEN doc_type = 'RETURN' THEN -total_cents ELSE total_cents END AS signed_cents
      FROM sales_orders
    )
  `).get(`${month}%`) as Record<string, number>
  return {
    monthOrders: Number(row.monthOrders ?? 0),
    monthQty: roundQty(Number(row.monthQty ?? 0)),
    monthAmountCents: Number(row.monthAmount ?? 0),
    draftCount: Number(row.draftCount ?? 0),
  }
}

/* ── 建单 / 改单 / 删单 ───────────────────────────────────── */

export function createSalesOrder(db: AppDatabase, input: SalesOrderInput): SalesOrder {
  const create = db.transaction((data: SalesOrderInput) => {
    const head = normalizeHead(db, data)
    const now = nowLocal()
    const result = db.prepare(`
      INSERT INTO sales_orders
        (order_no, date, status, customer_id, customer_name, ledger_id, address,
         recipient, recipient_phone, warehouse_id, total_cents, total_qty,
         remark, created_by, created_at, updated_at)
      VALUES ('', ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
    `).run(
      head.date, head.customerId, head.customerName, head.ledgerId, head.address,
      head.recipient, head.recipientPhone, head.warehouseId,
      head.remark, readPositiveNumber(data.operatorId) ?? 0, now, now,
    )
    const orderId = Number(result.lastInsertRowid)
    replaceItems(db, orderId, data.items)
    recalcTotals(db, orderId)
    return getSalesOrder(db, orderId)
  })
  return create(input)
}

export function updateSalesOrder(db: AppDatabase, id: number, input: SalesOrderInput): SalesOrder {
  const update = db.transaction((orderId: number, data: SalesOrderInput) => {
    const before = requireDraft(db, orderId, '修改')
    // 退货草稿的明细带着分摊记录（出自哪几张原单、各按什么价），按出库单的方式
    // 整体替换明细会把分摊连带删掉。退货草稿要改就删掉重开，开一张只要几秒
    if (String(before.doc_type ?? 'OUT') !== 'OUT') {
      throw createValidationError('退货单草稿不能修改，删除后重新开一张即可')
    }
    const head = normalizeHead(db, data, before)
    db.prepare(`
      UPDATE sales_orders
      SET date = ?, customer_id = ?, customer_name = ?, ledger_id = ?, address = ?,
          recipient = ?, recipient_phone = ?, warehouse_id = ?, remark = ?, updated_at = ?
      WHERE id = ?
    `).run(
      head.date, head.customerId, head.customerName, head.ledgerId, head.address,
      head.recipient, head.recipientPhone, head.warehouseId, head.remark, nowLocal(), orderId,
    )
    if (data.items !== undefined) replaceItems(db, orderId, data.items)
    recalcTotals(db, orderId)
    return getSalesOrder(db, orderId)
  })
  return update(id, input)
}

export function deleteSalesOrder(db: AppDatabase, id: number) {
  const remove = db.transaction((orderId: number) => {
    const row = requireDraft(db, orderId, '删除')
    db.prepare('DELETE FROM sales_orders WHERE id = ?').run(orderId)
    writeLog(db, `删除销售单草稿：<strong>${escapeHtml(String(row.order_no ?? `#${orderId}`))}</strong>`, 'other')
  })
  remove(id)
}

/* ── 过账 ─────────────────────────────────────────────────── */

export interface SalesPostResult {
  order: SalesOrder
  /** 过账后结存变负的行，交给界面提示（负库存策略为「警告放行」时会发生） */
  negativeLines: Array<{ code: string; colorCode: string; balanceQty: number }>
}

/**
 * 过账。**销售链上三种单据（出库 / 退货 / 红冲）共用这一条路径。**
 *
 * 库存变动一律走 `postStockMovement()`——负库存策略、幂等唯一索引都挂在那里，
 * 这里不重复实现，也不绕过去。方向与流水类型由 `doc_type` 决定，
 * 不让调用方自己传：传错一个符号就是库存加减反了，而且事后看不出来。
 *
 * **单号在这一刻才分配**，草稿不占号。红冲单例外——它的号是
 * 「原单号 + -R」，建单时就定死了（见 `salesReturn.ts`）。
 */
export function postSalesOrder(db: AppDatabase, id: number, operatorId?: number): SalesPostResult {
  const post = db.transaction((orderId: number) => {
    const row = requireDraft(db, orderId, '过账')
    const items = db.prepare('SELECT * FROM sales_order_items WHERE order_id = ? ORDER BY id')
      .all(orderId) as Record<string, unknown>[]
    if (items.length === 0) throw createValidationError('单据没有明细，无法过账')

    const docType = String(row.doc_type ?? 'OUT') as SalesDocType
    const plan = SALES_POST_PLAN[docType]
    if (!plan) throw createValidationError(`未知的单据类型：${docType}`)
    if (docType === 'RETURN') assertReturnAllocationsValid(db, orderId)

    const warehouseId = Number(row.warehouse_id)
    const date = String(row.date)
    const operator = readPositiveNumber(operatorId) ?? 0
    const negativeLines: SalesPostResult['negativeLines'] = []

    for (const item of items) {
      const result = postStockMovement(db, {
        date,
        type: plan.movementType,
        goodsId: Number(item.goods_id),
        code: item.code,
        spec: item.spec,
        colorCode: item.color_code,
        unit: item.unit,
        warehouseId,
        // 出库为负、退货与红冲为正（货回到库里）
        qty: plan.sign * roundQty(Number(item.qty ?? 0)),
        sourceType: SALES_SOURCE_TYPE,
        sourceLineId: Number(item.id),
        operatorId: operator,
        remark: String(item.remark ?? ''),
      })
      if (result.wentNegative) {
        negativeLines.push({
          code: String(item.code ?? ''),
          colorCode: String(item.color_code ?? ''),
          balanceQty: result.balanceQty,
        })
      }
    }

    const now = nowLocal()
    // 红冲单的号在建单时就定死（原单号 + -R），不再重新分配
    const orderNo = String(row.order_no ?? '') || buildSalesNo(db, date, plan.prefix)
    db.prepare(`
      UPDATE sales_orders
      SET order_no = ?, status = 'POSTED', posted_by = ?, posted_at = ?, updated_at = ?
      WHERE id = ?
    `).run(orderNo, operator, now, now, orderId)

    writeLog(
      db,
      `${plan.label}过账：<strong>${escapeHtml(orderNo)}</strong>（${escapeHtml(String(row.customer_name ?? ''))}）`
      + `${items.length} 行`
      + (negativeLines.length > 0 ? `，其中 ${negativeLines.length} 行库存转负` : ''),
      'other',
    )
    return { order: getSalesOrder(db, orderId), negativeLines }
  })
  return post(id)
}

/** 作废草稿。已过账的动了库存，只能走销售退货 / 红冲（M4） */
export function voidSalesOrder(db: AppDatabase, id: number): SalesOrder {
  const voidTx = db.transaction((orderId: number) => {
    const row = requireDraft(db, orderId, '作废')
    db.prepare("UPDATE sales_orders SET status = 'VOID', updated_at = ? WHERE id = ?")
      .run(nowLocal(), orderId)
    writeLog(db, `作废销售单：<strong>${escapeHtml(String(row.order_no ?? `#${orderId}`))}</strong>`, 'other')
    return getSalesOrder(db, orderId)
  })
  return voidTx(id)
}

/* ── 开单辅助 ─────────────────────────────────────────────── */

export interface SalesGoodsOption {
  goodsId: number
  code: string
  brand: string
  spec: string
  unit: string
  colorCode: string
  availableQty: number
  priceCents: number | null
  priceSource: PriceSource
  priceSourceNote: string
}

/**
 * 开单时按编号搜可售的 (编号 × 色号)。
 *
 * **零结存也返回，但标出来**——开单员需要知道「这个色号有过但卖完了」，
 * 隐藏会让他以为从来没进过货。
 */
export function searchSalesGoods(
  db: AppDatabase,
  code: unknown,
  customerId?: number,
  warehouseId?: number,
): SalesGoodsOption[] {
  const keyword = String(code ?? '').trim()
  if (!keyword) return []
  const wh = readPositiveNumber(warehouseId) ?? getDefaultWarehouseId(db)

  const rows = db.prepare(`
    SELECT g.id AS goods_id, g.code, g.brand, g.spec, g.unit,
           b.color_code, b.qty
    FROM goods g
    LEFT JOIN stock_balances b ON b.goods_id = g.id AND b.warehouse_id = ?
    WHERE g.code LIKE ?
    ORDER BY g.code, (b.qty IS NULL), b.qty DESC
    LIMIT 60
  `).all(wh, `%${keyword}%`) as Record<string, unknown>[]

  // 取价按 (客户, 编号) 一次算好，同一编号的多个色号共用——色号不影响定价
  const priceCache = new Map<number, ReturnType<typeof resolvePrice>>()
  return rows.map(row => {
    const goodsId = Number(row.goods_id)
    if (!priceCache.has(goodsId)) {
      priceCache.set(goodsId, resolvePrice(db, readPositiveNumber(customerId) ?? 0, goodsId))
    }
    const price = priceCache.get(goodsId)!
    return {
      goodsId,
      code: String(row.code ?? ''),
      brand: String(row.brand ?? ''),
      spec: String(row.spec ?? ''),
      unit: String(row.unit ?? ''),
      colorCode: String(row.color_code ?? '') || normalizeColorCode(''),
      availableQty: roundQty(Number(row.qty ?? 0)),
      priceCents: price.priceCents,
      priceSource: price.source,
      priceSourceNote: price.note,
    }
  })
}

/* ── 内部 ─────────────────────────────────────────────────── */

function requireDraft(db: AppDatabase, orderId: number, action: string) {
  const row = db.prepare('SELECT * FROM sales_orders WHERE id = ?')
    .get(orderId) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`销售单不存在（ID:${orderId}）`)
  const status = String(row.status ?? '')
  if (status !== 'DRAFT') {
    const label = status === 'POSTED' ? '已过账' : '已作废'
    throw createValidationError(
      `销售单${label}，不能${action}。已影响库存的单据不可撤销，如需更正请开销售退货单或红冲。`,
    )
  }
  return row
}

/**
 * 单头归一。客户与地址账本必须对得上——挂错账本，欠款就记到别人头上了。
 */
function normalizeHead(db: AppDatabase, data: SalesOrderInput, before?: Record<string, unknown>) {
  const ledgerId = data.ledgerId === undefined
    ? Number(before?.ledger_id ?? 0)
    : (readPositiveNumber(data.ledgerId) ?? 0)
  if (!ledgerId) throw createValidationError('请选择送货地址（地址账本）')

  const ledger = db.prepare(`
    SELECT l.id, l.customer_id, l.address, l.recipient, l.recipient_phone, l.status,
           c.name AS customer_name
    FROM debt_ledgers l LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE l.id = ?
  `).get(ledgerId) as Record<string, unknown> | undefined
  if (!ledger) throw createValidationError(`地址账本不存在（ID:${ledgerId}）`)

  /* 已归档的账本挡在**建单**这一步，不能等到过账之后。
     `createDebtTransaction` 拒绝给已归档账本记账，如果这里放行，就会出现
     「库存已经扣了、欠款却记不进去」的死局——出库不可撤销，只能再开退货单。
     两个模块必须用同一个口径。 */
  if (String(ledger.status ?? '') === 'ARCHIVED') {
    throw createValidationError(
      `地址账本「${String(ledger.address ?? '')}」已归档，不能开销售单。`
      + '归档的账本无法记欠款，出库后会对不上账；如需继续使用请先在地址账本里恢复。',
    )
  }

  // 客户从账本反查，不信前端传的——传错了欠款会记到别人头上
  const customerId = Number(ledger.customer_id ?? 0)
  const requested = readPositiveNumber(data.customerId)
  if (requested && requested !== customerId) {
    throw createValidationError('所选地址不属于该客户，请重新选择')
  }

  return {
    date: normalizeIsoDate(data.date ?? before?.date),
    customerId,
    customerName: String(ledger.customer_name ?? ''),
    ledgerId,
    address: String(ledger.address ?? ''),
    recipient: data.recipient === undefined
      ? String(before?.recipient ?? ledger.recipient ?? '')
      : String(data.recipient ?? '').trim(),
    recipientPhone: data.recipientPhone === undefined
      ? String(before?.recipient_phone ?? ledger.recipient_phone ?? '')
      : String(data.recipientPhone ?? '').trim(),
    // ?? 链在这里救不了场：Number(undefined ?? 0) 是 0，不是 nullish，会一路漏到外键约束
    warehouseId: readPositiveNumber(data.warehouseId)
      || readPositiveNumber(before?.warehouse_id)
      || getDefaultWarehouseId(db),
    remark: data.remark === undefined ? String(before?.remark ?? '') : String(data.remark ?? '').trim(),
  }
}

/** 整体替换明细。草稿一次一个人改，不需要 account 那种行级 patch */
function replaceItems(db: AppDatabase, orderId: number, items: unknown) {
  if (items === undefined) return
  if (!Array.isArray(items)) throw createValidationError('销售明细格式无效')

  db.prepare('DELETE FROM sales_order_items WHERE order_id = ?').run(orderId)
  const insert = db.prepare(`
    INSERT INTO sales_order_items
      (order_id, goods_id, code, spec, color_code, unit, qty,
       price_cents, amount_cents, price_source, price_source_note, remark, source_item_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const findGoods = db.prepare('SELECT id, code, spec, unit FROM goods WHERE id = ?')

  const seen = new Set<string>()
  for (const raw of items as Array<Record<string, unknown>>) {
    const goodsId = readPositiveNumber(raw?.goodsId)
    if (!goodsId) throw createValidationError('销售明细必须关联商品')
    const goods = findGoods.get(goodsId) as { code: string; spec: string; unit: string } | undefined
    if (!goods) throw createValidationError(`商品不存在（ID:${goodsId}）`)

    const colorCode = normalizeColorCode(raw?.colorCode)
    const key = `${goodsId}|${colorCode}`
    if (seen.has(key)) {
      throw createValidationError(`同一张销售单里「${goods.code} / 色号 ${colorCode}」重复出现`)
    }
    seen.add(key)

    const qty = roundQty(readNumber(raw?.qty))
    if (!(qty > 0)) throw createValidationError(`${goods.code} 的数量必须大于 0`)

    // 单价允许为 0（赠品、样品），但不允许为负
    const priceCents = raw?.priceCents !== undefined
      ? Math.trunc(readNumber(raw.priceCents))
      : moneyToCents(raw?.price ?? 0)
    if (priceCents < 0) throw createValidationError(`${goods.code} 的单价不能为负`)

    const source = String(raw?.priceSource ?? 'MANUAL').trim().toUpperCase()
    const priceSource: PriceSource =
      source === 'TIER' || source === 'LAST_CUSTOMER' || source === 'LAST_GLOBAL' ? source : 'MANUAL'

    insert.run(
      orderId, goodsId,
      String(raw?.code ?? goods.code ?? ''),
      String(raw?.spec ?? goods.spec ?? ''),
      colorCode,
      String(raw?.unit ?? goods.unit ?? ''),
      qty, priceCents, Math.round(priceCents * qty),
      priceSource, String(raw?.priceSourceNote ?? '').trim(),
      String(raw?.remark ?? '').trim(),
      readPositiveNumber(raw?.sourceItemId) ?? 0,
    )
  }
}

/** 汇总从明细现算并回写，不做增量——增量一旦漂了就再也对不齐 */
function recalcTotals(db: AppDatabase, orderId: number) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(amount_cents), 0) AS amount, COALESCE(SUM(qty), 0) AS qty
    FROM sales_order_items WHERE order_id = ?
  `).get(orderId) as { amount: number; qty: number }
  db.prepare('UPDATE sales_orders SET total_cents = ?, total_qty = ?, updated_at = ? WHERE id = ?')
    .run(Math.trunc(Number(row.amount ?? 0)), roundQty(Number(row.qty ?? 0)), nowLocal(), orderId)
}

/**
 * `<前缀>-YYYYMMDD-NNNN`，按单据日期。出库用 XSCKD、退货用 XSTHD。
 *
 * 号段与现有每日流水里的 `account_entries.subject` 同源——那边已经跑了 3 个月、
 * 有 477 个 XSCKD 号。所以生成时**要避开账目里已经用掉的号**，否则两边会撞。
 * 欠款流水（`debt_transactions.order_no`）同样共用这个号段，也要避开：
 * 撞上了会让「过账后记欠款」那一步被唯一性校验拒掉。
 */
function buildSalesNo(db: AppDatabase, date: string, docPrefix = SALES_OUT_PREFIX) {
  const datePart = (date || nowLocal().slice(0, 10)).replace(/-/g, '')
  const prefix = `${docPrefix}-${datePart}-`

  const lastOrder = db.prepare(
    'SELECT order_no FROM sales_orders WHERE order_no LIKE ? ORDER BY order_no DESC LIMIT 1',
  ).get(`${prefix}%`) as { order_no?: string } | undefined
  // 账目模块的历史单号也要避开——两边共用一个号段
  const lastEntry = db.prepare(
    'SELECT subject FROM account_entries WHERE subject LIKE ? ORDER BY subject DESC LIMIT 1',
  ).get(`${prefix}%`) as { subject?: string } | undefined

  const lastDebt = db.prepare(
    'SELECT order_no FROM debt_transactions WHERE order_no LIKE ? ORDER BY order_no DESC LIMIT 1',
  ).get(`${prefix}%`) as { order_no?: string } | undefined

  const seqOf = (value?: string) => (value ? Number(value.slice(prefix.length)) || 0 : 0)
  let seq = Math.max(
    seqOf(lastOrder?.order_no),
    seqOf(lastEntry?.subject),
    seqOf(lastDebt?.order_no),
  )

  const orderExists = db.prepare('SELECT 1 FROM sales_orders WHERE order_no = ?')
  const entryExists = db.prepare('SELECT 1 FROM account_entries WHERE subject = ?')
  // 欠款流水的单号有唯一性校验（assertUniqueDebtOrderNo），撞上了会让
  // 「过账后记一笔欠款」那一步被拒——而那时库存已经扣了，退不回去
  const debtExists = db.prepare('SELECT 1 FROM debt_transactions WHERE order_no = ?')
  for (let attempt = 0; attempt < 500; attempt += 1) {
    seq += 1
    const candidate = prefix + String(seq).padStart(4, '0')
    if (!orderExists.get(candidate) && !entryExists.get(candidate) && !debtExists.get(candidate)) {
      return candidate
    }
  }
  throw createValidationError('当日单号已用尽')
}

/**
 * 退货单过账前再校验一次分摊。
 *
 * 建草稿时算的「可退量」只看**已过账**的退货——两张草稿同时开，可能占用同一批
 * 可退量；草稿放着的这段时间里，原单也可能被红冲了。任何一种情况下过账，
 * 都会退出比卖出去的还多的货。所以过账这一刻按最新数据重算，不信草稿当时的结果。
 */
function assertReturnAllocationsValid(db: AppDatabase, returnOrderId: number) {
  const rows = db.prepare(`
    SELECT a.source_item_id, a.qty,
           si.qty AS sold_qty, si.code, si.color_code,
           so.order_no AS source_no, so.status AS source_status, so.reversed_by_id,
           COALESCE((
             SELECT SUM(a2.qty)
             FROM sales_return_allocations a2
             JOIN sales_order_items ri2 ON ri2.id = a2.return_item_id
             JOIN sales_orders r2 ON r2.id = ri2.order_id
             WHERE a2.source_item_id = a.source_item_id
               AND r2.doc_type = 'RETURN' AND r2.status = 'POSTED'
           ), 0) AS posted_returned
    FROM sales_return_allocations a
    JOIN sales_order_items ri ON ri.id = a.return_item_id
    JOIN sales_order_items si ON si.id = a.source_item_id
    JOIN sales_orders so ON so.id = si.order_id
    WHERE ri.order_id = ?
  `).all(returnOrderId) as Record<string, unknown>[]
  if (rows.length === 0) throw createValidationError('退货单没有分摊到任何原单，无法过账')

  for (const row of rows) {
    const label = `${String(row.code ?? '')}（色号 ${String(row.color_code ?? '')}）`
    if (Number(row.reversed_by_id ?? 0) > 0) {
      throw createValidationError(
        `${label} 分摊到的原单 ${String(row.source_no ?? '')} 已被红冲，整张单已作废。请删除这张退货草稿后重开`,
      )
    }
    const left = roundQty(Number(row.sold_qty ?? 0) - Number(row.posted_returned ?? 0))
    if (Number(row.qty ?? 0) > left) {
      throw createValidationError(
        `${label} 在原单 ${String(row.source_no ?? '')} 上只剩 ${left} 可退，这张草稿要退 ${Number(row.qty)}——`
        + '开这张草稿之后，已经有别的退货单过账退过了。请删除这张退货草稿后重开',
      )
    }
  }
}

export function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}

export function rowToOrder(row: Record<string, unknown>): SalesOrder {
  return {
    id: Number(row.id),
    orderNo: String(row.order_no ?? ''),
    date: String(row.date ?? ''),
    status: String(row.status ?? 'DRAFT') as SalesOrderStatus,
    docType: String(row.doc_type ?? 'OUT') as SalesDocType,
    sourceOrderId: Number(row.source_order_id ?? 0),
    sourceOrderNo: String(row.source_order_no ?? ''),
    reversedById: Number(row.reversed_by_id ?? 0),
    reversedByNo: String(row.reversed_by_no ?? ''),
    reason: String(row.reason ?? ''),
    returnSourceNos: String(row.return_source_nos ?? '')
      .split(',').map(no => no.trim()).filter(Boolean).sort(),
    customerId: Number(row.customer_id ?? 0),
    customerName: String(row.customer_name ?? ''),
    ledgerId: Number(row.ledger_id ?? 0),
    address: String(row.address ?? ''),
    recipient: String(row.recipient ?? ''),
    recipientPhone: String(row.recipient_phone ?? ''),
    warehouseId: Number(row.warehouse_id ?? 0),
    warehouseName: String(row.warehouse_name ?? ''),
    totalCents: Number(row.total_cents ?? 0),
    totalQty: Number(row.total_qty ?? 0),
    remark: String(row.remark ?? ''),
    createdBy: Number(row.created_by ?? 0),
    createdByName: String(row.created_by_name ?? ''),
    postedBy: Number(row.posted_by ?? 0),
    postedByName: String(row.posted_by_name ?? ''),
    postedAt: String(row.posted_at ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    itemCount: Number(row.item_count ?? 0),
  }
}

export function rowToItem(row: Record<string, unknown>): SalesOrderItem {
  return {
    id: Number(row.id),
    sourceItemId: Number(row.source_item_id ?? 0),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    colorCode: String(row.color_code ?? 'DF'),
    unit: String(row.unit ?? ''),
    qty: Number(row.qty ?? 0),
    priceCents: Number(row.price_cents ?? 0),
    amountCents: Number(row.amount_cents ?? 0),
    priceSource: String(row.price_source ?? 'MANUAL') as PriceSource,
    priceSourceNote: String(row.price_source_note ?? ''),
    remark: String(row.remark ?? ''),
  }
}
