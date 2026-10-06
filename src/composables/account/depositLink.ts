/** 流水行与定金记录的对应：定金信息写在行的摘要 / 备注里，这里负责拼和拆（纯函数） */
import type { EntryRow } from './types'
import { getDeposit } from '../../services/depositService'
import type { DepositRecord } from '../../types'
import { normalizeDepositStatus } from '../../domain/accountPresentation'

export function depositSummary(row: EntryRow) {
  return row.subject || '录入定金信息'
}

export function extractDepositOrderNo(subject: string) {
  const match = subject.match(/订单号\s*[:：·]\s*([^，,\s]+)/)
  return (match?.[1] || subject).trim()
}

export function extractDepositAddress(subject: string) {
  const match = subject.match(/地址\s*[:：·]\s*([^，,]+)/)
  return (match?.[1] || '').trim()
}

export function extractDepositRemarkField(remark: string, label: string) {
  const pattern = new RegExp(`^${label}\\s*[:：]\\s*(.*)$`)
  const line = remark.split(/\r?\n/).find(item => pattern.test(item.trim()))
  return (line?.trim().match(pattern)?.[1] || '').trim()
}

export function extractDepositId(remark: string) {
  const value = extractDepositRemarkField(remark, '定金ID')
  const id = Number(value)
  return Number.isFinite(id) && id > 0 ? id : null
}

export function rowDepositId(row: EntryRow) {
  const id = Number(row.depositId ?? 0)
  if (Number.isFinite(id) && id > 0) return id
  return extractDepositId(row.remark)
}

export async function findDepositRecordForRow(row: EntryRow) {
  const depositId = rowDepositId(row)
  if (depositId) return await getDeposit(depositId)
  return null
}

export function extractDepositPlainRemark(remark: string) {
  return remark
    .split(/\r?\n/)
    .filter(line => {
      const clean = line.trim()
      return clean && !/^定金ID\s*[:：]/.test(clean) && !/^联系人\s*[:：]/.test(clean) && !/^联系电话\s*[:：]/.test(clean)
    })
    .join('\n')
    .trim()
}

export function applyDepositToEntryRow(row: EntryRow, deposit: Pick<DepositRecord, 'orderNo' | 'address' | 'depositAmount' | 'paymentMethod'> & { id?: number }) {
  row.entryType = '定金'
  row.subject = [
    `订单号：${deposit.orderNo}`,
    deposit.address ? `地址：${deposit.address}` : '',
  ].filter(Boolean).join('，')
  row.depositId = deposit.id ?? null
  row.amount = Number(deposit.depositAmount || 0)
  row.paymentMethod = deposit.paymentMethod
}

export function canEditDepositRecord(record: DepositRecord) {
  return normalizeDepositStatus(record.status) === 'PENDING_DEDUCTION'
}
