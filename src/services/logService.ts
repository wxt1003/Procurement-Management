import { apiDelete, apiGet, apiPost } from './api'
import type { LogEntry, LogFilters, LogCategory, PagedResult } from '../types'

export async function getLogs(filters?: LogFilters): Promise<PagedResult<LogEntry>> {
  try { return await apiGet<PagedResult<LogEntry>>(`/api/logs${toQueryString(filters)}`) }
  catch { return { rows: [], total: 0, page: 1, pageSize: 50 } }
}

export async function addLog(content: string, category: LogCategory = 'other'): Promise<LogEntry> {
  return apiPost<LogEntry>('/api/logs', { content, category })
}

export async function clearLogs(): Promise<{ cleared: number }> {
  return apiDelete<{ cleared: number }>('/api/logs')
}

function toQueryString(params?: object) {
  if (!params) return ''
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}
