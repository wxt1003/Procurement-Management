import { type AppDatabase, setSetting } from '../core'
import { ACCOUNT_ENTRY_DEBT_SOURCE, ACCOUNT_PAYMENT_REMINDER_SOURCE, accountCashReceiptSql, DEBT_RECEIPT_CASH_SQL, LINKED_DEBT_RECEIPT_SOURCE } from './debt'

export const DEBT_RECEIPT_MIGRATION_VERSION = 20261121
export const DEBT_RECEIPT_MIGRATION_REPORT_SETTING = 'debt_receipt_migration_report'

/** Read-only preview. The explicit old automatic source is the only origin that proves a pair. */
export function previewDebtReceiptMigration(db: AppDatabase) {
  const rows = db.prepare(`
    SELECT t.id, t.source_type, t.source_key, t.ledger_id, t.amount_cents, t.date, t.method,
           a.id AS account_id, a.debt_ledger_id AS account_ledger_id, a.amount_cents AS account_cents,
           a.date AS account_date, a.payment_method AS account_method
    FROM debt_transactions t
    LEFT JOIN account_entries a ON a.sync_key = t.source_key AND t.source_key <> ''
      AND ${accountCashReceiptSql('a')}
    WHERE t.source_type IN (?, ?) AND ${DEBT_RECEIPT_CASH_SQL}
    ORDER BY t.id
  `).all(ACCOUNT_ENTRY_DEBT_SOURCE, ACCOUNT_PAYMENT_REMINDER_SOURCE) as Record<string, unknown>[]
  const counts = new Map<string, number>()
  for (const row of rows) {
    const key = String(row.source_key)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const standardKeys = new Set(db.prepare('SELECT source_key FROM debt_transactions WHERE source_type = ?')
    .pluck().all(LINKED_DEBT_RECEIPT_SOURCE).map(String))
  const linked: { transactionId: number; syncKey: string }[] = []
  const pending: { transactionId: number; syncKey: string; previousSource: string; reason: string }[] = []
  for (const row of rows) {
    const transactionId = Number(row.id)
    const syncKey = String(row.source_key)
    const previousSource = String(row.source_type)
    const reason = !syncKey || !row.account_id ? 'MISSING_ACCOUNT'
      : counts.get(syncKey) !== 1 || standardKeys.has(syncKey) ? 'MULTIPLE_PAYMENTS'
        : row.ledger_id !== row.account_ledger_id || row.amount_cents !== row.account_cents || row.date !== row.account_date
          || String(row.method ?? '').trim() !== String(row.account_method ?? '').trim() ? 'FIELDS_DIFFER'
          : previousSource !== ACCOUNT_ENTRY_DEBT_SOURCE ? 'PREVIOUS_MATCH_UNVERIFIED' : ''
    if (reason) pending.push({ transactionId, syncKey, previousSource, reason })
    else linked.push({ transactionId, syncKey })
  }
  return {
    linked,
    pending,
    ledgerCashCents: readLedgerCashCents(db),
    accountReceiptCents: readAccountReceiptCents(db),
  }
}

function readLedgerCashCents(db: AppDatabase) {
  return db.prepare(`SELECT COALESCE(SUM(t.amount_cents), 0) FROM debt_transactions t WHERE ${DEBT_RECEIPT_CASH_SQL}`).pluck().get()
}

function readAccountReceiptCents(db: AppDatabase) {
  return db.prepare("SELECT COALESCE(SUM(amount_cents), 0) FROM account_entries WHERE entry_type = '欠款入账'").pluck().get()
}

export function migrateDebtReceipts(db: AppDatabase, previousSchemaVersion: number) {
  if (previousSchemaVersion >= DEBT_RECEIPT_MIGRATION_VERSION) return
  db.transaction(() => {
    const preview = previewDebtReceiptMigration(db)
    if (preview.linked.length === 0 && preview.pending.length === 0) return
    const link = db.prepare("UPDATE debt_transactions SET source_type = ?, version = version + 1 WHERE id = ?")
    const review = db.prepare(`
      UPDATE debt_transactions SET source_type = '', source_key = '', receipt_review_key = ?, version = version + 1 WHERE id = ?
    `)
    for (const item of preview.linked) link.run(LINKED_DEBT_RECEIPT_SOURCE, item.transactionId)
    for (const item of preview.pending) review.run(item.syncKey || `unknown-receipt-${item.transactionId}`, item.transactionId)
    const ledgerCashCentsAfter = readLedgerCashCents(db)
    const accountReceiptCentsAfter = readAccountReceiptCents(db)
    if (ledgerCashCentsAfter !== preview.ledgerCashCents || accountReceiptCentsAfter !== preview.accountReceiptCents) {
      throw new Error('迁移收款关联时发现账面金额变化')
    }
    setSetting(db, DEBT_RECEIPT_MIGRATION_REPORT_SETTING, JSON.stringify({
      ...preview, ledgerCashCentsAfter, accountReceiptCentsAfter,
    }))
  })()
}
