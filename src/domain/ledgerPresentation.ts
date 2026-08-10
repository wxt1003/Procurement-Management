import type { Ledger, LedgerStatus, CustomerType, DebtTransaction } from '../types'

export function ledgerStatusLabel(s: LedgerStatus): string {
  return s === 'ACTIVE' ? '记账中' : '已归档'
}

export function customerTypeIcon(t: CustomerType): string {
  if (t === 'COMPANY') return 'ti ti-building-community'
  if (t === 'RETAIL') return 'ti ti-shopping-cart'
  return 'ti ti-user'
}

export function customerTypeLabel(t: CustomerType): string {
  return t === 'COMPANY' ? '公司客户' : t === 'RETAIL' ? '零售客户' : '个人客户'
}

export function debtTransactionAmountText(tx: DebtTransaction): string {
  const sign = tx.type === 'DEBT'
    ? (tx.amount < 0 ? '−' : '+')
    : '−'
  return `${sign}¥${Math.abs(tx.amount).toLocaleString()}`
}

export function debtTransactionAmountClass(tx: DebtTransaction): string {
  if (tx.type === 'PAYMENT' || tx.amount < 0) return 'num-clear'
  return 'num-debt'
}

export function usesCustomerContact(ledger: Ledger): boolean {
  return !ledger.recipient?.trim() && !ledger.recipientPhone?.trim()
}

export function ledgerContactName(ledger: Ledger): string {
  return usesCustomerContact(ledger) ? ledger.customer : (ledger.recipient || '')
}

export function ledgerContactPhone(ledger: Ledger): string {
  return usesCustomerContact(ledger) ? ledger.phone : (ledger.recipientPhone || '')
}
