type ApiSuccess<T> = {
  ok: true
  data: T
}

type ApiFailure = {
  ok: false
  error?: {
    code?: string
    message?: string
  }
}

type ApiResponse<T> = ApiSuccess<T> | ApiFailure

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:31230'

export async function apiGet<T>(path: string): Promise<T> {
  return apiRequest<T>(path)
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(path, { method: 'POST', body })
}

export async function apiPut<T>(path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(path, { method: 'PUT', body })
}

export async function apiDelete<T>(path: string): Promise<T> {
  return apiRequest<T>(path, { method: 'DELETE' })
}

export async function checkApiHealth(): Promise<boolean> {
  try {
    const result = await apiGet<{ status: string }>('/api/health')
    return result.status === 'ok'
  } catch {
    return false
  }
}

async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers: options.body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const payload = await response.json().catch(() => null) as ApiResponse<T> | null
  if (!response.ok || !payload?.ok) {
    throw new Error(getApiErrorMessage(payload) || `API request failed: ${response.status}`)
  }
  return payload.data
}

function getApiErrorMessage(payload: unknown) {
  if (!payload || typeof payload !== 'object') return ''
  const error = (payload as { error?: { message?: unknown } }).error
  return typeof error?.message === 'string' ? error.message : ''
}
