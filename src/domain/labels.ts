export const SUPPLIER_TYPE_LABEL: Record<string, string> = {
  manufacturer: '生产厂家',
  agent: '代理商',
  distributor: '经销商',
}

export const SUPPLIER_TYPE_CLASS: Record<string, string> = {
  manufacturer: 'manufacturer',
  '生产厂家': 'manufacturer',
  agent: 'agent',
  '代理商': 'agent',
  distributor: 'distributor',
  '经销商': 'distributor',
}

export const SUPPLIER_LABEL_TO_TYPE: Record<string, string> = {
  '生产厂家': '生产厂家',
  '代理商': '代理商',
  '经销商': '经销商',
  manufacturer: '生产厂家',
  agent: '代理商',
  distributor: '经销商',
}

export function supplierTypeLabel(type: string) {
  return SUPPLIER_TYPE_LABEL[type] ?? type
}

export function supplierTypeClass(type: string) {
  return SUPPLIER_TYPE_CLASS[type] ?? 'other'
}
