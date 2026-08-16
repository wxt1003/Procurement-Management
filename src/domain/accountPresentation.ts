import type { AccountEntryType, DepositStatus } from '../types'

import type { DepositRecord } from '../types'

export const ACCOUNT_ENTRY_TYPE_OPTIONS: AccountEntryType[] = ['费用', '销售单', '定金', '欠款入账', '其他']

export const DEPOSIT_STATUS_OPTIONS: { label: string, value: DepositStatus }[] = [
  { label: '待抵扣', value: 'PENDING_DEDUCTION' },
  { label: '已抵扣', value: 'DEDUCTED' },
  { label: '已退款', value: 'REFUNDED' },
]

export const DEPOSIT_STATUS_FILTER_OPTIONS: { label: string, value: DepositStatus | '' }[] = [
  { label: '全部', value: '' },
  ...DEPOSIT_STATUS_OPTIONS,
]

export function paymentMethodIcon(method: string) {
  if (/微信|wechat/i.test(method)) return 'ti ti-brand-wechat'
  if (/支付宝|alipay/i.test(method)) return 'ti ti-scan'
  if (/现金|cash/i.test(method)) return 'ti ti-cash'
  if (/银行|银行卡|bank/i.test(method)) return 'ti ti-credit-card'
  return 'ti ti-wallet'
}

export function paymentMethodPillStyle(method: string) {
  const namedColors = [
    { pattern: /微信|wechat/i, color: { bg: '#F0FDF4', border: '#DCFCE7', text: '#15803D', icon: '#16A34A' } },
    { pattern: /现金|cash/i, color: { bg: '#FFFBEB', border: '#FEF3C7', text: '#B45309', icon: '#D97706' } },
    { pattern: /支付宝|alipay/i, color: { bg: '#EFF6FF', border: '#DBEAFE', text: '#1D4ED8', icon: '#2563EB' } },
    { pattern: /银行|银行卡|公账|bank/i, color: { bg: '#F5F3FF', border: '#EDE9FE', text: '#6D28D9', icon: '#7C3AED' } },
  ]
  const palette = [
    { bg: '#F0F9FF', border: '#E0F2FE', text: '#0369A1', icon: '#0284C7' },
    { bg: '#F0FDF4', border: '#DCFCE7', text: '#15803D', icon: '#16A34A' },
    { bg: '#FFFBEB', border: '#FEF3C7', text: '#B45309', icon: '#D97706' },
    { bg: '#F5F3FF', border: '#EDE9FE', text: '#6D28D9', icon: '#7C3AED' },
    { bg: '#FDF2F8', border: '#FCE7F3', text: '#BE185D', icon: '#DB2777' },
    { bg: '#F0FDFA', border: '#CCFBF1', text: '#0F766E', icon: '#0D9488' },
  ]
  const namedColor = namedColors.find(item => item.pattern.test(method))?.color
  const hash = Array.from(method).reduce((sum, char) => ((sum << 5) - sum + char.charCodeAt(0)) >>> 0, 0)
  const color = namedColor ?? palette[hash % palette.length]
  return {
    '--method-pill-bg': color.bg,
    '--method-pill-border': color.border,
    '--method-pill-text': color.text,
    '--method-pill-icon': color.icon,
  }
}

export function entryTypeIcon(type: AccountEntryType | string) {
  if (type === '费用') return 'ti ti-receipt-2'
  if (type === '销售单') return 'ti ti-truck-delivery'
  if (type === '定金') return 'ti ti-coins'
  if (type === '欠款入账') return 'ti ti-cash-banknote'
  return 'ti ti-dots'
}

export function entryTypePillStyle(type: AccountEntryType | string) {
  const palette: Record<string, { bg: string, border: string, text: string, icon: string }> = {
    费用: { bg: '#fff7ed', border: '#fed7aa', text: '#9a3412', icon: '#c2410c' },
    销售单: { bg: '#ecfdf5', border: '#a7f3d0', text: '#065f46', icon: '#059669' },
    定金: { bg: '#eef2ff', border: '#c7d2fe', text: '#3730a3', icon: '#4f46e5' },
    欠款入账: { bg: '#eef6ff', border: '#bfdbfe', text: '#075985', icon: '#0369a1' },
    其他: { bg: '#f8fafc', border: '#cbd5e1', text: '#475569', icon: '#64748b' },
  }
  const color = palette[type] ?? palette.其他
  return {
    '--method-pill-bg': color.bg,
    '--method-pill-border': color.border,
    '--method-pill-text': color.text,
    '--method-pill-icon': color.icon,
  }
}

export function normalizeDepositStatus(status: unknown): DepositStatus {
  if (status === 'DEDUCTED') return 'DEDUCTED'
  if (status === 'REFUNDED') return 'REFUNDED'
  return 'PENDING_DEDUCTION'
}

export function depositStatusLabel(status: unknown) {
  const clean = normalizeDepositStatus(status)
  if (clean === 'DEDUCTED') return '已抵扣'
  if (clean === 'REFUNDED') return '已退款'
  return '待抵扣'
}

export function depositStatusChangedDate(
  record: Pick<DepositRecord, 'status' | 'updatedAt' | 'statusChangedAt'>,
) {
  const status = normalizeDepositStatus(record.status)
  if (status === 'PENDING_DEDUCTION') return ''
  const timestamp = String(record.statusChangedAt || record.updatedAt || '').trim()
  return timestamp.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? ''
}

export function depositStatusTooltip(
  record: Pick<DepositRecord, 'status' | 'statusChangeReason'>,
) {
  const status = normalizeDepositStatus(record.status)
  if (status === 'PENDING_DEDUCTION') return ''
  const label = depositStatusLabel(status)
  if (status !== 'REFUNDED') return label
  const reason = String(record.statusChangeReason ?? '').trim()
  return `${label}｜退款原因：${reason || '未记录'}`
}

export function depositStatusIcon(status: unknown) {
  const clean = normalizeDepositStatus(status)
  if (clean === 'DEDUCTED') return 'ti ti-circle-check'
  if (clean === 'REFUNDED') return 'ti ti-arrow-back-up'
  return 'ti ti-clock'
}

export function depositStatusPillStyle(status: unknown) {
  const palette: Record<DepositStatus, { bg: string, border: string, text: string, icon: string }> = {
    PENDING_DEDUCTION: { bg: '#FFF7ED', border: '#FED7AA', text: '#C2410C', icon: '#EA580C' },
    DEDUCTED: { bg: '#F0FDF4', border: '#DCFCE7', text: '#15803D', icon: '#16A34A' },
    REFUNDED: { bg: '#F3F4F6', border: '#E5E7EB', text: '#4B5563', icon: '#6B7280' },
  }
  const color = palette[normalizeDepositStatus(status)]
  return {
    '--method-pill-bg': color.bg,
    '--method-pill-border': color.border,
    '--method-pill-text': color.text,
    '--method-pill-icon': color.icon,
  }
}

export function displayBillSubject(subjectOrRow?: string | { subject?: string } | null) {
  if (!subjectOrRow) return ''
  const raw = typeof subjectOrRow === 'string' ? subjectOrRow : (subjectOrRow.subject || '')
  const clean = raw.replace(/[\r\n]+/g, ' ').trim().slice(0, 100)
  return clean.replace(/^(?:XSCKD|XSTHD|CKD|THD)-?/i, '')
}

