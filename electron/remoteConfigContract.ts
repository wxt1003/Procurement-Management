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
  setTheme: 'window-control:set-theme',
} as const

/** Windows 桌面系统通知 + 任务栏闪烁（备忘录到点/同事推送提醒） */
export const DESKTOP_NOTIFICATION_CHANNELS = {
  show: 'desktop-notification:show',
  onClick: 'desktop-notification:click',
} as const

/** 屏幕锁定与无操作自动锁屏（系统休眠唤醒校验、老系统浮窗锁定期间暂隐与活动上报） */
export const SCREEN_LOCK_CHANNELS = {
  /** 主窗口通知主进程锁屏状态变化（锁定时暂隐老系统单据浮窗，解锁后恢复） */
  setLocked: 'screen-lock:set-locked',
  /** 辅助窗口（老系统单据浮窗）上报真实用户操作 */
  reportActivity: 'screen-lock:report-activity',
  /** 主进程 → 主窗口：辅助窗口发生了用户操作 */
  onActivity: 'screen-lock:on-activity',
  /** 主进程 → 主窗口：系统从休眠恢复或系统解锁，立即核对无操作时长 */
  onSystemResume: 'screen-lock:on-system-resume',
} as const

export interface DesktopNotificationPayload {
  title: string
  body: string
  /** 点击通知后原样回传给渲染进程，用于打开对应备忘并高亮定位 */
  tag?: string
  /** 窗口未聚焦或最小化时闪烁任务栏图标（默认 true） */
  flashTaskbar?: boolean
  /** 是否静音（默认 false，使用系统默认通知音） */
  silent?: boolean
  /** critical 用于到期提醒（Windows 延长停留时间），normal 用于常规推送 */
  urgency?: 'normal' | 'critical'
}

export type WindowTheme = 'light' | 'dark'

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
  /** 浮窗：在主窗口内跳转到本系统销售原单 */
  openSalesOrder: 'legacy-window:open-sales-order',
  /** 主进程 → 浮窗：换匹配条件 */
  onContext: 'legacy-window:on-context',
  /** 主进程 → 主窗口：浮窗显示 / 收起 / 关闭 */
  onVisibility: 'legacy-window:on-visibility',
  /** 主进程 → 主窗口：跳转到指定销售原单 */
  onOpenSalesOrder: 'legacy-window:on-open-sales-order',
} as const

/**
 * 在线自动升级（VPS 更新后台，见 electron/clientUpdater.ts）：
 * 主机直连 VPS 检查最新版本（支持强制升级与退出程序自动升级）；
 * 远程客户端按主机当前版本号直连 VPS 下载一致版本，保证主从版本严格同步。
 */
export const CLIENT_UPDATE_CHANNELS = {
  /** 获取更新器运行时状态（角色、当前版本、已预下载版本等） */
  getStatus: 'client-update:status',
  /** 检查更新（主机查 VPS latest；远程客户端按主机版本查 VPS 精确版本） */
  check: 'client-update:check',
  /** 从 VPS 断点续传下载并校验（Ed25519 签名 + SHA-512 + PE 版本资源） */
  download: 'client-update:download',
  /** 取消正在进行的下载（保留临时分片以便下次续传） */
  cancelDownload: 'client-update:cancel-download',
  /** 安装已下载完成的安装包（退出软件走完关服备份后静默安装并重新打开） */
  installDownloaded: 'client-update:install-downloaded',
  /** 清除本地防死循环的“上次尝试版本”记录（手动重试时使用） */
  clearAttempt: 'client-update:clear-attempt',
  /** 主进程 → 窗口：下载进度（已收字节、总字节、实时速率、是否续传） */
  onProgress: 'client-update:on-progress',
  /** 兼容旧版主机离线导入通道（保留作应急） */
  hostState: 'client-update:host-state',
  importPackage: 'client-update:import',
  installHost: 'client-update:install-host',
} as const

export type UpdateRole = 'host' | 'remote'
export type UpdateChannel = 'stable' | 'beta'

export interface VpsReleaseInfo {
  version: string
  channel: UpdateChannel
  platform: string
  fileName: string
  size: number
  sha512: string
  signature: string
  releaseNotes: string
  forceUpdate: boolean
  minSupportedVersion: string | null
  publishedAt: string | null
  downloadPath: string
}

export interface UpdateCheckRequest {
  /** 远程客户端传入其连接的主机版本号；主机模式忽略 */
  hostVersion?: string
}

export interface UpdateCheckResult {
  role: UpdateRole
  currentVersion: string
  hostVersion: string
  hasUpdate: boolean
  forceUpdate: boolean
  /** 兼容保留字段（已取消退出自动升级，固定返回 false） */
  installOnExit: boolean
  /** 客户端版本反而高于主机（仅远程模式） */
  aheadOfHost: boolean
  /** 远程客户端需要的主机版本在 VPS 已被撤回 */
  yanked: boolean
  release: VpsReleaseInfo | null
  /** 该目标版本是否已在本地下载并校验完成 */
  downloaded: boolean
  /** 上次自动安装该版本后重开仍是旧版（用于阻止无限重试死循环） */
  previousAttemptFailed: boolean
  checkedAt: string
}

export interface ClientUpdateProgress {
  version: string
  received: number
  total: number
  speedBytesPerSec: number
  resumed: boolean
}

export interface UpdaterRuntimeStatus {
  isHost: boolean
  currentVersion: string
  updateServerUrl: string
  channel: UpdateChannel
  downloadedVersion: string | null
  lastAttemptVersion: string | null
}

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

/** 兼容旧类型名，供历史测试引用 */
export interface ClientUpdateDownload {
  version: string
  size: number
  sha512: string
  signature?: string
  downloadPath?: string
}

/** 开单页交给浮窗的匹配条件 */
export interface LegacyWindowContext {
  customerId?: number
  ledgerId?: number
  warehouseId?: number
  excludeOrderId?: number
  isWalkIn?: boolean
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
  setWindowTheme?(theme: WindowTheme): Promise<void>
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
  onLegacyOpenSalesOrder?(callback: (orderId: number) => void): () => void
  /** 老系统单据浮窗（浮窗自己用） */
  getLegacyBootstrap?(): Promise<LegacyWindowAuth | null>
  hideLegacyWindow?(label: string): Promise<void>
  toggleLegacyMaximize?(): Promise<boolean>
  closeLegacySelf?(): Promise<void>
  openSalesOrderFromLegacy?(orderId: number, label?: string): Promise<boolean>
  onLegacyContext?(callback: (context: LegacyWindowContext) => void): () => void
  /** 在线自动升级（VPS 更新后台） */
  getUpdaterStatus?(): Promise<UpdaterRuntimeStatus>
  checkAppUpdate?(request?: UpdateCheckRequest): Promise<UpdateCheckResult>
  downloadAppUpdate?(release: VpsReleaseInfo): Promise<void>
  cancelAppUpdateDownload?(): Promise<void>
  installDownloadedUpdate?(version: string): Promise<void>
  clearUpdateAttempt?(): Promise<void>
  onClientUpdateProgress?(callback: (progress: ClientUpdateProgress) => void): () => void
  /** 兼容旧版主机离线导入接口 */
  getHostUpdateState?(): Promise<ClientUpdateHostState>
  importUpdatePackage?(): Promise<ClientUpdateImportResult | null>
  installHostUpdate?(): Promise<void>
  /** 弹出 Windows 桌面系统通知并在窗口未聚焦时闪烁任务栏 */
  showDesktopNotification?(payload: DesktopNotificationPayload): Promise<boolean>
  /** 点击系统桌面通知后由主进程拉起窗口并回调 tag */
  onDesktopNotificationClick?(callback: (tag: string) => void): () => void
  /** 同步锁屏状态给主进程（锁屏期间暂隐老系统单据浮窗，解锁后恢复） */
  setScreenLocked?(locked: boolean): Promise<void>
  /** 辅助窗口（老系统单据浮窗）上报用户操作，用于重置主窗口 20 分钟无操作计时 */
  reportUserActivity?(): Promise<void>
  /** 主窗口监听辅助窗口上报的用户操作 */
  onSecondaryWindowActivity?(callback: () => void): () => void
  /** 主窗口监听系统休眠恢复 / 系统解锁事件，及时校验无操作超时 */
  onSystemResume?(callback: () => void): () => void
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

export interface NormalizedDesktopNotification {
  title: string
  body: string
  tag: string
  flashTaskbar: boolean
  silent: boolean
  urgency: 'normal' | 'critical'
}

/** 规范化桌面通知入参：过滤空标题，收敛长度，默认开启任务栏闪烁。 */
export function sanitizeDesktopNotificationPayload(raw: unknown): NormalizedDesktopNotification | null {
  if (!raw || typeof raw !== 'object') return null
  const input = raw as Partial<DesktopNotificationPayload>
  const title = String(input.title ?? '').trim().slice(0, 120)
  if (!title) return null
  const body = String(input.body ?? '').trim().slice(0, 400)
  const tag = String(input.tag ?? '').trim().slice(0, 80)
  const flashTaskbar = input.flashTaskbar !== false
  const silent = Boolean(input.silent)
  const urgency = input.urgency === 'critical' ? 'critical' : 'normal'
  return { title, body, tag, flashTaskbar, silent, urgency }
}
