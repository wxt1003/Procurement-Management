/** 每日流水的金额格式与样式类（纯函数） */
import type { EntryRow } from './types'

export function formatNumber(value: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}

export function formatMoney(value: number) {
  return Number(value || 0).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export function formatSignedMoney(value: number) {
  const amount = Number(value || 0)
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : ''
  return `￥${sign}${formatMoney(Math.abs(amount))}`
}

export function formatLedgerAmount(value: number) {
  const amount = Number(value || 0)
  const formatted = `￥${formatMoney(Math.abs(amount))}`
  return amount < 0 ? `(${formatted})` : formatted
}

export function amountClass(row: EntryRow) {
  const amount = Number(row.amount || 0)
  return {
    'amount-positive': amount > 0,
    'amount-negative': amount < 0,
  }
}

export function debtOrderAmountClass(value: number) {
  const amount = Number(value || 0)
  return {
    'debt-order-amount--positive': amount > 0,
    'debt-order-amount--negative': amount < 0,
    'debt-order-amount--neutral': amount === 0,
  }
}

export function expenseFlowIcon(row: EntryRow) {
  if (row.entryType !== '费用' && row.entryType !== '成本') return ''
  const amount = Number(row.amount || 0)
  if (amount > 0) return 'arrow-up-right'
  if (amount < 0) return 'arrow-down-right'
  return ''
}

export function expenseFlowClass(row: EntryRow) {
  const amount = Number(row.amount || 0)
  return {
    'expense-flow-icon--income': (row.entryType === '费用' || row.entryType === '成本') && amount > 0,
    'expense-flow-icon--expense': (row.entryType === '费用' || row.entryType === '成本') && amount < 0,
  }
}
