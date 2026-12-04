import type { AccountEntryType, DepositStatus } from '../types'

import type { DepositRecord } from '../types'
import type { IconName } from '../components/common/icons'

export const ACCOUNT_ENTRY_TYPE_OPTIONS: AccountEntryType[] = ['费用', '销售单', '定金', '欠款入账', '其他']

export const DEPOSIT_STATUS_OPTIONS: { label: string, value: DepositStatus }[] = [
  { label: '待抵扣', value: 'PENDING_DEDUCTION' },
  { label: '已抵扣', value: 'DEDUCTED' },
  { label: '已退款', value: 'REFUNDED' },
]

export const DEPOSIT_STATUS_FILTER_OPTIONS: { label: string, value: DepositStatus | '' }[] = [
  { label: '全部', value: '' },
  { label: '部分抵扣', value: 'PARTIALLY_DEDUCTED' },
  ...DEPOSIT_STATUS_OPTIONS,
]

/**
 * 付款方式图标：账户流水、采购付款、销售收款共用这一份。
 * 以前采购那边各自抄了一份，同一个「银行转账」在两边是不同的图标。
 */
export function paymentMethodIcon(method?: string | null): IconName {
  const name = String(method ?? '')
  if (/微信|wechat/i.test(name)) return 'chat'
  if (/支付宝|alipay/i.test(name)) return 'scan'
  if (/现金|备用金|cash/i.test(name)) return 'money'
  if (/挂账|赊账|未付/.test(name)) return 'receipt'
  if (/银行|转账|对公|公户|公账|bank/i.test(name)) return 'building-bank'
  if (/卡/.test(name)) return 'payment'
  return 'wallet'
}

export function paymentMethodPillStyle(method: string) {
  const namedColors = [
    { pattern: /微信|wechat/i, icon: '#107C10' }, // Microsoft Fluent Forest Green
    { pattern: /支付宝|alipay/i, icon: '#0F6CBD' }, // Microsoft Fluent Brand Blue
    { pattern: /现金|cash/i, icon: '#8F6200' }, // Fluent Dark Amber / Gold
    { pattern: /银行|银行卡|公账|bank/i, icon: '#5C2D91' }, // Fluent Corporate Purple
  ]
  const palette = ['#0F6CBD', '#107C10', '#8F6200', '#5C2D91', '#0078D4', '#008272']
  const matched = namedColors.find(item => item.pattern.test(method))
  const hash = Array.from(method).reduce((sum, char) => ((sum << 5) - sum + char.charCodeAt(0)) >>> 0, 0)
  const iconColor = matched?.icon ?? palette[hash % palette.length]
  return {
    '--method-pill-bg': 'var(--fui-neutral-bg-2, #FAFAFA)',
    '--method-pill-border': 'var(--fui-stroke-2, #E0E0E0)',
    '--method-pill-text': 'var(--fui-text-1, #242424)',
    '--method-pill-icon': iconColor,
  }
}

export function entryTypeIcon(type: AccountEntryType | string): IconName {
  if (type === '费用' || type === '日常开支') return 'receipt'
  if (type === '货款') return 'link'
  if (type === '成本') return 'calculator'
  if (type === '物流费') return 'vehicle-truck'
  if (type === '销售单') return 'vehicle-truck'
  if (type === '定金') return 'coin-multiple'
  if (type === '欠款入账') return 'book-coins'
  return 'more-horizontal'
}

export function entryTypePillStyle(_type?: AccountEntryType | string) {
  return {
    '--method-pill-bg': 'var(--fui-neutral-bg-2, #FAFAFA)',
    '--method-pill-border': 'var(--fui-stroke-2, #E0E0E0)',
    '--method-pill-text': 'var(--fui-text-1, #242424)',
    '--method-pill-icon': 'var(--fui-text-2, #616161)',
  }
}

/**
 * 流水表格分组标题栏的左侧强调色（仅返回 fluent-tokens.css 中定义的 --fui-* 变量）。
 * 标题栏保持中性底色，仅用左边框细线与图标底色轻度区分不同分组。
 */
export function accountGroupAccent(mode: 'payment' | 'type', name: string): string {
  if (mode === 'type') {
    if (name === '销售单') return 'var(--fui-brand)'
    if (name === '定金') return 'var(--fui-warning-fg)'
    if (name === '欠款入账') return 'var(--fui-success-fg)'
    if (name === '日常开支') return 'var(--fui-text-3)'
    if (name === '货款') return 'var(--fui-chart-2)'
    if (name === '成本') return 'var(--fui-chart-7)'
    if (name === '物流费') return 'var(--fui-chart-3)'
    return 'var(--fui-text-3)'
  }
  if (/微信|wechat/i.test(name)) return 'var(--fui-success-fg)'
  if (/支付宝|alipay/i.test(name)) return 'var(--fui-brand)'
  if (/现金|备用金|cash/i.test(name)) return 'var(--fui-warning-fg)'
  if (/银行|银行卡|对公|公户|公账|卡|bank/i.test(name)) return 'var(--fui-chart-7)'
  const fallbackAccents = [
    'var(--fui-chart-1)',
    'var(--fui-chart-3)',
    'var(--fui-chart-5)',
    'var(--fui-chart-2)',
    'var(--fui-chart-7)',
  ]
  const hash = Array.from(name).reduce((sum, char) => ((sum << 5) - sum + char.charCodeAt(0)) >>> 0, 0)
  return fallbackAccents[hash % fallbackAccents.length]
}

export function normalizeDepositStatus(status: unknown): DepositStatus {
  if (status === 'PARTIALLY_DEDUCTED') return 'PARTIALLY_DEDUCTED'
  if (status === 'DEDUCTED') return 'DEDUCTED'
  if (status === 'REFUNDED') return 'REFUNDED'
  return 'PENDING_DEDUCTION'
}

export function depositStatusLabel(status: unknown) {
  const clean = normalizeDepositStatus(status)
  if (clean === 'PARTIALLY_DEDUCTED') return '部分抵扣'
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

export function depositStatusIcon(status: unknown): IconName {
  const clean = normalizeDepositStatus(status)
  if (clean === 'DEDUCTED') return 'checkmark-circle'
  if (clean === 'REFUNDED') return 'arrow-undo'
  return 'clock'
}

export function depositStatusPillStyle(status: unknown) {
  const palette: Record<DepositStatus, { bg: string, border: string, text: string, icon: string }> = {
    PARTIALLY_DEDUCTED: { bg: '#FFF7ED', border: '#FED7AA', text: '#C2410C', icon: '#EA580C' },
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
  return clean
}

