import type { PurchaseRecord, QtyDirection } from '../types'

export type PurchaseFilterState = {
  dateFrom: Date | null
  dateTo: Date | null
  search: string
  /** 快选按审核状态筛：1 待审核，2 已入库（含进销存上线前的历史记录） */
  submitStatus: 1 | 2 | null
  payStatus: 0 | 1 | null
  supplierId: number | null
  qtyDirection: QtyDirection | null
}

export type PurchaseEntryForm = {
  date: Date
  code: string
  goodsId: number | null
  spec: string
  specUnit: string
  /** 该编号绑定的规格实体 id（0 = 跟随尺寸默认）。只用于换算展示，不参与录入口径 */
  specId: number
  /** 色号（批次号），选填。属于这一笔进货，不来自商品档案，所以识别编号时不自动带出 */
  colorCode: string
  unit: string
  supplierName: string
  supplierId: number | null
  qty: number | null
  price: number | null
  address: string
  remark: string
}

export const PURCHASE_PAY_OPTIONS = [
  { label: '未付款', value: 0 as const },
  { label: '已付款', value: 1 as const },
]

export const PURCHASE_QTY_OPTIONS = [
  { label: '显示进货（数量 > 0）', value: 'in' as QtyDirection },
  { label: '显示退货（数量 < 0）', value: 'out' as QtyDirection },
]

const SUPPLIER_TYPE_LABELS: Record<string, string> = {
  manufacturer: '生产厂家',
  agent: '代理商',
  distributor: '经销商',
}

const SUPPLIER_TYPE_COLORS = [
  { background: '#e0f2fe', color: '#0369a1' },
  { background: '#fef3c7', color: '#b45309' },
  { background: '#d1fae5', color: '#047857' },
  { background: '#fce7f3', color: '#be185d' },
  { background: '#ede9fe', color: '#6d28d9' },
  { background: '#ccfbf1', color: '#0f766e' },
  { background: '#fee2e2', color: '#b91c1c' },
  { background: '#e0e7ff', color: '#4338ca' },
  { background: '#ecfccb', color: '#4d7c0f' },
  { background: '#ffedd5', color: '#c2410c' },
]

// Supplier type CSS class mapping (colors defined in components/purchase/purchase-list.css)
const SUPPLIER_TYPE_CLASSES = [
  'supplier-type-0', 'supplier-type-1', 'supplier-type-2',
  'supplier-type-3', 'supplier-type-4', 'supplier-type-5',
  'supplier-type-6', 'supplier-type-7', 'supplier-type-8',
  'supplier-type-9',
]

export function supplierTypeLabel(type?: string | null) {
  return SUPPLIER_TYPE_LABELS[type ?? ''] ?? type ?? ''
}

export function supplierTypeClass(type?: string | null) {
  const normalized = supplierTypeLabel(type).trim()
  if (!normalized) return 'supplier-type-default'

  let hash = 0
  for (const char of normalized) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return SUPPLIER_TYPE_CLASSES[hash % SUPPLIER_TYPE_CLASSES.length]
}

/** @deprecated Use supplierTypeClass() instead for dark mode support */
export function supplierTypeStyle(type?: string | null) {
  const normalized = supplierTypeLabel(type).trim()
  if (!normalized) return { background: '#e2e8f0', color: '#64748b' }

  let hash = 0
  for (const char of normalized) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return SUPPLIER_TYPE_COLORS[hash % SUPPLIER_TYPE_COLORS.length]
}

export function formatPurchaseSpec(spec: string, specUnit?: string | null) {
  const cleanSpec = String(spec ?? '').trim()
  const cleanUnit = String(specUnit ?? '').trim()
  if (!cleanSpec || !cleanUnit) return cleanSpec
  const escapedUnit = cleanUnit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (new RegExp(`\\d+(?:\\.\\d+)?\\s*${escapedUnit}\\b`, 'i').test(cleanSpec)) return cleanSpec
  return cleanSpec.replace(/\\d+(?:\.\\d+)?/g, value => `${value}${cleanUnit}`)
}

export function formatSignedNumber(value: number, digits?: number) {
  const numberValue = Number(value || 0)
  if (digits === undefined) {
    const absVal = Math.abs(numberValue)
    const formatted = Number.isInteger(absVal)
      ? absVal.toLocaleString('zh-CN')
      : absVal.toFixed(2).replace(/\.?0+$/, '')
    return numberValue < 0 ? `(${formatted})` : formatted
  }
  const formatted = Math.abs(numberValue).toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  return numberValue < 0 ? `(${formatted})` : formatted
}

export function formatSignedCurrency(value: number) {
  const numberValue = Number(value || 0)
  const formatted = Math.abs(numberValue).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return numberValue < 0 ? `(¥${formatted})` : `¥${formatted}`
}

/**
 * 调货记录只有两个状态（2026-10-14 用户定）：**待审核 / 已入库**，退货行说「已退货」。
 * 按审核状态 submit_status 判断，不再看 stock_status：
 * · 2 已过账、9 进销存上线前的历史记录 → 已入库（历史记录的「未入库 / 已入库 / 已打单」不再区分）
 * · 其余（1 待审核，以及 0 / 3 这类还没过账的）→ 待审核
 * stock_status 列还在库里，只是界面不再显示、不再能手工切换。
 */
export function isPurchaseRecordReceived(record: Pick<PurchaseRecord, 'submitStatus'>) {
  return record.submitStatus === 2 || record.submitStatus === 9
}

export function formatPurchaseInboundStatus(record: Pick<PurchaseRecord, 'submitStatus' | 'qty'>): string {
  if (!isPurchaseRecordReceived(record)) return '待审核'
  return record.qty < 0 ? '已退货' : '已入库'
}

export function formatPurchasePayStatus(status: 0 | 1, qty = 0): string {
  if (qty < 0) {
    return status === 1 ? '已退款' : '待退款'
  }
  return status === 1 ? '已付款' : '未付款'
}

/**
 * 还在待审核、也没付（退）款的才能编辑全部字段；
 * 已入库或已付（退）款的记录仅允许修改收货地址和备注说明（其余字段锁定，后端同样校验）。
 */
export function isPurchaseRecordEditable(record: PurchaseRecord) {
  return !isPurchaseRecordReceived(record) && record.payStatus === 0
}

/**
 * 能否删除。当前已入库或已付（退）款的记录不能删；
 * 入库单红冲后记录恢复未入库（receivedQty = 0, submitStatus != 2），未付款时允许删除。
 * 后端 deletePurchase 同样会拦，这里只是别让人点了才被拒。
 */
export function isPurchaseRecordDeletable(record: PurchaseRecord) {
  return !((record.receivedQty ?? 0) > 0 || record.submitStatus === 2) && record.payStatus === 0
}

export function purchaseRecordLockReason(record: PurchaseRecord) {
  const parts: string[] = []
  if (isPurchaseRecordReceived(record)) parts.push(formatPurchaseInboundStatus(record))
  if (record.payStatus === 1) parts.push(record.qty < 0 ? '已退款' : '已付款')
  return parts.join('、')
}
