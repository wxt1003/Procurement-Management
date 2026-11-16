/** Shared by the server, ledger and reconciliation drafts. Identifiers stay strings. */
export type ExpenseSubtype = 'DAILY' | 'PURCHASE' | 'COST' | 'LOGISTICS'
export const EXPENSE_SUBTYPES: Array<{ value: ExpenseSubtype, label: string }> = [
  { value: 'DAILY', label: '日常开支' }, { value: 'PURCHASE', label: '货款' },
  { value: 'COST', label: '成本' }, { value: 'LOGISTICS', label: '物流费' },
]
export function expenseSubtypeOf(entry: { entryType?: string, expenseSubtype?: string | null }): ExpenseSubtype | null {
  if (entry.entryType === '成本') return 'COST'
  if (entry.entryType !== '费用') return null
  return EXPENSE_SUBTYPES.some(item => item.value === entry.expenseSubtype) ? entry.expenseSubtype as ExpenseSubtype : 'DAILY'
}
export function accountTypeLabel(entry: { entryType?: string, expenseSubtype?: string | null }) {
  return EXPENSE_SUBTYPES.find(item => item.value === expenseSubtypeOf(entry))?.label ?? entry.entryType ?? '费用'
}
export function normalizeTrackingNumber(value: string) {
  return value.normalize('NFKC').trim().toUpperCase().replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-')
}
export function trackingNumberIssue(value: string) {
  return /^[A-Z0-9][A-Z0-9_-]{0,99}$/.test(value) ? '' : '单号仅支持字母、数字、连字符和下划线，最多100个字符'
}
export function formatTrackingSubject(numbers: string[]) { return numbers.length ? `物流单号：${numbers.join('、')}` : '' }
export function formatPurchaseSubject(supplierName: string, items: Array<{ code?: string | null }>) {
  const supplier = supplierName.trim()
  const codes = items.map(item => String(item.code ?? '').trim()).filter(Boolean)
  if (!codes.length) return supplier
  return codes.length <= 2 ? `${supplier} · ${codes.join('、')}` : `${supplier} · ${codes[0]} 等 ${codes.length} 项`
}
export function purchasePaymentItemKey(item: { purchaseRecordId: number; purchaseOrderId?: number }) {
  return item.purchaseOrderId ? `order:${item.purchaseOrderId}` : `record:${item.purchaseRecordId}`
}
