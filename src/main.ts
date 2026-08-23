import { createApp } from 'vue'
import './styles/tokens.css'
import './styles/status-colors.css'
import './style.css'
import './styles/app-typography.css'
import './styles/app-layout.css'
import './styles/app-override.css'
import App from './App.vue'
import router from './router'
import { installPrimeVue } from './primevue'
import FluentIcon from './components/common/FluentIcon.vue'

const app = createApp(App)
app.component('FluentIcon', FluentIcon)
app.use(router)
installPrimeVue(app)
app.mount('#app')
