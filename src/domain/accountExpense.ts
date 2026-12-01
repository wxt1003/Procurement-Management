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

export type PurchasePaymentDiffReason =
  | 'DISCOUNT'
  | 'PRICE_ERROR'
  | 'QTY_ERROR'
  | 'OTHER'
  | 'PARTIAL_PAYMENT'

export const PURCHASE_PAYMENT_DIFF_REASONS: ReadonlyArray<{
  value: PurchasePaymentDiffReason
  label: string
  closing: boolean
}> = [
  { value: 'DISCOUNT', label: '优惠/抹零', closing: true },
  { value: 'PRICE_ERROR', label: '单价开错', closing: true },
  { value: 'QTY_ERROR', label: '数量开错', closing: true },
  { value: 'OTHER', label: '其他', closing: true },
  { value: 'PARTIAL_PAYMENT', label: '分批付款', closing: false },
]

const DIFF_REASON_LABELS = new Map<PurchasePaymentDiffReason, string>(
  PURCHASE_PAYMENT_DIFF_REASONS.map(item => [item.value, item.label]),
)

export function isPurchasePaymentDiffReason(value: unknown): value is PurchasePaymentDiffReason {
  return typeof value === 'string' && DIFF_REASON_LABELS.has(value as PurchasePaymentDiffReason)
}

export function isClosingPurchaseDiffReason(value: unknown): boolean {
  return isPurchasePaymentDiffReason(value) && value !== 'PARTIAL_PAYMENT'
}

/**
 * diffCents = |实际付款/退款| - |应付/应退|：
 * · diffCents === 0：无差异，不需原因；
 * · diffCents < 0（少付/少退）：优惠/抹零、单价开错、数量开错、其他；采购单额外提供「分批付款」；
 * · diffCents > 0（多付/多退）：单价开错、数量开错、其他。
 */
export function allowedPurchaseDiffReasons(options: {
  isOrder: boolean
  diffCents: number
}): PurchasePaymentDiffReason[] {
  const { isOrder, diffCents } = options
  if (!diffCents) return []
  if (diffCents < 0) {
    return isOrder
      ? ['DISCOUNT', 'PRICE_ERROR', 'QTY_ERROR', 'OTHER', 'PARTIAL_PAYMENT']
      : ['DISCOUNT', 'PRICE_ERROR', 'QTY_ERROR', 'OTHER']
  }
  return ['PRICE_ERROR', 'QTY_ERROR', 'OTHER']
}

export function purchaseDiffReasonLabel(reason: unknown): string {
  if (!isPurchasePaymentDiffReason(reason)) return ''
  return DIFF_REASON_LABELS.get(reason) ?? ''
}

export function formatPurchaseDiffReason(reason?: unknown, note?: unknown): string {
  if (!isPurchasePaymentDiffReason(reason)) return ''
  const label = DIFF_REASON_LABELS.get(reason) ?? ''
  const cleanNote = String(note ?? '').trim()
  if (reason === 'OTHER' && cleanNote) return `${label}：${cleanNote}`
  return label
}
