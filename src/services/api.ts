import packageJson from '../../package.json'
import { getAuthToken, clearAuthSession } from './authSession'
import { getCurrentStoreId, resetMissingStore, storeScopedKey } from './storeSession'
import { readStorage, writeStorage } from '../utils/safeStorage'
import { isPrintOnlyMode } from './printOnlyMode'
import { notifyLocalReceiptChange } from './localReceiptChanges'

type ApiSuccess<T> = {
  ok: true
  data: T
}

type ApiFailure = {
  ok: false
  error?: {
    code?: string
    message?: string
    details?: unknown
  }
}

type ApiResponse<T> = ApiSuccess<T> | ApiFailure

const API_BASE_URL = resolveApiBaseUrl()
export const API_CLIENT_ID = createApiClientId()
/** 库版本按门店各一份（每个门店一个库），实际存的键见 storeScopedKey */
const DATABASE_GENERATION_KEY = 'procurement:database-generation'
const CLIENT_DIAGNOSTICS_KEY = 'procurement:api-client-diagnostics'
let databaseGenerationRequest: Promise<string> | null = null

export interface ApiClientDiagnostic {
  type: 'NETWORK_ERROR'
  requestId: string
  clientId: string
  clientVersion: string
  method: string
  path: string
  message: string
  occurredAt: string
}

export function getApiBaseUrl() {
  return API_BASE_URL
}

export interface ApiHealthStatus {
  status: string
  version?: string
  databaseGeneration?: string
  clientAddress?: string
  isLocalClient?: boolean
  lanClientCount?: number
  lanClients?: string[]
  onlineUserCount?: number
  onlineUsers?: Array<{
    userId: number
    username: string
    displayName: string
  }>
  syncRecoveryRequired?: boolean
  syncRecoveryReason?: string
  syncRecoverySince?: string
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: unknown

  constructor(message: string, status: number, code = 'API_ERROR', details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

/**
 * 请求超时。以前没有超时，局域网断线时请求可能一直挂着，按钮一直转圈。
 * 默认给足 60 秒，只切掉真正卡死的连接；备份、重建这类慢操作单独放宽。
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000
export const LONG_REQUEST_TIMEOUT_MS = 10 * 60_000

export interface ApiRequestOptions {
  timeoutMs?: number
}

export async function apiGet<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  return apiRequest<T>(path, { ...options })
}

export async function apiPost<T>(path: string, body?: unknown, options: ApiRequestOptions = {}): Promise<T> {
  return apiRequest<T>(path, { ...options, method: 'POST', body })
}

export async function apiPut<T>(path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(path, { method: 'PUT', body })
}

export async function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(path, { method: 'PATCH', body })
}

export async function apiDelete<T>(path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(path, { method: 'DELETE', body })
}

export async function checkApiHealth(): Promise<boolean> {
  try {
    const result = await getApiHealthStatus()
    return result.status === 'ok'
  } catch {
    return false
  }
}

export async function getApiHealthStatus(): Promise<ApiHealthStatus> {
  return apiGet<ApiHealthStatus>('/api/health')
}

async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  assertBackendAvailable()
  const method = options.method ?? 'GET'
  const requestId = createRequestId()
  const token = getAuthToken()
  const headers: Record<string, string> = {
    'X-Client-Id': API_CLIENT_ID,
    'X-Client-Version': packageJson.version,
    'X-Request-Id': requestId,
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }
  // 多门店：每个请求都说明是哪个门店的（普通用户只能是自己的门店，后端会校验）
  const storeId = getCurrentStoreId()
  if (storeId) headers['X-Store-Id'] = String(storeId)
  let response: Response
  try {
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (method !== 'GET') {
      const databaseGeneration = await getMutationDatabaseGeneration()
      if (databaseGeneration) headers['X-Database-Generation'] = databaseGeneration
    }
    // A mutation may have been waiting for database generation while the mode changed.
    assertBackendAvailable()
    response = await fetch(`${API_BASE_URL}${path}`, {
      redirect: 'error',
      method,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    if (error instanceof ApiError && error.code === 'PRINT_ONLY_MODE') throw error
    const message = error instanceof Error ? error.message : String(error)
    const timedOut = error instanceof DOMException && error.name === 'TimeoutError'
    recordApiClientDiagnostic({
      type: 'NETWORK_ERROR',
      requestId,
      clientId: API_CLIENT_ID,
      clientVersion: packageJson.version,
      method,
      path,
      message,
      occurredAt: new Date().toISOString(),
    })
    throw new ApiError(
      timedOut
        // 写操作超时不代表服务端没执行，提醒先刷新确认，免得重复提交
        ? (method === 'GET' ? '请求超时，请检查服务端或局域网连接' : '请求超时，结果未知，请刷新确认后再操作')
        : '网络请求失败，请检查服务端或局域网连接',
      0,
      'NETWORK_ERROR',
      { requestId, method, path, cause: message, timedOut },
    )
  }
  const payload = await response.json().catch(() => null) as ApiResponse<T> | null
  if (!response.ok || !payload?.ok) {
    const error = getApiError(payload)
    if (response.status === 401 && path !== '/api/auth/login' && error.code !== 'CONNECTION_AUTH_REQUIRED') {
      clearAuthSession()
      if (typeof window !== 'undefined' && !window.location.hash.includes('/login') && !window.location.hash.includes('/setup')) {
        window.dispatchEvent(new CustomEvent('auth:unauthorized'))
      }
    }
    if (error.code === 'DATABASE_GENERATION_CHANGED' || error.code === 'DATABASE_GENERATION_REQUIRED') {
      const generation = String((error.details as { currentGeneration?: unknown } | undefined)?.currentGeneration ?? '').trim()
      if (generation) writeStorage(storeScopedKey(DATABASE_GENERATION_KEY), generation)
    }
    // 本机记住的门店在这个服务端上不存在：回到自己所在的门店，整页刷新让同步、页面都按新门店重来
    if (error.code === 'STORE_NOT_FOUND' && resetMissingStore() && typeof window !== 'undefined') {
      window.location.reload()
    }
    throw new ApiError(error.message || `API request failed: ${response.status}`, response.status, error.code, error.details)
  }
  if (method !== 'GET' && getCurrentStoreId() === storeId) notifyLocalReceiptChange(payload.data)
  return payload.data
}

function assertBackendAvailable() {
  if (isPrintOnlyMode.value) throw new ApiError('打单模式不访问后台数据', 0, 'PRINT_ONLY_MODE')
}

function getApiError(payload: unknown) {
  if (!payload || typeof payload !== 'object') return { message: '', code: 'API_ERROR', details: undefined }
  const error = (payload as { error?: { message?: unknown, code?: unknown, details?: unknown } }).error
  return {
    message: typeof error?.message === 'string' ? error.message : '',
    code: typeof error?.code === 'string' ? error.code : 'API_ERROR',
    details: error?.details,
  }
}

export function getApiClientDiagnostics(): ApiClientDiagnostic[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CLIENT_DIAGNOSTICS_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed as ApiClientDiagnostic[] : []
  } catch {
    return []
  }
}

function recordApiClientDiagnostic(event: ApiClientDiagnostic) {
  try {
    const current = getApiClientDiagnostics()
    window.localStorage.setItem(CLIENT_DIAGNOSTICS_KEY, JSON.stringify([...current, event].slice(-50)))
  } catch {
    // Diagnostics must never replace the original request failure.
  }
}

async function getMutationDatabaseGeneration() {
  const key = storeScopedKey(DATABASE_GENERATION_KEY)
  const stored = readStorage(key)?.trim()
  if (stored) return stored
  if (!databaseGenerationRequest) {
    // 带上会话和门店：健康检查返回的是当前门店那个库的版本
    const token = getAuthToken()
    const storeId = getCurrentStoreId()
    const headers: Record<string, string> = {}
    if (token) headers['Authorization'] = `Bearer ${token}`
    if (storeId) headers['X-Store-Id'] = String(storeId)
    databaseGenerationRequest = fetch(`${API_BASE_URL}/api/health`, { headers })
      .then(response => response.json())
      .then((payload: ApiResponse<ApiHealthStatus>) => {
        const generation = payload.ok ? String(payload.data.databaseGeneration ?? '').trim() : ''
        if (generation) writeStorage(key, generation)
        return generation
      })
      .finally(() => { databaseGenerationRequest = null })
  }
  return await databaseGenerationRequest
}

export function toQueryString(params?: object) {
  if (!params) return ''
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}
function resolveApiBaseUrl() {
  const fromUrl = new URLSearchParams(window.location.search).get('apiBaseUrl')?.trim()
  return (fromUrl || import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:31230').replace(/\/+$/, '')
}

function createApiClientId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `client-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function createRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `request-${Date.now()}-${Math.random().toString(36).slice(2)}`
}
