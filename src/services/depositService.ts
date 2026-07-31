import { apiDelete, apiGet, apiPost, apiPut } from './api'
import type { DepositRecord, DepositRecordDraft, DepositStatus } from '../types'

export async function getDeposits(search = '', status: DepositStatus | '' = ''): Promise<DepositRecord[]> {
  const params = new URLSearchParams()
  const query = search.trim()
  if (query) params.set('search', query)
  if (status) params.set('status', status)
  const queryString = params.toString()
  return await apiGet<DepositRecord[]>(`/api/deposits${queryString ? `?${queryString}` : ''}`)
}

export async function getDeposit(id: number): Promise<DepositRecord> {
  return await apiGet<DepositRecord>(`/api/deposits/${id}`)
}

export async function createDeposit(record: DepositRecordDraft): Promise<DepositRecord> {
  return apiPost<DepositRecord>('/api/deposits', record)
}

export async function updateDeposit(id: number, record: DepositRecordDraft): Promise<DepositRecord> {
  return apiPut<DepositRecord>(`/api/deposits/${id}`, record)
}

export async function deleteDeposit(id: number, expectedVersion: number): Promise<void> {
  return apiDelete<void>(`/api/deposits/${id}?expectedVersion=${encodeURIComponent(expectedVersion)}`)
}
