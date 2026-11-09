import { type AppDatabase, centsToMoney } from '../core'
import { ACCOUNT_ENTRY_DEBT_SOURCE, ACCOUNT_PAYMENT_REMINDER_SOURCE, WRITE_OFF_LIKE_METHOD_KEYWORDS } from './debt'

export interface DailyRepaymentDifference {
  key: string
  status: 'PENDING_LEDGER' | 'PENDING_ACCOUNT' | 'MISMATCH'
  ledgerId: number
  address: string
  customer: string
  accountId: number | null
  accountDate: string
  accountAmount: number | null
  accountMethod: string
  ledgerTransactionIds: number[]
  ledgerDate: string
  ledgerAmount: number | null
  ledgerMethod: string
  detail: string
  ignored: boolean
}

export interface DailyRepaymentReconciliation {
  matchedAmount: number
  matchedCount: number
  pendingLedgerAmount: number
  pendingLedgerCount: number
  pendingAccountAmount: number
  pendingAccountCount: number
  mismatchAmount: number
  mismatchCount: number
  refundAmount: number
  depositOffsetAmount: number
  differences: DailyRepaymentDifference[]
}

interface AccountRow {
  id: number; sync_key: string; date: string; debt_ledger_id: number | null
  amount_cents: number; payment_method: string; subject: string
  address: string; customer: string; payment_reminder_ignored_at: string
}
interface PaymentRow {
  id: number; date: string; ledger_id: number; amount_cents: number; method: string | null
  source_type: string; source_key: string; address: string; customer: string; reviewed_at: string
}

const DEPOSIT_PAYMENT = `(t.deposit_id IS NOT NULL OR COALESCE(t.method, '') LIKE '%定金%'
  OR (t.source_type = '${ACCOUNT_ENTRY_DEBT_SOURCE}' AND t.source_key LIKE '%:deposit'))`
const WRITE_OFF_PAYMENT = `(${WRITE_OFF_LIKE_METHOD_KEYWORDS.map(word => `COALESCE(t.method, '') LIKE '%${word}%'`).join(' OR ')}
  OR (t.source_type = '${ACCOUNT_ENTRY_DEBT_SOURCE}' AND t.source_key LIKE '%:writeoff'))`

// 现金回款仍按流水与账本核对；定金抵扣和减免直接取账本，不要求补资金流水。
const CASH_PAYMENT = `t.type = 'PAYMENT' AND COALESCE(t.deleted_at, '') = '' AND t.amount_cents > 0
  AND NOT ${DEPOSIT_PAYMENT} AND NOT ${WRITE_OFF_PAYMENT}`
const LINK = `t.source_type IN ('${ACCOUNT_ENTRY_DEBT_SOURCE}', '${ACCOUNT_PAYMENT_REMINDER_SOURCE}')
  AND t.source_key = a.sync_key AND COALESCE(a.sync_key, '') <> ''`
const sum = (rows: Array<{ amount_cents: number }>) => rows.reduce((total, row) => total + row.amount_cents, 0)
const join = (values: Array<string | null>) => [...new Set(values.map(value => String(value ?? '').trim()))].join('、')

/** 只读核对已保存的来源关联，不按地址 / 金额猜测配对，不修改或补录任何账目。 */
export function getDailyRepayment(db: AppDatabase, date: string) {
  // 取当天记录及其已关联的另一侧，跨日记录也能明确显示「日期不一致」。
  const accounts = db.prepare(`
    SELECT a.id, a.sync_key, a.date, a.debt_ledger_id, a.amount_cents, a.payment_method,
           a.subject, a.payment_reminder_ignored_at, l.address, c.name AS customer
    FROM account_entries a
    LEFT JOIN debt_ledgers l ON l.id = a.debt_ledger_id
    LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE a.entry_type = '欠款入账' AND (a.date = ? OR EXISTS (
      SELECT 1 FROM debt_transactions t WHERE ${CASH_PAYMENT} AND t.date = ? AND ${LINK}
    ))
    ORDER BY a.date, a.sort_order, a.id
  `).all(date, date) as AccountRow[]
  const payments = db.prepare(`
    SELECT t.id, t.date, t.ledger_id, t.amount_cents, t.method, t.source_type, t.source_key,
           t.reviewed_at, l.address, c.name AS customer
    FROM debt_transactions t
    LEFT JOIN debt_ledgers l ON l.id = t.ledger_id
    LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE ${CASH_PAYMENT} AND (t.date = ? OR EXISTS (
      SELECT 1 FROM account_entries a WHERE a.entry_type = '欠款入账' AND a.date = ? AND ${LINK}
    ))
    ORDER BY t.date, t.id
  `).all(date, date) as PaymentRow[]
  const bySource = new Map<string, PaymentRow[]>()
  for (const payment of payments) {
    if (![ACCOUNT_ENTRY_DEBT_SOURCE, ACCOUNT_PAYMENT_REMINDER_SOURCE].includes(payment.source_type) || !payment.source_key) continue
    const group = bySource.get(payment.source_key) ?? []
    group.push(payment)
    bySource.set(payment.source_key, group)
  }

  const reconciliation: DailyRepaymentReconciliation = {
    matchedAmount: 0, matchedCount: 0, pendingLedgerAmount: 0, pendingLedgerCount: 0,
    pendingAccountAmount: 0, pendingAccountCount: 0, mismatchAmount: 0, mismatchCount: 0,
    refundAmount: 0, depositOffsetAmount: 0, differences: [],
  }
  let matchedCents = 0
  let pendingLedgerCents = 0
  let pendingAccountCents = 0
  let mismatchCents = 0
  const usedPayments = new Set<number>()
  for (const account of accounts) {
    const linked = bySource.get(account.sync_key) ?? []
    if (account.amount_cents <= 0 && linked.length === 0) continue
    linked.forEach(payment => usedPayments.add(payment.id))
    const reasons: string[] = []
    if (linked.length) {
      if (sum(linked) !== account.amount_cents) reasons.push('金额不一致')
      if (linked.some(payment => payment.date !== account.date)) reasons.push('日期不一致')
      if (linked.some(payment => payment.ledger_id !== account.debt_ledger_id)) reasons.push(`地址不一致（账本：${join(linked.map(payment => payment.address))}）`)
      if (linked.some(payment => String(payment.method ?? '').trim() !== String(account.payment_method ?? '').trim())) reasons.push('付款方式不一致')
      if (linked.length > 1) reasons.push('关联了多笔账本收款')
    }
    if (linked.length && !reasons.length) {
      if (account.date === date) {
        matchedCents += account.amount_cents
        reconciliation.matchedCount += 1
      }
      continue
    }
    if (linked.length) {
      reconciliation.mismatchCount += 1
      if (account.date === date && account.amount_cents > 0) mismatchCents += account.amount_cents
    } else {
      pendingLedgerCents += account.amount_cents
      reconciliation.pendingLedgerCount += 1
    }
    reconciliation.differences.push({
      key: `account:${account.id}`, status: linked.length ? 'MISMATCH' : 'PENDING_LEDGER',
      ledgerId: Number(linked[0]?.ledger_id || account.debt_ledger_id || 0),
      address: String(account.address || account.subject || '未指定地址'), customer: String(account.customer ?? ''),
      accountId: account.id, accountDate: account.date, accountAmount: centsToMoney(account.amount_cents),
      accountMethod: String(account.payment_method ?? ''), ledgerTransactionIds: linked.map(payment => payment.id),
      ledgerDate: join(linked.map(payment => payment.date)), ledgerAmount: linked.length ? centsToMoney(sum(linked)) : null,
      ledgerMethod: join(linked.map(payment => payment.method)),
      detail: linked.length ? reasons.join('；') : account.debt_ledger_id ? '资金已入流水，账本尚未关联收款' : '流水未指定地址账本',
      ignored: Boolean(account.payment_reminder_ignored_at || linked.some(payment => payment.reviewed_at)),
    })
  }
  for (const payment of payments) {
    if (usedPayments.has(payment.id) || payment.date !== date) continue
    pendingAccountCents += payment.amount_cents
    reconciliation.pendingAccountCount += 1
    reconciliation.differences.push({
      key: `ledger:${payment.id}`, status: 'PENDING_ACCOUNT', ledgerId: payment.ledger_id,
      address: String(payment.address || '未指定地址'), customer: String(payment.customer ?? ''),
      accountId: null, accountDate: '', accountAmount: null, accountMethod: '',
      ledgerTransactionIds: [payment.id], ledgerDate: payment.date,
      ledgerAmount: centsToMoney(payment.amount_cents), ledgerMethod: String(payment.method ?? ''),
      detail: '账本收款尚未关联每日流水，不计入今日资金回款', ignored: Boolean(payment.reviewed_at),
    })
  }
  const todayAccounts = accounts.filter(account => account.date === date)
  const receipts = todayAccounts.filter(account => account.amount_cents > 0)
  const adjustments = db.prepare(`
    SELECT t.type, t.amount_cents, t.method, t.write_off_reason, t.remark, l.address,
           CASE WHEN t.type = 'PAYMENT' AND ${DEPOSIT_PAYMENT} THEN 1 ELSE 0 END AS is_deposit
    FROM debt_transactions t
    LEFT JOIN debt_ledgers l ON l.id = t.ledger_id
    WHERE t.date = ? AND COALESCE(t.deleted_at, '') = '' AND t.amount_cents > 0
      AND (t.type = 'WRITE_OFF' OR (t.type = 'PAYMENT' AND (${DEPOSIT_PAYMENT} OR ${WRITE_OFF_PAYMENT})))
    ORDER BY t.id
  `).all(date) as Array<{
    type: string; amount_cents: number; method: string | null; write_off_reason: string; remark: string; address: string; is_deposit: number
  }>
  const nonCashRows = adjustments.map(row => {
    const legacyReason = row.type === 'PAYMENT'
      && WRITE_OFF_LIKE_METHOD_KEYWORDS.some(word => String(row.method ?? '').includes(word)) ? row.method : ''
    const reason = String(row.write_off_reason || legacyReason || '').trim()
    const kind = row.is_deposit ? '定金抵扣' : reason || '减免'
    const address = String(row.address || '未指定地址')
    const remark = String(row.remark ?? '').trim()
    return { kind, detail: remark ? `${address}（${remark}）` : address, method: kind, amount: centsToMoney(row.amount_cents) }
  })
  reconciliation.matchedAmount = centsToMoney(matchedCents)
  reconciliation.pendingLedgerAmount = centsToMoney(pendingLedgerCents)
  reconciliation.pendingAccountAmount = centsToMoney(pendingAccountCents)
  reconciliation.mismatchAmount = centsToMoney(mismatchCents)
  reconciliation.refundAmount = centsToMoney(-sum(todayAccounts.filter(account => account.amount_cents < 0)))
  reconciliation.depositOffsetAmount = centsToMoney(sum(adjustments.filter(row => row.is_deposit)))
  return {
    amount: centsToMoney(sum(receipts) + sum(adjustments)),
    count: receipts.length + adjustments.length,
    nonCashRows,
    reconciliation,
  }
}
