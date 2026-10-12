/**
 * 地址账本复核：每日流水对不上的收款、退货冲减，由有「复核地址账本」权限的人看过后放行。
 * 判定口径在 debt.ts 的 DEBT_TX_NEEDS_REVIEW_SQL，这里只管列清单和落复核记录。
 */
import {
  type AppDatabase,
  centsToMoney,
  createConflictError,
  createValidationError,
  escapeHtml,
  nowLocal,
} from '../core'
import { writeLog } from '../log'
import {
  DEBT_TX_NEEDS_REVIEW_SQL,
  debtReviewParams,
  getDebtTransactionRow,
  rowToDebtTx,
} from './debt'

export interface PendingDebtReview {
  transactionId: number
  ledgerId: number
  ledgerAddress: string
  ledgerStatus: 'ACTIVE' | 'ARCHIVED'
  customer: string
  type: 'DEBT' | 'PAYMENT'
  amount: number
  date: string
  method: string
  remark: string
  createdAt: string
}

/** 全部待复核的流水，含已归档地址 —— 假收款冲平欠款后顺手归档，正是最需要被看见的那种 */
export function getPendingDebtReviews(db: AppDatabase): PendingDebtReview[] {
  const rows = db.prepare(`
    SELECT t.id, t.ledger_id, t.type, t.amount_cents, t.date, t.method, t.remark, t.created_at,
      l.address AS ledger_address, l.status AS ledger_status, c.name AS customer
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE ${DEBT_TX_NEEDS_REVIEW_SQL}
    ORDER BY t.date ASC, t.id ASC
  `).all(...debtReviewParams(db)) as Record<string, unknown>[]
  return rows.map(row => ({
    transactionId: Number(row.id),
    ledgerId: Number(row.ledger_id ?? 0),
    ledgerAddress: String(row.ledger_address ?? ''),
    ledgerStatus: String(row.ledger_status ?? 'ACTIVE') === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
    customer: String(row.customer ?? ''),
    type: String(row.type ?? '') === 'DEBT' ? 'DEBT' : 'PAYMENT',
    amount: centsToMoney(Number(row.amount_cents ?? 0)),
    date: String(row.date ?? ''),
    method: row.method == null ? '' : String(row.method),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
  }))
}

/**
 * 复核放行一笔流水。只认「当前确实待复核」的：已经关联上资金流水、或别人刚复核过的，
 * 直接报冲突让前端刷新，免得把复核人记成一个没看过它的人。
 *
 * 已归档地址照样能复核 —— 复核不改账，只是给这笔流水盖个章。
 */
export function reviewDebtTransaction(db: AppDatabase, txId: number, note: unknown, reviewerName: string) {
  const cleanNote = String(note ?? '').trim()
  if (cleanNote.length > 200) throw createValidationError('复核说明不能超过 200 字')
  return db.transaction(() => {
    const row = db.prepare(`
      SELECT t.id, t.type, t.amount_cents, t.date, l.address AS ledger_address,
        CASE WHEN ${DEBT_TX_NEEDS_REVIEW_SQL} THEN 1 ELSE 0 END AS needs_review
      FROM debt_transactions t
      JOIN debt_ledgers l ON l.id = t.ledger_id
      WHERE t.id = ? AND COALESCE(t.deleted_at, '') = ''
    `).get(...debtReviewParams(db), txId) as Record<string, unknown> | undefined
    if (!row) throw createValidationError('流水不存在')
    if (Number(row.needs_review) !== 1) {
      throw createConflictError('这笔流水已不需要复核，请刷新后查看', 'DEBT_REVIEW_NOT_PENDING')
    }
    db.prepare('UPDATE debt_transactions SET reviewed_at = ?, reviewed_by = ?, review_note = ? WHERE id = ?')
      .run(nowLocal(), reviewerName, cleanNote, txId)
    const kind = String(row.type) === 'DEBT' ? '退货冲减' : '收款'
    writeLog(
      db,
      `复核账本${kind}：<strong>${escapeHtml(String(row.ledger_address ?? ''))}</strong> ${escapeHtml(String(row.date ?? ''))} `
        + `¥${centsToMoney(Number(row.amount_cents ?? 0))}${cleanNote ? `（${escapeHtml(cleanNote)}）` : ''}`,
      'other',
    )
    return rowToDebtTx(getDebtTransactionRow(db, txId))
  })()
}
