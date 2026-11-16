// Remote-connection settings. Unlike every other service here this one does NOT go through
// the HTTP API: in remote mode the local API server never starts, so a server endpoint would
// write the config onto the server machine instead of this client. It talks to the Electron
// main process over IPC instead.
import packageJson from '../../package.json'
import {
  DEFAULT_API_PORT,
  LOCAL_API_BASE_URL,
  normalizeApiBaseUrl,
  type RemoteConfigState,
} from '../../electron/remoteConfigContract'

export { DEFAULT_API_PORT, LOCAL_API_BASE_URL, normalizeApiBaseUrl }
export type { RemoteConfigState }

const HEALTH_TIMEOUT_MS = 5000

/** False in a plain browser (no preload bridge), where the config cannot be changed. */
export function isDesktopRuntime() {
  return typeof window !== 'undefined' && !!window.desktop
}

export async function getRemoteConfig(): Promise<RemoteConfigState | null> {
  if (!window.desktop) return null
  return await window.desktop.getRemoteConfig()
}

/** Pass '' to switch back to local mode. Takes effect after a restart. */
export async function saveRemoteConfig(apiBaseUrl: string, password?: string): Promise<RemoteConfigState> {
  if (!window.desktop) throw new Error('当前环境不支持修改远程连接配置')
  return await window.desktop.saveRemoteConfig(apiBaseUrl, password)
}

export async function relaunchApp(): Promise<void> {
  if (!window.desktop) throw new Error('当前环境不支持重启软件')
  await window.desktop.relaunch()
}

/** 打开系统文件夹选择框；取消或环境不支持时返回 ''。浏览器里拿不到真实路径，只能走桌面端。 */
export async function pickBackupDir(currentDir: string): Promise<string> {
  if (!window.desktop?.pickBackupDir) return ''
  return await window.desktop.pickBackupDir(currentDir)
}

export function canPickBackupDir() {
  return typeof window !== 'undefined' && !!window.desktop?.pickBackupDir
}

export async function revealBackupDir(dir: string): Promise<void> {
  if (!window.desktop?.revealBackupDir) return
  await window.desktop.revealBackupDir(dir)
}

/** Builds `http://host:port` from the two UI inputs; accepts a full URL pasted into `host`. */
export function composeApiBaseUrl(host: string, port: string | number): string {
  const cleanHost = host.trim().replace(/\/+$/, '')
  if (!cleanHost) return ''

  const cleanPort = String(port ?? '').trim()
  if (/^https?:\/\//i.test(cleanHost)) {
    const normalized = normalizeApiBaseUrl(cleanHost)
    if (!normalized) return ''
    // Only append the port when the pasted URL did not already carry one.
    if (cleanPort && !/:\d+$/.test(normalized)) return `${normalized}:${cleanPort}`
    return normalized
  }

  return normalizeApiBaseUrl(`http://${cleanHost}${cleanPort ? `:${cleanPort}` : ''}`)
}

/** Splits a stored base URL back into the host/port the form edits. */
export function splitApiBaseUrl(apiBaseUrl: string): { host: string; port: string } {
  if (!apiBaseUrl) return { host: '', port: String(DEFAULT_API_PORT) }
  try {
    const parsed = new URL(apiBaseUrl)
    return { host: parsed.hostname, port: parsed.port || String(DEFAULT_API_PORT) }
  } catch {
    return { host: '', port: String(DEFAULT_API_PORT) }
  }
}

export interface ConnectionTestResult {
  ok: boolean
  serverVersion: string
  clientVersion: string
  versionMatches: boolean
  message: string
}

type HealthPayload = {
  ok?: boolean
  data?: { version?: unknown }
}

/**
 * Probes `{apiBaseUrl}/api/health` straight from the renderer — the API sets
 * `Access-Control-Allow-Origin: *`, so no proxy is needed. Also compares versions, because a
 * mismatch would otherwise only surface on the next launch as a blocking dialog.
 */
export async function testConnection(apiBaseUrl: string, password?: string): Promise<ConnectionTestResult> {
  const clientVersion = packageJson.version
  const base: ConnectionTestResult = {
    ok: false,
    serverVersion: '',
    clientVersion,
    versionMatches: false,
    message: '',
  }

  const normalized = normalizeApiBaseUrl(apiBaseUrl)
  if (!normalized) return { ...base, message: '地址无效，请填写服务器 IP 和端口' }

  try {
    const response = await fetch(`${normalized}/api/health`, {
      headers: password ? { 'X-Connection-Password': password } : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    })
    const payload = await response.json().catch(() => null) as HealthPayload | null
    const serverVersion = typeof payload?.data?.version === 'string' ? payload.data.version.trim() : ''

    if (!response.ok || payload?.ok !== true) {
      return { ...base, serverVersion, message: response.status === 401 ? '连接密码缺失或错误，请填写服务端的连接密码' : `服务器响应异常（HTTP ${response.status}）` }
    }

    const versionMatches = serverVersion === clientVersion
    return {
      ok: true,
      serverVersion,
      clientVersion,
      versionMatches,
      message: versionMatches
        ? `连接成功，服务端版本 ${serverVersion}`
        : `已连接，但版本不一致：客户端 ${clientVersion} / 服务端 ${serverVersion || '未知'}`,
    }
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError'
      ? '连接超时，请确认服务端已启动且防火墙允许该端口'
      : error instanceof Error ? error.message : String(error)
    return { ...base, message: `连接失败：${reason}` }
  }
}
