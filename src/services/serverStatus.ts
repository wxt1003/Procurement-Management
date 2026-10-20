// 服务端连接状态：登录页底部显示它，路由守卫据它决定要不要去初始化页。
// 不阻塞启动——连不上服务端也先显示登录页，由登录页给出原因和修改服务端地址的入口，
// 免得启动页一直转圈、客户又进不去设置改地址。
import { reactive } from 'vue'
import packageJson from '../../package.json'
import { apiGet, getApiBaseUrl, type ApiHealthStatus } from './api'
import { getAuthStatus } from './authService'
import { LOCAL_API_BASE_URL } from './remoteConfigService'
import { errMsg } from '../utils/errors'

export type ServerConnection = 'checking' | 'ok' | 'version-mismatch' | 'unreachable'

// 正常情况下几十毫秒就回来；局域网丢包时请求会一直挂着，到点按连不上处理
const STATUS_TIMEOUT_MS = 8000

export const serverStatus = reactive({
  connection: 'checking' as ServerConnection,
  apiBaseUrl: getApiBaseUrl(),
  isRemote: getApiBaseUrl() !== LOCAL_API_BASE_URL,
  clientVersion: packageJson.version,
  serverVersion: '',
  /** 服务端还没有任何用户，要先去初始化页建管理员 */
  setupRequired: false,
  error: '',
})

let pending: Promise<void> | null = null

/** 同时只跑一次；登录页挂载、点「重试」、登录报网络错误时调用 */
export function checkServerStatus(): Promise<void> {
  pending ??= probe().finally(() => { pending = null })
  return pending
}

async function probe() {
  serverStatus.connection = 'checking'
  serverStatus.error = ''
  try {
    const options = { timeoutMs: STATUS_TIMEOUT_MS }
    const [health, auth] = await Promise.all([
      apiGet<ApiHealthStatus>('/api/health', options),
      getAuthStatus(options),
    ])
    serverStatus.serverVersion = health.version?.trim() ?? ''
    serverStatus.setupRequired = Boolean(auth?.setupRequired)
    serverStatus.connection = serverStatus.serverVersion === serverStatus.clientVersion ? 'ok' : 'version-mismatch'
  } catch (error) {
    serverStatus.connection = 'unreachable'
    serverStatus.error = errMsg(error, '无法连接到服务端')
  }
}
