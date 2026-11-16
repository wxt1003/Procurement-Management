import { contextBridge, ipcRenderer } from 'electron'
import {
  BACKUP_DIR_CHANNELS,
  DATABASE_RECOVERY_CHANNELS,
  CLIENT_UPDATE_CHANNELS,
  LEGACY_WINDOW_CHANNELS,
  PRINT_CHANNELS,
  PRINT_ONLY_INFO_CHANNELS,
  REMOTE_CONFIG_CHANNELS,
  WINDOW_CONTROL_CHANNELS,
  type ClientUpdateDownload,
  type DatabaseRecoveryResult,
  type ClientUpdateHostState,
  type ClientUpdateImportResult,
  type DesktopBridge,
  type DesktopPrinter,
  type LegacyWindowAuth,
  type LegacyWindowContext,
  type LegacyWindowVisibility,
  type PrintPageSize,
  type PrintOnlyInfo,
  type PrintOnlyInfoFile,
  type RemoteConfigState,
} from './remoteConfigContract'

const bridge: DesktopBridge = {
  getPrintOnlyInfo: () => ipcRenderer.invoke(PRINT_ONLY_INFO_CHANNELS.get) as Promise<PrintOnlyInfoFile>,
  savePrintOnlyInfo: (info: PrintOnlyInfo) => ipcRenderer.invoke(PRINT_ONLY_INFO_CHANNELS.save, info) as Promise<PrintOnlyInfoFile>,
  getRemoteConfig: () => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.get) as Promise<RemoteConfigState>,
  saveRemoteConfig: (apiBaseUrl: string, password?: string) =>
    ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.save, apiBaseUrl, password) as Promise<RemoteConfigState>,
  getHostConnectionPassword: () => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.hostPassword) as Promise<string>,
  saveHostConnectionPassword: password => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.saveHostPassword, password) as Promise<void>,
  getDatabaseRecoveryState: () => ipcRenderer.invoke(DATABASE_RECOVERY_CHANNELS.state) as Promise<{ required: boolean }>,
  recoverPlaintextDatabases: password => ipcRenderer.invoke(DATABASE_RECOVERY_CHANNELS.recover, password) as Promise<DatabaseRecoveryResult>,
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
  getLegacyBootstrap: () => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.bootstrap) as Promise<LegacyWindowAuth | null>,
  hideLegacyWindow: (label: string) => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.hide, label) as Promise<void>,
  toggleLegacyMaximize: () => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.toggleMaximize) as Promise<boolean>,
  closeLegacySelf: () => ipcRenderer.invoke(LEGACY_WINDOW_CHANNELS.selfClose) as Promise<void>,
  onLegacyContext: (callback: (context: LegacyWindowContext) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, context: LegacyWindowContext) => callback(context)
    ipcRenderer.on(LEGACY_WINDOW_CHANNELS.onContext, listener)
    return () => { ipcRenderer.removeListener(LEGACY_WINDOW_CHANNELS.onContext, listener) }
  },
  getHostUpdateState: () => ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.hostState) as Promise<ClientUpdateHostState>,
  importUpdatePackage: () =>
    ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.importPackage) as Promise<ClientUpdateImportResult | null>,
  installHostUpdate: () => ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.installHost) as Promise<void>,
  downloadClientUpdate: (expected: ClientUpdateDownload) =>
    ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.download, expected) as Promise<void>,
  installDownloadedUpdate: (version: string) =>
    ipcRenderer.invoke(CLIENT_UPDATE_CHANNELS.installDownloaded, version) as Promise<void>,
  onClientUpdateProgress: (callback: (received: number, total: number) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, received: number, total: number) => callback(received, total)
    ipcRenderer.on(CLIENT_UPDATE_CHANNELS.onProgress, listener)
    return () => { ipcRenderer.removeListener(CLIENT_UPDATE_CHANNELS.onProgress, listener) }
  },
  onWindowMaximizeChange: (callback: (isMaximized: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, isMaximized: boolean) => callback(isMaximized)
    ipcRenderer.on(WINDOW_CONTROL_CHANNELS.onMaximizeChange, listener)
    return () => {
      ipcRenderer.removeListener(WINDOW_CONTROL_CHANNELS.onMaximizeChange, listener)
    }
  },
}

contextBridge.exposeInMainWorld('desktop', bridge)
