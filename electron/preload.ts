import { contextBridge, ipcRenderer } from 'electron'
import { REMOTE_CONFIG_CHANNELS, type DesktopBridge, type RemoteConfigState } from './remoteConfigContract'

const bridge: DesktopBridge = {
  getRemoteConfig: () => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.get) as Promise<RemoteConfigState>,
  saveRemoteConfig: (apiBaseUrl: string) =>
    ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.save, apiBaseUrl) as Promise<RemoteConfigState>,
  relaunch: () => ipcRenderer.invoke(REMOTE_CONFIG_CHANNELS.relaunch) as Promise<void>,
}

contextBridge.exposeInMainWorld('desktop', bridge)
