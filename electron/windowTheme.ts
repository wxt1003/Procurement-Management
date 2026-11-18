import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { WINDOW_CONTROL_CHANNELS, type WindowTheme } from './remoteConfigContract'
import { applyWin32WindowTheme } from './win32Dwm'
import {
  DARK_WINDOW_BG,
  normalizeWindowTheme,
  readStoredWindowTheme,
  resolveWindowThemeColor,
  saveStoredWindowTheme,
} from './windowThemeStorage'

/** 与 fluent-tokens.css 的 --fui-page-bg 一致，避免原生窗口底色从边缘露白。 */
export function windowBackgroundColor(): string {
  return resolveWindowThemeColor(nativeTheme.shouldUseDarkColors)
}

/** 在创建任何 BrowserWindow 之前恢复上次保存的主题，确保原生边框与底色首帧即正确。 */
export function initializeWindowTheme(): WindowTheme {
  const theme = readStoredWindowTheme(app.getPath('userData'))
  nativeTheme.themeSource = theme
  return theme
}

/** 将当前主题同步到窗口背景色与 Windows DWM 非客户区边框（保留 thickFrame）。 */
export function applyWindowTheme(target: BrowserWindow | null | undefined): void {
  if (!target || target.isDestroyed()) return
  const theme: WindowTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  target.setBackgroundColor(windowBackgroundColor())
  applyWin32WindowTheme(target.getNativeWindowHandle(), theme, DARK_WINDOW_BG)
}

export function registerWindowThemeIpc(): void {
  ipcMain.handle(WINDOW_CONTROL_CHANNELS.setTheme, (_event, rawTheme: unknown) => {
    const theme = normalizeWindowTheme(rawTheme)
    if (!theme) throw new Error('Invalid window theme')

    try {
      saveStoredWindowTheme(app.getPath('userData'), theme)
    } catch (error) {
      console.warn('[theme] persist window theme failed:', error)
    }

    // 同时更新 Windows DWM 原生边框与客户区底色；保留 thickFrame，维持原有缩放、阴影和动画。
    nativeTheme.themeSource = theme
    for (const target of BrowserWindow.getAllWindows()) {
      applyWindowTheme(target)
    }
  })
}
