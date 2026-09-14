import { contextBridge, ipcRenderer } from 'electron'
import {
  BACKUP_DIR_CHANNELS,
  REMOTE_CONFIG_CHANNELS,
  WINDOW_CONTROL_CHANNELS,
  type DesktopBridge,
  type RemoteConfigState,
} from './remoteConfigContract'

const bridge: DesktopBridge = {
  getRemoteConfig: () => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.get) as Promise<RemoteConfigState>,
  saveRemoteConfig: (apiBaseUrl: string) =>
    ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.save, apiBaseUrl) as Promise<RemoteConfigState>,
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
  onWindowMaximizeChange: (callback: (isMaximized: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, isMaximized: boolean) => callback(isMaximized)
    ipcRenderer.on(WINDOW_CONTROL_CHANNELS.onMaximizeChange, listener)
    return () => {
      ipcRenderer.removeListener(WINDOW_CONTROL_CHANNELS.onMaximizeChange, listener)
    }
  },
}

contextBridge.exposeInMainWorld('desktop', bridge)
