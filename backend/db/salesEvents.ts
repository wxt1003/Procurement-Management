/**
 * 地址账本 / 销售单据事件（sales_order_events）：地址时间线里「谁做的」靠单据字段补不出来的那几类，
 * 在操作时记下来——作废、账本流水的新增 / 修改 / 删除（记欠款、冲减、收款都算）。
 *
 * 只依赖 core：欠款模块（money/debt）在依赖链上排在销售之前，也要调这里。
 * 写事件和业务写入在同一个事务里，业务回滚事件也跟着回滚。
 */
import { type AppDatabase, nowLocal, readPositiveNumber } from './core'

export type SalesOrderEventKind = 'VOID' | 'DEBT_ADD' | 'DEBT_EDIT' | 'DEBT_DELETE'

export function recordSalesOrderEvent(
  db: AppDatabase,
  event: { ledgerId: number; orderId?: number; kind: SalesOrderEventKind; debtTxId?: number; amountCents?: number },
  operatorId?: number,
) {
  db.prepare(`
    INSERT INTO sales_order_events (ledger_id, order_id, kind, operator_id, debt_tx_id, amount_cents, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    event.ledgerId, event.orderId || null, event.kind, readPositiveNumber(operatorId) ?? 0,
    event.debtTxId ?? 0, event.amountCents ?? 0, nowLocal(),
  )
}

/** 账本流水挂的销售单：单号 + 地址账本都对上、已过账。对不上（手工记的、旧系统单号）为 0 */
export function salesOrderIdForDebt(db: AppDatabase, orderNo: unknown, ledgerId: unknown) {
  const no = String(orderNo ?? '').trim()
  if (!no) return 0
  const row = db.prepare("SELECT id FROM sales_orders WHERE order_no = ? AND ledger_id = ? AND status = 'POSTED' LIMIT 1")
    .get(no, Number(ledgerId ?? 0)) as { id: number } | undefined
  return row?.id ?? 0
}

/** 账本流水写入后记事件：每一笔都记（地址时间线要列收款），挂了销售单的顺带记 order_id */
export function recordSalesDebtEvent(
  db: AppDatabase,
  kind: Extract<SalesOrderEventKind, 'DEBT_ADD' | 'DEBT_EDIT' | 'DEBT_DELETE'>,
  tx: { id: number; orderNo: unknown; ledgerId: unknown; amountCents: number },
  operatorId?: number,
) {
  const ledgerId = Number(tx.ledgerId ?? 0)
  const orderId = salesOrderIdForDebt(db, tx.orderNo, ledgerId)
  recordSalesOrderEvent(db, { ledgerId, orderId, kind, debtTxId: tx.id, amountCents: tx.amountCents }, operatorId)
}
