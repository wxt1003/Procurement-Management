import type { Ledger, LedgerStatus, CustomerType, DebtTransaction } from '../types'
import type { IconName } from '../components/common/icons'

export function ledgerStatusLabel(s: LedgerStatus): string {
  return s === 'ACTIVE' ? '记账中' : '已归档'
}

export function customerTypeIcon(t: CustomerType): IconName {
  if (t === 'COMPANY') return 'building'
  if (t === 'RETAIL') return 'cart'
  return 'person'
}

export function customerTypeLabel(t: CustomerType): string {
  return t === 'COMPANY' ? '公司客户' : t === 'RETAIL' ? '零售客户' : '个人客户'
}

/** 减免原因的兜底选项：正常从 /api/settings/debt-write-off 取，取不到时用这份（和后端 DEBT_WRITE_OFF_REASONS 一致） */
export const DEBT_WRITE_OFF_REASONS = ['抹零', '优惠让利', '质量折让', '坏账核销', '其他']

/** 流水类型的短名：欠款 / 收款 / 减免 */
export function debtTxTypeLabel(tx: Pick<DebtTransaction, 'type'>): string {
  if (tx.type === 'DEBT') return '欠款'
  if (tx.type === 'WRITE_OFF') return '减免'
  return '收款'
}

export function debtTransactionAmountText(tx: DebtTransaction): string {
  const sign = tx.type === 'DEBT'
    ? (tx.amount < 0 ? '−' : '+')
    : '−'
  return `${sign}¥${Math.abs(tx.amount).toLocaleString()}`
}

export function debtTransactionAmountClass(tx: DebtTransaction): string {
  if (tx.type === 'PAYMENT' || tx.type === 'WRITE_OFF' || tx.amount < 0) return 'num-clear'
  return 'num-debt'
}

export function usesCustomerContact(ledger: Ledger): boolean {
  return !ledger.recipient?.trim() && !ledger.recipientPhone?.trim()
}

export function isDepositDeductionTx(tx: DebtTransaction): boolean {
  return tx.type === 'PAYMENT' && Boolean(
    tx.depositId != null ||
    (tx.depositOrderNo && tx.depositOrderNo.trim().length > 0) ||
    tx.method === '定金抵扣' ||
    (tx.remark && (tx.remark.includes('定金抵扣') || tx.remark.includes('定金ID')))
  )
}

export function debtTransactionMetaText(tx: DebtTransaction): string {
  if (tx.type === 'DEBT') {
    return tx.orderNo || '欠款记录'
  }
  if (tx.type === 'WRITE_OFF') {
    return tx.writeOffReason ? `减免 · ${tx.writeOffReason}` : '减免'
  }
  if (isDepositDeductionTx(tx)) {
    return '定金抵扣'
  }
  return tx.method || '收款记录'
}

export function ledgerContactName(ledger: Ledger): string {
  return usesCustomerContact(ledger) ? ledger.customer : (ledger.recipient || '')
}

export function ledgerContactPhone(ledger: Ledger): string {
  return usesCustomerContact(ledger) ? ledger.phone : (ledger.recipientPhone || '')
}

