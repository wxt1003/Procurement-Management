/**
 * 在线自动升级主进程引擎（VPS 更新后台版）。
 *
 * 架构原则：
 * 1. 全员直连 VPS：
 *    - 主机（本地模式）：查 VPS `/api/v1/releases/latest` 获取最新版本，支持强制升级、后台预下载，
 *      以及正常退出程序时检测/完成下载并在关服自动备份后静默安装。
 *    - 远程客户端（远程模式）：绝不抢跑超过主机版本；先取得主机当前版本 `serverVersion`，
 *      若 `serverVersion > currentVersion`，直接向 VPS 查精确版本 `/api/v1/releases/{serverVersion}` 并下载。
 * 2. 四重安全防线：
 *    - 仅允许 HTTPS 更新地址（本地开发/测试放行 127.0.0.1 / localhost），且禁用重定向防密钥泄漏；
 *    - Ed25519 离线数字签名验签（私钥仅在开发机，下载前与下载后各验一次）；
 *    - SHA-512 字节级校验；
 *    - Windows PE 版本资源校验（ProductName === 'AIO DataCenter' 且 ProductVersion 匹配）。
 * 3. 支持 HTTP Range 断点续传、下载取消、速率回报、以及持久化防死循环记录。
 * 4. 关服备份安全：所有安装都在 `main.ts` 的 `before-quit` 中等待 `apiServer.close()`（含 SQLite 关服自动备份）
 *    完成后才拉起安装程序。主动点「立即升级」传 `/S --updated --force-run`（装完重启）；
 *    主机正常关闭退出时的静默升级传 `/S --updated`（静默装完不强行弹窗）。
 */
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  assertInstaller,
  compareVersions,
  hashFile,
  importUpdatePackage,
  installerPath,
  readUpdatePackage,
} from '../backend/clientUpdate'
import { CONNECTION_PASSWORD_HEADER } from '../backend/connectionAuth'
import {
  CLIENT_UPDATE_CHANNELS,
  type ClientUpdateHostState,
  type ClientUpdateImportResult,
  type ClientUpdateProgress,
  type UpdateChannel,
  type UpdateCheckRequest,
  type UpdateCheckResult,
  type UpdaterRuntimeStatus,
  type VpsReleaseInfo,
} from './remoteConfigContract'

export const DEFAULT_UPDATE_SERVER_URL = 'https://evoxt.tilemaster.buzz/updater'
export const DEFAULT_UPDATE_CLIENT_KEY = 'tHhw-Qb1t3FfHlkhPkKEY5dqFqLZBQSb7GWxmdP8SRM'
export const DEFAULT_ED25519_PUBLIC_KEY = 'P76ZDu2MkRhMMPzFHs4Ag5oAWXVpHvv6g36HlZe/9vQ='
export const DEFAULT_UPDATE_CHANNEL: UpdateChannel = 'stable'

const VERSION_RE = /^\d+\.\d+\.\d+$/
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
const CHECK_TIMEOUT_MS = 8_000
const EXIT_CHECK_TIMEOUT_MS = 3_500
const DOWNLOAD_CONNECT_TIMEOUT_MS = 20_000
const DOWNLOAD_STALL_TIMEOUT_MS = 45_000
const EXIT_CHECK_CACHE_TTL_MS = 60_000

export interface ClientUpdaterOptions {
  getMainWindow: () => BrowserWindow | null
  /** 本进程是否是主机（启动了本机数据服务） */
  isHost: () => boolean
  /** 远程模式下的主机 API 地址 */
  getRemoteApiBaseUrl: () => string
  getConnectionPassword?: () => string
  /** 可选覆盖 VPS 更新服务器地址（默认指向 BUILTIN / 环境变量） */
  getUpdateServerUrl?: () => string
  getUpdateChannel?: () => UpdateChannel
  getUpdateClientKey?: () => string
  getEd25519PublicKey?: () => string
  /** 退出软件（走正常的关服、备份流程） */
  quit: () => void
  /** 仅在测试中用于禁用退出时的可视化进度窗 */
  disableExitWindow?: boolean
}

interface PendingInstall {
  filePath: string
  version: string
  /** true: 装完立即重开软件（主动升级/强更）；false: 静默装完保持退出（主机正常关闭时升级） */
  relaunch: boolean
}

interface DownloadedInstaller {
  version: string
  filePath: string
  key: string
  size: number
  sha512: string
  signature: string
  forceUpdate: boolean
}

interface ActiveDownload {
  key: string
  version: string
  controller: AbortController
  promise: Promise<void>
}

interface PersistedUpdaterState {
  clientId: string
  lastAttemptVersion?: string
  lastAttemptAt?: string
}

interface PartMeta {
  version: string
  size: number
  sha512: string
}

let registeredOptions: ClientUpdaterOptions | null = null
let pendingInstaller: PendingInstall | null = null
let downloadedInstaller: DownloadedInstaller | null = null
let activeDownload: ActiveDownload | null = null
let lastCheckResult: UpdateCheckResult | null = null
let lastCheckAtMs = 0
let progressListeners = new Set<(progress: ClientUpdateProgress) => void>()

export function resolveUpdatesDir() {
  return path.join(app.getPath('userData'), 'client-updates')
}

function resolveDownloadTempDir() {
  return path.join(app.getPath('temp'), 'aio-datacenter-update')
}

function resolveStateFilePath() {
  return path.join(app.getPath('userData'), 'updater-state.json')
}

export function normalizeUpdateServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) throw new Error('更新服务器地址未配置')
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('更新服务器地址格式无效')
  }
  const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error('为保证升级安全，更新服务器必须使用 HTTPS 协议')
  }
  return trimmed
}

export function buildSignaturePayload(version: string, size: number, sha512: string): Buffer {
  return Buffer.from(`AIO-UPDATE-V1\n${version}\n${size}\n${sha512}`, 'utf8')
}

export function parseEd25519PublicKey(raw: string): crypto.KeyObject {
  const text = raw.trim()
  if (!text) throw new Error('未配置更新验签公钥')
  if (text.includes('BEGIN PUBLIC KEY')) {
    return crypto.createPublicKey(text)
  }
  const decoded = Buffer.from(text, 'base64')
  if (decoded.length === 32) {
    return crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, decoded]),
      format: 'der',
      type: 'spki',
    })
  }
  return crypto.createPublicKey({ key: decoded, format: 'der', type: 'spki' })
}

export function verifyReleaseSignature(
  publicKeyRaw: string,
  version: string,
  size: number,
  sha512: string,
  signatureB64: string,
): boolean {
  const cleaned = signatureB64.trim()
  if (!cleaned) return false
  const sig = Buffer.from(cleaned, 'base64')
  if (sig.length !== 64) return false
  try {
    const key = parseEd25519PublicKey(publicKeyRaw)
    return crypto.verify(null, buildSignaturePayload(version, size, sha512), key, sig)
  } catch {
    return false
  }
}

function getEffectiveConfig(options: ClientUpdaterOptions) {
  const serverUrl = normalizeUpdateServerUrl(
    options.getUpdateServerUrl?.()
    || process.env.AIO_UPDATE_SERVER_URL
    || DEFAULT_UPDATE_SERVER_URL,
  )
  const rawChannel = (options.getUpdateChannel?.() || process.env.AIO_UPDATE_CHANNEL || DEFAULT_UPDATE_CHANNEL).trim().toLowerCase()
  const channel: UpdateChannel = rawChannel === 'beta' ? 'beta' : 'stable'
  const clientKey = (options.getUpdateClientKey?.() ?? process.env.AIO_UPDATE_CLIENT_KEY ?? DEFAULT_UPDATE_CLIENT_KEY).trim()
  const publicKey = (options.getEd25519PublicKey?.() ?? process.env.AIO_UPDATE_PUBLIC_KEY ?? DEFAULT_ED25519_PUBLIC_KEY).trim()
  return { serverUrl, channel, clientKey, publicKey }
}

function readPersistedState(): PersistedUpdaterState {
  const filePath = resolveStateFilePath()
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PersistedUpdaterState>
    if (typeof parsed.clientId === 'string' && parsed.clientId.trim()) {
      return {
        clientId: parsed.clientId.trim(),
        lastAttemptVersion: typeof parsed.lastAttemptVersion === 'string' ? parsed.lastAttemptVersion : undefined,
        lastAttemptAt: typeof parsed.lastAttemptAt === 'string' ? parsed.lastAttemptAt : undefined,
      }
    }
  } catch {
    // 首次启动或文件损坏时重建
  }
  const fresh: PersistedUpdaterState = { clientId: crypto.randomUUID() }
  writePersistedState(fresh)
  return fresh
}

function writePersistedState(state: PersistedUpdaterState) {
  try {
    const filePath = resolveStateFilePath()
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    const tmp = `${filePath}.tmp`
    fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    fs.renameSync(tmp, filePath)
  } catch (error) {
    console.error('[update] persist state failed:', error)
  }
}

function syncAttemptStateWithCurrentVersion(): PersistedUpdaterState {
  const state = readPersistedState()
  const current = app.getVersion()
  if (state.lastAttemptVersion && VERSION_RE.test(state.lastAttemptVersion) && VERSION_RE.test(current)) {
    if (compareVersions(current, state.lastAttemptVersion) >= 0) {
      delete state.lastAttemptVersion
      delete state.lastAttemptAt
      writePersistedState(state)
    }
  }
  return state
}

function recordInstallAttempt(version: string) {
  const state = readPersistedState()
  state.lastAttemptVersion = version
  state.lastAttemptAt = new Date().toISOString()
  writePersistedState(state)
}

function clearInstallAttempt() {
  const state = readPersistedState()
  delete state.lastAttemptVersion
  delete state.lastAttemptAt
  writePersistedState(state)
}

function appendUpdateLog(entry: Record<string, unknown>): string {
  try {
    const dir = resolveUpdatesDir()
    fs.mkdirSync(dir, { recursive: true })
    const filePath = path.join(dir, 'update.log')
    fs.appendFileSync(filePath, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`, 'utf8')
    return filePath
  } catch (logError) {
    console.error('[update] write failure log failed:', logError)
    return ''
  }
}

function emitProgress(options: ClientUpdaterOptions, progress: ClientUpdateProgress) {
  try {
    const win = options.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(CLIENT_UPDATE_CHANNELS.onProgress, progress)
    }
  } catch {
    // 窗口已销毁时忽略
  }
  for (const listener of progressListeners) {
    try { listener(progress) } catch { /* ignore */ }
  }
}

function assertValidReleaseMetadata(release: VpsReleaseInfo, publicKey: string) {
  if (!release || typeof release.version !== 'string' || !VERSION_RE.test(release.version)) {
    throw new Error('服务端返回的版本号格式无效')
  }
  if (!Number.isInteger(release.size) || release.size <= 0) {
    throw new Error('服务端返回的安装包大小无效')
  }
  if (typeof release.sha512 !== 'string' || !release.sha512.trim()) {
    throw new Error('服务端缺少安装包校验摘要（SHA-512）')
  }
  if (publicKey) {
    if (typeof release.signature !== 'string' || !release.signature.trim()) {
      throw new Error('服务端返回的更新元数据缺少 Ed25519 数字签名')
    }
    if (!verifyReleaseSignature(publicKey, release.version, release.size, release.sha512, release.signature)) {
      throw new Error('更新包数字签名校验失败，已中止升级以保护系统安全')
    }
  }
}

function makeDownloadKey(serverUrl: string, release: Pick<VpsReleaseInfo, 'version' | 'sha512' | 'size'>): string {
  return JSON.stringify([serverUrl, release.version, release.sha512, release.size])
}

async function hasVerifiedLocalInstaller(serverUrl: string, release: VpsReleaseInfo, publicKey: string): Promise<boolean> {
  const key = makeDownloadKey(serverUrl, release)
  if (downloadedInstaller?.key === key && fs.existsSync(downloadedInstaller.filePath)) {
    return true
  }
  const filePath = path.join(resolveDownloadTempDir(), `AIO DataCenter-${release.version}-Setup.exe`)
  if (!fs.existsSync(filePath)) return false
  try {
    const stat = fs.statSync(filePath)
    if (stat.size !== release.size) return false
    const actualSha512 = await hashFile(filePath)
    if (actualSha512 !== release.sha512) return false
    const detectedVer = assertInstaller(filePath)
    if (detectedVer !== release.version) return false
    if (publicKey && !verifyReleaseSignature(publicKey, release.version, stat.size, actualSha512, release.signature)) {
      return false
    }
    downloadedInstaller = {
      version: release.version,
      filePath,
      key,
      size: release.size,
      sha512: release.sha512,
      signature: release.signature,
      forceUpdate: release.forceUpdate,
    }
    return true
  } catch {
    return false
  }
}

async function fetchRemoteHostVersion(options: ClientUpdaterOptions, timeoutMs: number): Promise<string> {
  const remoteBase = options.getRemoteApiBaseUrl()
  if (!remoteBase) return ''
  const password = options.getConnectionPassword?.()
  const response = await fetch(`${remoteBase}/api/health`, {
    headers: password ? { [CONNECTION_PASSWORD_HEADER]: password } : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) return ''
  const payload = await response.json().catch(() => null) as { ok?: boolean, data?: { version?: unknown } } | null
  return payload?.ok && typeof payload.data?.version === 'string' ? payload.data.version.trim() : ''
}

function parseVpsRelease(raw: any): VpsReleaseInfo | null {
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.version !== 'string') return null
  return {
    version: raw.version.trim(),
    channel: raw.channel === 'beta' ? 'beta' : 'stable',
    platform: typeof raw.platform === 'string' ? raw.platform : 'win-x64',
    fileName: typeof raw.fileName === 'string' ? raw.fileName : `AIO DataCenter-Windows-${raw.version}-Setup.exe`,
    size: Number(raw.size),
    sha512: String(raw.sha512 ?? '').trim(),
    signature: String(raw.signature ?? '').trim(),
    releaseNotes: typeof raw.releaseNotes === 'string' ? raw.releaseNotes : '',
    forceUpdate: Boolean(raw.forceUpdate),
    minSupportedVersion: typeof raw.minSupportedVersion === 'string' && raw.minSupportedVersion.trim()
      ? raw.minSupportedVersion.trim()
      : null,
    publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : null,
    downloadPath: typeof raw.downloadPath === 'string' && raw.downloadPath.startsWith('/')
      ? raw.downloadPath
      : `/api/v1/releases/${raw.version.trim()}/download`,
  }
}

export async function checkForUpdates(
  options: ClientUpdaterOptions,
  request: UpdateCheckRequest = {},
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<UpdateCheckResult> {
  const { serverUrl, channel, clientKey, publicKey } = getEffectiveConfig(options)
  const state = syncAttemptStateWithCurrentVersion()
  const currentVersion = app.getVersion()
  const isHost = options.isHost()
  const checkedAt = new Date().toISOString()
  const headers: Record<string, string> = {}
  if (clientKey) headers['X-Update-Key'] = clientKey

  if (isHost) {
    const query = new URLSearchParams({
      channel,
      platform: 'win-x64',
      current: currentVersion,
      role: 'host',
      clientId: state.clientId,
    })
    const response = await fetch(`${serverUrl}/api/v1/releases/latest?${query.toString()}`, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
    const payload = await response.json().catch(() => null) as {
      ok?: boolean
      data?: { hasUpdate?: boolean, forceUpdate?: boolean, installOnExit?: boolean, latest?: unknown }
      error?: { message?: string }
    } | null
    if (!response.ok || !payload?.ok || !payload.data) {
      throw new Error(payload?.error?.message || `检查更新失败（HTTP ${response.status}）`)
    }

    const latest = parseVpsRelease(payload.data.latest)
    const hasUpdate = Boolean(
      payload.data.hasUpdate
      && latest
      && VERSION_RE.test(latest.version)
      && compareVersions(latest.version, currentVersion) > 0,
    )
    if (hasUpdate && latest) {
      assertValidReleaseMetadata(latest, publicKey)
    }
    const downloaded = hasUpdate && latest ? await hasVerifiedLocalInstaller(serverUrl, latest, publicKey) : false
    const result: UpdateCheckResult = {
      role: 'host',
      currentVersion,
      hostVersion: '',
      hasUpdate,
      forceUpdate: hasUpdate && Boolean(payload.data.forceUpdate),
      installOnExit: hasUpdate && payload.data.installOnExit !== false,
      aheadOfHost: false,
      yanked: false,
      release: hasUpdate ? latest : null,
      downloaded,
      previousAttemptFailed: Boolean(hasUpdate && latest && state.lastAttemptVersion === latest.version),
      checkedAt,
    }
    lastCheckResult = result
    lastCheckAtMs = Date.now()
    return result
  }

  // 远程客户端：严格跟随主机版本，绝不抢跑
  const hostVersion = (request.hostVersion?.trim() || await fetchRemoteHostVersion(options, timeoutMs)).trim()
  if (!hostVersion || !VERSION_RE.test(hostVersion) || hostVersion === currentVersion) {
    const result: UpdateCheckResult = {
      role: 'remote',
      currentVersion,
      hostVersion,
      hasUpdate: false,
      forceUpdate: false,
      installOnExit: false,
      aheadOfHost: false,
      yanked: false,
      release: null,
      downloaded: false,
      previousAttemptFailed: false,
      checkedAt,
    }
    lastCheckResult = result
    lastCheckAtMs = Date.now()
    return result
  }

  if (compareVersions(hostVersion, currentVersion) < 0) {
    const result: UpdateCheckResult = {
      role: 'remote',
      currentVersion,
      hostVersion,
      hasUpdate: false,
      forceUpdate: false,
      installOnExit: false,
      aheadOfHost: true,
      yanked: false,
      release: null,
      downloaded: false,
      previousAttemptFailed: false,
      checkedAt,
    }
    lastCheckResult = result
    lastCheckAtMs = Date.now()
    return result
  }

  // hostVersion > currentVersion：向 VPS 查询该精确版本号
  const query = new URLSearchParams({
    platform: 'win-x64',
    current: currentVersion,
    role: 'remote',
    clientId: state.clientId,
  })
  const response = await fetch(`${serverUrl}/api/v1/releases/${encodeURIComponent(hostVersion)}?${query.toString()}`, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  })
  const payload = await response.json().catch(() => null) as {
    ok?: boolean
    data?: { release?: unknown }
    error?: { code?: string, message?: string }
  } | null

  if (response.status === 410 || payload?.error?.code === 'RELEASE_YANKED') {
    const result: UpdateCheckResult = {
      role: 'remote',
      currentVersion,
      hostVersion,
      hasUpdate: true,
      forceUpdate: true,
      installOnExit: false,
      aheadOfHost: false,
      yanked: true,
      release: null,
      downloaded: false,
      previousAttemptFailed: false,
      checkedAt,
    }
    lastCheckResult = result
    lastCheckAtMs = Date.now()
    return result
  }

  if (response.status === 404 || payload?.error?.code === 'RELEASE_NOT_FOUND') {
    const result: UpdateCheckResult = {
      role: 'remote',
      currentVersion,
      hostVersion,
      hasUpdate: true,
      forceUpdate: true,
      installOnExit: false,
      aheadOfHost: false,
      yanked: false,
      release: null,
      downloaded: false,
      previousAttemptFailed: false,
      checkedAt,
    }
    lastCheckResult = result
    lastCheckAtMs = Date.now()
    return result
  }

  if (!response.ok || !payload?.ok || !payload.data) {
    throw new Error(payload?.error?.message || `查询更新版本失败（HTTP ${response.status}）`)
  }

  const release = parseVpsRelease(payload.data.release)
  if (!release || release.version !== hostVersion) {
    throw new Error(`更新服务器返回的版本号与主机版本 ${hostVersion} 不一致`)
  }
  assertValidReleaseMetadata(release, publicKey)
  const downloaded = await hasVerifiedLocalInstaller(serverUrl, release, publicKey)
  const result: UpdateCheckResult = {
    role: 'remote',
    currentVersion,
    hostVersion,
    hasUpdate: true,
    forceUpdate: true,
    installOnExit: false,
    aheadOfHost: false,
    yanked: false,
    release,
    downloaded,
    previousAttemptFailed: state.lastAttemptVersion === release.version,
    checkedAt,
  }
  lastCheckResult = result
  lastCheckAtMs = Date.now()
  return result
}

function readPartMeta(partMetaPath: string): PartMeta | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(partMetaPath, 'utf8')) as Partial<PartMeta>
    if (typeof parsed.version === 'string' && typeof parsed.sha512 === 'string' && typeof parsed.size === 'number') {
      return { version: parsed.version, size: parsed.size, sha512: parsed.sha512 }
    }
  } catch {
    // ignore
  }
  return null
}

function cleanupOldTempInstallers(dir: string, keepFileName: string) {
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name === keepFileName || name === `${keepFileName}.downloading` || name === `${keepFileName}.part.json`) continue
      if (/^AIO DataCenter-.*\.exe(\.downloading|\.part\.json)?$/i.test(name)) {
        try { fs.rmSync(path.join(dir, name), { force: true }) } catch { /* ignore */ }
      }
    }
  } catch {
    // ignore
  }
}

async function performDownload(
  options: ClientUpdaterOptions,
  release: VpsReleaseInfo,
  key: string,
  controller: AbortController,
): Promise<void> {
  const { serverUrl, clientKey, publicKey } = getEffectiveConfig(options)
  assertValidReleaseMetadata(release, publicKey)

  const dir = resolveDownloadTempDir()
  fs.mkdirSync(dir, { recursive: true })
  const fileName = `AIO DataCenter-${release.version}-Setup.exe`
  const filePath = path.join(dir, fileName)
  const temp = `${filePath}.downloading`
  const partMetaPath = `${filePath}.part.json`

  if (
    (downloadedInstaller?.key === key && fs.existsSync(downloadedInstaller.filePath))
    || (fs.existsSync(filePath) && await hasVerifiedLocalInstaller(serverUrl, release, publicKey))
  ) {
    emitProgress(options, {
      version: release.version,
      received: release.size,
      total: release.size,
      speedBytesPerSec: 0,
      resumed: false,
    })
    return
  }

  const state = readPersistedState()
  const query = new URLSearchParams({
    platform: release.platform || 'win-x64',
    current: app.getVersion(),
    role: options.isHost() ? 'host' : 'remote',
    clientId: state.clientId,
  })
  const downloadPath = release.downloadPath.startsWith('/')
    ? release.downloadPath
    : `/api/v1/releases/${encodeURIComponent(release.version)}/download`
  const downloadUrl = `${serverUrl}${downloadPath}?${query.toString()}`

  let attempt = 0
  while (attempt < 2) {
    attempt += 1
    let offset = 0
    if (fs.existsSync(temp)) {
      const part = readPartMeta(partMetaPath)
      const stat = fs.statSync(temp)
      if (part && part.version === release.version && part.size === release.size && part.sha512 === release.sha512) {
        offset = stat.size
      } else {
        fs.rmSync(temp, { force: true })
        fs.rmSync(partMetaPath, { force: true })
      }
    }

    // 已经落盘到完整字节数时，直接跳过网络下载进入校验
    if (offset === release.size) {
      break
    }
    if (offset > release.size) {
      fs.rmSync(temp, { force: true })
      fs.rmSync(partMetaPath, { force: true })
      offset = 0
    }

    const headers: Record<string, string> = {}
    if (clientKey) headers['X-Update-Key'] = clientKey
    if (offset > 0) headers['Range'] = `bytes=${offset}-`

    const connectTimer = setTimeout(() => controller.abort(new Error('连接更新服务器超时')), DOWNLOAD_CONNECT_TIMEOUT_MS)
    let response: Response
    try {
      response = await fetch(downloadUrl, {
        headers,
        redirect: 'error',
        signal: controller.signal,
      })
    } finally {
      clearTimeout(connectTimer)
    }

    if (response.status === 416 && offset > 0) {
      fs.rmSync(temp, { force: true })
      fs.rmSync(partMetaPath, { force: true })
      continue
    }

    if (response.status === 410) {
      throw new Error(`版本 ${release.version} 已被更新服务器撤回，无法下载`)
    }
    if (!response.ok || !response.body) {
      throw new Error(`从更新服务器下载失败（HTTP ${response.status}）`)
    }

    let resumed = false
    let writeFlags: 'w' | 'a' = 'w'
    let received = 0
    if (offset > 0 && response.status === 206) {
      const contentRange = response.headers.get('content-range') || ''
      if (contentRange.startsWith(`bytes ${offset}-`)) {
        resumed = true
        writeFlags = 'a'
        received = offset
      }
    }

    fs.writeFileSync(partMetaPath, JSON.stringify({ version: release.version, size: release.size, sha512: release.sha512 }), 'utf8')

    const total = release.size
    let bytesSinceStart = 0
    const startedAt = Date.now()
    let lastSent = 0
    let stallTimer: ReturnType<typeof setTimeout> | null = null
    const resetStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        controller.abort(new Error('下载长时间无响应，请重试（已保留进度支持断点续传）'))
      }, DOWNLOAD_STALL_TIMEOUT_MS)
    }

    emitProgress(options, { version: release.version, received, total, speedBytesPerSec: 0, resumed })
    resetStallTimer()
    const body = Readable.fromWeb(response.body as any)
    body.on('data', (chunk: Buffer) => {
      received += chunk.length
      bytesSinceStart += chunk.length
      resetStallTimer()
      const now = Date.now()
      if (now - lastSent < 200 && received < total) return
      lastSent = now
      const elapsedSec = Math.max(0.2, (now - startedAt) / 1000)
      emitProgress(options, {
        version: release.version,
        received,
        total,
        speedBytesPerSec: Math.round(bytesSinceStart / elapsedSec),
        resumed,
      })
    })

    try {
      await pipeline(body, fs.createWriteStream(temp, { flags: writeFlags }))
    } catch (error) {
      if (controller.signal.aborted) {
        const reason = controller.signal.reason
        if (reason instanceof Error) throw reason
        throw new Error('下载已取消')
      }
      throw error
    } finally {
      if (stallTimer) clearTimeout(stallTimer)
    }
    break
  }

  // 下载完成后执行四重校验：字节大小 + SHA-512 + PE 版本资源 + Ed25519 签名
  const actualSize = fs.statSync(temp).size
  if (actualSize !== release.size) {
    fs.rmSync(temp, { force: true })
    fs.rmSync(partMetaPath, { force: true })
    throw new Error('下载的安装包大小不一致，请重试')
  }
  const actualSha512 = await hashFile(temp)
  if (actualSha512 !== release.sha512) {
    fs.rmSync(temp, { force: true })
    fs.rmSync(partMetaPath, { force: true })
    throw new Error('下载的安装包校验不通过（SHA-512 不匹配），请重试')
  }
  const detectedVersion = assertInstaller(temp)
  if (detectedVersion !== release.version) {
    fs.rmSync(temp, { force: true })
    fs.rmSync(partMetaPath, { force: true })
    throw new Error(`下载的安装包是 ${detectedVersion}，不是期望的 ${release.version}`)
  }
  if (publicKey && !verifyReleaseSignature(publicKey, detectedVersion, actualSize, actualSha512, release.signature)) {
    fs.rmSync(temp, { force: true })
    fs.rmSync(partMetaPath, { force: true })
    throw new Error('安装包数字签名校验失败，已删除文件以保护系统安全')
  }

  fs.rmSync(filePath, { force: true })
  fs.renameSync(temp, filePath)
  fs.rmSync(partMetaPath, { force: true })
  cleanupOldTempInstallers(dir, fileName)

  downloadedInstaller = {
    version: detectedVersion,
    filePath,
    key,
    size: actualSize,
    sha512: actualSha512,
    signature: release.signature,
    forceUpdate: release.forceUpdate,
  }
  if (lastCheckResult?.release?.version === detectedVersion) {
    lastCheckResult = { ...lastCheckResult, downloaded: true }
  }
  emitProgress(options, {
    version: detectedVersion,
    received: actualSize,
    total: actualSize,
    speedBytesPerSec: 0,
    resumed: false,
  })
}

export async function downloadRelease(options: ClientUpdaterOptions, release: VpsReleaseInfo): Promise<void> {
  const { serverUrl } = getEffectiveConfig(options)
  if (!release || typeof release.version !== 'string' || !VERSION_RE.test(release.version) || typeof release.sha512 !== 'string') {
    throw new Error('升级参数不完整')
  }
  const key = makeDownloadKey(serverUrl, release)
  while (activeDownload) {
    const active = activeDownload
    if (active.key === key) return active.promise
    await active.promise.catch(() => {})
  }
  if (downloadedInstaller?.key === key && fs.existsSync(downloadedInstaller.filePath)) return

  const controller = new AbortController()
  const promise = performDownload(options, release, key, controller).finally(() => {
    if (activeDownload?.controller === controller) activeDownload = null
  })
  activeDownload = { key, version: release.version, controller, promise }
  await promise
}

function scheduleInstall(filePath: string, version: string, relaunch: boolean, quit?: () => void) {
  if (!fs.existsSync(filePath)) throw new Error('安装包不见了，请重新下载')
  pendingInstaller = { filePath, version, relaunch }
  quit?.()
}

function createExitProgressWindow(version: string, onSkip: () => void): {
  update: (progress: ClientUpdateProgress) => void
  close: () => void
} {
  if (typeof BrowserWindow !== 'function') {
    return { update: () => {}, close: () => {} }
  }
  let closed = false
  const win = new BrowserWindow({
    width: 420,
    height: 176,
    resizable: false,
    minimizable: false,
    maximizable: false,
    frame: false,
    alwaysOnTop: true,
    center: true,
    show: true,
    title: '正在更新 AIO DataCenter',
    backgroundColor: '#f5f7fa',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  })

  const html = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 18px 20px; font-family: "Segoe UI", "Microsoft YaHei", sans-serif; background: #f5f7fa; color: #1f2937; border: 1px solid #d1d5db; height: 100vh; display: flex; flex-direction: column; justify-content: space-between; user-select: none; }
  .title { font-size: 14px; font-weight: 600; margin: 0 0 6px; }
  .desc { font-size: 12px; color: #4b5563; margin: 0; }
  .bar { width: 100%; height: 6px; border-radius: 99px; background: #e5e7eb; overflow: hidden; margin: 12px 0 8px; }
  .fill { height: 100%; width: 0%; background: #0f6cbd; transition: width 180ms ease; }
  .foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .stat { font-size: 12px; color: #6b7280; font-variant-numeric: tabular-nums; }
  button { height: 28px; padding: 0 12px; border-radius: 6px; border: 1px solid #d1d5db; background: #ffffff; color: #374151; font-size: 12px; cursor: pointer; }
  button:hover { background: #f3f4f6; }
</style></head>
<body>
  <div>
    <p class="title">检测到新版本 v${version}，正在下载更新…</p>
    <p class="desc">数据服务已安全关闭并完成备份，下载完成后将自动静默升级。</p>
    <div class="bar"><div id="fill" class="fill"></div></div>
  </div>
  <div class="foot">
    <span id="stat" class="stat">正在连接更新服务器…</span>
    <button id="skip" type="button">跳过并退出</button>
  </div>
  <script>
    document.getElementById('skip').addEventListener('click', () => window.close());
  </script>
</body></html>`

  win.on('closed', () => {
    if (!closed) {
      closed = true
      onSkip()
    }
  })
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {})

  const formatMb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return {
    update: (p: ClientUpdateProgress) => {
      if (closed || win.isDestroyed()) return
      const pct = p.total > 0 ? Math.min(100, Math.round((p.received / p.total) * 100)) : 0
      const speed = p.speedBytesPerSec > 0 ? ` · ${formatMb(p.speedBytesPerSec)}/s` : ''
      const text = `${pct}%（${formatMb(p.received)} / ${formatMb(p.total)}${speed}）`
      void win.webContents.executeJavaScript(
        `document.getElementById('fill').style.width='${pct}%';document.getElementById('stat').textContent=${JSON.stringify(text)};`,
      ).catch(() => {})
    },
    close: () => {
      if (closed) return
      closed = true
      if (!win.isDestroyed()) win.close()
    },
  }
}

/**
 * 主机退出程序时的自动升级钩子（由 main.ts 在 apiServer.close() 关服备份完成后调用）：
 * - 若已有用户主动触发的 pendingInstaller，直接放行；
 * - 若当前主机后台已预下载好新版，立即排入静默安装（不重开窗口）；
 * - 若尚未下载，快速向 VPS 探测一次（3.5s 超时，断网不卡退出）；检测到新版本则下载完成后静默安装。
 */
export async function prepareHostExitUpdate(): Promise<void> {
  if (pendingInstaller || !registeredOptions) return
  if (!registeredOptions.isHost()) return

  const options = registeredOptions
  const currentVersion = app.getVersion()
  const state = syncAttemptStateWithCurrentVersion()

  // 1. 后台已经下好并校验通过：0 等待直接安排退出后静默安装
  if (
    downloadedInstaller
    && fs.existsSync(downloadedInstaller.filePath)
    && compareVersions(downloadedInstaller.version, currentVersion) > 0
    && state.lastAttemptVersion !== downloadedInstaller.version
  ) {
    pendingInstaller = {
      filePath: downloadedInstaller.filePath,
      version: downloadedInstaller.version,
      relaunch: false,
    }
    return
  }

  // 2. 没有现成安装包：短超时检查 VPS（或复用最近 60 秒内已查到的结果）
  let check: UpdateCheckResult | null = null
  if (lastCheckResult?.role === 'host' && Date.now() - lastCheckAtMs < EXIT_CHECK_CACHE_TTL_MS) {
    check = lastCheckResult
  } else {
    try {
      check = await checkForUpdates(options, {}, EXIT_CHECK_TIMEOUT_MS)
    } catch (error) {
      console.error('[update] host exit check skipped:', error instanceof Error ? error.message : error)
      return
    }
  }

  if (!check || !check.hasUpdate || !check.installOnExit || !check.release) return
  if (state.lastAttemptVersion === check.release.version) return

  const release = check.release
  let skippedByUser = false
  const progressWin = options.disableExitWindow
    ? { update: () => {}, close: () => {} }
    : createExitProgressWindow(release.version, () => {
        skippedByUser = true
        activeDownload?.controller.abort(new Error('用户跳过本次退出更新'))
      })

  const listener = (p: ClientUpdateProgress) => {
    if (p.version === release.version) progressWin.update(p)
  }
  progressListeners.add(listener)

  try {
    await downloadRelease(options, release)
    if (!skippedByUser && downloadedInstaller && downloadedInstaller.version === release.version && fs.existsSync(downloadedInstaller.filePath)) {
      pendingInstaller = {
        filePath: downloadedInstaller.filePath,
        version: downloadedInstaller.version,
        relaunch: false,
      }
    }
  } catch (error) {
    if (!skippedByUser) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('[update] host exit download failed:', message)
      appendUpdateLog({ stage: 'host-exit-download', version: release.version, message })
    }
  } finally {
    progressListeners.delete(listener)
    progressWin.close()
  }
}

/** main.ts 在数据服务关掉并执行完 prepareHostExitUpdate 后调用。 */
export async function launchPendingInstaller(): Promise<void> {
  if (!pendingInstaller) return
  const pending = pendingInstaller
  pendingInstaller = null
  recordInstallAttempt(pending.version)

  const args = pending.relaunch
    ? ['/S', '--updated', '--force-run']
    : ['/S', '--updated']

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(pending.filePath, args, { detached: true, stdio: 'ignore' })
      child.once('error', reject)
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    })
  } catch (error) {
    console.error('[update] launch installer failed:', error)
    const message = error instanceof Error ? error.message : String(error)
    const logPath = appendUpdateLog({
      stage: 'launch-installer',
      version: pending.version,
      file: pending.filePath,
      relaunch: pending.relaunch,
      message,
      code: (error as NodeJS.ErrnoException | null)?.code,
      stack: error instanceof Error ? error.stack : undefined,
    })
    dialog.showErrorBox('自动升级启动失败', [
      `未能启动新版本安装程序：${message}`,
      `请关闭软件后手动运行安装包：\n${pending.filePath}`,
      ...(logPath ? [`错误日志：\n${logPath}`] : []),
    ].join('\n\n'))
  }
}

export function registerClientUpdateIpc(options: ClientUpdaterOptions) {
  registeredOptions = options

  const hostState = (): ClientUpdateHostState => ({
    isHost: options.isHost(),
    currentVersion: app.getVersion(),
    package: options.isHost() ? readUpdatePackage(resolveUpdatesDir()) : null,
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.getStatus, (): UpdaterRuntimeStatus => {
    const { serverUrl, channel } = getEffectiveConfig(options)
    const state = syncAttemptStateWithCurrentVersion()
    return {
      isHost: options.isHost(),
      currentVersion: app.getVersion(),
      updateServerUrl: serverUrl,
      channel,
      downloadedVersion: downloadedInstaller && fs.existsSync(downloadedInstaller.filePath)
        ? downloadedInstaller.version
        : null,
      lastAttemptVersion: state.lastAttemptVersion ?? null,
    }
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.check, async (_event, raw?: unknown): Promise<UpdateCheckResult> => {
    const req = (raw && typeof raw === 'object' ? raw : {}) as UpdateCheckRequest
    return await checkForUpdates(options, req)
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.download, async (_event, raw: unknown): Promise<void> => {
    const release = parseVpsRelease(raw)
    if (!release) throw new Error('升级参数不完整')
    await downloadRelease(options, release)
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.cancelDownload, () => {
    activeDownload?.controller.abort(new Error('下载已取消'))
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.installDownloaded, (_event, rawVersion: unknown) => {
    const version = String(rawVersion ?? '').trim()
    if (!downloadedInstaller || downloadedInstaller.version !== version) {
      throw new Error('安装包还没下载完成')
    }
    scheduleInstall(downloadedInstaller.filePath, downloadedInstaller.version, true, options.quit)
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.clearAttempt, () => {
    clearInstallAttempt()
  })

  // 兼容旧版主机离线导入应急通道
  ipcMain.handle(CLIENT_UPDATE_CHANNELS.hostState, () => hostState())

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.importPackage, async (): Promise<ClientUpdateImportResult | null> => {
    if (!options.isHost()) throw new Error('只有运行数据服务的主机才能导入安装包')
    const win = options.getMainWindow()
    const dialogOptions: Electron.OpenDialogOptions = {
      title: '选择新版本安装包',
      defaultPath: app.getPath('downloads'),
      filters: [{ name: '安装程序', extensions: ['exe'] }],
      properties: ['openFile'],
    }
    const result = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
    if (result.canceled || result.filePaths.length === 0) return null

    const source = result.filePaths[0]
    const version = assertInstaller(source)
    const current = app.getVersion()
    if (compareVersions(version, current) < 0) {
      throw new Error(`安装包是 ${version}，比本机的 ${current} 旧，不能导入`)
    }
    const pkg = await importUpdatePackage(resolveUpdatesDir(), source)
    return { state: hostState(), needsInstall: compareVersions(pkg.version, current) > 0 }
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.installHost, () => {
    if (!options.isHost()) throw new Error('本机不是主机')
    const pkg = readUpdatePackage(resolveUpdatesDir())
    if (!pkg || compareVersions(pkg.version, app.getVersion()) <= 0) throw new Error('没有比本机新的安装包')
    scheduleInstall(installerPath(resolveUpdatesDir(), pkg), pkg.version, true, options.quit)
  })
}
