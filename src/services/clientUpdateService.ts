// 在线自动升级（VPS 更新后台版）：
// 统一管理 Electron 主进程的查版、断点续传下载、安装状态与进度推送，
// 让 LoginView、ClientUpdateNotice、ClientUpdateSection 共享同一份响应式状态。
import { reactive } from 'vue'
import packageJson from '../../package.json'
import { errMsg } from '../utils/errors'
import type {
  ClientUpdateDownload,
  ClientUpdateHostState,
  ClientUpdateImportResult,
  ClientUpdatePackage,
  ClientUpdateProgress,
  UpdateChannel,
  UpdateCheckRequest,
  UpdateCheckResult,
  UpdaterRuntimeStatus,
  VpsReleaseInfo,
} from '../../electron/remoteConfigContract'

export type {
  ClientUpdateDownload,
  ClientUpdateHostState,
  ClientUpdateImportResult,
  ClientUpdatePackage,
  ClientUpdateProgress,
  UpdateChannel,
  UpdateCheckRequest,
  UpdateCheckResult,
  UpdaterRuntimeStatus,
  VpsReleaseInfo,
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'missing'
  | 'yanked'
  | 'ahead'
  | 'error'

export const appUpdateState = reactive({
  phase: 'idle' as UpdatePhase,
  role: 'host' as 'host' | 'remote',
  currentVersion: packageJson.version,
  hostVersion: '',
  hasUpdate: false,
  forceUpdate: false,
  installOnExit: false,
  aheadOfHost: false,
  yanked: false,
  previousAttemptFailed: false,
  release: null as VpsReleaseInfo | null,
  downloaded: false,
  received: 0,
  total: 0,
  speedBytesPerSec: 0,
  resumed: false,
  errorText: '',
  checkedAt: '',
})

let progressSubscribed = false
let inFlightCheck: Promise<UpdateCheckResult | null> | null = null
let inFlightDownload: Promise<void> | null = null

/** 比较 x.y.z：a 新返回正数 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff) return diff
  }
  return 0
}

export function formatBytes(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  if (size >= 1024) return `${Math.round(size / 1024)} KB`
  return `${size} B`
}

export function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return ''
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / 1024 / 1024).toFixed(1)} MB/s`
  if (bytesPerSec >= 1024) return `${Math.round(bytesPerSec / 1024)} KB/s`
  return `${bytesPerSec} B/s`
}

export function canAutoUpdate(): boolean {
  return typeof window !== 'undefined' && !!window.desktop?.checkAppUpdate && !!window.desktop?.downloadAppUpdate
}

export async function getUpdaterStatus(): Promise<UpdaterRuntimeStatus | null> {
  if (!window.desktop?.getUpdaterStatus) return null
  return await window.desktop.getUpdaterStatus()
}

export function onClientUpdateProgress(callback: (progress: ClientUpdateProgress) => void): () => void {
  return window.desktop?.onClientUpdateProgress?.(callback) ?? (() => {})
}

function ensureProgressSubscription() {
  if (progressSubscribed || !canAutoUpdate()) return
  progressSubscribed = true
  onClientUpdateProgress(progress => {
    appUpdateState.received = progress.received
    if (progress.total > 0) appUpdateState.total = progress.total
    appUpdateState.speedBytesPerSec = progress.speedBytesPerSec
    appUpdateState.resumed = progress.resumed
  })
}

export async function checkAppUpdate(request?: UpdateCheckRequest): Promise<UpdateCheckResult> {
  if (!window.desktop?.checkAppUpdate) throw new Error('当前环境不支持在线检查更新')
  return await window.desktop.checkAppUpdate(request)
}

export async function downloadAppUpdate(release: VpsReleaseInfo): Promise<void> {
  if (!window.desktop?.downloadAppUpdate) throw new Error('当前环境不支持下载更新')
  await window.desktop.downloadAppUpdate(release)
}

export async function cancelAppUpdateDownload(): Promise<void> {
  if (!window.desktop?.cancelAppUpdateDownload) return
  await window.desktop.cancelAppUpdateDownload()
}

export async function installDownloadedUpdate(version: string): Promise<void> {
  if (!window.desktop?.installDownloadedUpdate) throw new Error('当前环境不支持自动升级')
  await window.desktop.installDownloadedUpdate(version)
}

export async function clearUpdateAttempt(): Promise<void> {
  if (!window.desktop?.clearUpdateAttempt) return
  await window.desktop.clearUpdateAttempt()
}

/**
 * 统一的检查更新 + 自动下载编排（防并发重复请求）：
 * - 仅在软件启动时自动调用（以及用户手动点检查更新），使用期间不再定时轮询；
 * - 主机发现新版本：强制升级在登录页拦截并倒计时安装，普通更新下载就绪后由用户决定立即升级或继续使用；
 * - 远程客户端落后于主机版本：按主机精确版本号从 VPS 下载。
 */
export function runUpdateCheck(options: {
  hostVersion?: string
  autoDownload?: boolean
  silentErrors?: boolean
} = {}): Promise<UpdateCheckResult | null> {
  if (!canAutoUpdate()) return Promise.resolve(null)
  ensureProgressSubscription()
  if (inFlightCheck) return inFlightCheck
  if (appUpdateState.phase === 'downloading' || appUpdateState.phase === 'installing') {
    return Promise.resolve(null)
  }

  const prevPhase = appUpdateState.phase
  if (prevPhase === 'idle' || prevPhase === 'error' || prevPhase === 'missing' || prevPhase === 'yanked') {
    appUpdateState.phase = 'checking'
  }
  appUpdateState.errorText = ''

  inFlightCheck = (async () => {
    try {
      const result = await checkAppUpdate(
        options.hostVersion ? { hostVersion: options.hostVersion } : undefined,
      )
      appUpdateState.role = result.role
      appUpdateState.currentVersion = result.currentVersion
      appUpdateState.hostVersion = result.hostVersion
      appUpdateState.hasUpdate = result.hasUpdate
      appUpdateState.forceUpdate = result.forceUpdate
      appUpdateState.installOnExit = result.installOnExit
      appUpdateState.aheadOfHost = result.aheadOfHost
      appUpdateState.yanked = result.yanked
      appUpdateState.previousAttemptFailed = result.previousAttemptFailed
      appUpdateState.release = result.release
      appUpdateState.downloaded = result.downloaded
      appUpdateState.checkedAt = result.checkedAt

      if (result.aheadOfHost) {
        appUpdateState.phase = 'ahead'
        return result
      }
      if (!result.hasUpdate) {
        appUpdateState.phase = 'idle'
        return result
      }
      if (result.yanked) {
        appUpdateState.phase = 'yanked'
        return result
      }
      if (!result.release) {
        appUpdateState.phase = 'missing'
        return result
      }
      if (result.previousAttemptFailed) {
        appUpdateState.phase = 'error'
        appUpdateState.errorText = `上次已尝试自动安装 v${result.release.version}，但重启后仍是 v${result.currentVersion}。请点击重试，或关闭软件后手动运行安装包。`
        return result
      }
      if (result.downloaded) {
        appUpdateState.received = result.release.size
        appUpdateState.total = result.release.size
        appUpdateState.speedBytesPerSec = 0
        appUpdateState.phase = 'ready'
        return result
      }

      appUpdateState.phase = 'available'
      if (options.autoDownload !== false) {
        await startReleaseDownload(result.release)
      }
      return result
    } catch (error) {
      if (options.silentErrors) {
        // 后台静默检查失败（如短暂断网）不打扰用户，恢复到检查前状态
        if (appUpdateState.phase === 'checking') {
          appUpdateState.phase = prevPhase === 'checking' ? 'idle' : prevPhase
        }
        return null
      }
      appUpdateState.phase = 'error'
      appUpdateState.errorText = errMsg(error, '检查更新失败，请检查网络连接')
      return null
    } finally {
      inFlightCheck = null
    }
  })()

  return inFlightCheck
}

export function startReleaseDownload(release: VpsReleaseInfo): Promise<void> {
  if (!canAutoUpdate()) return Promise.resolve()
  ensureProgressSubscription()
  if (inFlightDownload) return inFlightDownload

  appUpdateState.release = release
  appUpdateState.phase = 'downloading'
  appUpdateState.received = 0
  appUpdateState.total = release.size
  appUpdateState.speedBytesPerSec = 0
  appUpdateState.resumed = false
  appUpdateState.errorText = ''

  inFlightDownload = (async () => {
    try {
      await downloadAppUpdate(release)
      appUpdateState.downloaded = true
      appUpdateState.received = release.size
      appUpdateState.total = release.size
      appUpdateState.speedBytesPerSec = 0
      appUpdateState.phase = 'ready'
    } catch (error) {
      const msg = errMsg(error, '下载新版本失败')
      if (msg.includes('已取消')) {
        appUpdateState.phase = 'available'
        appUpdateState.errorText = ''
      } else {
        appUpdateState.phase = 'error'
        appUpdateState.errorText = msg
      }
    } finally {
      inFlightDownload = null
    }
  })()

  return inFlightDownload
}

export async function triggerInstallReadyUpdate(): Promise<void> {
  const release = appUpdateState.release
  if (!release) throw new Error('没有可安装的新版本')
  appUpdateState.phase = 'installing'
  appUpdateState.errorText = ''
  try {
    await installDownloadedUpdate(release.version)
  } catch (error) {
    appUpdateState.phase = 'error'
    appUpdateState.errorText = errMsg(error, '启动安装程序失败')
    throw error
  }
}

export async function retryUpdateFlow(hostVersion?: string): Promise<void> {
  await clearUpdateAttempt().catch(() => {})
  appUpdateState.previousAttemptFailed = false
  appUpdateState.errorText = ''
  if (appUpdateState.phase === 'error' || appUpdateState.phase === 'missing' || appUpdateState.phase === 'yanked') {
    appUpdateState.phase = 'idle'
  }
  await runUpdateCheck({ hostVersion, autoDownload: true, silentErrors: false })
}

// ── 兼容旧版离线导入函数（保留类型与能力） ──
export async function getHostUpdateState(): Promise<ClientUpdateHostState | null> {
  if (!window.desktop?.getHostUpdateState) return null
  return await window.desktop.getHostUpdateState()
}

export async function importUpdatePackage(): Promise<ClientUpdateImportResult | null> {
  if (!window.desktop?.importUpdatePackage) throw new Error('当前环境不支持导入安装包')
  return await window.desktop.importUpdatePackage()
}

export async function installHostUpdate(): Promise<void> {
  if (!window.desktop?.installHostUpdate) throw new Error('当前环境不支持升级')
  await window.desktop.installHostUpdate()
}
