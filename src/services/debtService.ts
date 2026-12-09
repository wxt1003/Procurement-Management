import { API_CLIENT_ID, ApiError, apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import { getCurrentStoreId } from './storeSession'
import { getAuthUser } from './authSession'
import type {
  Customer, Ledger, DebtTransaction,
  CreateCustomerDto, CreateLedgerDto, CustomerProfileDto, CustomerProfileResult, CreateDebtTxDto, CreatedDebtTx, DebtSalesOrder, AccountPaymentReminder,
  AccountPaymentReminderIgnoreResult, DebtDashboardStats, MissingAccountEntries, PendingDebtReview,
  CustomerMergeInput, CustomerMergePreview, CustomerMergeResult,
} from '../types'
import type { DebtStatementDoc } from '../../backend/db/money/debtStatement'

export type { DebtStatementDoc, DebtStatementLine } from '../../backend/db/money/debtStatement'

export async function getDebtStats(month?: string): Promise<DebtDashboardStats> {
  try {
    return await apiGet<DebtDashboardStats>(`/api/debt/stats${toQueryString({ month })}`)
  } catch (e) {
    console.error('[debt:getDebtStats] failed:', e)
    return {
      totalReceivable: 0,
      monthDebt: 0,
      monthDebtCount: 0,
      monthPayment: 0,
      monthPaymentCount: 0,
      monthAccountReceipt: 0,
      monthAccountReceiptCount: 0,
      monthWriteOff: 0,
      monthWriteOffCount: 0,
      topCustomers: [],
    }
  }
}

export async function getCustomers(options: { includeInactive?: boolean } = {}): Promise<Customer[]> {
  try { return await apiGet<Customer[]>(`/api/debt/customers${toQueryString(options)}`) }
  catch (e) { console.error('[debt:getCustomers] failed:', e); return [] }
}

export async function getLedgers(): Promise<Ledger[]> {
  return apiGet<Ledger[]>('/api/debt/ledgers')
}

export async function getLedgersByCustomer(customerId: number): Promise<Ledger[]> {
  try { return await apiGet<Ledger[]>(`/api/debt/ledgers${toQueryString({ customerId })}`) }
  catch (e) { console.error('[debt:getLedgersByCustomer] failed:', e); return [] }
}

export async function getLedgerTransactions(ledgerId: number): Promise<DebtTransaction[]> {
  return apiGet<DebtTransaction[]>(`/api/debt/ledgers/${ledgerId}/transactions`)
}

/** 打印对账单用：欠款流水单号 → 出货明细（新系统出货单 + 老系统单据）；取不到的单号不在结果里。失败照常抛出，由调用方降级 */
export function getLedgerStatementDocs(ledgerId: number): Promise<Record<string, DebtStatementDoc>> {
  return apiGet<Record<string, DebtStatementDoc>>(`/api/debt/ledgers/${ledgerId}/statement-docs`)
}

export async function getAccountPaymentReminders(): Promise<AccountPaymentReminder[]> {
  return apiGet<AccountPaymentReminder[]>('/api/debt/payment-reminders')
}

/** 确认忽略仅隐藏提醒。 */
export async function ignoreAccountPaymentReminder(
  syncKey: string,
  force = false,
  expectedAccountVersion?: number,
): Promise<AccountPaymentReminderIgnoreResult> {
  return apiPost<AccountPaymentReminderIgnoreResult>('/api/debt/payment-reminders/ignore', {
    syncKey,
    force,
    ...(expectedAccountVersion !== undefined ? { expectedAccountVersion } : {}),
  })
}

export async function restoreAccountPaymentReminder(syncKey: string): Promise<{ syncKey: string }> {
  return apiPost<{ syncKey: string }>('/api/debt/payment-reminders/restore', { syncKey })
}

const pendingReceiptCommands = new Map<string, string>()
let receiptCommandSequence = 0

async function sendReceiptCommand<T>(method: 'POST' | 'DELETE', path: string, data: Record<string, unknown>) {
  const key = JSON.stringify([getCurrentStoreId(), getAuthUser()?.id, method, path, data])
  const commandId = pendingReceiptCommands.get(key) ?? `${API_CLIENT_ID}-receipt-${++receiptCommandSequence}`
  pendingReceiptCommands.set(key, commandId)
  try {
    const send = method === 'POST' ? apiPost : apiDelete
    const saved = await send<T>(path, { ...data, commandId })
    pendingReceiptCommands.delete(key)
    return saved
  } catch (error) {
    if (error instanceof ApiError && error.status >= 400 && error.status < 500) pendingReceiptCommands.delete(key)
    throw error
  }
}

export function linkExistingDebtReceipt(syncKey: string, transactionId: number, expectedVersion: number, expectedAccountVersion: number) {
  return sendReceiptCommand<DebtTransaction>('POST', '/api/debt/payment-reminders/link', {
    syncKey, transactionId, expectedVersion, expectedAccountVersion,
  })
}

export function recordAccountForDebtReceipt(transactionId: number, expectedVersion: number) {
  return sendReceiptCommand<DebtTransaction>('POST', `/api/debt/transactions/${transactionId}/record-account`, { expectedVersion })
}

export async function createCustomer(dto: CreateCustomerDto): Promise<Customer> {
  return apiPost<Customer>('/api/debt/customers', dto)
}

/**
 * 一次建档：客户 + 首个送货地址，后端一个事务。电话必填，与已有客户重复时抛 409
 * CUSTOMER_PHONE_DUPLICATE（details.customerId / customerName 是已有的那位）。写接口不兜底。
 */
export async function createCustomerWithLedger(dto: CustomerProfileDto): Promise<CustomerProfileResult> {
  return apiPost<CustomerProfileResult>('/api/debt/customers/with-ledger', dto)
}

export async function updateCustomer(customerId: number, dto: CreateCustomerDto): Promise<Customer> {
  return apiPut<Customer>(`/api/debt/customers/${customerId}`, dto)
}

export async function previewCustomerMerge(sourceId: number, targetId: number): Promise<CustomerMergePreview> {
  return apiGet<CustomerMergePreview>(`/api/debt/customers/merge-preview${toQueryString({ sourceId, targetId })}`)
}

export async function mergeCustomers(input: CustomerMergeInput): Promise<CustomerMergeResult> {
  return apiPost<CustomerMergeResult>('/api/debt/customers/merge', input)
}

export async function setCustomerActive(customerId: number, active: boolean): Promise<Customer> {
  return apiPut<Customer>(`/api/debt/customers/${customerId}/active`, { active })
}

export async function createLedger(dto: CreateLedgerDto & { remark?: string }): Promise<Ledger> {
  return apiPost<Ledger>('/api/debt/ledgers', dto)
}

export async function updateLedger(ledgerId: number, dto: CreateLedgerDto & { remark?: string }): Promise<Ledger> {
  return apiPut<Ledger>(`/api/debt/ledgers/${ledgerId}`, dto)
}

export async function createDebtTransaction(dto: CreateDebtTxDto): Promise<CreatedDebtTx> {
  return apiPost<CreatedDebtTx>('/api/debt/transactions', dto)
}

export async function debtOrderNoExists(orderNo: string, excludeTxId?: number | string): Promise<boolean> {
  try { return await apiGet<boolean>(`/api/debt/order-no-exists${toQueryString({ orderNo, excludeTxId })}`) }
  catch (e) { console.error('[debt:orderNoExists] failed:', e); return false }
}

export async function getDebtSalesOrders(query = ''): Promise<DebtSalesOrder[]> {
  try { return await apiGet<DebtSalesOrder[]>(`/api/debt/sales-orders${toQueryString({ query })}`) }
  catch (e) { console.error('[debt:salesOrders] failed:', e); return [] }
}

export interface DebtSalesOrderLookup {
  found: boolean
  eligible: boolean
  reason?: string
  order?: {
    id: number
    orderNo: string
    docType: 'OUT' | 'RETURN' | 'REVERSAL'
    date: string
    ledgerId: number
    address: string
    customerName: string
    status: string
    reversedById: number
    totalAmount: number
    expectedDebtAmount: number
    alreadyPaid: boolean
    alreadyRecorded: boolean
  }
}

export function lookupDebtSalesOrder(
  orderNo: string,
  ledgerId?: number,
  excludeTxId?: number | string,
): Promise<DebtSalesOrderLookup> {
  return apiGet<DebtSalesOrderLookup>(`/api/debt/sales-order-lookup${toQueryString({ orderNo, ledgerId, excludeTxId })}`)
}

export async function updateDebtTransaction(txId: number | string, dto: CreateDebtTxDto): Promise<DebtTransaction> {
  return apiPut<DebtTransaction>(`/api/debt/transactions/${txId}`, dto)
}

export async function deleteDebtTransaction(
  ledgerId: number, txId: number | string, expectedVersion: number, orphanedAccountSource = false,
) {
  const query = orphanedAccountSource ? '?orphanedAccountSource=1' : ''
  return sendReceiptCommand<{ ledgerReopened?: boolean; deletedWriteOffCount?: number } | null>(
    'DELETE', `/api/debt/ledgers/${ledgerId}/transactions/${txId}${query}`, { expectedVersion },
  )
}

export interface DebtReviewWindow {
  /** 上线前的老数据按流水日期从这天起复核，管理员可改 */
  startDate: string
  /** 功能上线时刻，之后录入 / 改金额的流水一律进复核，不可改 */
  enabledAt: string
  /** 本系统进销存启用日期：流水日期在这之前的退货冲减（单号来自外部系统）不进复核 */
  salesStartDate: string
}

export async function getDebtReviewWindow(): Promise<DebtReviewWindow> {
  return apiGet<DebtReviewWindow>('/api/settings/debt-review')
}

export async function setDebtReviewDates(dates: { startDate: string, salesStartDate: string }): Promise<DebtReviewWindow> {
  return apiPut<DebtReviewWindow>('/api/settings/debt-review', dates)
}

export interface DebtWriteOffSettings {
  /** 单笔减免超过这个金额（元）要复核；0 = 每笔都要复核 */
  reviewThreshold: number
  /** 减免原因的固定选项 */
  reasons: string[]
}

export async function getDebtWriteOffSettings(): Promise<DebtWriteOffSettings> {
  return apiGet<DebtWriteOffSettings>('/api/settings/debt-write-off')
}

/** 只有系统管理员能改 */
export async function setDebtWriteOffThreshold(reviewThreshold: number): Promise<DebtWriteOffSettings> {
  return apiPut<DebtWriteOffSettings>('/api/settings/debt-write-off', { reviewThreshold })
}

/** 待复核的账本流水。只有「复核地址账本」权限能调 */
export async function getPendingDebtReviews(): Promise<PendingDebtReview[]> {
  return apiGet<PendingDebtReview[]>('/api/debt/reviews')
}

/** 账本记了收款、每日流水里没有对应欠款入账的清单（每日流水页横幅 / 通知用） */
export async function getMissingAccountEntries(): Promise<MissingAccountEntries> {
  return apiGet<MissingAccountEntries>('/api/debt/missing-account-entries')
}

/** 忽略：这笔收款不用记进每日流水。要「编辑每日流水」权限 */
export async function ignoreMissingAccountEntry(txId: number, note = ''): Promise<{ transactionId: number }> {
  return apiPost<{ transactionId: number }>(`/api/debt/transactions/${txId}/ignore-missing-account`, { note })
}

export async function restoreMissingAccountEntry(txId: number): Promise<{ transactionId: number }> {
  return apiPost<{ transactionId: number }>(`/api/debt/transactions/${txId}/restore-missing-account`, {})
}

export async function reviewDebtTransaction(txId: number | string, note: string, reviewVersion: string): Promise<DebtTransaction> {
  return apiPost<DebtTransaction>(`/api/debt/transactions/${txId}/review`, { note, reviewVersion })
}

export async function archiveLedger(ledgerId: number): Promise<Ledger> {
  return apiPost<Ledger>(`/api/debt/ledgers/${ledgerId}/archive`)
}

const AVATAR_COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#06b6d4', '#ef4444', '#3b82f6']
export function avatarColor(customerId: number): string {
  return AVATAR_COLORS[customerId % AVATAR_COLORS.length]
}

export function customerInitial(name: string, type?: 'COMPANY' | 'INDIVIDUAL' | 'RETAIL'): string {
  const raw = (name ?? '').trim()
  if (type === 'RETAIL') return '零售'
  if (!raw) return type === 'COMPANY' ? '企' : '人'

  if (/^[\x00-\x7F]+$/.test(raw)) {
    const words = raw.split(/\s+/).filter(Boolean)
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase()
    return raw.slice(0, 2).toUpperCase()
  }

  return type === 'INDIVIDUAL' ? raw.charAt(0) : raw.slice(0, 2)
}
