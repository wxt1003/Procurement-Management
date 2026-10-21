/** 老系统单据页面共用的小工具。金额是元（老系统原样） */
import { formatMoney } from '../../utils/money'
import type { LegacyMatchHit } from '../../services/legacyService'

export const legacyMoney = (value: number | null | undefined) => (value == null ? '' : `¥${formatMoney(value)}`)

export const legacyQty = (value: number | null | undefined) =>
  value == null ? '' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 })

/** 类型标签的颜色：出库蓝、退货橙、进货绿，其余灰 */
export function legacyTypeTone(type: number) {
  if (type === 601) return 'is-out'
  if (type === 602) return 'is-ret'
  if (type === 501 || type === 502) return 'is-in'
  return 'is-other'
}

export const RED_LABEL: Record<number, string> = { 1: '已红冲', 2: '红冲单' }

export const HIT_LABEL: Record<LegacyMatchHit, string> = { phone: '电话', addr: '地址', cust: '客户' }

/** 散客单（老系统客户写的「零售」）显示联系人，有档案的客户显示客户名 */
export function legacyWho(row: { partner: string; contact: string }) {
  return row.contact || (row.partner && row.partner !== '零售' ? row.partner : '') || row.partner
}

export function legacyCustomerName(row: { partner: string }) {
  return row.partner && row.partner !== '零售' ? row.partner : ''
}
