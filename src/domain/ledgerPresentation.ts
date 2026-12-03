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

export interface ActiveSalesOrderDeleteTarget {
  orderId: number
  orderNo: string
  docType: 'OUT' | 'RETURN'
}

/**
 * 判断一条地址账本流水是否对应本系统「已过账且未红冲」的正常销售单 / 销售退货单。
 * 若传入最新查询结果（lookup），优先以最新结果为准；否则回退到流水自带的关联信息。
 */
export function resolveActiveSalesOrderDeleteTarget(
  tx: Pick<DebtTransaction, 'type' | 'ledgerId' | 'orderNo' | 'salesOrderId' | 'salesOrderDocType' | 'salesOrderActive'>,
  lookup?: {
    found: boolean
    order?: {
      id: number
      orderNo: string
      docType: 'OUT' | 'RETURN' | 'REVERSAL'
      ledgerId: number
      status: string
      reversedById: number
    }
  } | null,
): ActiveSalesOrderDeleteTarget | null {
  if (tx.type !== 'DEBT') return null
  const orderNo = (tx.orderNo ?? '').trim()
  if (!orderNo || orderNo.startsWith('[')) return null
  if (lookup) {
    const order = lookup.found ? lookup.order : undefined
    if (
      order
      && order.ledgerId === tx.ledgerId
      && order.status === 'POSTED'
      && order.reversedById === 0
      && (order.docType === 'OUT' || order.docType === 'RETURN')
    ) {
      return { orderId: order.id, orderNo: order.orderNo, docType: order.docType }
    }
    return null
  }
  if (tx.salesOrderActive && tx.salesOrderId && tx.salesOrderDocType) {
    return { orderId: tx.salesOrderId, orderNo, docType: tx.salesOrderDocType }
  }
  return null
}

