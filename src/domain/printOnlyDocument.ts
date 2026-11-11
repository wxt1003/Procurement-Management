import { todayIso } from '../utils/date'
import { tryMoneyToCents } from '../utils/money'
import type { SalesPrintData } from './salesPrintData'

export interface ManualItem {
  code: string; spec: string; color: string; unit: string
  qty: string | number; pack: string; price: string | number; remark: string
}
export interface ManualFee { name: string; amount: string | number }
export function emptyManualItem(): ManualItem {
  return { code: '', spec: '', color: '', unit: '', qty: '', pack: '', price: '', remark: '' }
}
export function emptyManualDocument() {
  return {
    kind: 'OUT' as 'OUT' | 'RETURN', date: todayIso(), orderNo: '', customer: '', phone: '',
    recipient: '', address: '', handler: '', salesperson: '', remark: '',
    company: '', contact: '', companyAddress: '',
  }
}
export type ManualDocument = ReturnType<typeof emptyManualDocument>
export function manualItemFilled(row: ManualItem) {
  return Object.values(row).some(value => String(value).trim() !== '')
}
export function manualLineCents(row: ManualItem) {
  const amount = Math.round((tryMoneyToCents(row.price) ?? 0) * (Number(row.qty) || 0))
  return Number.isSafeInteger(amount) ? amount : 0
}
export function manualTotals(items: ManualItem[], fees: ManualFee[]) {
  const goods = items.reduce((sum, row) => sum + manualLineCents(row), 0)
  const fee = fees.reduce((sum, row) => sum + (tryMoneyToCents(row.amount) ?? 0), 0)
  return { goods, fee, total: goods + fee }
}
export function validateManualDocument(form: ManualDocument, items: ManualItem[], fees: ManualFee[]): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return '请填写有效的开单日期'
  const filled = items.filter(manualItemFilled)
  if (!filled.length) return '请先填写至少一行商品'
  for (const [i, row] of filled.entries()) {
    const qty = Number(row.qty), price = tryMoneyToCents(row.price)
    if (!row.code.trim() || !Number.isFinite(qty) || qty <= 0 || String(row.price).trim() === '' || price === null || price < 0 || !Number.isSafeInteger(Math.round(price * qty))) {
      return `第 ${i + 1} 行请填写商品编号、正数数量与有效单价`
    }
  }
  if (fees.some(fee => !fee.name.trim() || String(fee.amount).trim() === '' || tryMoneyToCents(fee.amount) === null)) return '请填写费用名称与有效金额'
  if (!Number.isSafeInteger(manualTotals(items, fees).total)) return '合计金额超出允许范围'
  if (!form.company.trim()) return '请先在「打印信息」填写公司名称'
  return null
}
export function manualPrintData(form: ManualDocument, items: ManualItem[], fees: ManualFee[]): SalesPrintData {
  return {
    orderNo: form.orderNo, date: form.date, isWalkIn: false, customerName: form.customer,
    recipient: form.recipient, recipientPhone: form.phone, address: form.address,
    reason: '', returnSourceNos: [], totalCents: manualTotals(items, fees).total,
    paymentMethods: [], paymentMethod: '', remark: form.remark, createdByName: form.handler,
    items: items.filter(manualItemFilled).map((row, i) => ({
      id: i + 1, goodsId: 0, code: row.code, spec: row.spec, colorCode: row.color, unit: row.unit,
      qty: Number(row.qty), priceCents: tryMoneyToCents(row.price) ?? 0, amountCents: manualLineCents(row),
      priceSource: 'MANUAL', priceSourceNote: '', remark: [row.pack && `折合：${row.pack}`, row.remark].filter(Boolean).join('；'),
      location: '', sourceItemId: 0,
    })),
    fees: fees.map(fee => ({ name: fee.name, amountCents: tryMoneyToCents(fee.amount) ?? 0 })),
  }
}
