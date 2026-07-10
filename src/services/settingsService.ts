import { apiDelete, apiGet, apiPost, apiPut } from './api'

export async function getPaymentMethods(): Promise<string[]> {
  try { return await apiGet<string[]>('/api/settings/payment-methods') }
  catch (e) { console.error('[settings:getPaymentMethods] failed:', e); return ['微信', '支付宝', '现金', '农业银行'] }
}

export async function addPaymentMethod(name: string): Promise<string> {
  return apiPost<string>('/api/settings/payment-methods', { name })
}

export async function deletePaymentMethod(name: string): Promise<void> {
  return apiDelete<void>(`/api/settings/payment-methods/${encodeURIComponent(name)}`)
}

export async function getPaymentInitialBalances(): Promise<Record<string, number>> {
  try { return await apiGet<Record<string, number>>('/api/settings/payment-initial-balances') }
  catch { return {} }
}

export async function getPaymentInitialBalanceStatus(): Promise<{ initialized: boolean; balances: Record<string, number> }> {
  try { return await apiGet<{ initialized: boolean; balances: Record<string, number> }>('/api/settings/payment-initial-balances/status') }
  catch { return { initialized: false, balances: {} } }
}

export async function setPaymentInitialBalances(balances: Record<string, number>): Promise<Record<string, number>> {
  return apiPut<Record<string, number>>('/api/settings/payment-initial-balances', { balances })
}

export async function getDatabaseRebuildStatus(): Promise<{ passwordSet: boolean }> {
  return apiGet<{ passwordSet: boolean }>('/api/settings/database-rebuild/status')
}

export async function setDatabaseRebuildPassword(password: string): Promise<void> {
  return apiPost<void>('/api/settings/database-rebuild/password', { password })
}

export async function rebuildDatabase(password: string): Promise<boolean> {
  return apiPost<boolean>('/api/settings/database-rebuild', { password })
}

export interface DatabaseBackupResult {
  fileName: string
  path: string
  size: number
  createdAt: string
}

export async function backupDatabase(): Promise<DatabaseBackupResult> {
  return apiPost<DatabaseBackupResult>('/api/settings/database-backup')
}
