import { createApp } from 'vue'
import './styles/status-colors.css'
import './styles/fluent-tokens.css'
import './style.css'
import './styles/app-typography.css'
import './styles/app-layout.css'
import './styles/app-override.css'
import './styles/stat-tooltip.css'
import './styles/shared-widgets.css'
import DatabaseRecoveryView from './views/DatabaseRecoveryView.vue'
import { installPrimeVue } from './primevue'
import FluentIcon from './components/common/FluentIcon.vue'
import { getAuthToken, setAuthSession } from './services/authSession'
import { readLegacyBootstrap } from './services/legacyWindow'
import type { User } from '../backend/models'

// 恢复上次的主题：命令面板切换时写入 fb_theme，但此前无人读取，刷新即丢。
// 在 mount 前同步应用，避免先渲染浅色再跳暗色。
// 类名固定用 'dark'——PrimeVue 的 darkModeSelector 与全站 CSS 都认这个。
try {
  if (localStorage.getItem('fb_theme') === 'dark') {
    document.documentElement.classList.add('dark')
  }
} catch { /* localStorage 不可用时忽略，按浅色启动 */ }

async function start() {
  if (window.desktop?.getDatabaseRecoveryState && (await window.desktop.getDatabaseRecoveryState()).required) {
    const recovery = createApp(DatabaseRecoveryView, {
      onRecovered: () => { recovery.unmount(); void startWorkspace() },
    })
    await installPrimeVue(recovery)
    recovery.mount('#app')
    return
  }
  await startWorkspace()
}

async function startWorkspace() {
  const [{ default: App }, { default: router }] = await Promise.all([import('./App.vue'), import('./router')])
  // 老系统单据浮窗（#/legacy-window）：登录会话在主窗口的 sessionStorage 里，新窗口拿不到，
  // 由主进程转交。要在装路由之前写好——装路由就开始首次导航，守卫看不到会话会跳登录页
  if (!getAuthToken()) {
    const boot = await readLegacyBootstrap().catch(() => null)
    if (boot?.token) setAuthSession(boot.token, boot.user as User)
  }

  const app = createApp(App)
  app.component('FluentIcon', FluentIcon)
  app.use(router)
  // 主题预设可能要异步加载（上次选过非默认预设时），装好再挂载。
  // 还要等首次导航完成：导航完成前 route 是空的起始路由，App.vue 判不出是登录页，
  // 会先把侧边栏/顶栏渲染出来再跳登录页，看起来像闪了一下主界面。
  // 守卫不访问服务端（连接状态由登录页在后台查），所以这里不会因为网络卡住
  await Promise.all([
    installPrimeVue(app),
    router.isReady().catch(() => {}),
  ])
  app.mount('#app')
}

void start()
