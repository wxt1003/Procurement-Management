import fs from 'node:fs'
import path from 'node:path'
import type { WindowTheme } from './remoteConfigContract'

export const WINDOW_THEME_FILE = 'window-theme.json'
export const DARK_WINDOW_BG = '#171717'
export const LIGHT_WINDOW_BG = '#FFFFFF'

export function normalizeWindowTheme(value: unknown): WindowTheme | null {
  if (value === 'dark' || value === 'light') return value
  return null
}

export function resolveWindowThemeColor(isDark: boolean): string {
  return isDark ? DARK_WINDOW_BG : LIGHT_WINDOW_BG
}

export function windowThemeFilePath(userDataDir: string): string {
  return path.join(userDataDir, WINDOW_THEME_FILE)
}

/** 读取主进程持久化的窗口主题；缺省或损坏时回退浅色，确保首帧即可同步原生底色与边框。 */
export function readStoredWindowTheme(userDataDir: string): WindowTheme {
  try {
    const raw = fs.readFileSync(windowThemeFilePath(userDataDir), 'utf8')
    const parsed = JSON.parse(raw) as { theme?: unknown } | null
    return normalizeWindowTheme(parsed?.theme) ?? 'light'
  } catch {
    return 'light'
  }
}

export function saveStoredWindowTheme(userDataDir: string, theme: WindowTheme): void {
  const filePath = windowThemeFilePath(userDataDir)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, `${JSON.stringify({ theme }, null, 2)}\n`, 'utf8')
}
