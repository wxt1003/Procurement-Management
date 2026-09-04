// ─── Shared sample data for /style-preview A/B page ────────────────────────
// 同一份“采购订单列表”伪数据，分别喂给 PrimeVue Aura 面板与 Fluent 2 面板，
// 保证两侧只差设计系统本身。

export type StatusKey = 'received' | 'shipping' | 'pending' | 'draft' | 'void'

export interface SampleRow {
  no: string
  supplier: string
  date: string
  amount: number
  status: StatusKey
}

export const STATUS_META: Record<StatusKey, { label: string }> = {
  received: { label: '已入库' },
  shipping: { label: '待收货' },
  pending: { label: '待审核' },
  draft: { label: '草稿' },
  void: { label: '已作废' },
}

export const SAMPLE_ROWS: SampleRow[] = [
  { no: 'PO-20240901', supplier: '上海恒润贸易有限公司', date: '2024-09-01', amount: 12480.0, status: 'pending' },
  { no: 'PO-20240831', supplier: '佛山联创五金厂', date: '2024-08-31', amount: 3260.0, status: 'shipping' },
  { no: 'PO-20240828', supplier: '广州兴达包装材料', date: '2024-08-28', amount: 8935.5, status: 'received' },
  { no: 'PO-20240826', supplier: '深圳威鹏电子科技', date: '2024-08-26', amount: 22180.0, status: 'draft' },
  { no: 'PO-20240825', supplier: '东莞精工模具有限公司', date: '2024-08-25', amount: 6412.0, status: 'received' },
  { no: 'PO-20240822', supplier: '宁波安泰轴承制造', date: '2024-08-22', amount: 15270.0, status: 'void' },
]

export const STATUS_OPTIONS = (Object.keys(STATUS_META) as StatusKey[]).map((k) => ({
  value: k,
  label: STATUS_META[k].label,
}))

export function money(n: number): string {
  return '¥ ' + n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
