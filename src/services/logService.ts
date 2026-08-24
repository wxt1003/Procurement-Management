import { apiDelete, apiGet, apiPost, toQueryString } from './api'
import type { LogEntry, LogFilters, LogCategory, PagedResult } from '../types'

export async function getLogs(filters?: LogFilters): Promise<PagedResult<LogEntry>> {
  try { return await apiGet<PagedResult<LogEntry>>(`/api/logs${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: 1, pageSize: 50 } }
}

export async function addLog(content: string, category: LogCategory = 'other'): Promise<LogEntry> {
  return apiPost<LogEntry>('/api/logs', { content, category })
}

export async function clearLogs(password: string): Promise<{ cleared: number }> {
  return apiDelete<{ cleared: number }>('/api/logs', { password })
}

