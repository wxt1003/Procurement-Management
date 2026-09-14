import { apiDelete, apiGet, apiPost, apiPut } from './api'
import type { QuoteCompanyInfo } from '../types'

export const defaultQuoteCompanyInfo: QuoteCompanyInfo = {
  name: '1+1 瓷砖仓库集合店',
  contact: '专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
  address: '重庆市渝北区云枣路 1 号（导航：云枣路 1 号）',
  footerContact: '唐晨，专注中高端广东砖 · 023-6720 6253（AM 8:30 – PM 17:30）',
}

export async function getQuoteCompanyInfo(): Promise<QuoteCompanyInfo> {
  try { return await apiGet<QuoteCompanyInfo>('/api/settings/quote-company-info') }
  catch { return { ...defaultQuoteCompanyInfo } }
}

export async function setQuoteCompanyInfo(companyInfo: QuoteCompanyInfo): Promise<QuoteCompanyInfo> {
  return apiPut<QuoteCompanyInfo>('/api/settings/quote-company-info', companyInfo)
}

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
  /** 自动备份因「当天已备且数据没变」而跳过 */
  skipped: boolean
  /** 本次清理掉的旧备份份数 */
  removed: number
}

export async function backupDatabase(): Promise<DatabaseBackupResult> {
  return apiPost<DatabaseBackupResult>('/api/settings/database-backup')
}

export interface DatabaseBackupConfig {
  defaultDir: string
  customDir: string
  dir: string
  keep: number
  fileCount: number
  totalSize: number
  latest: { fileName: string; size: number; createdAt: string } | null
}

export async function getDatabaseBackupConfig(): Promise<DatabaseBackupConfig> {
  return apiGet<DatabaseBackupConfig>('/api/settings/database-backup/config')
}

export async function saveDatabaseBackupConfig(input: { dir?: string; keep?: number }): Promise<DatabaseBackupConfig> {
  return apiPost<DatabaseBackupConfig>('/api/settings/database-backup/config', input)
}
