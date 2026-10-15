/**
 * 定金和单据 / 账本的匹配打分：地址互相包含 4 分，联系人互相包含 2 分，电话包含 2 分。
 * 欠款台账「选择待抵扣定金」和销售单「定金抵扣」共用，两边按同一套规则把对得上的定金排在前面。
 */
import type { DepositRecord } from '../types'
import { normalizeText } from '../utils/text'

export interface DepositMatchTarget {
  address?: string
  contact?: string
  phone?: string
}

export function depositMatchScore(row: DepositRecord, target: DepositMatchTarget) {
  const address = normalizeText(target.address)
  const contact = normalizeText(target.contact)
  const phone = normalizeText(target.phone)
  const rowAddress = normalizeText(row.address)
  const rowContact = normalizeText(row.contact)
  const rowPhone = normalizeText(row.contactPhone)
  let score = 0
  if (address && rowAddress && (rowAddress.includes(address) || address.includes(rowAddress))) score += 4
  if (contact && rowContact && (rowContact.includes(contact) || contact.includes(rowContact))) score += 2
  if (phone && rowPhone && rowPhone.includes(phone)) score += 2
  return score
}

/** 搜索框：订单号、地址、联系人、电话、付款方式、备注、日期任一包含关键字 */
export function depositMatchesSearch(row: DepositRecord, keyword: string) {
  const q = normalizeText(keyword)
  if (!q) return true
  return [row.orderNo, row.address, row.contact, row.contactPhone, row.paymentMethod, row.remark, row.date]
    .some(text => normalizeText(text).includes(q))
}
