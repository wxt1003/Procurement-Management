import { app, BrowserWindow, Menu, dialog } from 'electron'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { startApiServer, type ApiServerHandle } from '../backend/server'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

process.env.APP_ROOT = path.join(__dirname, '..')

export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST

let win: BrowserWindow | null
let apiServer: ApiServerHandle | null = null
let quitAfterCleanup = false
let remoteApiBaseUrl = ''

Menu.setApplicationMenu(null)

function createWindow() {
  win = new BrowserWindow({
    title: 'AIO DataCenter',
    icon: app.isPackaged
      ? path.join(process.resourcesPath, 'icon.ico')
      : path.join(process.env.APP_ROOT, 'build', 'icon.ico'),
  })

  if (VITE_DEV_SERVER_URL) {
    const devUrl = remoteApiBaseUrl
      ? `${VITE_DEV_SERVER_URL}?apiBaseUrl=${encodeURIComponent(remoteApiBaseUrl)}`
      : VITE_DEV_SERVER_URL
    win.loadURL(devUrl)
  } else {
    win.loadFile(path.join(RENDERER_DIST, 'index.html'), {
      query: remoteApiBaseUrl ? { apiBaseUrl: remoteApiBaseUrl } : undefined,
    })
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.on('before-quit', event => {
  if (quitAfterCleanup) return
  event.preventDefault()
  if (!apiServer) {
    quitAfterCleanup = true
    app.quit()
    return
  }
  apiServer.close()
    .catch(error => console.error('[api] close failed:', error))
    .finally(() => {
      apiServer = null
      quitAfterCleanup = true
      app.quit()
    })
  apiServer = null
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

function readRemoteApiBaseUrl(): string {
  const configPath = path.join(resolveRuntimeDir(), 'client-config.json')
  if (!fs.existsSync(configPath)) return ''

  try {
    const raw = fs.readFileSync(configPath, 'utf8')
    const config = JSON.parse(raw) as { apiBaseUrl?: unknown }
    const value = String(config.apiBaseUrl ?? '').trim().replace(/\/+$/, '')
    if (!value) return ''
    if (!/^https?:\/\/[^/]+/i.test(value)) throw new Error('apiBaseUrl must start with http:// or https://')
    return value
  } catch (error) {
    console.error('[config] failed to read client-config.json:', error)
    return ''
  }
}


type HealthResponse = {
  ok?: boolean
  data?: {
    version?: unknown
  }
}

async function validateRemoteServerVersion(apiBaseUrl: string): Promise<boolean> {
  const clientVersion = app.getVersion()
  try {
    const response = await fetch(`${apiBaseUrl}/api/health`)
    const payload = await response.json().catch(() => null) as HealthResponse | null
    const serverVersion = typeof payload?.data?.version === 'string' ? payload.data.version.trim() : ''
    if (response.ok && payload?.ok === true && serverVersion === clientVersion) return true

    const displayServerVersion = serverVersion || 'unknown'
    await dialog.showMessageBox({
      type: 'warning',
      title: 'Version mismatch',
      message: 'The client and server versions do not match. Please update the client and reopen the app.',
      detail: `Client version: ${clientVersion}\nServer version: ${displayServerVersion}`,
      buttons: ['Exit'],
      defaultId: 0,
      noLink: true,
    })
  } catch (error) {
    console.error('[api] remote version check failed:', error)
    await dialog.showMessageBox({
      type: 'error',
      title: 'Server connection failed',
      message: 'Unable to verify client and server versions. Please confirm the server is running and try again.',
      detail: error instanceof Error ? error.message : String(error),
      buttons: ['Exit'],
      defaultId: 0,
      noLink: true,
    })
  }

  quitAfterCleanup = true
  app.quit()
  return false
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
  remoteApiBaseUrl = readRemoteApiBaseUrl()
  if (remoteApiBaseUrl) {
    console.log(`[api] remote client mode: ${remoteApiBaseUrl}`)
    if (!(await validateRemoteServerVersion(remoteApiBaseUrl))) return
    createWindow()
    return
  }

  const dbPath = resolveDbPath()
  migrateDbLocation(dbPath)
  apiServer = await startApiServer({ dbPath })
  console.log(`[api] listening on ${apiServer.baseUrl}`)
  createWindow()
})
