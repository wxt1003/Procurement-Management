/**
 * 销售退货（XSTHD）与销售单红冲。
 *
 * 两件事都会让库存回补，但**业务含义完全不同，用错会让报表失真**：
 *
 * · **退货** = 货真的出去过，客户又退回来。计入销售统计（负数），
 *   原单保持「已过账」不变灰，可以部分退、可以多次退。
 * · **红冲** = 这张单从头到尾就是个错误（开错客户 / 开错编号 / 重复开单）。
 *   不计入销售统计（原单与冲销单互相抵消），原单永久只读，
 *   **只能整单冲，不能部分冲**。
 *
 * 一句话判断：「货真的出去过又回来了」→ 退货；「这张单就是个错误」→ 红冲。
 *
 * **退货按地址开**（2026-09-23 按用户实际业务改）：一个工地完工后余料一起退回，
 * 跨很多张销售单。退货员只填编号和数量，出自哪几张原单由系统按「最近的先退」
 * 分摊，记在 sales_return_allocations 里；每一片按它当初卖的价退款。
 *
 * 建单在这里，**过账仍走 `sales.ts` 的 `postSalesOrder()`**——负库存策略、
 * 幂等唯一索引、单号分配都在那一条路径上，不在这里另开一条。
 *
 * 依赖方向：goods ← stock ← pricing ← sales ← salesReturn。
 */
import {
  type SalesReturnInput,
  type SalesReversalInput,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  nowLocal,
  readNumber,
  readPositiveNumber,
  normalizeIsoDate,
} from './core'
import {
  writeLog,
} from './log'
import {
  getSalesOrder,
  postSalesOrder,
  roundQty,
  type SalesOrder,
} from './sales'
import {
  getDefaultWarehouseId,
} from './stock'

/* ── 按地址准备退货 ───────────────────────────────────────── */

/**
 * 退货按**地址**开，不按单张销售单开。
 *
 * 实际业务是一个工地服务过程中开很多张销售单，完工后余料一起退回——退回的货
 * 天然跨很多张单。要退货员先找出所有原单、再逐张点退货，既费事又容易漏；
 * 打印时 5 个编号还可能拆成 5 张退货单。所以：
 *
 * · 退货员只看到这个地址「卖出过什么、还能退多少」，按「编号 × 色号」汇总；
 * · 填的是「这个编号退多少」，出自哪几张原单由系统分摊（见 allocateLifo）；
 * · 一次退货只出一张 XSTHD 单。
 *
 * 为什么是地址而不是客户：欠款按地址账本记，退货冲减欠款也必须落到具体地址上。
 */
export interface ReturnSourceLine {
  /** 原出库单明细行 */
  sourceItemId: number
  orderId: number
  orderNo: string
  date: string
  soldQty: number
  returnedQty: number
  returnableQty: number
  /** 原单价，退款按它算 */
  priceCents: number
}

export interface LedgerReturnableLine {
  goodsId: number
  code: string
  spec: string
  unit: string
  /** 批次。只能退回卖出过的批次 */
  colorCode: string
  soldQty: number
  returnedQty: number
  returnableQty: number
  /** 来源行，**最近的在前**——分摊时就按这个顺序先退 */
  sources: ReturnSourceLine[]
}

export interface LedgerReturnable {
  ledgerId: number
  customerId: number
  customerName: string
  address: string
  lines: LedgerReturnableLine[]
  totalReturnableQty: number
}

export function prepareLedgerReturn(db: AppDatabase, ledgerId: number): LedgerReturnable {
  const id = readPositiveNumber(ledgerId) ?? 0
  if (!id) throw createValidationError('请先选择送货地址')
  const ledger = db.prepare(`
    SELECT l.id, l.customer_id, l.address, c.name AS customer_name
    FROM debt_ledgers l LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE l.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!ledger) throw createValidationError(`地址账本不存在（ID:${id}）`)

  // 只算已过账、没被红冲的出库单：草稿的货没出去过，红冲的单等于从没发生
  const soldRows = db.prepare(`
    SELECT i.id AS item_id, i.goods_id, i.code, i.spec, i.unit, i.color_code, i.qty, i.price_cents,
           o.id AS order_id, o.order_no, o.date
    FROM sales_order_items i
    JOIN sales_orders o ON o.id = i.order_id
    WHERE o.ledger_id = ? AND o.doc_type = 'OUT' AND o.status = 'POSTED' AND o.reversed_by_id = 0
    ORDER BY o.date DESC, o.id DESC, i.id DESC
  `).all(id) as Record<string, unknown>[]

  const returned = returnedQtyBySource(db, soldRows.map(row => Number(row.item_id)))

  const groups = new Map<string, LedgerReturnableLine>()
  for (const row of soldRows) {
    const goodsId = Number(row.goods_id)
    const colorCode = String(row.color_code ?? 'DF')
    const key = `${goodsId}|${colorCode}`
    let line = groups.get(key)
    if (!line) {
      line = {
        goodsId,
        code: String(row.code ?? ''),
        spec: String(row.spec ?? ''),
        unit: String(row.unit ?? ''),
        colorCode,
        soldQty: 0,
        returnedQty: 0,
        returnableQty: 0,
        sources: [],
      }
      groups.set(key, line)
    }
    const soldQty = roundQty(Number(row.qty ?? 0))
    const returnedQty = roundQty(returned.get(Number(row.item_id)) ?? 0)
    line.sources.push({
      sourceItemId: Number(row.item_id),
      orderId: Number(row.order_id),
      orderNo: String(row.order_no ?? ''),
      date: String(row.date ?? ''),
      soldQty,
      returnedQty,
      returnableQty: roundQty(soldQty - returnedQty),
      priceCents: Number(row.price_cents ?? 0),
    })
    line.soldQty = roundQty(line.soldQty + soldQty)
    line.returnedQty = roundQty(line.returnedQty + returnedQty)
    line.returnableQty = roundQty(line.returnableQty + soldQty - returnedQty)
  }

  const lines = [...groups.values()].sort((a, b) =>
    a.code.localeCompare(b.code) || a.colorCode.localeCompare(b.colorCode))
  return {
    ledgerId: id,
    customerId: Number(ledger.customer_id ?? 0),
    customerName: String(ledger.customer_name ?? ''),
    address: String(ledger.address ?? ''),
    lines,
    totalReturnableQty: roundQty(lines.reduce((sum, line) => sum + line.returnableQty, 0)),
  }
}

/**
 * 各原单行的**已过账**退货量。只认分摊表——那是已退量的唯一依据。
 * 草稿退货不算：草稿的货还没真正退回来，算进去会让同时开的两张草稿互相卡住。
 * 过账时会再校验一次（sales.ts 的 assertReturnAllocationsValid），两张草稿不会一起超退。
 */
function returnedQtyBySource(db: AppDatabase, sourceItemIds: number[]) {
  const result = new Map<number, number>()
  if (sourceItemIds.length === 0) return result
  const rows = db.prepare(`
    SELECT a.source_item_id AS id, COALESCE(SUM(a.qty), 0) AS qty
    FROM sales_return_allocations a
    JOIN sales_order_items ri ON ri.id = a.return_item_id
    JOIN sales_orders r ON r.id = ri.order_id
    WHERE r.doc_type = 'RETURN' AND r.status = 'POSTED'
      AND a.source_item_id IN (SELECT value FROM json_each(?))
    GROUP BY a.source_item_id
  `).all(JSON.stringify(sourceItemIds)) as Array<{ id: number; qty: number }>
  for (const row of rows) result.set(Number(row.id), Number(row.qty))
  return result
}

/**
 * 把一行退货量分摊到原单行上：**最近的销售单先退**。
 *
 * 完工退回的余料，通常就是最后几批送过去、还没用完的货。每一片按它当初
 * 卖的价退款，所以同一编号卖过不同价时，一行退货会是「混合单价」。
 */
export function allocateLifo(sources: ReturnSourceLine[], qty: number) {
  const allocations: Array<{ source: ReturnSourceLine; qty: number; amountCents: number }> = []
  let left = roundQty(qty)
  for (const source of sources) {
    if (left <= 0) break
    if (source.returnableQty <= 0) continue
    const take = roundQty(Math.min(left, source.returnableQty))
    allocations.push({ source, qty: take, amountCents: Math.round(source.priceCents * take) })
    left = roundQty(left - take)
  }
  return { allocations, unallocated: left }
}

/* ── 建退货单 ─────────────────────────────────────────────── */

/**
 * 按地址开一张销售退货草稿。
 *
 * 硬约束都在这里挡死：
 * 1. 只能退这个地址**卖出过**的「编号 × 色号」——色号必须是当初发出去的批次。
 * 2. 每个「编号 × 色号」的退货量 ≤ 该地址累计卖出 − 累计已退。
 * 3. 单价不重新取价，按分摊到的原单行各自的价退。
 *
 * 退货原因选填，95% 的情况是「完工退货」。
 */
export function createSalesReturn(db: AppDatabase, input: SalesReturnInput): SalesOrder {
  const create = db.transaction((data: SalesReturnInput) => {
    const ledgerId = readPositiveNumber(data.ledgerId) ?? 0
    if (!ledgerId) throw createValidationError('请先选择送货地址——退货按地址开')

    const prepared = prepareLedgerReturn(db, ledgerId)
    const requested = Array.isArray(data.lines) ? data.lines as Array<Record<string, unknown>> : []
    const lineMap = new Map(prepared.lines.map(line => [`${line.goodsId}|${line.colorCode}`, line]))

    type Row = { line: LedgerReturnableLine; qty: number; allocations: ReturnType<typeof allocateLifo>['allocations'] }
    const seen = new Set<string>()
    const rows: Row[] = []
    for (const raw of requested) {
      const qty = roundQty(readNumber(raw?.qty))
      if (!(qty > 0)) continue  // 没填退货量的行直接跳过，不当成错误

      const goodsId = readPositiveNumber(raw?.goodsId) ?? 0
      const colorCode = String(raw?.colorCode ?? '').trim() || 'DF'
      const key = `${goodsId}|${colorCode}`
      const line = lineMap.get(key)
      if (!line) {
        throw createValidationError(
          `这个地址没有卖出过该编号的色号 ${colorCode}。退回的货必须是当初发出去的那一批`,
        )
      }
      if (seen.has(key)) throw createValidationError(`${line.code}（色号 ${colorCode}）重复出现`)
      seen.add(key)

      if (qty > line.returnableQty) {
        throw createValidationError(
          `${line.code}（色号 ${colorCode}）最多还能退 ${line.returnableQty}，本次填了 ${qty}。`
          + `这个地址累计卖出 ${line.soldQty}，已退 ${line.returnedQty}。`,
        )
      }
      rows.push({ line, qty, allocations: allocateLifo(line.sources, qty).allocations })
    }
    if (rows.length === 0) throw createValidationError('没有填任何退货量')

    const ledger = db.prepare(`
      SELECT l.id, l.customer_id, l.address, l.recipient, l.recipient_phone,
             c.name AS customer_name
      FROM debt_ledgers l LEFT JOIN debt_customers c ON c.id = l.customer_id
      WHERE l.id = ?
    `).get(ledgerId) as Record<string, unknown>

    const reason = String(data.reason ?? '').trim()
    const now = nowLocal()
    const result = db.prepare(`
      INSERT INTO sales_orders
        (order_no, date, status, doc_type, source_order_id, reason,
         customer_id, customer_name, ledger_id, address, recipient, recipient_phone,
         warehouse_id, total_cents, total_qty, remark, created_by, created_at, updated_at)
      VALUES ('', ?, 'DRAFT', 'RETURN', 0, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
    `).run(
      normalizeIsoDate(data.date),
      reason,
      Number(ledger.customer_id ?? 0), String(ledger.customer_name ?? ''), ledgerId,
      String(ledger.address ?? ''), String(ledger.recipient ?? ''), String(ledger.recipient_phone ?? ''),
      readPositiveNumber(data.warehouseId) || getDefaultWarehouseId(db),
      String(data.remark ?? '').trim(),
      readPositiveNumber(data.operatorId) ?? 0, now, now,
    )
    const orderId = Number(result.lastInsertRowid)

    const insertItem = db.prepare(`
      INSERT INTO sales_order_items
        (order_id, goods_id, code, spec, color_code, unit, qty,
         price_cents, amount_cents, price_source, price_source_note, remark, source_item_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, '', 0)
    `)
    const insertAlloc = db.prepare(`
      INSERT INTO sales_return_allocations (return_item_id, source_item_id, qty, price_cents, amount_cents)
      VALUES (?, ?, ?, ?, ?)
    `)

    let totalQty = 0
    let totalCents = 0
    for (const { line, qty, allocations } of rows) {
      const amountCents = allocations.reduce((sum, a) => sum + a.amountCents, 0)
      const prices = new Set(allocations.map(a => a.source.priceCents))
      // 行上的单价只是展示用的均价；金额以分摊明细逐笔相加为准，不用单价 × 数量反推
      const avgPrice = Math.round(amountCents / qty)
      const note = prices.size > 1 ? '混合单价 · 按原单逐笔' : '原单价'
      const itemId = Number(insertItem.run(
        orderId, line.goodsId, line.code, line.spec, line.colorCode, line.unit, qty,
        avgPrice, amountCents, note,
      ).lastInsertRowid)
      for (const a of allocations) {
        insertAlloc.run(itemId, a.source.sourceItemId, a.qty, a.source.priceCents, a.amountCents)
      }
      totalQty += qty
      totalCents += amountCents
    }
    db.prepare('UPDATE sales_orders SET total_cents = ?, total_qty = ?, updated_at = ? WHERE id = ?')
      .run(totalCents, roundQty(totalQty), nowLocal(), orderId)

    const sourceOrders = new Set(rows.flatMap(r => r.allocations.map(a => a.source.orderNo)))
    writeLog(
      db,
      `新建销售退货草稿：<strong>${escapeHtml(String(ledger.customer_name ?? ''))}</strong>`
      + ` · ${escapeHtml(String(ledger.address ?? ''))}，${rows.length} 行，涉及原单 ${sourceOrders.size} 张`
      + (reason ? `，原因：${escapeHtml(reason)}` : ''),
      'other',
    )
    return getSalesOrder(db, orderId)
  })
  return create(input)
}

/* ── 红冲 ─────────────────────────────────────────────────── */

export interface SalesReversalPreview {
  order: SalesOrder
  /** 红冲后各行的库存变动 */
  stockLines: Array<{ code: string; colorCode: string; qty: number }>
  /**
   * 原单关联到的欠款流水。**不会被自动撤销**——欠款可能已经被部分收款核销过，
   * 自动撤销会破坏已完成的收款记录。这里只负责列出来让人工处理。
   */
  linkedDebts: Array<{ id: number; ledgerId: number; address: string; amountCents: number; date: string }>
}

/**
 * 红冲预检。**把后果摆出来再让人确认**，而不是点完才发现库存被改了。
 */
export function previewSalesReversal(db: AppDatabase, orderId: number): SalesReversalPreview {
  const order = getSalesOrder(db, orderId)
  assertReversableOrder(db, order)

  const linkedDebts = (db.prepare(`
    SELECT t.id, t.ledger_id, t.amount_cents, t.date, l.address
    FROM debt_transactions t
    LEFT JOIN debt_ledgers l ON l.id = t.ledger_id
    WHERE t.order_no = ? AND COALESCE(t.deleted_at, '') = ''
  `).all(order.orderNo) as Record<string, unknown>[]).map(row => ({
    id: Number(row.id),
    ledgerId: Number(row.ledger_id ?? 0),
    address: String(row.address ?? ''),
    amountCents: Number(row.amount_cents ?? 0),
    date: String(row.date ?? ''),
  }))

  return {
    order,
    stockLines: (order.items ?? []).map(item => ({
      code: item.code,
      colorCode: item.colorCode,
      qty: roundQty(item.qty),
    })),
    linkedDebts,
  }
}

/**
 * 整单红冲：生成一张反向冲销单并立即过账，原单标记为「已红冲」后永久只读。
 *
 * **不物理删除已过账的单据**——这是审计底线。两张单互相指向
 * （冲销单的 `source_order_id` → 原单，原单的 `reversed_by_id` → 冲销单）。
 *
 * 冲销单的号是「原单号 + -R」，不占新号段：它不是一笔新业务，
 * 是对某一张具体单据的更正，号上带着原单号才看得出配对关系。
 */
export function reverseSalesOrder(
  db: AppDatabase,
  orderId: number,
  input: SalesReversalInput,
  operatorId?: number,
): { reversal: SalesOrder; original: SalesOrder } {
  const reverse = db.transaction((id: number, data: SalesReversalInput) => {
    const order = getSalesOrder(db, id)
    assertReversableOrder(db, order)

    const reason = String(data?.reason ?? '').trim()
    if (!reason) throw createValidationError('请选择红冲原因')

    const items = order.items ?? []
    if (items.length === 0) throw createValidationError('原单没有明细，无需红冲')

    const operator = readPositiveNumber(operatorId) ?? 0
    const now = nowLocal()
    // 冲销单的日期取**今天**而不是原单日期：红冲是今天发生的更正动作，
    // 记回原单日期会让历史月份的账在结账后被改动
    const date = normalizeIsoDate(data?.date ?? now.slice(0, 10))

    const result = db.prepare(`
      INSERT INTO sales_orders
        (order_no, date, status, doc_type, source_order_id, reason,
         customer_id, customer_name, ledger_id, address, recipient, recipient_phone,
         warehouse_id, total_cents, total_qty, remark, created_by, created_at, updated_at)
      VALUES (?, ?, 'DRAFT', 'REVERSAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `${order.orderNo}-R`, date, id, reason,
      order.customerId, order.customerName, order.ledgerId, order.address,
      order.recipient, order.recipientPhone, order.warehouseId,
      order.totalCents, order.totalQty,
      String(data?.remark ?? '').trim(),
      operator, now, now,
    )
    const reversalId = Number(result.lastInsertRowid)

    const insert = db.prepare(`
      INSERT INTO sales_order_items
        (order_id, goods_id, code, spec, color_code, unit, qty,
         price_cents, amount_cents, price_source, price_source_note, remark, source_item_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const item of items) {
      // 整单原样复制。红冲只能整单冲，所以没有「选行」这回事
      insert.run(
        reversalId, item.goodsId, item.code, item.spec, item.colorCode, item.unit, item.qty,
        item.priceCents, item.amountCents, item.priceSource, item.priceSourceNote, item.remark, item.id,
      )
    }

    // 先把原单标记为已红冲再过账：过账失败（比如负库存被拒）时整个事务回滚，
    // 不会留下「标记了但没冲」的中间态
    db.prepare('UPDATE sales_orders SET reversed_by_id = ?, updated_at = ? WHERE id = ?')
      .run(reversalId, now, id)

    return { reversalId, orderNo: order.orderNo, customerName: order.customerName, reason }
  })

  const staged = reverse(orderId, input)
  // 过账走 sales.ts 的统一入口：负库存策略在那里，红冲时的拦截靠它
  const posted = postSalesOrder(db, staged.reversalId, operatorId).order
  writeLog(
    db,
    `红冲销售单：<strong>${escapeHtml(staged.orderNo)}</strong> → `
    + `<strong>${escapeHtml(posted.orderNo)}</strong>`
    + `（${escapeHtml(staged.customerName)}），原因：${escapeHtml(staged.reason)}`,
    'other',
  )
  return { reversal: posted, original: getSalesOrder(db, orderId) }
}

/* ── 内部 ─────────────────────────────────────────────────── */

function assertReversableOrder(db: AppDatabase, order: SalesOrder) {
  if (order.docType !== 'OUT') {
    throw createValidationError('只能红冲销售出库单')
  }
  if (order.status !== 'POSTED') {
    throw createValidationError('只有已过账的单才需要红冲。草稿直接改或删即可')
  }
  if (order.reversedById > 0) {
    throw createValidationError(`这张单已经被 ${order.reversedByNo} 红冲过了，不能重复红冲`)
  }

  /* 已经退过货的单不能再红冲。
     退货已经把那部分货加回库里了，红冲是整单加回——两者叠加会把同一批货
     重复入账两次，库存凭空多出来。而且业务上也矛盾：退货说明货真的出去过，
     红冲说明这张单根本不该存在，两个说法不能同时成立。

     退货按地址开、跨多张原单，所以「这张单退过没有」要从分摊表反查，
     不能再看退货单头上的 source_order_id。 */
  const returned = db.prepare(`
    SELECT COALESCE(SUM(a.qty), 0) AS qty, GROUP_CONCAT(DISTINCT r.order_no) AS nos
    FROM sales_return_allocations a
    JOIN sales_order_items si ON si.id = a.source_item_id
    JOIN sales_order_items ri ON ri.id = a.return_item_id
    JOIN sales_orders r ON r.id = ri.order_id
    WHERE si.order_id = ? AND r.doc_type = 'RETURN' AND r.status = 'POSTED'
  `).get(order.id) as { qty: number; nos: string | null }
  const returnedQty = roundQty(Number(returned.qty ?? 0))
  if (returnedQty > 0) {
    throw createValidationError(
      `这张单已有 ${returnedQty} 被退货单 ${returned.nos ?? ''} 退回，不能再整单红冲——会重复入账。`
      + '没退的部分如果也要退回，请开退货单。',
    )
  }
}
