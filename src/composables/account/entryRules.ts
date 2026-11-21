/** 每日流水的行规则：单号、日期、行状态判断、销售单结算金额等（纯函数，不碰状态） */
import { expenseSubtypeOf } from '../../domain/accountExpense'
import type { AddRowEntry, EntryCellField, EntryRow, PaymentGroupEntry, TableRow } from './types'
import type { AccountEntry, AccountEntryType, Ledger } from '../../types'
import { centsToMoney, moneyToCents } from '../../utils/money'
import { ApiError } from '../../services/api'
import { cloneJsonSnapshot } from '../../utils/asyncCoordination'
import { storeScopedStorage } from '../../services/storeSession'
import { extractDepositId } from './depositLink'
import { formatMoney, formatNumber, formatSignedMoney } from './format'

export const SALES_ORDER_OUT_PREFIX = 'XSCKD'

export const SALES_ORDER_RETURN_PREFIX = 'XSTHD'

/**
 * 销售单 / 退货单收银台「已付款」后由后端自动生成的流水，同步标识是 `sales-pay:<单据 id>:<序号>`
 * （见 backend/db/money/salesPaymentEntries.ts）。除备注外不许改；删掉一条，那张单退回未付款。
 */
export const SALES_PAYMENT_LOCKED_TIP = '销售单/退货单付款后自动生成，不允许修改'

export function salesPaymentOrderId(row: { syncKey?: string | null }) {
  const match = /^sales-pay:(\d+):\d+$/.exec(String(row.syncKey ?? ''))
  return match ? Number(match[1]) : 0
}

export function isSalesPaymentRow(row: { syncKey?: string | null }) {
  return salesPaymentOrderId(row) > 0
}

export function dateToIso(date: Date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function compactIsoDate(date: string) {
  return date.replace(/-/g, '')
}

export function saleOrderPrefix(row: EntryRow) {
  return Number(row.amount || 0) < 0 ? SALES_ORDER_RETURN_PREFIX : SALES_ORDER_OUT_PREFIX
}

export function isBillEntryType(entryType: AccountEntryType | string) {
  return entryType === '销售单'
}

export function matchFullBillNo(value: string) {
  return value.trim().match(/^(?:(XSCKD|XSTHD)-)?(\d{8})-(\d+)$/)
}

export function formatBillNoSuffix(value: string | number) {
  const digits = String(value).replace(/\D/g, '')
  return digits ? digits.padStart(4, '0') : ''
}

export function isSettlementEntryType(entryType: AccountEntryType | string) {
  return entryType === '销售单' || entryType === '欠款入账'
}

export function salesSettlementDeduction(row: EntryRow) {
  return Math.max(0, Number(row.depositDeduction || 0))
}

export function salesSettlementWriteOff(row: EntryRow) {
  return Math.max(0, Number(row.writeOffAmount || 0))
}

export function salesSettlementBalance(row: EntryRow) {
  const orderAmount = Math.max(0, Number(row.orderAmount || 0))
  if (!orderAmount) return 0
  return centsToMoney(
    moneyToCents(orderAmount)
      - Math.abs(moneyToCents(row.amount))
      - moneyToCents(salesSettlementDeduction(row))
      - moneyToCents(salesSettlementWriteOff(row)),
  )
}

export function hasSalesSettlement(row: EntryRow) {
  return isSettlementEntryType(row.entryType)
    && Number(row.amount || 0) >= 0
    && (Number(row.orderAmount || 0) > 0 || salesSettlementDeduction(row) > 0 || salesSettlementWriteOff(row) > 0)
}

export function salesSettlementBadgeText(row: EntryRow) {
  const outstanding = salesSettlementBalance(row)
  if (moneyToCents(outstanding) > 0) return `未收 ${formatNumber(outstanding)}`
  const deduction = salesSettlementDeduction(row)
  if (salesSettlementWriteOff(row) > 0 && deduction === 0) return '已抹零'
  return deduction > 0 ? `定金 ${formatNumber(deduction)}` : '结算'
}

export function salesSettlementTitle(row: EntryRow) {
  const orderAmount = Number(row.orderAmount || 0)
  if (!orderAmount) return row.entryType === '欠款入账' ? '设置欠款金额和定金抵扣' : '设置开单金额和定金抵扣'
  return [
    `${row.entryType === '欠款入账' ? '欠款' : '开单'} ￥${formatMoney(orderAmount)}`,
    `实收 ￥${formatMoney(Math.abs(Number(row.amount || 0)))}`,
    `定金抵扣 ￥${formatMoney(salesSettlementDeduction(row))}`,
    `抹零 ￥${formatMoney(salesSettlementWriteOff(row))}`,
    `未收 ￥${formatMoney(Math.max(0, salesSettlementBalance(row)))}`,
  ].join(' · ')
}

export function releaseSalesSettlementDeposit(row: EntryRow) {
  row.orderAmount = null
  row.settlementDepositId = null
  row.depositDeduction = 0
  row.writeOffAmount = 0
}

export function debtEntrySubjectAmount(row: EntryRow) {
  if (row.entryType !== '欠款入账') return 0
  const match = row.subject.match(/(?:^| · )￥([\d,]+(?:\.\d+)?)(?: · |$)/)
  return Math.max(0, Number(match?.[1].replace(/,/g, '') || 0))
}

export function buildDebtEntrySubject(ledger: Ledger) {
  return `${ledger.address} · ${formatSignedMoney(ledger.total)} · ${ledger.txCount} 条流水`
}

export function clearLinkedOrderRemark(remark: string) {
  return remark
    .split(/\r?\n/)
    .filter(line => !line.trim().startsWith('关联销售单：'))
    .join('\n')
    .trim()
}

export function debtLedgerBalanceLabel(value: number) {
  return Number(value || 0) < 0 ? '地址结余' : '实际欠款'
}

export function isMeaningfulRow(row: EntryRow) {
  return row.subject.trim() || Number(row.amount || 0) !== 0 || row.remark.trim()
}

export function isBlankRow(row: EntryRow) {
  return !isMeaningfulRow(row)
}

// 待补充：非空白行中，科目或金额为空/0（已关联多笔调货互相抵消净额为 0 的合并货款流水除外）
export function isIncompleteRow(row: EntryRow) {
  if (isBlankRow(row)) return false
  if (isPurchasePaymentRow(row) && row.subject.trim().length > 0) return false
  const hasSubject = row.subject.trim().length > 0
  const hasAmount = Number(row.amount || 0) !== 0
  return !hasSubject || !hasAmount
}

export function isAddRowEntry(row: TableRow): row is AddRowEntry {
  return 'isAddRowEntry' in row
}

export function isPaymentGroupEntry(row: TableRow): row is PaymentGroupEntry {
  return 'isPaymentGroupEntry' in row
}

export function hasEntryCellData(row: EntryRow, field: EntryCellField) {
  if (field === 'amount') return Number(row.amount || 0) !== 0
  const value = row[field]
  return String(value ?? '').trim().length > 0
}

export function paymentGroupName(row: EntryRow) {
  return row.paymentMethod || '未选择支付方式'
}

export function createAccountEntrySyncKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `account-entry-${crypto.randomUUID()}`
  }
  return `account-entry-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function createCommandId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `command-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function getPreviousDayIso(dateIso: string): string {
  const parts = dateIso.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return ''
  const dt = new Date(parts[0], parts[1] - 1, parts[2])
  dt.setDate(dt.getDate() - 1)
  const py = dt.getFullYear()
  const pm = String(dt.getMonth() + 1).padStart(2, '0')
  const pd = String(dt.getDate()).padStart(2, '0')
  return `${py}-${pm}-${pd}`
}

export function mapSavedRows(saved: AccountEntry[]): EntryRow[] {
  return saved.map(row => ({
    id: row.id,
    syncKey: row.syncKey || createAccountEntrySyncKey(),
    version: row.version,
    sortOrder: row.sortOrder,
    date: row.date,
    direction: row.direction,
    entryType: String(row.entryType) === '单据号' ? '销售单' : row.entryType === '成本' ? '费用' : row.entryType ?? '费用',
    expenseSubtype: expenseSubtypeOf(row),
    purchaseRecordId: row.purchaseRecordId ?? null,
    purchaseItems: cloneValue(row.purchaseItems ?? []),
    trackingNumbers: [...(row.trackingNumbers ?? [])],
    purchasePayment: row.purchasePayment,
    subject: row.subject,
    paymentMethod: row.paymentMethod,
    depositId: row.depositId ?? extractDepositId(row.remark),
    debtLedgerId: row.debtLedgerId ?? null,
    linkedDebtTransactionId: row.linkedDebtTransactionId,
    orderAmount: null,
    settlementDepositId: null,
    depositDeduction: 0,
    writeOffAmount: 0,
    amount: row.amount,
    remark: row.remark,
  }))
}

export function shouldRetryLineRequest(error: unknown) {
  return !(error instanceof ApiError)
    || error.status === 0
    || error.status >= 500
    || error.code === 'API_ERROR'
}

export function cloneValue<T>(value: T): T {
  return cloneJsonSnapshot(value)
}

export function safeParseStringArray(value: string) {
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : []
  } catch {
    return []
  }
}

/** 每日流水是门店的账：本机恢复草稿按门店分开存，切门店后不会把别的店的草稿当成这个店的 */
export function recoveryStorage() {
  return storeScopedStorage(window.localStorage)
}

export function isPurchasePaymentRow(row: {
  purchaseRecordId?: number | null
  purchasePayment?: unknown
  purchaseItems?: unknown[]
}) {
  if (row.purchasePayment) return false
  return Boolean((row.purchaseItems && row.purchaseItems.length > 0) || row.purchaseRecordId)
}
