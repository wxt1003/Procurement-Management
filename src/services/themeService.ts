import type { WindowTheme } from '../../electron/remoteConfigContract'

const THEME_KEY = 'fb_theme'

async function applyTheme(theme: WindowTheme): Promise<void> {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.style.colorScheme = theme
  try {
    await window.desktop?.setWindowTheme?.(theme)
  } catch (error) {
    console.warn('[theme] window theme sync failed:', error)
  }
}

/** 启动和重新加载时，将已有的主题偏好同时恢复到页面、原生边框与窗口底色。 */
export function initializeTheme(): Promise<void> {
  let theme: WindowTheme = 'light'
  try {
    if (localStorage.getItem(THEME_KEY) === 'dark') theme = 'dark'
  } catch { /* 存储不可用时仍可启动和切换主题 */ }

  // 同步已打开的单据浮窗；storage 事件只会在其他同源窗口触发。
  window.addEventListener('storage', event => {
    if (event.key === THEME_KEY || event.key === null) {
      void applyTheme(event.newValue === 'dark' ? 'dark' : 'light')
    }
  })
  return applyTheme(theme)
}

export function toggleTheme(): Promise<void> {
  const theme: WindowTheme = document.documentElement.classList.contains('dark') ? 'light' : 'dark'
  try { localStorage.setItem(THEME_KEY, theme) } catch { /* 仍应用本次切换 */ }
  return applyTheme(theme)
}
