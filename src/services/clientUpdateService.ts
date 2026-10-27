// 自动升级（2026-10-27）：主机导入安装包、客户端从主机下载静默安装。
// 下载、安装都在 Electron 主进程里做（electron/clientUpdater.ts），这里只是把桥接口和查询接口包一层。
import { apiGet } from './api'
import type {
  ClientUpdateDownload,
  ClientUpdateHostState,
  ClientUpdateImportResult,
  ClientUpdatePackage,
} from '../../electron/remoteConfigContract'

export type { ClientUpdateDownload, ClientUpdateHostState, ClientUpdateImportResult, ClientUpdatePackage }

export interface ClientUpdateInfo {
  serverVersion: string
  /** 主机导入的安装包；没导入为 null */
  package: ClientUpdateDownload | null
}

export function getClientUpdateInfo(): Promise<ClientUpdateInfo> {
  return apiGet<ClientUpdateInfo>('/api/client-update', { timeoutMs: 8000 })
}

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

export function canAutoUpdate() {
  return typeof window !== 'undefined' && !!window.desktop?.downloadClientUpdate
}

export async function getHostUpdateState(): Promise<ClientUpdateHostState | null> {
  if (!window.desktop?.getHostUpdateState) return null
  return await window.desktop.getHostUpdateState()
}

/** 弹选择文件框导入；取消返回 null */
export async function importUpdatePackage(): Promise<ClientUpdateImportResult | null> {
  if (!window.desktop?.importUpdatePackage) throw new Error('当前环境不支持导入安装包')
  return await window.desktop.importUpdatePackage()
}

/** 退出软件后用导入的安装包升级本机 */
export async function installHostUpdate(): Promise<void> {
  if (!window.desktop?.installHostUpdate) throw new Error('当前环境不支持升级')
  await window.desktop.installHostUpdate()
}

export async function downloadClientUpdate(expected: ClientUpdateDownload): Promise<void> {
  if (!window.desktop?.downloadClientUpdate) throw new Error('当前环境不支持自动升级')
  await window.desktop.downloadClientUpdate(expected)
}

export async function installDownloadedUpdate(version: string): Promise<void> {
  if (!window.desktop?.installDownloadedUpdate) throw new Error('当前环境不支持自动升级')
  await window.desktop.installDownloadedUpdate(version)
}

export function onClientUpdateProgress(callback: (received: number, total: number) => void): () => void {
  return window.desktop?.onClientUpdateProgress?.(callback) ?? (() => {})
}
