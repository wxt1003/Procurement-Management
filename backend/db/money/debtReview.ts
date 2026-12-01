/**
 * 地址账本复核：对不上销售退货单的退货冲减，由有「复核地址账本」权限的人看过后放行。
 * 判定口径在 debt.ts 的 DEBT_TX_NEEDS_REVIEW_SQL，这里只管列清单和落复核记录。
 *
 * 账本记了收款、每日流水里没有对应欠款入账的，不走复核，在每日流水页提醒补记 / 忽略
 * （口径 DEBT_PAYMENT_MISSING_ACCOUNT_SQL，2026-10-16 用户定），清单和忽略也放在这里。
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
  ACCOUNT_RECEIPT_NEEDS_LEDGER_SQL,
  DEBT_PAYMENT_MISSING_ACCOUNT_SQL,
  DEBT_RECEIPT_ACCOUNT_KEY_SQL,
  DEBT_TX_NEEDS_REVIEW_SQL,
  debtMissingAccountParams,
  debtReviewParams,
  debtReviewVersion,
  getDebtTransactionRow,
  rowToDebtTx,
  accountCashReceiptSql,
} from './debt'

export interface PendingDebtReview {
  transactionId: number
  reviewVersion: string
  ledgerId: number
  ledgerAddress: string
  ledgerStatus: 'ACTIVE' | 'ARCHIVED'
  customer: string
  type: 'DEBT' | 'PAYMENT' | 'WRITE_OFF'
  amount: number
  date: string
  method: string
  /** 减免原因（只有减免有） */
  writeOffReason: string
  remark: string
  createdAt: string
}

/** 全部待复核的流水，含已归档地址 —— 假收款冲平欠款后顺手归档，正是最需要被看见的那种 */
export function getPendingDebtReviews(db: AppDatabase): PendingDebtReview[] {
  const rows = db.prepare(`
    SELECT t.id, t.version, t.ledger_id, t.type, t.amount_cents, t.date, t.order_no, t.method, t.remark, t.created_at, t.amended_at, t.write_off_reason,
      l.address AS ledger_address, l.status AS ledger_status, c.name AS customer
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE ${DEBT_TX_NEEDS_REVIEW_SQL}
    ORDER BY t.date ASC, t.id ASC
  `).all(...debtReviewParams(db)) as Record<string, unknown>[]
  return rows.map(row => ({
    transactionId: Number(row.id),
    reviewVersion: debtReviewVersion(row),
    ledgerId: Number(row.ledger_id ?? 0),
    ledgerAddress: String(row.ledger_address ?? ''),
    ledgerStatus: String(row.ledger_status ?? 'ACTIVE') === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
    customer: String(row.customer ?? ''),
    type: (['DEBT', 'WRITE_OFF'] as const).find(type => type === String(row.type ?? '')) ?? 'PAYMENT',
    writeOffReason: String(row.write_off_reason ?? ''),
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
export function reviewDebtTransaction(
  db: AppDatabase, txId: number, note: unknown, reviewerName: string, expectedReviewVersion: unknown,
) {
  const cleanNote = String(note ?? '').trim()
  if (cleanNote.length > 200) throw createValidationError('复核说明不能超过 200 字')
  return db.transaction(() => {
    const row = db.prepare(`
      SELECT t.*, l.address AS ledger_address,
        CASE WHEN ${DEBT_TX_NEEDS_REVIEW_SQL} THEN 1 ELSE 0 END AS needs_review
      FROM debt_transactions t
      JOIN debt_ledgers l ON l.id = t.ledger_id
      WHERE t.id = ? AND COALESCE(t.deleted_at, '') = ''
    `).get(...debtReviewParams(db), txId) as Record<string, unknown> | undefined
    if (!row) throw createValidationError('流水不存在')
    if (Number(row.needs_review) !== 1) {
      throw createConflictError('这笔流水已不需要复核，请刷新后查看', 'DEBT_REVIEW_NOT_PENDING')
    }
    if (expectedReviewVersion !== debtReviewVersion(row)) {
      throw createConflictError('这笔流水已变更，请重新打开核对后再复核', 'DEBT_REVIEW_CHANGED')
    }
    db.prepare('UPDATE debt_transactions SET reviewed_at = ?, reviewed_by = ?, review_note = ? WHERE id = ?')
      .run(nowLocal(), reviewerName, cleanNote, txId)
    const kind = String(row.type) === 'DEBT' ? '退货冲减' : String(row.type) === 'WRITE_OFF' ? '减免' : '收款'
    writeLog(
      db,
      `复核账本${kind}：<strong>${escapeHtml(String(row.ledger_address ?? ''))}</strong> ${escapeHtml(String(row.date ?? ''))} `
        + `¥${centsToMoney(Number(row.amount_cents ?? 0))}${cleanNote ? `（${escapeHtml(cleanNote)}）` : ''}`,
      'other',
    )
    return rowToDebtTx(getDebtTransactionRow(db, txId))
  })()
}

interface DebtReceiptAccountMatch {
  syncKey: string
  version: number
  date: string
  amount: number
  method: string
  ledgerAddress: string
}

export interface MissingAccountEntry {
  transactionId: number
  version: number
  ledgerId: number
  ledgerAddress: string
  ledgerStatus: 'ACTIVE' | 'ARCHIVED'
  customer: string
  amount: number
  date: string
  method: string
  remark: string
  createdAt: string
  requiresReconciliation?: boolean
  account?: DebtReceiptAccountMatch
  accountMatches?: DebtReceiptAccountMatch[]
  /** 只有已忽略的才有 */
  ignoredAt?: string
  ignoredBy?: string
  ignoreNote?: string
}

/** 已忽略的只列最近这些：留条回头路就够了，历史上复核放行过的老收款也都算在里面 */
const IGNORED_MISSING_LIMIT = 50

/**
 * 账本里记了收款、每日流水里找不到对应「欠款入账」的清单，给每日流水页的横幅和通知用。
 * 含已归档地址 —— 冲平欠款后顺手归档的假收款，正是最需要被看见的那种。
 */
export function getMissingAccountEntries(db: AppDatabase): { pending: MissingAccountEntry[], ignored: MissingAccountEntry[] } {
  const findCandidates = db.prepare(`
    SELECT a.sync_key, a.version, a.date, a.amount_cents, a.payment_method, l.address
    FROM account_entries a JOIN debt_ledgers l ON l.id = a.debt_ledger_id
    WHERE a.debt_ledger_id = ? AND a.amount_cents = ? AND a.payment_reminder_ignored_at = ''
      AND ${ACCOUNT_RECEIPT_NEEDS_LEDGER_SQL}
    ORDER BY ABS(julianday(a.date) - julianday(?)), a.id DESC
  `)
  const select = (ignored: boolean) => db.prepare(`
    SELECT t.id, t.version, t.ledger_id, t.amount_cents, t.date, t.method, t.remark, t.created_at,
      CASE WHEN (${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) <> '' THEN 1 ELSE 0 END AS requires_reconciliation,
      t.reviewed_at, t.reviewed_by, t.review_note,
      a.sync_key AS account_key, a.version AS account_version, a.date AS account_date,
      a.amount_cents AS account_cents, a.payment_method AS account_method, al.address AS account_address,
      l.address AS ledger_address, l.status AS ledger_status, c.name AS customer
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    LEFT JOIN account_entries a ON a.sync_key = (${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) AND ${accountCashReceiptSql('a')}
      AND a.debt_ledger_id IS NOT NULL
    LEFT JOIN debt_ledgers al ON al.id = a.debt_ledger_id
    WHERE ${DEBT_PAYMENT_MISSING_ACCOUNT_SQL}
      AND ${ignored ? `t.reviewed_at <> '' AND (${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) = ''`
        : `(t.reviewed_at = '' OR (${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) <> '')`}
    ORDER BY ${ignored ? 't.reviewed_at DESC, t.id DESC' : 't.date ASC, t.id ASC'}
    ${ignored ? `LIMIT ${IGNORED_MISSING_LIMIT}` : ''}
  `).all(...debtMissingAccountParams(db)) as Record<string, unknown>[]
  const toItem = (row: Record<string, unknown>): MissingAccountEntry => ({
    transactionId: Number(row.id),
    version: Number(row.version),
    ledgerId: Number(row.ledger_id ?? 0),
    ledgerAddress: String(row.ledger_address ?? ''),
    ledgerStatus: String(row.ledger_status ?? 'ACTIVE') === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
    customer: String(row.customer ?? ''),
    amount: centsToMoney(Number(row.amount_cents ?? 0)),
    date: String(row.date ?? ''),
    method: row.method == null ? '' : String(row.method),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
    ...(Number(row.requires_reconciliation) === 1 ? { requiresReconciliation: true } : {}),
    ...(row.account_key ? { account: {
      syncKey: String(row.account_key), version: Number(row.account_version), date: String(row.account_date),
      amount: centsToMoney(Number(row.account_cents)), method: String(row.account_method ?? ''),
      ledgerAddress: String(row.account_address ?? ''),
    } } : !row.requires_reconciliation && !row.reviewed_at ? {
      accountMatches: (findCandidates.all(row.ledger_id, row.amount_cents, row.date) as Record<string, unknown>[]).map(candidate => ({
        syncKey: String(candidate.sync_key), version: Number(candidate.version), date: String(candidate.date),
        amount: centsToMoney(Number(candidate.amount_cents)), method: String(candidate.payment_method),
        ledgerAddress: String(candidate.address),
      })),
    } : {}),
    ...(row.reviewed_at && !row.requires_reconciliation ? {
      ignoredAt: String(row.reviewed_at),
      ignoredBy: String(row.reviewed_by ?? ''),
      ignoreNote: String(row.review_note ?? ''),
    } : {}),
  })
  return { pending: select(false).map(toItem), ignored: select(true).map(toItem) }
}

function getMissingAccountRow(db: AppDatabase, txId: number) {
  return db.prepare(`
    SELECT t.id, t.amount_cents, t.date, t.method, t.remark, t.reviewed_at,
      l.address AS ledger_address, c.name AS customer_name,
      (${DEBT_RECEIPT_ACCOUNT_KEY_SQL}) AS linked_account_key,
      CASE WHEN ${DEBT_PAYMENT_MISSING_ACCOUNT_SQL} THEN 1 ELSE 0 END AS missing
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE t.id = ? AND COALESCE(t.deleted_at, '') = ''
  `).get(...debtMissingAccountParams(db), txId) as Record<string, unknown> | undefined
}

/**
 * 忽略一笔「每日流水里没有」的收款：确认这笔不用记进每日流水（比如钱走了别的账、或已在别处核对过）。
 * 只认当前确实缺流水、还没被忽略的；已经被补记接上或别人刚忽略过的报冲突让前端刷新。
 * 改了金额会清掉忽略（updateDebtTransaction 里和复核一起作废），重新提醒。
 */
export function ignoreMissingAccountEntry(db: AppDatabase, txId: number, note: unknown, operatorName: string) {
  const cleanNote = String(note ?? '').trim()
  if (cleanNote.length > 200) throw createValidationError('忽略说明不能超过 200 字')
  return db.transaction(() => {
    const row = getMissingAccountRow(db, txId)
    if (!row) throw createValidationError('流水不存在')
    if (Number(row.missing) !== 1 || String(row.reviewed_at ?? '') !== '') {
      throw createConflictError('这笔收款已不需要处理，请刷新后查看', 'MISSING_ACCOUNT_NOT_PENDING')
    }
    if (row.linked_account_key) throw createConflictError('请核对关联收款或补记缺失的记录', 'DEBT_RECEIPT_RECONCILIATION_REQUIRED')
    db.prepare('UPDATE debt_transactions SET reviewed_at = ?, reviewed_by = ?, review_note = ? WHERE id = ?')
      .run(nowLocal(), operatorName, cleanNote, txId)
    const ledgerText = [String(row.customer_name ?? '').trim(), String(row.ledger_address ?? '').trim()].filter(Boolean).join(' · ')
    const methodText = String(row.method ?? '').trim()
    const amountText = centsToMoney(Number(row.amount_cents ?? 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    writeLog(
      db,
      `忽略每日流水缺失提醒：<strong>${escapeHtml(ledgerText)}</strong> · ${escapeHtml(String(row.date ?? ''))} · `
        + `收款 <strong>+¥${amountText}</strong>${methodText ? ` · 支付方式：${escapeHtml(methodText)}` : ''}${cleanNote ? `（原因：${escapeHtml(cleanNote)}）` : ''}`,
      'account',
    )
    return { transactionId: txId }
  })()
}

/** 恢复提醒：撤销忽略，这笔收款重新出现在每日流水页的提醒里 */
export function restoreMissingAccountEntry(db: AppDatabase, txId: number) {
  return db.transaction(() => {
    const row = getMissingAccountRow(db, txId)
    if (!row) throw createValidationError('流水不存在')
    if (Number(row.missing) !== 1 || String(row.reviewed_at ?? '') === '') {
      throw createConflictError('这笔收款没有被忽略，请刷新后查看', 'MISSING_ACCOUNT_NOT_IGNORED')
    }
    db.prepare("UPDATE debt_transactions SET reviewed_at = '', reviewed_by = '', review_note = '' WHERE id = ?").run(txId)
    const ledgerText = [String(row.customer_name ?? '').trim(), String(row.ledger_address ?? '').trim()].filter(Boolean).join(' · ')
    const methodText = String(row.method ?? '').trim()
    const amountText = centsToMoney(Number(row.amount_cents ?? 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    writeLog(
      db,
      `恢复每日流水缺失提醒：<strong>${escapeHtml(ledgerText)}</strong> · ${escapeHtml(String(row.date ?? ''))} · `
        + `收款 <strong>+¥${amountText}</strong>${methodText ? ` · 支付方式：${escapeHtml(methodText)}` : ''}`,
      'account',
    )
    return { transactionId: txId }
  })()
}
