/**
 * 进货记录的入库状态，**由系统判定，不由人提交**。
 *
 * 早先的流程是「录入 → 录入人点提交 → 待审核」。但按方案 C，两个渠道
 * （进货记录直发、采购单提货）进来的货全部要入库，「提交」没有选择空间，
 * 只是多点一下——上线三天就有 3 条忘了提交卡在草稿里。所以去掉了这一步：
 * 记录一有可入库量，就自动出现在待入库审核队列里。
 *
 * 单独成模块是因为 purchase.ts / purchaseOrder.ts 的写入路径都要调它，
 * 而它们在依赖链上位于 stockInbound.ts 的上游，不能反向引用。
 *
 * 依赖方向：core ← inboundStatus ← purchase / purchaseOrder / stockInbound。
 */
import {
  type AppDatabase,
} from './core'

/**
 * 1 待审核 · 2 已入库 · 3 已驳回 · 9 历史冻结。
 *
 * 0 仍然存在，但含义从「草稿，等人提交」变成了「**当前没有可入库的量**」——
 * 只会出现在备货型还没提货（或本批已审完、等下一次提货）时。
 *
 * 调货记录的退货行（数量为负）2026-10-14 起也进待审核队列（用户定）：审核时从选定批次扣库存、
 * 生成采购退货单（CGTHD）。以前它不进审核流，货退回去了库存却没减，成了幽灵库存。
 */
export const SUBMIT_STATUS = {
  /** 当前没有可入库的量。不是草稿，没有人需要对它做什么 */
  DRAFT: 0,
  PENDING: 1,
  RECEIVED: 2,
  REJECTED: 3,
  /** 进销存上线前的存量记录，不进审核流、不产生库存流水 */
  LEGACY: 9,
} as const

/**
 * 本次可入库的上限。直发型与备货型的差别只在这一个数上，所以抽成一处：
 *
 * · **直发型**（`order_id IS NULL`）：货随单到，上限就是开单量。一次入完，
 *   实收少于开单量是破损/少发，不会再补，所以入完即「已入库」。
 * · **备货型**（`order_id` 非空）：向供应商开单后分批提货，**只有提到手的货
 *   才能入库**，上限是「已提货 − 已入库」。提一批入一批，直到入满开单量。
 *
 * 把上限算错的后果是能入库的比实际到货的多——库存凭空多出来，而且要到盘点
 * 才发现。
 *
 * **短收量要从上限里扣掉**。审核时实收少于本次应收（破损/少发），差额当场结清
 * 记进 `short_qty`。不扣的话备货型的差额会一直挂在「已提 − 已入」里：提完最后
 * 一批后记录永远到不了已入库，改一下采购单还会让这批并不存在的货重新冒进队列。
 */
export function inboundCapOf(record: {
  order_id?: unknown
  qty?: unknown
  picked_qty?: unknown
  received_qty?: unknown
  short_qty?: unknown
}) {
  const received = roundQty(Number(record.received_qty ?? 0))
  const short = roundQty(Number(record.short_qty ?? 0))
  const isStocking = record.order_id != null
  const qty = roundQty(Number(record.qty ?? 0))
  // 调货记录的退货行：数量为负，按绝对值算要退出去多少；received_qty 记的是已经退出去（扣了库存）的量
  const isReturn = !isStocking && qty < 0
  const ceiling = isStocking
    ? roundQty(Number(record.picked_qty ?? 0))
    : Math.abs(qty)
  return {
    isStocking,
    /** 调货记录的退货行，审核 = 从库存扣减 */
    isReturn,
    /** 备货型 = 已提货量，直发型 = 开单量 */
    ceiling,
    received,
    /** 累计短收，已经结清、不会再入库的量 */
    short,
    /** 本次还能入多少 */
    remaining: Math.max(0, roundQty(ceiling - received - short)),
    /** 开单量是否已经全部了结（入库 + 短收）。备货型据此判定「已入库」 */
    settled: roundQty(received + short) >= (isStocking ? qty : Math.abs(qty)),
  }
}

/**
 * 按记录当前的数量重新判定入库状态。**所有会改变可入库量的写入路径都要调它**：
 * 新增进货记录、改进货记录、登记/删除提货、改采购单明细。
 *
 * @param clearRejection 这次改动是不是在**修正**被驳回的记录。
 *   被驳回的记录只有改了关键字段（编号、色号、数量、供应商……）才回到待审核；
 *   只改付款状态、备注不算——否则标一下「已付款」就会让它悄悄回到队列，
 *   审核人看到的还是那条被驳回的原样数据。
 */
export function syncInboundStatus(db: AppDatabase, recordId: number, clearRejection = false) {
  const row = db.prepare(`
    SELECT id, order_id, qty, picked_qty, received_qty, short_qty, submit_status
    FROM purchase_records WHERE id = ?
  `).get(recordId) as Record<string, unknown> | undefined
  if (!row) return

  const status = Number(row.submit_status ?? 0)
  if (status === SUBMIT_STATUS.LEGACY) return

  const cap = inboundCapOf(row)
  const qty = roundQty(Number(row.qty ?? 0))

  let next: number
  if (cap.isStocking) {
    // 备货型的「已入库」由数量推出而不是终态：采购单改大开单量后，
    // 这一行应该重新打开，否则多出来的那部分永远入不了库。
    // 了结 = 入库 + 短收覆盖了开单量；只看入库量的话，有过短收的行永远关不掉
    if (cap.received > 0 && cap.settled) next = SUBMIT_STATUS.RECEIVED
    else if (status === SUBMIT_STATUS.REJECTED && !clearRejection) next = status
    else next = cap.remaining > 0 ? SUBMIT_STATUS.PENDING : SUBMIT_STATUS.DRAFT
  } else {
    // 直发型一次入完就结束，实收少于开单量是破损/少发，不会再补货
    if (status === SUBMIT_STATUS.RECEIVED) return
    if (status === SUBMIT_STATUS.REJECTED && !clearRejection) return
    // 退货行（数量为负）同样进队列：审核时扣库存（2026-10-14），见文件头 SUBMIT_STATUS 的说明
    next = qty !== 0 && cap.remaining > 0 ? SUBMIT_STATUS.PENDING : SUBMIT_STATUS.DRAFT
  }

  const leavingRejection = status === SUBMIT_STATUS.REJECTED && next !== SUBMIT_STATUS.REJECTED
  if (next === status && !leavingRejection) return
  db.prepare(`
    UPDATE purchase_records
    SET submit_status = ?, reject_reason = CASE WHEN ? THEN '' ELSE reject_reason END
    WHERE id = ?
  `).run(next, leavingRejection ? 1 : 0, recordId)
}

/**
 * 进货记录是否已经有货入了库。**有就锁住**：数量、编号、色号、供应商不能改，
 * 记录也不能删——库存流水已经按它记过账了，改了或删了两边就再也对不上。
 * 要更正只能走采购退货或红冲。
 */
export function hasReceivedStock(row: { received_qty?: unknown; submit_status?: unknown }) {
  return Number(row.received_qty ?? 0) > 0 || Number(row.submit_status ?? 0) === SUBMIT_STATUS.RECEIVED
}

/**
 * 采购单下仍存在的有效入库单（未红冲）或采购退货单。
 *
 * · 仍有未红冲入库单或采购退货单时禁止作废采购单；
 * · 若全部入库单均已红冲（且无采购退货单），返回空数组，允许作废采购单——
 *   作废会保留 purchase_orders 单头与 void_snapshot，历史入库单与红冲单靠
 *   stock_inbound_items.purchase_order_id 仍能直接追溯到该采购单。
 */
export function activeInboundOrdersForPurchaseOrder(
  db: AppDatabase,
  orderId: number,
): Array<{ orderNo: string; docType: string }> {
  const rows = db.prepare(`
    SELECT DISTINCT o.order_no, o.doc_type
    FROM stock_inbound_items i
    JOIN stock_inbound_orders o ON o.id = i.order_id
    LEFT JOIN purchase_records r ON r.id = i.record_id
    WHERE (i.purchase_order_id = ? OR r.order_id = ?)
      AND ((o.doc_type = 'IN' AND o.reversed_by_id = 0) OR o.doc_type = 'RETURN')
    ORDER BY o.id
  `).all(orderId, orderId) as Array<{ order_no?: string; doc_type?: string }>
  return rows.map(row => ({
    orderNo: String(row.order_no ?? ''),
    docType: String(row.doc_type ?? ''),
  }))
}

/** 采购单关联的已红冲入库单张数（供作废提示与审计日志使用） */
export function countReversedInboundOrdersForPurchaseOrder(db: AppDatabase, orderId: number): number {
  const row = db.prepare(`
    SELECT COUNT(DISTINCT o.id) AS c
    FROM stock_inbound_items i
    JOIN stock_inbound_orders o ON o.id = i.order_id
    LEFT JOIN purchase_records r ON r.id = i.record_id
    WHERE (i.purchase_order_id = ? OR r.order_id = ?)
      AND o.doc_type = 'IN' AND o.reversed_by_id > 0
  `).get(orderId, orderId) as { c?: number } | undefined
  return Number(row?.c ?? 0)
}

function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}
