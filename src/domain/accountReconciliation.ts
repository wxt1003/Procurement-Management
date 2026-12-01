import { expenseSubtypeOf, trackingNumberIssue, purchasePaymentItemKey } from './accountExpense'
import type { AccountEntry, AccountEntryDraft } from '../types'
import { moneyToCents } from '../utils/money'

export interface ReconciliationRow {
  entry: AccountEntryDraft & { id: number | string, createdAt?: string }
  checked: boolean
  deleted: boolean
}

export function isBlankReconciliationEntry(entry: AccountEntryDraft) {
  if (entry.amount !== 0 || entry.remark.trim()) return false
  if (entry.entryType === '定金' && entry.linkedDeposit) {
    return ![entry.linkedDeposit.orderNo, entry.linkedDeposit.address, entry.linkedDeposit.contact,
      entry.linkedDeposit.contactPhone, entry.linkedDeposit.remark].some(value => value?.trim())
  }
  return !entry.subject.trim() && !entry.debtLedgerId
}

/** Inline additions are persisted as drafts even before every cell has been filled. */
export function reconciliationEntryIssue(entry: AccountEntryDraft) {
  const subtype = expenseSubtypeOf(entry)
  const hasPurchaseLink = Boolean(entry.purchaseItems?.length || entry.purchaseRecordId)
  if (subtype === 'PURCHASE' && !hasPurchaseLink) return '请选择调货记录'
  if (subtype === 'LOGISTICS' && (!entry.trackingNumbers?.length || entry.trackingNumbers.some(number => trackingNumberIssue(number)))) return '请通过弹窗填写有效物流单号'
  if (!entry.subject.trim()) return '请填写科目'
  if (!(subtype === 'PURCHASE' && hasPurchaseLink) && (!Number.isFinite(entry.amount) || moneyToCents(entry.amount) === 0)) return '请输入非零金额（收入为正，支出为负）'
  if (!entry.paymentMethod) return '请选择收付款方式'
  if (entry.entryType === '销售单' && !/^(XSCKD|XSTHD)-\d{8}-\d+$/.test(entry.subject)) return '请填写完整销售 / 退货单号'
  if (entry.entryType === '欠款入账' && !entry.debtLedgerId) return '请选择欠款地址账本'
  if (entry.entryType === '定金' && (!entry.linkedDeposit?.orderNo.trim() || entry.amount <= 0)) return '请填写定金订单号，定金金额须大于零'
  return ''
}

/** Compare business values only; timestamps, ordering and server versions are not edits. */
export function reconciliationFingerprint(entry: AccountEntryDraft) {
  return JSON.stringify([
    entry.date, entry.entryType, entry.subject, entry.paymentMethod, moneyToCents(entry.amount),
    expenseSubtypeOf(entry), entry.purchaseRecordId ?? null,
    (entry.purchaseItems ?? []).map(item => [
      purchasePaymentItemKey(item),
      moneyToCents(item.amount),
      item.diffReason ?? '',
      item.diffReason === 'OTHER' ? String(item.diffNote ?? '').trim() : '',
    ]),
    entry.trackingNumbers ?? [], entry.purchasePayment ?? null,
    entry.remark, entry.depositId || null, entry.debtLedgerId || null, entry.linkedDeposit || null,
  ])
}

export function reconciliationDraft(entry: AccountEntry): ReconciliationRow['entry'] {
  return { ...entry, orderAmount: null, settlementDepositId: null, depositDeduction: 0, writeOffAmount: 0 }
}

export function reconciliationChange(row: ReconciliationRow, baseline: AccountEntry[]) {
  const original = baseline.find(entry => entry.syncKey === row.entry.syncKey)
  if (!original) return row.deleted ? '' : 'new'
  if (row.deleted) return 'deleted'
  return reconciliationFingerprint(row.entry) === reconciliationFingerprint(original) ? '' : 'modified'
}

export function reconciliationMetrics(
  rows: ReconciliationRow[], baseline: AccountEntry[], opening: Record<string, number>,
  method: string, actual: number | null,
) {
  const inScope = (entry: AccountEntryDraft) => Boolean(method) && entry.paymentMethod === method
  const active = rows.filter(row => !row.deleted && inScope(row.entry)
    && (baseline.some(entry => entry.syncKey === row.entry.syncKey) || !isBlankReconciliationEntry(row.entry)))
  const checked = active.filter(row => row.checked)
  const openingCents = method ? moneyToCents(opening[method] ?? 0) : 0
  const originalBookCents = openingCents + baseline.filter(inScope).reduce((sum, entry) => sum + moneyToCents(entry.amount), 0)
  const bookCents = openingCents + active.reduce((sum, row) => sum + moneyToCents(row.entry.amount), 0)
  return {
    total: active.length, checked: checked.length, pending: active.length - checked.length,
    checkedCents: checked.reduce((sum, row) => sum + moneyToCents(row.entry.amount), 0),
    openingCents, originalBookCents, bookCents,
    initialDifferenceCents: !method || actual === null ? null : moneyToCents(actual) - originalBookCents,
    differenceCents: !method || actual === null ? null : moneyToCents(actual) - bookCents,
  }
}

/** Merge only the user's edits into the latest day. Never overwrite a concurrently edited row. */
export function mergeReconciliation(baseline: AccountEntry[], rows: ReconciliationRow[], latest: AccountEntry[]) {
  const changes = rows.filter(row => reconciliationChange(row, baseline)
    && (baseline.some(entry => entry.syncKey === row.entry.syncKey) || !isBlankReconciliationEntry(row.entry)))
  const originals = new Map(baseline.map(entry => [entry.syncKey, entry]))
  const current = new Map(latest.map(entry => [entry.syncKey, entry]))
  for (const row of changes) {
    const original = originals.get(row.entry.syncKey)
    const live = current.get(row.entry.syncKey)
    if (original ? !live || live.version !== original.version : Boolean(live)) {
      throw new Error(`「${row.entry.subject}」已被其他客户端修改或删除，请重新载入流水后核对。助手草稿仍保留。`)
    }
  }
  const byKey = new Map(changes.map(row => [row.entry.syncKey, row]))
  const entries = latest.flatMap(entry => {
    const row = byKey.get(entry.syncKey)
    return row?.deleted ? [] : [row ? row.entry : reconciliationDraft(entry)]
  })
  for (const row of changes) {
    if (!originals.has(row.entry.syncKey) && !row.deleted) entries.push(row.entry)
  }
  return entries.map((entry, sortOrder) => ({ ...entry, sortOrder }))
}

/** Keep checkmarks only when the exact values verified by the user still exist. */
export function refreshReconciliationRows(latest: AccountEntry[], previous: ReconciliationRow[]) {
  const old = new Map(previous.map(row => [row.entry.syncKey, row]))
  return latest.map(entry => {
    const prior = old.get(entry.syncKey)
    return {
      entry: reconciliationDraft(entry), deleted: false,
      checked: Boolean(prior?.checked && !prior.deleted && reconciliationFingerprint(prior.entry) === reconciliationFingerprint(entry)),
    }
  })
}
