import { apiDelete, apiGet, apiPatch, apiPut, apiPost, toQueryString } from './api'
import type { AccountEntry, AccountEntryDraft, AccountEntrySummary, DailyReport, DepositRecord, LinkedDebtOrderRef } from '../types'

export interface AccountEntriesSnapshot {
  rows: AccountEntry[]
  revision: number
  databaseGeneration: string
  affectedDeposits?: DepositRecord[]
  idempotentReplay?: boolean
}

export interface AccountEntryMutationResult {
  row: AccountEntry
  revision: number
  databaseGeneration: string
  affectedDeposits: DepositRecord[]
  idempotentReplay?: boolean
}

export interface AccountEntryDeleteResult {
  deletedSyncKey: string
  date: string
  revision: number
  databaseGeneration: string
  affectedDeposits: DepositRecord[]
  idempotentReplay?: boolean
}

export interface AccountEntryReorderResult {
  rows: AccountEntry[]
  changed: boolean
  revision: number
  databaseGeneration: string
  idempotentReplay?: boolean
}

export async function getAccountEntries(date: string): Promise<AccountEntriesSnapshot> {
  return apiGet<AccountEntriesSnapshot>(`/api/account-entries?date=${encodeURIComponent(date)}&snapshot=1`)
}

export async function saveAccountEntries(
  date: string,
  entries: AccountEntryDraft[],
  expectedDayRevision: number,
  commandId: string,
  expectedDatabaseGeneration: string,
): Promise<AccountEntriesSnapshot> {
  return apiPut<AccountEntriesSnapshot>('/api/account-entries/day', {
    date,
    entries,
    expectedDayRevision,
    commandId,
    expectedDatabaseGeneration,
  })
}

export async function saveAccountEntry(
  syncKey: string,
  date: string,
  entry: AccountEntryDraft,
  expectedVersion: number,
  commandId: string,
  expectedDatabaseGeneration: string,
): Promise<AccountEntryMutationResult> {
  return apiPatch<AccountEntryMutationResult>(`/api/account-entries/${encodeURIComponent(syncKey)}`, {
    date,
    entry,
    expectedVersion,
    commandId,
    expectedDatabaseGeneration,
  })
}

export async function deleteAccountEntry(
  syncKey: string,
  expectedVersion: number,
  commandId: string,
  expectedDatabaseGeneration: string,
): Promise<AccountEntryDeleteResult> {
  return apiDelete<AccountEntryDeleteResult>(`/api/account-entries/${encodeURIComponent(syncKey)}`, {
    expectedVersion,
    commandId,
    expectedDatabaseGeneration,
  })
}

export async function reorderAccountEntries(
  date: string,
  items: Array<{ syncKey: string, expectedVersion: number }>,
  commandId: string,
  expectedDatabaseGeneration: string,
): Promise<AccountEntryReorderResult> {
  return apiPut<AccountEntryReorderResult>('/api/account-entries/reorder', {
    date,
    items,
    commandId,
    expectedDatabaseGeneration,
  })
}

export async function getPaymentBalancesBeforeDate(date: string): Promise<Record<string, number>> {
  return apiGet<Record<string, number>>(`/api/account-entries/payment-balances-before?date=${encodeURIComponent(date)}`)
}

export async function getAccountEntrySummary(date: string): Promise<AccountEntrySummary> {
  try { return await apiGet<AccountEntrySummary>(`/api/account-entries/summary?date=${encodeURIComponent(date)}`) }
  catch { return { income: 0, expense: 0, balance: 0, count: 0 } }
}

export async function getDailyReport(date: string): Promise<DailyReport> {
  return apiGet<DailyReport>(`/api/account-entries/daily-report?date=${encodeURIComponent(date)}`)
}

export async function getLinkedDebtOrderRefs(): Promise<LinkedDebtOrderRef[]> {
  try { return await apiGet<LinkedDebtOrderRef[]>('/api/account-entries/linked-debt-orders') }
  catch { return [] }
}

export interface LogisticsPaymentMatch { syncKey: string; date: string; subject: string; paymentMethod: string; amount: number }
export async function getLogisticsPayments(number: string, excludeSyncKey = '') {
  return apiGet<LogisticsPaymentMatch[]>(`/api/account-entries/logistics-payments${toQueryString({number, excludeSyncKey})}`)
}
export async function saveAccountPurchasePayments(date: string, entries: AccountEntryDraft[], commandId: string, expectedDatabaseGeneration: string) {
  return apiPost<AccountEntriesSnapshot>('/api/account-entries/purchase-payments', { date, entries, commandId, expectedDatabaseGeneration })
}
