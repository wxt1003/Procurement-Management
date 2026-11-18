import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { WindowTheme } from './remoteConfigContract'

export const DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1 = 19
export const DWMWA_USE_IMMERSIVE_DARK_MODE = 20
export const DWMWA_BORDER_COLOR = 34
export const DWMWA_CAPTION_COLOR = 35
export const DWMWA_COLOR_DEFAULT = 0xffffffff

const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOZORDER = 0x0004
const SWP_NOACTIVATE = 0x0010
const SWP_FRAMECHANGED = 0x0020
const SWP_REFRESH_FRAME_FLAGS = SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED

interface Win32DwmBridge {
  setWindowAttribute: (hwnd: bigint, attr: number, value: Buffer, size: number) => number
  setWindowPos: (hwnd: bigint, after: bigint, x: number, y: number, cx: number, cy: number, flags: number) => number
}

interface KoffiLib {
  func: (callingConvention: string, name: string, ret: string, args: string[]) => (...params: unknown[]) => number
}

interface KoffiModule {
  load: (libName: string) => KoffiLib
}

let cachedBridge: Win32DwmBridge | null | undefined

/** 从 Electron BrowserWindow.getNativeWindowHandle() 缓冲中读取 Win32 HWND 句柄值。 */
export function parseNativeWindowHandle(handle: Buffer): bigint {
  if (handle.length >= 8) return handle.readBigUInt64LE(0)
  if (handle.length >= 4) return BigInt(handle.readUInt32LE(0))
  return 0n
}

/** 将 #RRGGBB 转为 Win32 COLORREF（0x00BBGGRR）。 */
export function hexColorToColorref(hex: string): number {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!match) throw new Error(`Invalid hex color: ${hex}`)
  const rgb = Number.parseInt(match[1], 16)
  const r = (rgb >> 16) & 0xff
  const g = (rgb >> 8) & 0xff
  const b = rgb & 0xff
  return ((b << 16) | (g << 8) | r) >>> 0
}

function getWin32DwmBridge(): Win32DwmBridge | null {
  if (process.platform !== 'win32') return null
  if (cachedBridge !== undefined) return cachedBridge
  try {
    const require = createRequire(import.meta.url || pathToFileURL(path.join(process.cwd(), 'package.json')).href)
    const koffi = require('koffi') as KoffiModule
    const dwmapi = koffi.load('dwmapi.dll')
    const user32 = koffi.load('user32.dll')
    const setWindowAttribute = dwmapi.func('__stdcall', 'DwmSetWindowAttribute', 'int32_t', [
      'uintptr_t',
      'uint32_t',
      'void *',
      'uint32_t',
    ])
    const setWindowPos = user32.func('__stdcall', 'SetWindowPos', 'int32_t', [
      'uintptr_t',
      'uintptr_t',
      'int32_t',
      'int32_t',
      'int32_t',
      'int32_t',
      'uint32_t',
    ])
    cachedBridge = {
      setWindowAttribute: (hwnd, attr, value, size) => setWindowAttribute(hwnd, attr, value, size),
      setWindowPos: (hwnd, after, x, y, cx, cy, flags) => setWindowPos(hwnd, after, x, y, cx, cy, flags),
    }
  } catch (error) {
    console.warn('[theme] failed to initialize Win32 DWM bridge:', error)
    cachedBridge = null
  }
  return cachedBridge
}

function int32Buffer(value: number): Buffer {
  const buf = Buffer.alloc(4)
  buf.writeInt32LE(value, 0)
  return buf
}

function uint32Buffer(value: number): Buffer {
  const buf = Buffer.alloc(4)
  buf.writeUInt32LE(value >>> 0, 0)
  return buf
}

/**
 * 同步 Windows DWM 暗色状态与外框颜色（Win11 DWMWA_BORDER_COLOR / DWMWA_USE_IMMERSIVE_DARK_MODE），
 * 并通知 Win32 刷新非客户区边框，消除无边框窗口（frame: false + thickFrame）边缘露白。
 */
export function applyWin32WindowTheme(nativeHandle: Buffer, theme: WindowTheme, darkBorderHex = '#171717'): void {
  const hwnd = parseNativeWindowHandle(nativeHandle)
  if (!hwnd) return
  const bridge = getWin32DwmBridge()
  if (!bridge) return

  const isDark = theme === 'dark'
  const darkFlag = int32Buffer(isDark ? 1 : 0)
  if (bridge.setWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, darkFlag, 4) !== 0) {
    bridge.setWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1, darkFlag, 4)
  }

  // Win10 不支持 BORDER_COLOR / CAPTION_COLOR 时会返回非零 HRESULT，按预期静默忽略。
  const borderColor = uint32Buffer(isDark ? hexColorToColorref(darkBorderHex) : DWMWA_COLOR_DEFAULT)
  bridge.setWindowAttribute(hwnd, DWMWA_BORDER_COLOR, borderColor, 4)
  bridge.setWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, borderColor, 4)

  bridge.setWindowPos(hwnd, 0n, 0, 0, 0, 0, SWP_REFRESH_FRAME_FLAGS)
}
