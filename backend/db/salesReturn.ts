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
  type SalesOrderItem,
} from './sales'

/* ── 按原单准备退货 ───────────────────────────────────────── */

export interface ReturnableLine extends SalesOrderItem {
  /** 原单开出的数量 */
  orderedQty: number
  /** 该行累计已退数量（所有已过账的退货单汇总） */
  returnedQty: number
  /** 还能退多少 = 原单量 − 已退量 */
  returnableQty: number
}

export interface ReturnablePrepared {
  order: SalesOrder
  lines: ReturnableLine[]
  /** 整单还剩多少可退。0 = 已经全退完了 */
  totalReturnableQty: number
}

/**
 * 取一张原单的可退明细。
 *
 * **退货不允许凭空开**，必须从原单引用——否则退货量、单价、色号都无从校验，
 * 批次账会立刻乱掉。
 */
export function prepareSalesReturn(db: AppDatabase, sourceOrderId: number): ReturnablePrepared {
  const order = getSalesOrder(db, sourceOrderId)
  assertReturnableOrder(order)

  // 已退量按原单的**明细行**汇总，不是按单汇总：同一张单里不同编号的可退量是独立的
  const returnedRows = db.prepare(`
    SELECT i.source_item_id AS item_id, COALESCE(SUM(i.qty), 0) AS qty
    FROM sales_order_items i
    JOIN sales_orders o ON o.id = i.order_id
    WHERE o.doc_type = 'RETURN' AND o.status = 'POSTED' AND i.source_item_id <> 0
      AND o.source_order_id = ?
    GROUP BY i.source_item_id
  `).all(sourceOrderId) as Array<{ item_id: number; qty: number }>
  const returnedMap = new Map(returnedRows.map(row => [Number(row.item_id), Number(row.qty)]))

  const lines: ReturnableLine[] = (order.items ?? []).map(item => {
    const returnedQty = roundQty(returnedMap.get(item.id) ?? 0)
    return {
      ...item,
      orderedQty: item.qty,
      returnedQty,
      returnableQty: roundQty(item.qty - returnedQty),
    }
  })

  return {
    order,
    lines,
    totalReturnableQty: roundQty(lines.reduce((sum, line) => sum + line.returnableQty, 0)),
  }
}

/* ── 建退货单 ─────────────────────────────────────────────── */

/**
 * 按原单开一张销售退货草稿。
 *
 * 三条硬约束，都在这里挡死：
 * 1. **必须引用原单**，且原单必须是已过账的出库单。
 * 2. **退货量 ≤ 原单量 − 已退量**，逐行校验。
 * 3. **色号必须退回原批次**——退回来的货就是当初发出去的那批，
 *    不能借机换批次，否则批次账就乱了。单价同理沿用原单价，不重新取价。
 */
export function createSalesReturn(db: AppDatabase, input: SalesReturnInput): SalesOrder {
  const create = db.transaction((data: SalesReturnInput) => {
    const sourceOrderId = readPositiveNumber(data.sourceOrderId) ?? 0
    if (!sourceOrderId) throw createValidationError('退货单必须引用原销售单，不能凭空开')

    const prepared = prepareSalesReturn(db, sourceOrderId)
    const reason = String(data.reason ?? '').trim()
    if (!reason) throw createValidationError('请选择退货原因')

    const requested = Array.isArray(data.lines) ? data.lines : []
    if (requested.length === 0) throw createValidationError('请至少选择一行要退的明细')

    const lineMap = new Map(prepared.lines.map(line => [line.id, line]))
    const seen = new Set<number>()
    const rows: Array<{ line: ReturnableLine; qty: number }> = []

    for (const raw of requested as Array<Record<string, unknown>>) {
      const sourceItemId = readPositiveNumber(raw?.sourceItemId) ?? 0
      const line = lineMap.get(sourceItemId)
      if (!line) throw createValidationError(`退货明细引用的原单行不存在（行 ID:${sourceItemId}）`)
      if (seen.has(sourceItemId)) {
        throw createValidationError(`原单行「${line.code} / 色号 ${line.colorCode}」重复出现`)
      }
      seen.add(sourceItemId)

      const qty = roundQty(readNumber(raw?.qty))
      if (!(qty > 0)) continue  // 没填退货量的行直接跳过，不当成错误
      if (qty > line.returnableQty) {
        throw createValidationError(
          `${line.code}（色号 ${line.colorCode}）最多还能退 ${line.returnableQty}，`
          + `本次填了 ${qty}。原单量 ${line.orderedQty}，已退 ${line.returnedQty}。`,
        )
      }
      rows.push({ line, qty })
    }
    if (rows.length === 0) throw createValidationError('所有行的退货量都是 0，没有可退的内容')

    const source = prepared.order
    const now = nowLocal()
    const result = db.prepare(`
      INSERT INTO sales_orders
        (order_no, date, status, doc_type, source_order_id, reason,
         customer_id, customer_name, ledger_id, address, recipient, recipient_phone,
         warehouse_id, total_cents, total_qty, remark, created_by, created_at, updated_at)
      VALUES ('', ?, 'DRAFT', 'RETURN', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
    `).run(
      normalizeIsoDate(data.date),
      sourceOrderId, reason,
      // 客户与地址一律随原单，不可改：退货是退给开单的那个客户，换人就是另一回事
      source.customerId, source.customerName, source.ledgerId, source.address,
      source.recipient, source.recipientPhone,
      readPositiveNumber(data.warehouseId) || source.warehouseId,
      String(data.remark ?? '').trim(),
      readPositiveNumber(data.operatorId) ?? 0, now, now,
    )
    const orderId = Number(result.lastInsertRowid)

    const insert = db.prepare(`
      INSERT INTO sales_order_items
        (order_id, goods_id, code, spec, color_code, unit, qty,
         price_cents, amount_cents, price_source, price_source_note, remark, source_item_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    let totalQty = 0
    let totalCents = 0
    for (const { line, qty } of rows) {
      // 色号与单价都照抄原单行：色号换了批次账就乱，单价换了退款额对不上
      insert.run(
        orderId, line.goodsId, line.code, line.spec, line.colorCode, line.unit, qty,
        line.priceCents, Math.round(line.priceCents * qty),
        line.priceSource, line.priceSourceNote, '', line.id,
      )
      totalQty += qty
      totalCents += Math.round(line.priceCents * qty)
    }
    db.prepare('UPDATE sales_orders SET total_cents = ?, total_qty = ?, updated_at = ? WHERE id = ?')
      .run(totalCents, roundQty(totalQty), nowLocal(), orderId)

    writeLog(
      db,
      `新建销售退货草稿：原单 <strong>${escapeHtml(source.orderNo)}</strong>`
      + `（${escapeHtml(source.customerName)}）${rows.length} 行，原因：${escapeHtml(reason)}`,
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

function assertReturnableOrder(order: SalesOrder) {
  if (order.docType !== 'OUT') {
    throw createValidationError('只能对销售出库单开退货单，退货单与冲销单本身不能再退')
  }
  if (order.status !== 'POSTED') {
    throw createValidationError('原单还没过账，货没出去过，不存在退货。草稿直接改或删即可')
  }
  if (order.reversedById > 0) {
    throw createValidationError(
      `原单已被红冲（冲销单 ${order.reversedByNo}），整张单已作废，不能再退货`,
    )
  }
}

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
     红冲说明这张单根本不该存在，两个说法不能同时成立。 */
  const returned = db.prepare(`
    SELECT COUNT(*) AS c, COALESCE(SUM(total_qty), 0) AS qty
    FROM sales_orders
    WHERE doc_type = 'RETURN' AND status = 'POSTED' AND source_order_id = ?
  `).get(order.id) as { c: number; qty: number }
  if (Number(returned.c ?? 0) > 0) {
    throw createValidationError(
      `这张单已经有 ${returned.c} 张退货单（共退 ${roundQty(Number(returned.qty ?? 0))}），不能再红冲。`
      + '退货已经把货加回库里了，再整单红冲会重复入账。'
      + '如果原单本身就是开错的，请先作废那几张退货单。',
    )
  }
}
