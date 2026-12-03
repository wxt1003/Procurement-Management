import { app, BrowserWindow, Menu, dialog, ipcMain, powerMonitor, screen, session, shell, safeStorage } from 'electron'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { startApiServer, type ApiServerHandle } from '../backend/server'
import {
  BACKUP_DIR_CHANNELS,
  PRINT_ONLY_INFO_CHANNELS,
  LOCAL_API_BASE_URL,
  REMOTE_CONFIG_CHANNELS,
  SCREEN_LOCK_CHANNELS,
  WINDOW_CONTROL_CHANNELS,
  normalizeApiBaseUrl,
  type RemoteConfigSource,
  type RemoteConfigState,
} from './remoteConfigContract'
import { CONNECTION_PASSWORD_HEADER, validateConnectionPassword } from '../backend/connectionAuth'
import { createConnectionCredentials } from './connectionCredentials'
import { registerPrintIpc } from './printIpc'
import { readPrintOnlyInfoFile, savePrintOnlyInfoFile } from './printOnlyInfoFile'
import { registerLegacyWindowIpc } from './legacyWindow'
import { launchPendingInstaller, registerClientUpdateIpc, resolveUpdatesDir } from './clientUpdater'
import { registerDesktopNotificationIpc } from './desktopNotification'
import { applyWindowTheme, initializeWindowTheme, registerWindowThemeIpc, windowBackgroundColor } from './windowTheme'

// Windows 10/11 弹出原生桌面通知前必须声明 AppUserModelId；打包版与 electron-builder.json5 的 appId 一致
if (process.platform === 'win32') {
  app.setAppUserModelId(app.isPackaged ? 'com.cqtile.sys' : process.execPath)
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))

process.env.APP_ROOT = path.join(__dirname, '..')

export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST

let win: BrowserWindow | null
let apiServer: ApiServerHandle | null = null
let localServiceOwned = false
let quitAfterCleanup = false
let quitCleanupStarted = false
let remoteApiBaseUrl = ''
let activeMode: RemoteConfigState['activeMode'] = 'local'
let credentials: ReturnType<typeof createConnectionCredentials>
let activeConnectionPassword = ''

Menu.setApplicationMenu(null)

function createWindow() {
  win = new BrowserWindow({
    show: false,
    title: 'AIO DataCenter',
    frame: false,
    backgroundColor: windowBackgroundColor(),
    icon: appIconPath(),
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  applyWindowTheme(win)

  win.on('maximize', () => {
    win?.webContents.send(WINDOW_CONTROL_CHANNELS.onMaximizeChange, true)
  })
  win.on('unmaximize', () => {
    win?.webContents.send(WINDOW_CONTROL_CHANNELS.onMaximizeChange, false)
  })
  win.on('focus', () => {
    win?.flashFrame(false)
  })

  win.maximize()
  win.show()

  loadRenderer(win).catch(error => console.error('[window] load failed:', error))
}

const appIconPath = () => (app.isPackaged
  ? path.join(process.resourcesPath, 'icon.ico')
  : path.join(process.env.APP_ROOT!, 'build', 'icon.ico'))
const preloadPath = () => path.join(__dirname, 'preload.cjs')

/** 加载渲染进程：开发时连开发服务器，打包后读 dist；远程模式带上服务端地址。hash 是路由（老系统浮窗用） */
async function loadRenderer(target: BrowserWindow, hash = '') {
  if (VITE_DEV_SERVER_URL) {
    const devUrl = remoteApiBaseUrl
      ? `${VITE_DEV_SERVER_URL}?apiBaseUrl=${encodeURIComponent(remoteApiBaseUrl)}`
      : VITE_DEV_SERVER_URL
    await target.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  } else {
    await target.loadFile(path.join(RENDERER_DIST, 'index.html'), {
      query: remoteApiBaseUrl ? { apiBaseUrl: remoteApiBaseUrl } : undefined,
      hash: hash || undefined,
    })
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !quitCleanupStarted) {
    app.quit()
    win = null
  }
})

app.on('before-quit', event => {
  if (quitAfterCleanup) return
  event.preventDefault()
  if (quitCleanupStarted) return
  quitCleanupStarted = true
  // 先等关服自动备份完成，再拉起主动触发的待安装程序，最后真正退出（普通关闭不做检测或自动安装）。
  const cleanup = apiServer?.close() ?? Promise.resolve()
  void cleanup
    .catch(error => console.error('[api] close failed:', error))
    .then(() => {
      apiServer = null
      return launchPendingInstaller()
    })
    .catch(error => console.error('[update] shutdown failed:', error))
    .finally(() => {
      quitAfterCleanup = true
      app.quit()
    })
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

function resolveDbPath(): string {
  if (!app.isPackaged && process.env.APP_ROOT) {
    return path.join(process.env.APP_ROOT, 'procurement.db')
  }
  return path.join(app.getPath('userData'), 'procurement.db')
}

function resolveRuntimeDir(): string {
  if (!app.isPackaged && process.env.APP_ROOT) return process.env.APP_ROOT
  return path.dirname(app.getPath('exe'))
}

function registerConnectionHeaders() {
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders
    const target = new URL(details.url)
    const base = new URL(remoteApiBaseUrl || LOCAL_API_BASE_URL)
    if (target.origin === base.origin && target.pathname.startsWith('/api/') && activeConnectionPassword
      && !Object.keys(headers).some(key => key.toLowerCase() === CONNECTION_PASSWORD_HEADER.toLowerCase())) {
      headers[CONNECTION_PASSWORD_HEADER] = activeConnectionPassword
    }
    callback({ requestHeaders: headers })
  })
}

function assertMainWindow(event: Electron.IpcMainInvokeEvent) {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
    throw new Error('只能在本机主窗口修改连接配置')
  }
}

async function startLocalService() {
  apiServer = await startApiServer({ dbPath: resolveDbPath(), updatesDir: resolveUpdatesDir(), connectionPassword: activeConnectionPassword })
  localServiceOwned = true
  console.log(`[api] listening on ${apiServer.baseUrl}`)
}

// Legacy location: next to the executable (or the repo root in dev). Kept readable so
// customers who already hand-created client-config.json keep working after an update.
function resolveLegacyConfigPath(): string {
  return path.join(resolveRuntimeDir(), 'client-config.json')
}

// New location: userData is always writable, unlike an install dir under Program Files.
// In dev we keep writing to the repo root so the file devs already edit stays authoritative.
function resolveWritableConfigPath(): string {
  if (!app.isPackaged && process.env.APP_ROOT) return resolveLegacyConfigPath()
  return path.join(app.getPath('userData'), 'client-config.json')
}

// Returns null when the file is absent or unusable, '' when it explicitly selects local mode.
function parseConfigFile(configPath: string): string | null {
  if (!fs.existsSync(configPath)) return null
  const raw = fs.readFileSync(configPath, 'utf8')
  if (!raw.trim()) return ''
  const config = JSON.parse(raw) as { apiBaseUrl?: unknown }
  const value = String(config.apiBaseUrl ?? '').trim()
  if (!value) return ''
  const normalized = normalizeApiBaseUrl(value)
  if (!normalized) throw new Error('apiBaseUrl must start with http:// or https://')
  return normalized
}

// The writable file wins even when it selects local mode, otherwise a stale legacy file
// would drag the client back into remote mode after the user switched it off in the UI.
function readStoredConfig(): { apiBaseUrl: string; source: RemoteConfigSource } {
  const writablePath = resolveWritableConfigPath()
  const legacyPath = resolveLegacyConfigPath()
  const candidates: Array<{ path: string; source: RemoteConfigSource }> = [{ path: writablePath, source: 'user' }]
  if (legacyPath !== writablePath) candidates.push({ path: legacyPath, source: 'legacy' })

  for (const candidate of candidates) {
    try {
      const value = parseConfigFile(candidate.path)
      if (value === null) continue
      return { apiBaseUrl: value, source: candidate.source }
    } catch (error) {
      console.warn(
        `[config] ignored invalid ${candidate.path}; falling back:`,
        error instanceof Error ? error.message : String(error),
      )
    }
  }
  return { apiBaseUrl: '', source: 'none' }
}

function readOptionalUpdateOverrides(): { updateServerUrl?: string; updateChannel?: 'stable' | 'beta' } {
  const candidates = [resolveWritableConfigPath(), resolveLegacyConfigPath()]
  for (const configPath of candidates) {
    try {
      if (!fs.existsSync(configPath)) continue
      const raw = fs.readFileSync(configPath, 'utf8')
      if (!raw.trim()) continue
      const config = JSON.parse(raw) as { updateServerUrl?: unknown; updateChannel?: unknown }
      const url = typeof config.updateServerUrl === 'string' ? config.updateServerUrl.trim() : ''
      const ch = config.updateChannel === 'beta' ? 'beta' : config.updateChannel === 'stable' ? 'stable' : undefined
      if (url || ch) return { updateServerUrl: url || undefined, updateChannel: ch }
    } catch {
      // ignore invalid config
    }
  }
  return {}
}

function writeStoredConfig(apiBaseUrl: string) {
  const configPath = resolveWritableConfigPath()
  fs.mkdirSync(path.dirname(configPath), { recursive: true })
  let existing: Record<string, unknown> = {}
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>
    }
  } catch {
    existing = {}
  }
  fs.writeFileSync(configPath, `${JSON.stringify({ ...existing, apiBaseUrl }, null, 2)}\n`, 'utf8')
}

function buildRemoteConfigState(): RemoteConfigState {
  const stored = readStoredConfig()
  const runningApiBaseUrl = activeMode === 'remote' ? remoteApiBaseUrl : ''
  return {
    apiBaseUrl: stored.apiBaseUrl,
    source: stored.source,
    configPath: resolveWritableConfigPath(),
    legacyConfigPath: resolveLegacyConfigPath(),
    activeMode,
    activeApiBaseUrl: remoteApiBaseUrl || LOCAL_API_BASE_URL,
    clientVersion: app.getVersion(),
    restartRequired: stored.apiBaseUrl !== runningApiBaseUrl
      || !!stored.apiBaseUrl && credentials.get(`remote:${stored.apiBaseUrl}`) !== activeConnectionPassword,
    connectionPasswordSet: !!stored.apiBaseUrl && !!credentials.get(`remote:${stored.apiBaseUrl}`),
  }
}

// app.quit() first so 'before-quit' closes the API server and runs the auto backup;
// relaunch is queued and fires once that teardown finishes.
function relaunchApp() {
  app.relaunch()
  app.quit()
}

function registerRemoteConfigIpc() {
  ipcMain.handle(REMOTE_CONFIG_CHANNELS.get, () => buildRemoteConfigState())

  ipcMain.handle(REMOTE_CONFIG_CHANNELS.save, (event, rawApiBaseUrl: unknown, password: unknown) => {
    assertMainWindow(event)
    const requested = String(rawApiBaseUrl ?? '').trim()
    const normalized = requested ? normalizeApiBaseUrl(requested) : ''
    if (requested && !normalized) throw new Error('服务器地址必须以 http:// 或 https:// 开头')
    if (normalized) {
      if (password !== undefined && password !== '') {
        validateConnectionPassword(password)
        credentials.set(`remote:${normalized}`, password)
      } else if (!credentials.get(`remote:${normalized}`)) throw new Error('请填写服务端的连接密码')
    }
    writeStoredConfig(normalized)
    return buildRemoteConfigState()
  })

  ipcMain.handle(REMOTE_CONFIG_CHANNELS.hostPassword, event => {
    assertMainWindow(event)
    if (activeMode !== 'local') throw new Error('请在服务端主机查看连接密码')
    return activeConnectionPassword
  })
  ipcMain.handle(REMOTE_CONFIG_CHANNELS.saveHostPassword, (event, password: unknown) => {
    assertMainWindow(event)
    if (activeMode !== 'local' || !apiServer) throw new Error('请在运行数据服务的主机设置连接密码')
    validateConnectionPassword(password)
    credentials.set('host', password)
    apiServer.setConnectionPassword!(password)
    activeConnectionPassword = password
  })

  ipcMain.handle(REMOTE_CONFIG_CHANNELS.relaunch, () => {
    relaunchApp()
  })
}

function registerBackupDirIpc() {
  // 浏览器里拿不到真实目录路径，所以选目录只能走主进程的系统对话框
  ipcMain.handle(BACKUP_DIR_CHANNELS.pick, async (_event, rawCurrentDir: unknown) => {
    const currentDir = String(rawCurrentDir ?? '').trim()
    const result = await dialog.showOpenDialog(win ?? undefined as unknown as BrowserWindow, {
      title: '选择数据库备份目录',
      defaultPath: currentDir && fs.existsSync(currentDir) ? currentDir : undefined,
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled || result.filePaths.length === 0) return ''
    return result.filePaths[0]
  })

  // 只打开目录。shell.openPath 对文件会用系统默认程序直接运行（.exe、.bat 都会跑），
  // 而路径来自渲染进程——页面一旦被注入脚本，就能借这个口子在本机执行程序
  ipcMain.handle(BACKUP_DIR_CHANNELS.reveal, async (_event, rawDir: unknown) => {
    const dir = String(rawDir ?? '').trim()
    if (!dir || !path.isAbsolute(dir)) return
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      if (!fs.statSync(dir).isDirectory()) {
        console.warn('[backup] refused to open non-directory path:', dir)
        return
      }
      await shell.openPath(dir)
    } catch (error) {
      console.error('[backup] open dir failed:', error)
    }
  })
}

function registerWindowControlIpc() {
  registerWindowThemeIpc()
  ipcMain.handle(WINDOW_CONTROL_CHANNELS.minimize, () => {
    win?.minimize()
  })

  ipcMain.handle(WINDOW_CONTROL_CHANNELS.toggleMaximize, () => {
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    } else {
      win.maximize()
      return true
    }
  })

  ipcMain.handle(WINDOW_CONTROL_CHANNELS.close, () => {
    win?.close()
  })

  ipcMain.handle(WINDOW_CONTROL_CHANNELS.isMaximized, () => {
    return win?.isMaximized() ?? false
  })

  // 把窗口调整为指定尺寸（默认 1920×1080）：先还原最大化，再按所在显示器工作区
  // 收敛尺寸并居中，避免超出屏幕导致标题栏不可用。
  ipcMain.handle(WINDOW_CONTROL_CHANNELS.setSize, (_event, rawWidth: unknown, rawHeight: unknown) => {
    const target = win
    if (!target) return

    const requestedWidth = Math.max(320, Number(rawWidth) || 1920)
    const requestedHeight = Math.max(240, Number(rawHeight) || 1080)
    if (target.isMaximized()) target.unmaximize()

    const workArea = screen.getDisplayMatching(target.getBounds()).workArea
    const width = Math.min(requestedWidth, workArea.width)
    const height = Math.min(requestedHeight, workArea.height)
    const x = workArea.x + Math.floor((workArea.width - width) / 2)
    const y = workArea.y + Math.floor((workArea.height - height) / 2)

    target.setBounds({ x, y, width, height })
  })
}

async function reuseRunningLocalApi(): Promise<boolean> {
  const apiBaseUrl = LOCAL_API_BASE_URL
  try {
    const unauthenticated = await fetch(apiBaseUrl + '/api/health', { signal: AbortSignal.timeout(5000) })
    const rejected = await unauthenticated.json().catch(() => null) as { error?: { code?: string } } | null
    if (unauthenticated.status !== 401 || rejected?.error?.code !== 'CONNECTION_AUTH_REQUIRED') return false
    const response = await fetch(apiBaseUrl + '/api/health', { headers: { [CONNECTION_PASSWORD_HEADER]: activeConnectionPassword } })
    const payload = await response.json().catch(() => null) as HealthResponse | null
    const serverVersion = typeof payload?.data?.version === 'string' ? payload.data.version.trim() : ''
    if (!response.ok || payload?.ok !== true || serverVersion !== app.getVersion()) return false
    remoteApiBaseUrl = apiBaseUrl
    console.log('[api] reused running local API on port 31230')
    return true
  } catch {
    return false
  }
}


type HealthResponse = {
  ok?: boolean
  data?: {
    version?: unknown
  }
}

function migrateDbLocation(targetPath: string) {
  if (fs.existsSync(targetPath)) return
  const legacyPaths = [
    path.join(path.dirname(app.getPath('exe')), 'procurement.db'),
  ]
  const legacy = legacyPaths.find(item => item !== targetPath && fs.existsSync(item))
  if (!legacy) return

  try {
    fs.copyFileSync(legacy, targetPath)
    for (const ext of ['-wal', '-shm']) {
      const sidecar = legacy + ext
      if (fs.existsSync(sidecar)) fs.copyFileSync(sidecar, targetPath + ext)
    }
    console.log(`[db] migrated database from ${legacy} to ${targetPath}`)
  } catch (error) {
    console.error('[db] migration failed:', error)
  }
}

app.whenReady().then(async () => {
  try {
    initializeWindowTheme()
    // 窗口只和进销存服务通信（本机、局域网或组网 100.64.x.x），外网请求都在后端 Node 里发，
    // 用不着系统代理。以前跟着系统代理走：电脑上开着翻墙软件时，组网地址被送进代理，远程连接超时
    await session.defaultSession.setProxy({ mode: 'direct' })
    credentials = createConnectionCredentials(path.join(app.getPath('userData'), 'connection-credentials.json'), safeStorage)
    registerConnectionHeaders()
    registerRemoteConfigIpc()
    registerWindowControlIpc()
    registerDesktopNotificationIpc({ getMainWindow: () => win, icon: appIconPath() })
    registerBackupDirIpc()
    registerPrintIpc()
    ipcMain.handle(PRINT_ONLY_INFO_CHANNELS.get, () => readPrintOnlyInfoFile(resolveRuntimeDir()))
    ipcMain.handle(PRINT_ONLY_INFO_CHANNELS.save, (_event, info: unknown) => savePrintOnlyInfoFile(resolveRuntimeDir(), info))
    const legacyWindowController = registerLegacyWindowIpc({ getMainWindow: () => win, load: loadRenderer, preload: preloadPath(), icon: appIconPath() })
    ipcMain.handle(SCREEN_LOCK_CHANNELS.setLocked, (event, rawLocked: unknown) => {
      if (!win || event.sender !== win.webContents) return
      legacyWindowController.setLocked(Boolean(rawLocked))
    })
    ipcMain.handle(SCREEN_LOCK_CHANNELS.reportActivity, (event) => {
      if (!legacyWindowController.isLegacySender(event.sender)) return
      if (win && !win.isDestroyed()) {
        win.webContents.send(SCREEN_LOCK_CHANNELS.onActivity)
      }
    })
    const notifySystemResume = () => {
      if (win && !win.isDestroyed()) {
        win.webContents.send(SCREEN_LOCK_CHANNELS.onSystemResume)
      }
    }
    powerMonitor.on('resume', notifySystemResume)
    powerMonitor.on('unlock-screen', notifySystemResume)
    const updateOverrides = readOptionalUpdateOverrides()
    registerClientUpdateIpc({
      getMainWindow: () => win,
      isHost: () => activeMode === 'local' && localServiceOwned,
      getRemoteApiBaseUrl: () => (activeMode === 'remote' ? remoteApiBaseUrl : ''),
      getConnectionPassword: () => activeConnectionPassword,
      getUpdateServerUrl: updateOverrides.updateServerUrl ? () => updateOverrides.updateServerUrl! : undefined,
      getUpdateChannel: updateOverrides.updateChannel ? () => updateOverrides.updateChannel! : undefined,
      quit: () => app.quit(),
    })

    const stored = readStoredConfig()
    if (stored.apiBaseUrl) {
      remoteApiBaseUrl = stored.apiBaseUrl
      activeMode = 'remote'
      activeConnectionPassword = credentials.get(`remote:${stored.apiBaseUrl}`)
      console.log(`[api] remote client mode: ${remoteApiBaseUrl} (from ${stored.source} config)`)
      // 不在这里检查服务端：以前连不上 / 版本不一致就在开窗前弹原生对话框，只能改回本地模式或退出，
      // 改不了地址。现在照常开窗，登录页底部显示连接状态（版本不一致时禁止登录），并有「连接设置」入口
      createWindow()
      return
    }

    const dbPath = resolveDbPath()
    migrateDbLocation(dbPath)
    activeConnectionPassword = credentials.hostPassword()
    try {
      await startLocalService()
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      if (code !== 'EADDRINUSE' || !(await reuseRunningLocalApi())) throw error
    }
    createWindow()
  } catch (error) {
    console.error('[startup] failed:', error)
    await dialog.showMessageBox({
      type: 'error',
      title: '启动失败',
      message: '无法连接到本地数据服务。',
      detail: error instanceof Error ? error.message : String(error),
      buttons: ['退出'],
    })
    quitAfterCleanup = true
    app.quit()
  }
})
