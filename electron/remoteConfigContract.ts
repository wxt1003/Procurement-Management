// Shared IPC contract between the Electron main process, the preload bridge and the renderer.
// The renderer imports the types only, and type imports are erased at build time, so nothing
// from `electron` leaks into the browser bundle.

export const REMOTE_CONFIG_CHANNELS = {
  get: 'remote-config:get',
  save: 'remote-config:save',
  relaunch: 'remote-config:relaunch',
  hostPassword: 'remote-config:host-password',
  saveHostPassword: 'remote-config:save-host-password',
} as const

export const DATABASE_RECOVERY_CHANNELS = { state: 'database-recovery:state', recover: 'database-recovery:recover' } as const
export type DatabaseRecoveryResult = { ok: true } | { ok: false; message: string }

export const BACKUP_DIR_CHANNELS = {
  pick: 'backup-dir:pick',
  reveal: 'backup-dir:reveal',
} as const

export const PRINT_ONLY_INFO_CHANNELS = {
  get: 'print-only-info:get',
  save: 'print-only-info:save',
} as const

export interface PrintOnlyInfo {
  company: string
  contact: string
  companyAddress: string
}

export interface PrintOnlyInfoFile {
  configPath: string
  info: PrintOnlyInfo
}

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
  saveLongPng: 'print:save-long-png',
} as const

/**
 * 老系统单据浮窗（2026-10-21）：开单时按当前单据查 lk361 的老单。一个单例窗口，归主窗口所有，
 * 始终在主窗口上面、不挤占开单页；收起时隐藏，主窗口右下角出小条（见 electron/legacyWindow.ts）。
 */
export const LEGACY_WINDOW_CHANNELS = {
  /** 主窗口：打开（已开就换条件并提到前面） */
  open: 'legacy-window:open',
  /** 主窗口：开单页换了客户，推给浮窗（浮窗开着「跟随」才换） */
  pushContext: 'legacy-window:push-context',
  /** 主窗口：把收起的浮窗再显示出来 */
  show: 'legacy-window:show',
  /** 主窗口：退出登录时关掉 */
  close: 'legacy-window:close',
  /** 浮窗：启动时取主窗口交来的登录会话 */
  bootstrap: 'legacy-window:bootstrap',
  /** 浮窗：收起（隐藏） */
  hide: 'legacy-window:hide',
  /** 浮窗：自己的标题栏上的最大化 / 还原、关闭（浮窗不带系统标题栏） */
  toggleMaximize: 'legacy-window:toggle-maximize',
  selfClose: 'legacy-window:self-close',
  /** 主进程 → 浮窗：换匹配条件 */
  onContext: 'legacy-window:on-context',
  /** 主进程 → 主窗口：浮窗显示 / 收起 / 关闭 */
  onVisibility: 'legacy-window:on-visibility',
} as const

/**
 * 自动升级（2026-10-27，见 electron/clientUpdater.ts）：主机导入微信发来的安装包并分发，
 * 客户端发现服务端版本变了就从主机下载、静默安装。
 */
export const CLIENT_UPDATE_CHANNELS = {
  /** 主机：本机是否主机、已导入的安装包 */
  hostState: 'client-update:host-state',
  /** 主机：选文件导入安装包 */
  importPackage: 'client-update:import',
  /** 主机：用导入的安装包升级本机（退出后静默安装） */
  installHost: 'client-update:install-host',
  /** 客户端：从服务端下载安装包 */
  download: 'client-update:download',
  /** 客户端：安装下载好的安装包 */
  installDownloaded: 'client-update:install-downloaded',
  /** 主进程 → 窗口：下载进度（已收字节、总字节） */
  onProgress: 'client-update:on-progress',
} as const

export interface ClientUpdatePackage {
  version: string
  fileName: string
  size: number
  sha512: string
  importedAt: string
}

export interface ClientUpdateHostState {
  isHost: boolean
  currentVersion: string
  package: ClientUpdatePackage | null
}

export interface ClientUpdateImportResult {
  state: ClientUpdateHostState
  /** 导入的比本机新，可以升级本机 */
  needsInstall: boolean
}

/** 客户端要下载的那份安装包（服务端 /api/client-update 给的） */
export interface ClientUpdateDownload {
  version: string
  size: number
  sha512: string
}

/** 开单页交给浮窗的匹配条件 */
export interface LegacyWindowContext {
  phone?: string
  addr?: string
  cust?: string
  /** 小条和窗口上显示的称呼（收货人 / 客户名） */
  label?: string
  /** 当前单据明细里的新系统商品，浮窗「商品价格」页签从这里挑 */
  goodsIds?: number[]
  /** 直接打开哪个页签；goods 时配合 goodsId 定位到某个商品 */
  tab?: 'bills' | 'goods'
  goodsId?: number
  /** 每次推送的序号 */
  seq?: number
  /** open = 点了按钮（一定换条件）；push = 开单页自动推送（浮窗开着「跟随」才换）。主进程填 */
  source?: 'open' | 'push'
}

export interface LegacyWindowAuth {
  token: string
  user: unknown
}

export type LegacyWindowVisibility = 'shown' | 'hidden' | 'closed'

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
  connectionPasswordSet: boolean
}

export interface DesktopBridge {
  getPrintOnlyInfo?(): Promise<PrintOnlyInfoFile>
  savePrintOnlyInfo?(info: PrintOnlyInfo): Promise<PrintOnlyInfoFile>
  getRemoteConfig(): Promise<RemoteConfigState>
  saveRemoteConfig(apiBaseUrl: string, password?: string): Promise<RemoteConfigState>
  getHostConnectionPassword(): Promise<string>
  saveHostConnectionPassword(password: string): Promise<void>
  getDatabaseRecoveryState(): Promise<{ required: boolean }>
  recoverPlaintextDatabases(password: string): Promise<DatabaseRecoveryResult>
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
  /** 一份 HTML 按给定宽度（CSS 像素）排版，整页截成一张 3 倍像素的 PNG 长图；弹保存框，取消返回 '' */
  saveLongPng?(html: string, fileName: string, widthPx: number): Promise<string>
  /** 老系统单据浮窗（主窗口用） */
  openLegacyWindow?(auth: LegacyWindowAuth, context: LegacyWindowContext): Promise<void>
  pushLegacyContext?(context: LegacyWindowContext): Promise<void>
  showLegacyWindow?(): Promise<void>
  closeLegacyWindow?(): Promise<void>
  onLegacyWindowVisibility?(callback: (state: LegacyWindowVisibility, label: string) => void): () => void
  /** 老系统单据浮窗（浮窗自己用） */
  getLegacyBootstrap?(): Promise<LegacyWindowAuth | null>
  hideLegacyWindow?(label: string): Promise<void>
  toggleLegacyMaximize?(): Promise<boolean>
  closeLegacySelf?(): Promise<void>
  onLegacyContext?(callback: (context: LegacyWindowContext) => void): () => void
  /** 自动升级：主机导入安装包、升级本机 */
  getHostUpdateState?(): Promise<ClientUpdateHostState>
  /** 弹选择文件框，取消返回 null */
  importUpdatePackage?(): Promise<ClientUpdateImportResult | null>
  installHostUpdate?(): Promise<void>
  /** 自动升级：客户端从服务端下载、安装 */
  downloadClientUpdate?(expected: ClientUpdateDownload): Promise<void>
  installDownloadedUpdate?(version: string): Promise<void>
  onClientUpdateProgress?(callback: (received: number, total: number) => void): () => void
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
