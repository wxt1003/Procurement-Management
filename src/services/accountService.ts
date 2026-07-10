import { apiGet, apiPut } from './api'
import type { AccountEntry, AccountEntryDraft, AccountEntrySummary, LinkedDebtOrderRef } from '../types'

export async function getAccountEntries(date: string): Promise<AccountEntry[]> {
  try { return await apiGet<AccountEntry[]>(`/api/account-entries?date=${encodeURIComponent(date)}`) }
  catch { return [] }
}

export async function saveAccountEntries(date: string, entries: AccountEntryDraft[]): Promise<AccountEntry[]> {
  return apiPut<AccountEntry[]>('/api/account-entries/day', { date, entries })
}

export async function getPaymentBalancesBeforeDate(date: string): Promise<Record<string, number>> {
  try { return await apiGet<Record<string, number>>(`/api/account-entries/payment-balances-before?date=${encodeURIComponent(date)}`) }
  catch { return {} }
}

export async function getAccountEntrySummary(date: string): Promise<AccountEntrySummary> {
  try { return await apiGet<AccountEntrySummary>(`/api/account-entries/summary?date=${encodeURIComponent(date)}`) }
  catch { return { income: 0, expense: 0, balance: 0, count: 0 } }
}

export async function getLinkedDebtOrderRefs(): Promise<LinkedDebtOrderRef[]> {
  try { return await apiGet<LinkedDebtOrderRef[]>('/api/account-entries/linked-debt-orders') }
  catch { return [] }
}
