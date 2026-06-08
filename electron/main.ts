import { app, BrowserWindow, Menu } from 'electron'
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

Menu.setApplicationMenu(null)

function createWindow() {
  win = new BrowserWindow({
    icon: path.join(process.env.VITE_PUBLIC, 'electron-vite.svg'),
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
    win.webContents.openDevTools()
  } else {
    win.loadFile(path.join(RENDERER_DIST, 'index.html'))
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.on('before-quit', () => {
  if (!apiServer) return
  apiServer.close().catch(error => console.error('[api] close failed:', error))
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

function migrateDbLocation(targetPath: string) {
  if (fs.existsSync(targetPath)) return
  const legacyPaths = [
    path.join(app.getPath('userData'), 'procurement.db'),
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
  const dbPath = resolveDbPath()
  migrateDbLocation(dbPath)
  apiServer = await startApiServer({ dbPath })
  console.log(`[api] listening on ${apiServer.baseUrl}`)
  createWindow()
})
