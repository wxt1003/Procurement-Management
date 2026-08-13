import packageJson from '../../package.json'
import { getAuthToken, clearAuthSession } from './authSession'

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

export async function apiGet<T>(path: string): Promise<T> {
  return apiRequest<T>(path)
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(path, { method: 'POST', body })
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
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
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
  let response: Response
  try {
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (method !== 'GET') {
      const databaseGeneration = await getMutationDatabaseGeneration()
      if (databaseGeneration) headers['X-Database-Generation'] = databaseGeneration
    }
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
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
      '网络请求失败，请检查服务端或局域网连接',
      0,
      'NETWORK_ERROR',
      { requestId, method, path, cause: message },
    )
  }
  const payload = await response.json().catch(() => null) as ApiResponse<T> | null
  if (!response.ok || !payload?.ok) {
    const error = getApiError(payload)
    if (response.status === 401 && path !== '/api/auth/login') {
      clearAuthSession()
      if (typeof window !== 'undefined' && !window.location.hash.includes('/login') && !window.location.hash.includes('/setup')) {
        window.dispatchEvent(new CustomEvent('auth:unauthorized'))
      }
    }
    if (error.code === 'DATABASE_GENERATION_CHANGED' || error.code === 'DATABASE_GENERATION_REQUIRED') {
      const generation = String((error.details as { currentGeneration?: unknown } | undefined)?.currentGeneration ?? '').trim()
      if (generation) window.localStorage.setItem(DATABASE_GENERATION_KEY, generation)
    }
    throw new ApiError(error.message || `API request failed: ${response.status}`, response.status, error.code, error.details)
  }
  return payload.data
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
  const stored = window.localStorage.getItem(DATABASE_GENERATION_KEY)?.trim()
  if (stored) return stored
  if (!databaseGenerationRequest) {
    databaseGenerationRequest = fetch(`${API_BASE_URL}/api/health`)
      .then(response => response.json())
      .then((payload: ApiResponse<ApiHealthStatus>) => {
        const generation = payload.ok ? String(payload.data.databaseGeneration ?? '').trim() : ''
        if (generation) window.localStorage.setItem(DATABASE_GENERATION_KEY, generation)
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
