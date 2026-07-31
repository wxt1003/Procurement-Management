// `window.desktop` is injected by electron/preload.ts via contextBridge.
// It is undefined when the renderer runs in a plain browser (e.g. `vite preview`).
import type { DesktopBridge } from '../../electron/remoteConfigContract'

declare global {
  interface Window {
    desktop?: DesktopBridge
  }
}
