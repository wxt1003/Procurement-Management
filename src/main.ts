import { createApp } from 'vue'
import './styles/tokens.css'
import './styles/status-colors.css'
import './styles/fluent-tokens.css'
import './style.css'
import './styles/app-typography.css'
import './styles/app-layout.css'
import './styles/app-override.css'
import './styles/stat-tooltip.css'
import './styles/shared-widgets.css'
import App from './App.vue'
import router from './router'
import { installPrimeVue } from './primevue'
import FluentIcon from './components/common/FluentIcon.vue'

// 恢复上次的主题：命令面板切换时写入 fb_theme，但此前无人读取，刷新即丢。
// 在 mount 前同步应用，避免先渲染浅色再跳暗色。
// 类名固定用 'dark'——PrimeVue 的 darkModeSelector 与全站 CSS 都认这个。
try {
  if (localStorage.getItem('fb_theme') === 'dark') {
    document.documentElement.classList.add('dark')
  }
} catch { /* localStorage 不可用时忽略，按浅色启动 */ }

const app = createApp(App)
app.component('FluentIcon', FluentIcon)
app.use(router)
// 主题预设可能要异步加载（上次选过非默认预设时），装好再挂载
installPrimeVue(app).then(() => app.mount('#app'))
