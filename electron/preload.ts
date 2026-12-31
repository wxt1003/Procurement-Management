import { contextBridge, ipcRenderer } from 'electron'
import {
  BACKUP_DIR_CHANNELS,
  CLIENT_UPDATE_CHANNELS,
  DESKTOP_NOTIFICATION_CHANNELS,
  LEGACY_WINDOW_CHANNELS,
  PRINT_CHANNELS,
  PRINT_ONLY_INFO_CHANNELS,
  REMOTE_CONFIG_CHANNELS,
  SCREEN_LOCK_CHANNELS,
  WINDOW_CONTROL_CHANNELS,
  type ClientUpdateHostState,
  type ClientUpdateImportResult,
  type ClientUpdateProgress,
  type DesktopBridge,
  type DesktopNotificationPayload,
  type DesktopPrinter,
  type LegacyWindowAuth,
  type LegacyWindowContext,
  type LegacyWindowVisibility,
  type PrintPageSize,
  type PrintOnlyInfo,
  type PrintOnlyInfoFile,
  type RemoteConfigState,
  type UpdateCheckRequest,
  type UpdateCheckResult,
  type UpdaterRuntimeStatus,
  type VpsReleaseInfo,
  type WindowTheme,
} from './remoteConfigContract'

const bridge: DesktopBridge = {
  getPrintOnlyInfo: () => ipcRenderer.invoke(PRINT_ONLY_INFO_CHANNELS.get) as Promise<PrintOnlyInfoFile>,
  savePrintOnlyInfo: (info: PrintOnlyInfo) => ipcRenderer.invoke(PRINT_ONLY_INFO_CHANNELS.save, info) as Promise<PrintOnlyInfoFile>,
  getRemoteConfig: () => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.get) as Promise<RemoteConfigState>,
  saveRemoteConfig: (apiBaseUrl: string, password?: string) =>
    ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.save, apiBaseUrl, password) as Promise<RemoteConfigState>,
  getHostConnectionPassword: () => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.hostPassword) as Promise<string>,
  saveHostConnectionPassword: password => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.saveHostPassword, password) as Promise<void>,
  relaunch: () => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.relaunch) as Promise<void>,
  pickBackupDir: (currentDir: string) =>
    ipcRenderer.invoke(BACKUP_DIR_CHANNELS.pick, currentDir) as Promise<string>,
  revealBackupDir: (dir: string) =>
    ipcRenderer.invoke(BACKUP_DIR_CHANNELS.reveal, dir) as Promise<void>,
  minimizeWindow: () => ipcRenderer.invoke(WINDOW_CONTROL_CHANNELS.minimize) as Promise<void>,
  toggleMaximizeWindow: () => ipcRenderer.invoke(WINDOW_CONTROL_CHANNELS.toggleMaximize) as Promise<boolean>,
  closeWindow: () => ipcRenderer.invoke(WINDOW_CONTROL_CHANNELS.close) as Promise<void>,
  isWindowMaximized: () => ipcRenderer.invoke(WINDOW_CONTROL_CHANNELS.isMaximized) as Promise<boolean>,
  setWindowSize: (width: number, height: number) =>
    ipcRenderer.invoke(WINDOW_CONTROL_CHANNELS.setSize, width, height) as Promise<void>,
  setWindowTheme: (theme: WindowTheme) =>
    ipcRenderer.invoke(WINDOW_CONTROL_CHANNELS.setTheme, theme) as Promise<void>,
  listPrinters: () => ipcRenderer.invoke(PRINT_CHANNELS.printers) as Promise<DesktopPrinter[]>,
  printSilently: (html: string, deviceName: string, size: PrintPageSize) =>
    ipcRenderer.invoke(PRINT_CHANNELS.silent, html, deviceName, size) as Promise<void>,
  saveJpgPages: (pages: string[], fileName: string, size: PrintPageSize) =>
    ipcRenderer.invoke(PRINT_CHANNELS.saveJpg, pages, fileName, size) as Promise<string[]>,
  savePdf: (fileName: string) => ipcRenderer.invoke(PRINT_CHANNELS.savePdf, fileName) as Promise<string>,
  saveLongPng: (html: string, fileName: string, widthPx: number) =>
    ipcRenderer.invoke(PRINT_CHANNELS.saveLongPng, html, fileName, widthPx) as Promise<string>,
  openLegacyWindow: (auth: LegacyWindowAuth, context: LegacyWindowContext) =>
    ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.open, auth, context) as Promise<void>,
  pushLegacyContext: (context: LegacyWindowContext) =>
    ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.pushContext, context) as Promise<void>,
  showLegacyWindow: () => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.show) as Promise<void>,
  closeLegacyWindow: () => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.close) as Promise<void>,
  onLegacyWindowVisibility: (callback: (state: LegacyWindowVisibility, label: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: LegacyWindowVisibility, label: string) => callback(state, label)
    ipcRenderer.on(LEGACY_WINDOW_CHANNELS.onVisibility, listener)
    return () => { ipcRenderer.removeListener(LEGACY_WINDOW_CHANNELS.onVisibility, listener) }
  },
  onLegacyOpenSalesOrder: (callback: (orderId: number) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, orderId: number) => callback(orderId)
    ipcRenderer.on(LEGACY_WINDOW_CHANNELS.onOpenSalesOrder, listener)
    return () => { ipcRenderer.removeListener(LEGACY_WINDOW_CHANNELS.onOpenSalesOrder, listener) }
  },
  getLegacyBootstrap: () => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.bootstrap) as Promise<LegacyWindowAuth | null>,
  hideLegacyWindow: (label: string) => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.hide, label) as Promise<void>,
  toggleLegacyMaximize: () => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.toggleMaximize) as Promise<boolean>,
  closeLegacySelf: () => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.selfClose) as Promise<void>,
  openSalesOrderFromLegacy: (orderId: number, label?: string) =>
    ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.openSalesOrder, orderId, label) as Promise<boolean>,
  onLegacyContext: (callback: (context: LegacyWindowContext) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, context: LegacyWindowContext) => callback(context)
    ipcRenderer.on(LEGACY_WINDOW_CHANNELS.onContext, listener)
    return () => { ipcRenderer.removeListener(LEGACY_WINDOW_CHANNELS.onContext, listener) }
  },
  getUpdaterStatus: () => ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.getStatus) as Promise<UpdaterRuntimeStatus>,
  checkAppUpdate: (request?: UpdateCheckRequest) =>
    ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.check, request) as Promise<UpdateCheckResult>,
  downloadAppUpdate: (release: VpsReleaseInfo) =>
    ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.download, release) as Promise<void>,
  cancelAppUpdateDownload: () =>
    ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.cancelDownload) as Promise<void>,
  installDownloadedUpdate: (version: string) =>
    ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.installDownloaded, version) as Promise<void>,
  clearUpdateAttempt: () =>
    ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.clearAttempt) as Promise<void>,
  onClientUpdateProgress: (callback: (progress: ClientUpdateProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ClientUpdateProgress) => callback(progress)
    ipcRenderer.on(CLIENT_UPDATE_CHANNELS.onProgress, listener)
    return () => { ipcRenderer.removeListener(CLIENT_UPDATE_CHANNELS.onProgress, listener) }
  },
  getHostUpdateState: () => ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.hostState) as Promise<ClientUpdateHostState>,
  importUpdatePackage: () =>
    ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.importPackage) as Promise<ClientUpdateImportResult | null>,
  installHostUpdate: () => ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.installHost) as Promise<void>,
  onWindowMaximizeChange: (callback: (isMaximized: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, isMaximized: boolean) => callback(isMaximized)
    ipcRenderer.on(WINDOW_CONTROL_CHANNELS.onMaximizeChange, listener)
    return () => {
      ipcRenderer.removeListener(WINDOW_CONTROL_CHANNELS.onMaximizeChange, listener)
    }
  },
  showDesktopNotification: (payload: DesktopNotificationPayload) =>
    ipcRenderer.invoke(DESKTOP_NOTIFICATION_CHANNELS.show, payload) as Promise<boolean>,
  onDesktopNotificationClick: (callback: (tag: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, tag: string) => callback(tag)
    ipcRenderer.on(DESKTOP_NOTIFICATION_CHANNELS.onClick, listener)
    return () => {
      ipcRenderer.removeListener(DESKTOP_NOTIFICATION_CHANNELS.onClick, listener)
    }
  },
  setScreenLocked: (locked: boolean) => ipcRenderer.invoke(SCREEN_LOCK_CHANNELS.setLocked, locked) as Promise<void>,
  reportUserActivity: () => ipcRenderer.invoke(SCREEN_LOCK_CHANNELS.reportActivity) as Promise<void>,
  onSecondaryWindowActivity: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on(SCREEN_LOCK_CHANNELS.onActivity, listener)
    return () => {
      ipcRenderer.removeListener(SCREEN_LOCK_CHANNELS.onActivity, listener)
    }
  },
  onSystemResume: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on(SCREEN_LOCK_CHANNELS.onSystemResume, listener)
    return () => {
      ipcRenderer.removeListener(SCREEN_LOCK_CHANNELS.onSystemResume, listener)
    }
  },
}

contextBridge.exposeInMainWorld('desktop', bridge)
