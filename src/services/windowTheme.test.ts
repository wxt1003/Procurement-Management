import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DARK_WINDOW_BG,
  LIGHT_WINDOW_BG,
  normalizeWindowTheme,
  readStoredWindowTheme,
  resolveWindowThemeColor,
  saveStoredWindowTheme,
  windowThemeFilePath,
} from '../../electron/windowThemeStorage'
import { applyWin32WindowTheme, hexColorToColorref, parseNativeWindowHandle } from '../../electron/win32Dwm'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'window-theme-'))

try {
  assert.equal(normalizeWindowTheme('dark'), 'dark')
  assert.equal(normalizeWindowTheme('light'), 'light')
  assert.equal(normalizeWindowTheme('system'), null)
  assert.equal(normalizeWindowTheme(null), null)

  assert.equal(resolveWindowThemeColor(true), DARK_WINDOW_BG)
  assert.equal(resolveWindowThemeColor(false), LIGHT_WINDOW_BG)

  assert.equal(readStoredWindowTheme(dir), 'light', '未保存过主题时默认浅色')
  assert.equal(fs.existsSync(windowThemeFilePath(dir)), false)

  saveStoredWindowTheme(dir, 'dark')
  assert.equal(readStoredWindowTheme(dir), 'dark', '重启前应能从 userData 恢复暗色主题')

  saveStoredWindowTheme(dir, 'light')
  assert.equal(readStoredWindowTheme(dir), 'light')

  fs.writeFileSync(windowThemeFilePath(dir), '{broken json', 'utf8')
  assert.equal(readStoredWindowTheme(dir), 'light', '主题文件损坏时应安全回退浅色')

  fs.writeFileSync(windowThemeFilePath(dir), JSON.stringify({ theme: 'invalid' }), 'utf8')
  assert.equal(readStoredWindowTheme(dir), 'light')

  const handle64 = Buffer.alloc(8)
  handle64.writeBigUInt64LE(0x00123456789abcdfn, 0)
  assert.equal(parseNativeWindowHandle(handle64), 0x00123456789abcdfn)

  const handle32 = Buffer.alloc(4)
  handle32.writeUInt32LE(0x12345678, 0)
  assert.equal(parseNativeWindowHandle(handle32), 0x12345678n)
  assert.equal(parseNativeWindowHandle(Buffer.alloc(2)), 0n)

  assert.equal(hexColorToColorref('#171717'), 0x00171717)
  assert.equal(hexColorToColorref('#0F6CBD'), 0x00bd6c0f)
  assert.throws(() => hexColorToColorref('171717'), /Invalid hex color/)

  // 空句柄与零句柄应安全跳过，不崩溃
  applyWin32WindowTheme(Buffer.alloc(0), 'dark')
  applyWin32WindowTheme(Buffer.alloc(8), 'dark')

  console.log('windowTheme: storage, colorref, handle parsing and safe fallback passed')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
