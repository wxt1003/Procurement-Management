import assert from 'node:assert/strict'
import { initializeTheme, toggleTheme } from './themeService'

const saved = new Map<string, string>([['fb_theme', 'dark']])
const classes = new Set<string>()
const nativeThemes: string[] = []
const style = { colorScheme: '' }
const listeners: Array<(event: { key: string | null, newValue: string | null }) => void> = []
const desktop = { setWindowTheme: async (theme: string) => { nativeThemes.push(theme) } }
const storage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => { saved.set(key, value) },
}
Object.assign(globalThis, {
  localStorage: storage,
  document: { documentElement: { style, classList: {
    contains: (name: string) => classes.has(name),
    toggle: (name: string, force: boolean) => { if (force) classes.add(name); else classes.delete(name) },
  } } },
  window: { desktop, addEventListener: (_type: string, listener: typeof listeners[number]) => { listeners.push(listener) } },
})

async function main() {
  await initializeTheme()
  assert.equal(classes.has('dark'), true, '重新打开时恢复保存的深色主题')
  assert.equal(style.colorScheme, 'dark')
  assert.deepEqual(nativeThemes, ['dark'], '启动时也必须同步原生窗口，而非只改页面')

  await toggleTheme()
  assert.equal(classes.has('dark'), false)
  assert.equal(style.colorScheme, 'light')
  assert.equal(saved.get('fb_theme'), 'light')
  assert.equal(nativeThemes.at(-1), 'light')
  await toggleTheme()
  assert.equal(saved.get('fb_theme'), 'dark')
  assert.equal(nativeThemes.at(-1), 'dark')

  listeners[0]!({ key: 'unrelated', newValue: 'light' })
  assert.equal(classes.has('dark'), true, '无关的存储更新不影响主题')
  listeners[0]!({ key: 'fb_theme', newValue: 'light' })
  assert.equal(classes.has('dark'), false, '主窗口切换后，浮窗也应同步页面和原生底色')
  assert.equal(nativeThemes.at(-1), 'light')
  listeners[0]!({ key: null, newValue: null })
  assert.equal(style.colorScheme, 'light')

  Object.assign(window, { desktop: undefined })
  await toggleTheme()
  assert.equal(classes.has('dark'), true, '普通浏览器没有桌面桥接时仍可切换')
  storage.setItem = () => { throw new Error('storage unavailable') }
  await toggleTheme()
  assert.equal(classes.has('dark'), false, '存储不可用不应阻止本次主题切换')

  console.log('themeService: startup, toggle, native bridge, window sync and browser fallback passed')
}
void main().catch(error => { console.error(error); process.exitCode = 1 })
