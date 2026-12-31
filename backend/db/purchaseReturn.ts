/**
 * 采购退货（CGTHD）与采购入库单红冲。
 *
 * 和销售侧对称，但方向相反：**两者都扣减库存**，所以都可能把结存打成负数。
 *
 * · **采购退货** = 货真的进过库，退回给供应商（发错货、质量问题）。
 * · **红冲入库单** = 这张入库单从头到尾就是个错误（审错了、重复入库）。
 *
 * **红冲入库单是最容易被忽略的负库存场景**（见 plan §D9 的表）：
 * 货已经卖出去了，这时再冲销当初的入库单，结存必然转负。这个拦截不在本文件
 * 实现——它挂在 `postStockMovement()` 里，新增单据类型自动继承。本文件只负责
 * 把后果在预检里摆出来。
 *
 * 依赖方向：goods ← stock ← purchase ← stockInbound ← purchaseReturn。
 */
import {
  type PurchaseReturnInput,
  type PurchaseReversalInput,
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
  getStockBalanceQty,
  postStockMovement,
} from './stock'
import { displayColorCode } from './stockAlertRules'
import { unlinkFreightAllocation } from './freightAllocation'
import { voidInboundTracks } from './directTrack'
import { SUBMIT_STATUS, syncInboundStatus } from './inboundStatus'
import {
  STOCK_INBOUND_SOURCE_TYPE,
  getInboundOrder,
  type StockInboundItem,
  type StockInboundOrder,
} from './stockInbound'

const PURCHASE_RETURN_PREFIX = 'CGTHD'

/* ── 按原入库单准备退货 ───────────────────────────────────── */

export interface InboundReturnableLine extends StockInboundItem {
  /** 该行累计已退数量 */
  returnedQty: number
  /** 还能退多少 = 入库量 − 已退量 */
  returnableQty: number
  /** 该 (编号, 色号) 的当前结存。退货量可以超过它，但会把库存打负 */
  balanceQty: number
}

export interface InboundReturnablePrepared {
  order: StockInboundOrder
  lines: InboundReturnableLine[]
  totalReturnableQty: number
}

/**
 * 取一张原入库单的可退明细。
 *
 * **退货不允许凭空开**，必须从原入库单引用——否则退货量、进价、色号都无从校验。
 */
export function preparePurchaseReturn(db: AppDatabase, sourceOrderId: number): InboundReturnablePrepared {
  const order = getInboundOrder(db, sourceOrderId)
  assertReturnableInbound(order)

  const returnedRows = db.prepare(`
    SELECT i.source_item_id AS item_id, COALESCE(SUM(i.received_qty), 0) AS qty
    FROM stock_inbound_items i
    JOIN stock_inbound_orders o ON o.id = i.order_id
    WHERE o.doc_type = 'RETURN' AND i.source_item_id <> 0 AND o.source_order_id = ?
    GROUP BY i.source_item_id
  `).all(sourceOrderId) as Array<{ item_id: number; qty: number }>
  const returnedMap = new Map(returnedRows.map(row => [Number(row.item_id), Number(row.qty)]))

  const lines: InboundReturnableLine[] = (order.items ?? []).map(item => {
    const returnedQty = roundQty(returnedMap.get(item.id) ?? 0)
    return {
      ...item,
      returnedQty,
      returnableQty: roundQty(item.receivedQty - returnedQty),
      balanceQty: getStockBalanceQty(db, item.goodsId, item.colorCode, order.warehouseId),
    }
  })

  return {
    order,
    lines,
    totalReturnableQty: roundQty(lines.reduce((sum, line) => sum + line.returnableQty, 0)),
  }
}

/* ── 建并过账采购退货单 ───────────────────────────────────── */

export interface PurchaseReturnResult {
  order: StockInboundOrder
  /** 过账后结存变负的行。负库存策略为「警告放行」时才可能非空 */
  negativeLines: Array<{ code: string; colorCode: string; balanceQty: number }>
}

/**
 * 开一张采购退货单并立即过账。
 *
 * 和入库单一样**没有草稿态**——入库单本身就是审核通过那一刻才产生的，
 * 退货沿用同一形态：建单即过账，由权限（`stock.outbound.create`）而不是
 * 二次审核来约束谁能做。
 */
export function createPurchaseReturn(
  db: AppDatabase,
  input: PurchaseReturnInput,
  operatorId?: number,
): PurchaseReturnResult {
  const create = db.transaction((data: PurchaseReturnInput) => {
    const sourceOrderId = readPositiveNumber(data.sourceOrderId) ?? 0
    if (!sourceOrderId) throw createValidationError('退货单必须引用原入库单，不能凭空开')

    const prepared = preparePurchaseReturn(db, sourceOrderId)
    const reason = String(data.reason ?? '').trim()
    if (!reason) throw createValidationError('请选择退货原因')

    const requested = Array.isArray(data.lines) ? data.lines : []
    if (requested.length === 0) throw createValidationError('请至少选择一行要退的明细')

    const lineMap = new Map(prepared.lines.map(line => [line.id, line]))
    const seen = new Set<number>()
    const rows: Array<{ line: InboundReturnableLine; qty: number }> = []

    for (const raw of requested as Array<Record<string, unknown>>) {
      const sourceItemId = readPositiveNumber(raw?.sourceItemId) ?? 0
      const line = lineMap.get(sourceItemId)
      if (!line) throw createValidationError(`退货明细引用的原单行不存在（行 ID:${sourceItemId}）`)
      if (seen.has(sourceItemId)) {
        throw createValidationError(`原单行「${line.code} / 色号 ${displayColorCode(db, line.colorCode)}」重复出现`)
      }
      seen.add(sourceItemId)

      const qty = roundQty(readNumber(raw?.qty))
      if (!(qty > 0)) continue
      if (qty > line.returnableQty) {
        throw createValidationError(
          `${line.code}（色号 ${displayColorCode(db, line.colorCode)}）最多还能退 ${line.returnableQty}，`
          + `本次填了 ${qty}。入库量 ${line.receivedQty}，已退 ${line.returnedQty}。`,
        )
      }
      rows.push({ line, qty })
    }
    if (rows.length === 0) throw createValidationError('所有行的退货量都是 0，没有可退的内容')

    const source = prepared.order
    const date = normalizeIsoDate(data.date)
    const operator = readPositiveNumber(operatorId) ?? 0
    const orderNo = buildPurchaseReturnNo(db, date)
    const now = nowLocal()

    const result = db.prepare(`
      INSERT INTO stock_inbound_orders
        (order_no, date, doc_type, source_order_id, reason,
         supplier_id, supplier_name, warehouse_id, submitted_by, approved_by, approved_at,
         remark, created_at)
      VALUES (?, ?, 'RETURN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderNo, date, sourceOrderId, reason,
      source.supplierId, source.supplierName,
      readPositiveNumber(data.warehouseId) || source.warehouseId,
      operator, operator, now,
      String(data.remark ?? '').trim(), now,
    )
    const orderId = Number(result.lastInsertRowid)

    const insert = db.prepare(`
      INSERT INTO stock_inbound_items
        (order_id, record_id, purchase_order_id, source_item_id, goods_id, code, spec, color_code, unit,
         ordered_qty, received_qty, price, cost_price, diff_reason, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
    `)
    const warehouseId = readPositiveNumber(data.warehouseId) || source.warehouseId
    const negativeLines: PurchaseReturnResult['negativeLines'] = []

    for (const { line, qty } of rows) {
      // ordered_qty 与 received_qty 都填退货量：表上那条
      // CHECK (received_qty = ordered_qty OR diff_reason <> '') 是给入库差异用的，
      // 退货没有「开单量 vs 实收量」之分，填成相等让它自然满足
      const itemId = Number(insert.run(
        orderId, line.recordId, line.purchaseOrderId, line.id, line.goodsId, line.code, line.spec,
        line.colorCode, line.unit, qty, qty, line.price, line.costPrice, '',
      ).lastInsertRowid)

      const posted = postStockMovement(db, {
        date,
        type: 'PURCHASE_RETURN_OUT',
        goodsId: line.goodsId,
        code: line.code,
        spec: line.spec,
        colorCode: line.colorCode,
        unit: line.unit,
        warehouseId,
        // 退回给供应商 = 出库，为负
        qty: -qty,
        // 出库按入库成本，不按进价——库存里这批货的成本就是它；退款仍按进价（price）
        costCents: Math.round(Number(line.costPrice ?? 0) * 100),
        sourceType: STOCK_INBOUND_SOURCE_TYPE,
        sourceLineId: itemId,
        operatorId: operator,
        remark: reason,
        // 退的是原入库那一处的货，先从那儿扣；原来分放的按各处顺序扣
        location: line.locationSplits?.length ? line.locationSplits : line.location,
      })
      if (posted.wentNegative) {
        negativeLines.push({
          code: line.code,
          colorCode: line.colorCode,
          balanceQty: posted.balanceQty,
        })
      }
    }

    writeLog(
      db,
      `采购退货过账：<strong>${escapeHtml(orderNo)}</strong>（${escapeHtml(source.supplierName)}）`
      + `${rows.length} 行，原因：${escapeHtml(reason)}`
      + (negativeLines.length > 0 ? `，其中 ${negativeLines.length} 行库存转负` : ''),
      'other',
    )
    return { order: getInboundOrder(db, orderId), negativeLines }
  })
  return create(input)
}

/* ── 红冲入库单 ───────────────────────────────────────────── */

export interface InboundReversalPreview {
  order: StockInboundOrder
  /** 红冲会扣减的各行，附当前结存——**结存不足的行会把库存打负** */
  stockLines: Array<{ code: string; colorCode: string; qty: number; balanceQty: number; willGoNegative: boolean }>
  /** 有多少行冲销后会转负。> 0 时界面必须显著提示 */
  negativeLineCount: number
}

/**
 * 红冲入库单预检。
 *
 * **这是 plan §D9 点名「最易被忽略」的负库存场景**：货已卖出后再冲销当初的
 * 入库单，结存必然转负。所以预检必须逐行把当前结存摆出来，而不是只说
 * 「将回退 N 件」。真正的拦截在 `postStockMovement()` 里，按全局策略执行。
 */
export function previewInboundReversal(db: AppDatabase, orderId: number): InboundReversalPreview {
  const order = getInboundOrder(db, orderId)
  assertReversableInbound(db, order)

  const stockLines = (order.items ?? []).map(item => {
    const balanceQty = getStockBalanceQty(db, item.goodsId, item.colorCode, order.warehouseId)
    return {
      code: item.code,
      colorCode: item.colorCode,
      qty: roundQty(item.receivedQty),
      balanceQty,
      willGoNegative: roundQty(balanceQty - item.receivedQty) < 0,
    }
  })

  return {
    order,
    stockLines,
    negativeLineCount: stockLines.filter(line => line.willGoNegative).length,
  }
}

/**
 * 整单红冲一张入库单：生成反向冲销单并立即过账，原单标记「已红冲」后永久只读。
 *
 * 冲销单号是「原单号 + -R」，与销售侧一致。
 */
export function reverseInboundOrder(
  db: AppDatabase,
  orderId: number,
  input: PurchaseReversalInput,
  operatorId?: number,
): { reversal: StockInboundOrder; original: StockInboundOrder; negativeLines: PurchaseReturnResult['negativeLines'] } {
  const reverse = db.transaction((id: number, data: PurchaseReversalInput) => {
    const order = getInboundOrder(db, id)
    assertReversableInbound(db, order)

    const reason = String(data?.reason ?? '').trim()
    if (!reason) throw createValidationError('请选择红冲原因')

    const items = order.items ?? []
    if (items.length === 0) throw createValidationError('原单没有明细，无需红冲')

    const operator = readPositiveNumber(operatorId) ?? 0
    const now = nowLocal()
    // 冲销单记今天：红冲是今天发生的更正动作，记回原单日期会改动已结账的月份
    const date = normalizeIsoDate(data?.date ?? now.slice(0, 10))

    const result = db.prepare(`
      INSERT INTO stock_inbound_orders
        (order_no, date, doc_type, source_order_id, reason,
         supplier_id, supplier_name, warehouse_id, submitted_by, approved_by, approved_at,
         remark, created_at)
      VALUES (?, ?, 'REVERSAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `${order.orderNo}-R`, date, id, reason,
      order.supplierId, order.supplierName, order.warehouseId,
      operator, operator, now,
      String(data?.remark ?? '').trim(), now,
    )
    const reversalId = Number(result.lastInsertRowid)

    const insert = db.prepare(`
      INSERT INTO stock_inbound_items
        (order_id, record_id, purchase_order_id, source_item_id, goods_id, code, spec, color_code, unit,
         ordered_qty, received_qty, price, cost_price, diff_reason, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
    `)
    const negativeLines: PurchaseReturnResult['negativeLines'] = []

    for (const item of items) {
      const itemId = Number(insert.run(
        reversalId, item.recordId, item.purchaseOrderId, item.id, item.goodsId, item.code, item.spec,
        item.colorCode, item.unit, item.receivedQty, item.receivedQty, item.price, item.costPrice, item.remark,
      ).lastInsertRowid)

      /* 负库存拦截靠 postStockMovement()——「货已卖出后再冲销入库单」
         正是那条校验存在的理由，这里不重复实现，也不绕过去 */
      const posted = postStockMovement(db, {
        date,
        type: 'PURCHASE_RETURN_OUT',
        goodsId: item.goodsId,
        code: item.code,
        spec: item.spec,
        colorCode: item.colorCode,
        unit: item.unit,
        warehouseId: order.warehouseId,
        qty: -roundQty(item.receivedQty),
        // 红冲按原单的入库成本原样冲回
        costCents: Math.round(Number(item.costPrice ?? 0) * 100),
        sourceType: STOCK_INBOUND_SOURCE_TYPE,
        sourceLineId: itemId,
        operatorId: operator,
        remark: `红冲 ${order.orderNo}`,
        // 冲回原单放进去的那一处；分放的各处按原数量扣回
        location: item.locationSplits?.length ? item.locationSplits : item.location,
      })
      if (posted.wentNegative) {
        negativeLines.push({
          code: item.code,
          colorCode: item.colorCode,
          balanceQty: posted.balanceQty,
        })
      }
    }

    db.prepare('UPDATE stock_inbound_orders SET reversed_by_id = ? WHERE id = ?')
      .run(reversalId, id)
    restoreInboundRecords(db, items)
    unlinkFreightAllocation(db, id)
    // 货没进来：进过调货开单追踪池、还没划掉的作废
    voidInboundTracks(db, items.map(item => item.id), operator)

    writeLog(
      db,
      `红冲入库单：<strong>${escapeHtml(order.orderNo)}</strong> → `
      + `<strong>${escapeHtml(`${order.orderNo}-R`)}</strong>`
      + `（${escapeHtml(order.supplierName)}），原因：${escapeHtml(reason)}`
      + (negativeLines.length > 0 ? `，其中 ${negativeLines.length} 行库存转负` : ''),
      'other',
    )
    return {
      reversal: getInboundOrder(db, reversalId),
      original: getInboundOrder(db, id),
      negativeLines,
    }
  })
  return reverse(orderId, input)
}

/* ── 内部 ─────────────────────────────────────────────────── */

/**
 * 红冲入库单后，把进货记录恢复到这张单审核之前（2026-10-25 用户定）：
 * 以前红冲只冲库存，记录还停在「已入库」、被锁着改不了，货也回不到待审核队列。
 *
 * · 只减**这张单**的量：备货型一条记录会分几次提货、几次入库，不能整条清零。
 *   实收减回去；这次审核当场结清的短收（应收 − 实收，见 approveInbound）也减回去。
 * · stock_status 回到 0（未入库），入库状态按数量重新判定——还有可入库量就回到待审核，
 *   卡片重新出现在队列里，记录解锁可修改；调货记录未付款时也允许删除（入库单与红冲单已存快照）。
 * · 直发型 syncInboundStatus 对「已入库」直接返回，所以先把状态放回 0 再判定。
 */
function restoreInboundRecords(db: AppDatabase, items: StockInboundItem[]) {
  const select = db.prepare('SELECT received_qty, short_qty, submit_status FROM purchase_records WHERE id = ?')
  const update = db.prepare(`
    UPDATE purchase_records SET received_qty = ?, short_qty = ?, submit_status = ?, stock_status = 0 WHERE id = ?
  `)
  for (const item of items) {
    if (!(item.recordId > 0)) continue
    const record = select.get(item.recordId) as { received_qty?: number; short_qty?: number; submit_status?: number } | undefined
    // 记录不在了，或是上线前的历史冻结记录（不进审核流）：只冲库存，不动记录
    if (!record || Number(record.submit_status ?? 0) === SUBMIT_STATUS.LEGACY) continue
    const received = Math.max(0, roundQty(Number(record.received_qty ?? 0) - item.receivedQty))
    const settledShort = Math.max(0, roundQty(item.orderedQty - item.receivedQty))
    const short = Math.max(0, roundQty(Number(record.short_qty ?? 0) - settledShort))
    update.run(received, short, SUBMIT_STATUS.DRAFT, item.recordId)
    syncInboundStatus(db, item.recordId)
  }
}

function assertReturnableInbound(order: StockInboundOrder) {
  if (order.docType !== 'IN') {
    throw createValidationError('只能对采购入库单开退货单，退货单与冲销单本身不能再退')
  }
  if (order.reversedById > 0) {
    throw createValidationError(
      `原入库单已被红冲（冲销单 ${order.reversedByNo}），整张单已作废，不能再退货`,
    )
  }
}

function assertReversableInbound(db: AppDatabase, order: StockInboundOrder) {
  if (order.docType !== 'IN') {
    throw createValidationError('只能红冲采购入库单')
  }
  if (order.reversedById > 0) {
    throw createValidationError(`这张单已经被 ${order.reversedByNo} 红冲过了，不能重复红冲`)
  }

  /* 退过货的入库单不能再红冲：退货已经扣掉一部分了，整单红冲会重复扣减。
     与销售侧同一条道理，方向相反。 */
  const returned = db.prepare(`
    SELECT COUNT(*) AS c FROM stock_inbound_orders
    WHERE doc_type = 'RETURN' AND source_order_id = ?
  `).get(order.id) as { c: number }
  if (Number(returned.c ?? 0) > 0) {
    throw createValidationError(
      `这张入库单已经有 ${returned.c} 张采购退货单，不能再红冲——`
      + '退货已经扣掉一部分库存了，再整单红冲会重复扣减。',
    )
  }
}

/** CGTHD-YYYYMMDD-NNNN。与入库单的 RKD 号段分开，一眼能看出是退货 */
function buildPurchaseReturnNo(db: AppDatabase, date: string) {
  const datePart = (date || nowLocal().slice(0, 10)).replace(/-/g, '')
  const prefix = `${PURCHASE_RETURN_PREFIX}-${datePart}-`
  const exists = db.prepare('SELECT 1 FROM stock_inbound_orders WHERE order_no = ?')
  for (let seq = 1; seq <= 9999; seq += 1) {
    const candidate = prefix + String(seq).padStart(4, '0')
    if (!exists.get(candidate)) return candidate
  }
  throw createValidationError('当日采购退货单号已用尽')
}

function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}
