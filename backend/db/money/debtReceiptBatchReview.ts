import type { AppDatabase } from '../core'
import {
  ACCOUNT_RECEIPT_NEEDS_LEDGER_SQL,
  DEBT_RECEIPT_ACCOUNT_KEY_SQL,
  DEBT_RECEIPT_CASH_SQL,
  DEBT_RECEIPT_LINK_VALID_SQL,
  LINKED_DEBT_RECEIPT_SOURCE,
  linkExistingDebtReceipt,
} from './debt'

interface ReceiptFields {
  id: number
  version: number
  ledgerId: number
  date: string
  amountCents: number
  method: string
  remark: string
}

interface DailyReceipt extends ReceiptFields {
  syncKey: string
  ignoredAt: string
  walkIn: number
}

interface LedgerReceipt extends ReceiptFields {
  accountKey: string
  sourceType: string
  reviewed: number
}

type ReviewPair = Pick<DailyReceipt, 'syncKey' | 'ledgerId' | 'date' | 'amountCents' | 'method'> & {
  accountId: number
  accountVersion: number
  transactionId: number
  transactionVersion: number
  hasPreviousLink: boolean
}

function groupBy<T>(rows: T[], keyOf: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
}

function financialKey(row: ReceiptFields) {
  return JSON.stringify([row.ledgerId, row.date, row.amountCents, row.method])
}

function financialDifferences(account: DailyReceipt, payment: LedgerReceipt) {
  const fields: string[] = []
  if (account.ledgerId !== payment.ledgerId) fields.push('地址账本')
  if (account.date !== payment.date) fields.push('日期')
  if (account.amountCents !== payment.amountCents) fields.push('金额')
  if (account.method !== payment.method) fields.push('付款方式')
  return fields
}

/** Match complete, one-to-one financial tuples only. Existing source references may disqualify a pair. */
export function previewDebtReceiptBatchReview(db: AppDatabase) {
  const accounts = db.prepare(`
    SELECT a.id, a.version, a.sync_key AS syncKey, a.debt_ledger_id AS ledgerId, a.date,
      a.amount_cents AS amountCents, TRIM(a.payment_method) AS method, a.remark,
      a.payment_reminder_ignored_at AS ignoredAt, c.is_walk_in AS walkIn
    FROM account_entries a
    JOIN debt_ledgers l ON l.id = a.debt_ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE ${ACCOUNT_RECEIPT_NEEDS_LEDGER_SQL}
    ORDER BY a.date, a.id
  `).all() as DailyReceipt[]
  const payments = db.prepare(`
    SELECT t.id, t.version, t.ledger_id AS ledgerId, t.date, t.amount_cents AS amountCents,
      TRIM(COALESCE(t.method, '')) AS method, t.remark, COALESCE(t.source_type, '') AS sourceType,
      COALESCE((${DEBT_RECEIPT_ACCOUNT_KEY_SQL}), '') AS accountKey,
      (t.reviewed_at <> '' OR t.reviewed_by <> '' OR t.review_note <> '') AS reviewed
    FROM debt_transactions t
    WHERE ${DEBT_RECEIPT_CASH_SQL} AND NOT (${DEBT_RECEIPT_LINK_VALID_SQL})
    ORDER BY t.id
  `).all() as LedgerReceipt[]

  const accountsByFields = groupBy(accounts, financialKey)
  const paymentsByFields = groupBy(payments, financialKey)
  const paymentsBySource = groupBy(payments, row => row.accountKey)
  const reservedKeys = new Set(db.prepare("SELECT source_key FROM debt_transactions WHERE source_type = ? AND source_key <> ''")
    .pluck().all(LINKED_DEBT_RECEIPT_SOURCE))
  const eligible: ReviewPair[] = []
  const manual = []
  for (const account of accounts) {
    const { id: accountId, version: accountVersion, syncKey, ledgerId, date, amountCents, method } = account
    const previous = paymentsBySource.get(syncKey) ?? []
    if (account.ignoredAt && !previous.length) continue
    const key = financialKey(account)
    const candidates = paymentsByFields.get(key) ?? []
    const [payment] = candidates
    let reason = ''
    if (account.walkIn) reason = '散客账本'
    else if (account.ignoredAt) reason = '每日流水曾被标记为忽略'
    else if (!method) reason = '付款方式为空'
    else if (reservedKeys.has(syncKey)) reason = '已有标准关联占用该流水标识'
    else if (!payment) reason = previous.length ? '已有历史来源，但收款字段不一致' : '没有日期、金额和付款方式均一致的账本收款'
    else if (candidates.length !== 1 || accountsByFields.get(key)?.length !== 1) reason = '同日同额同付款方式存在多笔记录'
    else if (payment.sourceType || (payment.accountKey && payment.accountKey !== syncKey) || previous.some(row => row.id !== payment.id)) {
      reason = '历史来源指向其他记录或存在冲突'
    } else if (payment.reviewed) reason = '账本收款已有人工复核或忽略记录'
    else if (!payment.accountKey && payment.remark.trim() && account.remark.trim() && payment.remark.trim() !== account.remark.trim()) {
      reason = '无既有关联且两边备注不同'
    }

    if (reason || !payment) {
      const ledgerCandidates = [...new Map([...previous, ...candidates].map(row => [row.id, row])).values()]
      manual.push({
        accountId, syncKey, ledgerId, date, amountCents, method, reason,
        ledgerCandidates: ledgerCandidates.map(row => ({
          transactionId: row.id, ledgerId: row.ledgerId, date: row.date, amountCents: row.amountCents, method: row.method,
          differences: financialDifferences(account, row),
        })),
      })
      continue
    }
    eligible.push({
      accountId, accountVersion, syncKey, ledgerId, date, amountCents, method,
      transactionId: payment.id, transactionVersion: payment.version, hasPreviousLink: payment.accountKey === syncKey,
    })
  }
  return { eligible, manual }
}

/** The caller rechecks the approved preview and applies the whole batch in one transaction. */
export function linkExactDebtReceiptBatch(db: AppDatabase, pairs: ReviewPair[]) {
  db.transaction(() => {
    for (const pair of pairs) {
      linkExistingDebtReceipt(db, pair.syncKey, pair.transactionId, pair.transactionVersion, pair.accountVersion, 'exact')
    }
  })()
}
