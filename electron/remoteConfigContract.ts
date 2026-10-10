// Shared IPC contract between the Electron main process, the preload bridge and the renderer.
// The renderer imports the types only, and type imports are erased at build time, so nothing
// from `electron` leaks into the browser bundle.

export const REMOTE_CONFIG_CHANNELS = {
  get: 'remote-config:get',
  save: 'remote-config:save',
  relaunch: 'remote-config:relaunch',
} as const

export const BACKUP_DIR_CHANNELS = {
  pick: 'backup-dir:pick',
  reveal: 'backup-dir:reveal',
} as const

export const WINDOW_CONTROL_CHANNELS = {
  minimize: 'window-control:minimize',
  toggleMaximize: 'window-control:toggle-maximize',
  close: 'window-control:close',
  isMaximized: 'window-control:is-maximized',
  onMaximizeChange: 'window-control:maximize-change',
  setSize: 'window-control:set-size',
} as const

/**
 * 打印（2026-10-10）：针式打印四联静默打印、四联版式导出 JPG、现有 A4 / A5 版式导出 PDF。
 * 四联和 JPG 由渲染进程交来一份自包含的 HTML（内联样式、mm 单位），主进程开隐藏窗口加载后打印 / 截图，
 * 不受主窗口里别的内容和样式影响。
 */
export const PRINT_CHANNELS = {
  printers: 'print:printers',
  silent: 'print:silent',
  saveJpg: 'print:save-jpg',
  savePdf: 'print:save-pdf',
} as const

export interface DesktopPrinter {
  /** 系统里的打印机名，打印时按它找 */
  name: string
  displayName: string
  isDefault: boolean
}

/** 纸张尺寸 mm */
export interface PrintPageSize {
  widthMm: number
  heightMm: number
}

export const LOCAL_API_BASE_URL = 'http://127.0.0.1:31230'
export const DEFAULT_API_PORT = 31230

/** Which file the stored address came from. */
export type RemoteConfigSource = 'user' | 'legacy' | 'none'

export interface RemoteConfigState {
  /** Address stored in client-config.json. Empty string means local mode. */
  apiBaseUrl: string
  source: RemoteConfigSource
  /** Absolute path the app writes to when saving. */
  configPath: string
  /** Legacy path next to the executable, still read for backward compatibility. */
  legacyConfigPath: string
  /** Whether the running process started in remote-client mode. */
  activeMode: 'local' | 'remote'
  /** Address the running process is actually talking to. */
  activeApiBaseUrl: string
  clientVersion: string
  /** True when the stored value no longer matches the running process. */
  restartRequired: boolean
}

export interface DesktopBridge {
  getRemoteConfig(): Promise<RemoteConfigState>
  saveRemoteConfig(apiBaseUrl: string): Promise<RemoteConfigState>
  relaunch(): Promise<void>
  /** 打开系统的文件夹选择框，取消返回 '' */
  pickBackupDir?(currentDir: string): Promise<string>
  /** 在资源管理器里打开备份目录 */
  revealBackupDir?(dir: string): Promise<void>
  minimizeWindow?(): Promise<void>
  toggleMaximizeWindow?(): Promise<boolean>
  closeWindow?(): Promise<void>
  isWindowMaximized?(): Promise<boolean>
  onWindowMaximizeChange?(callback: (isMaximized: boolean) => void): () => void
  setWindowSize?(width: number, height: number): Promise<void>
  /** 本机打印机列表 */
  listPrinters?(): Promise<DesktopPrinter[]>
  /** 按纸张尺寸、无边距、不缩放，直接送到指定打印机（不弹系统对话框）。deviceName 为空 = 系统默认打印机 */
  printSilently?(html: string, deviceName: string, size: PrintPageSize): Promise<void>
  /** 每页一份 HTML，按 200 dpi 截成 JPG；弹保存框，多页时文件名带 -1、-2。返回保存的路径，取消返回 [] */
  saveJpgPages?(pages: string[], fileName: string, size: PrintPageSize): Promise<string[]>
  /** 把当前窗口按打印样式（@page）导出 PDF；弹保存框，取消返回 '' */
  savePdf?(fileName: string): Promise<string>
}

/**
 * Normalizes a user-supplied address to `scheme://host[:port]` with no trailing slash.
 * Returns '' when the value cannot be used as an API base URL.
 */
export function normalizeApiBaseUrl(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (!/^https?:\/\//i.test(trimmed)) return ''

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return ''
  }
  if (!parsed.hostname) return ''

  const port = parsed.port ? `:${parsed.port}` : ''
  return `${parsed.protocol}//${parsed.hostname}${port}`
}
