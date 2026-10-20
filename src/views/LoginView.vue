<template>
  <div class="auth-page">
    <!-- 窗口是 frame: false，登录页盖住了 AppTopBar：顶部留一条可拖动区域，右侧自备关闭按钮 -->
    <header class="auth-titlebar">
      <button
        type="button"
        class="close-button"
        title="关闭"
        aria-label="关闭"
        @click="handleClose"
      >
        <FluentIcon name="dismiss" :size="14" />
      </button>
    </header>

    <main class="auth-main">
      <div class="auth-card">
        <div class="auth-brand">
          <div class="brand-mark">
            <FluentIcon name="box" :size="18" />
          </div>
          <span class="brand-name">AIO DataCenter</span>
        </div>

        <div class="auth-heading">
          <h1>登录</h1>
          <p>使用您的账号继续</p>
        </div>

        <form class="auth-form" @submit.prevent="handleLogin">
          <div class="field">
            <label for="username">用户名</label>
            <input
              id="username"
              v-model="form.username"
              class="field-input"
              type="text"
              placeholder="请输入用户名"
              autocomplete="username"
              :disabled="loading"
            />
          </div>

          <div class="field">
            <label for="password">密码</label>
            <div class="field-affix">
              <input
                id="password"
                v-model="form.password"
                class="field-input"
                :type="showPassword ? 'text' : 'password'"
                placeholder="请输入密码"
                autocomplete="current-password"
                :disabled="loading"
              />
              <button
                type="button"
                class="affix-button"
                tabindex="-1"
                :title="showPassword ? '隐藏密码' : '显示密码'"
                @click="showPassword = !showPassword"
              >
                <FluentIcon :name="showPassword ? 'eye-off' : 'eye'" :size="16" />
              </button>
            </div>
          </div>

          <label class="remember">
            <input v-model="rememberMe" type="checkbox" />
            <span>记住用户名</span>
          </label>

          <p v-if="errorMessage" class="auth-error" role="alert">
            <FluentIcon name="warning" :size="14" />
            <span>{{ errorMessage }}</span>
          </p>

          <button type="submit" class="submit-button" :disabled="loading || versionBlocked">
            <span v-if="loading" class="spinner"></span>
            <span>{{ loading ? '正在登录…' : '登录' }}</span>
          </button>
        </form>
      </div>

      <p class="auth-footer">
        如需新账号或重置密码，请联系系统管理员
        <span class="footer-dot">·</span>
        v{{ appVersion }}
      </p>
    </main>

    <!-- 连接状态栏：启动不等服务端，连不上 / 版本不一致都在这里说明，并给出修改服务端地址的入口 -->
    <footer class="auth-statusbar" :class="`is-${serverStatus.connection}`">
      <div class="status-text" :title="serverStatus.error || undefined">
        <span class="status-dot"></span>
        <span>{{ statusText }}</span>
      </div>
      <div class="status-actions">
        <button
          v-if="serverStatus.connection === 'unreachable'"
          type="button"
          class="status-button"
          @click="checkServerStatus"
        >
          <FluentIcon name="arrow-clockwise" :size="14" />
          <span>重试</span>
        </button>
        <button
          v-if="canEditConnection"
          type="button"
          class="status-button"
          @click="connectionDialogVisible = true"
        >
          <FluentIcon name="settings" :size="14" />
          <span>连接设置</span>
        </button>
      </div>
    </footer>

    <Dialog
      v-model:visible="connectionDialogVisible"
      modal
      :draggable="false"
      header="连接设置"
      :base-z-index="DIALOG_BASE_Z_INDEX"
      :style="{ width: '520px' }"
    >
      <RemoteConnectionPanel :dialog-base-z-index="DIALOG_BASE_Z_INDEX" />
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import Dialog from 'primevue/dialog'
import RemoteConnectionPanel from '../components/settings/RemoteConnectionPanel.vue'
import { login } from '../services/authService'
import { serverStatus, checkServerStatus } from '../services/serverStatus'
import { isDesktopRuntime } from '../services/remoteConfigService'

const REMEMBER_KEY = 'pm_remembered_username'
// 登录页整页 z-index 9999（--fui-z-auth），弹窗默认层级会被盖在下面
const DIALOG_BASE_Z_INDEX = 10000

const router = useRouter()
const route = useRoute()
const appVersion = __APP_VERSION__

const form = reactive({
  username: '',
  password: '',
})

const showPassword = ref(false)
const loading = ref(false)
const errorMessage = ref('')
const rememberMe = ref(false)
const connectionDialogVisible = ref(false)
const canEditConnection = isDesktopRuntime()

// 版本不一致时服务端会拒绝写操作，登录进去也用不了，直接拦在登录页
const versionBlocked = computed(() => serverStatus.connection === 'version-mismatch')

const statusText = computed(() => {
  const target = serverStatus.isRemote ? `远程服务端 ${serverStatus.apiBaseUrl}` : '本机数据服务'
  switch (serverStatus.connection) {
    case 'checking':
      return `正在连接${target}…`
    case 'ok':
      return `已连接${target}`
    case 'version-mismatch':
      return `版本不一致：客户端 ${serverStatus.clientVersion}，服务端 ${serverStatus.serverVersion || '未知'}，请升级到同一版本后再登录`
    case 'unreachable':
      return serverStatus.isRemote
        ? `无法连接${target}，请确认服务端已启动、地址正确`
        : `无法连接${target}，请重启软件`
  }
})

async function refreshServerStatus() {
  await checkServerStatus()
  // 守卫不等服务端就放到了登录页；查到还没建管理员，再转去初始化页
  if (serverStatus.setupRequired) router.replace('/setup')
}

onMounted(() => {
  const saved = localStorage.getItem(REMEMBER_KEY)
  if (saved) {
    form.username = saved
    rememberMe.value = true
  }
  // 记住了用户名就直接落到密码框
  document.getElementById(saved ? 'password' : 'username')?.focus()
  // 数据分析页（登录后默认落地页）是懒加载的，等登录成功再拉要多等几百毫秒；
  // 趁用户输入账号密码时先拉下来，失败也无妨，跳转时会再拉
  import('./AnalyticsView.vue').catch(() => {})
  void refreshServerStatus()
})

function handleClose() {
  window.desktop?.closeWindow?.()
}

async function handleLogin() {
  if (versionBlocked.value) {
    errorMessage.value = '客户端与服务端版本不一致，请升级到同一版本后再登录'
    return
  }
  if (!form.username.trim()) {
    errorMessage.value = '请输入用户名'
    return
  }
  if (!form.password) {
    errorMessage.value = '请输入密码'
    return
  }

  loading.value = true
  errorMessage.value = ''

  try {
    await login({
      username: form.username.trim(),
      password: form.password,
    })
    if (rememberMe.value) {
      localStorage.setItem(REMEMBER_KEY, form.username.trim())
    } else {
      localStorage.removeItem(REMEMBER_KEY)
    }
    const redirectPath = (route.query.redirect as string) || '/analytics'
    // 等主界面加载完再结束 loading，免得按钮先恢复、登录页又停一会儿才跳走，像卡住了
    await router.push(redirectPath)
  } catch (err: any) {
    console.error('登录失败:', err)
    if (err?.code === 'TOO_MANY_REQUESTS') {
      errorMessage.value = err.message || '登录尝试过于频繁，请稍后再试'
    } else if (err?.code === 'ACCOUNT_DISABLED') {
      errorMessage.value = '该账号已被禁用，请联系系统管理员'
    } else if (err?.code === 'INVALID_CREDENTIALS' || err?.status === 401) {
      errorMessage.value = '用户名或密码错误'
    } else if (err?.code === 'NETWORK_ERROR') {
      errorMessage.value = '无法连接到服务端，请检查网络设置'
      void refreshServerStatus()
    } else {
      errorMessage.value = err?.message || '登录失败，请稍后重试'
    }
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.auth-page {
  position: fixed;
  inset: 0;
  z-index: var(--fui-z-auth);
  display: flex;
  flex-direction: column;
  background: var(--fui-neutral-bg-2);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
  overflow: auto;
}

/* ── 顶部拖动条 + 关闭按钮 ── */
.auth-titlebar {
  flex-shrink: 0;
  height: 40px;
  display: flex;
  justify-content: flex-end;
  -webkit-app-region: drag;
}

.close-button {
  width: 48px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
  -webkit-app-region: no-drag;
}

.close-button:hover {
  background: var(--fui-danger-fg);
  color: var(--fui-on-brand);
}

.close-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

/* ── 居中卡片 ── */
.auth-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  padding: 24px 24px 48px;
}

.auth-card {
  width: 100%;
  max-width: 360px;
  box-sizing: border-box;
  padding: 32px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.auth-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-mark {
  width: 32px;
  height: 32px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  display: flex;
  align-items: center;
  justify-content: center;
}

.brand-name {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
}

.auth-heading h1 {
  margin: 0 0 4px;
  font-size: var(--fui-fs-display);
  font-weight: 600;
  color: var(--fui-text-1);
}

.auth-heading p {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-3);
}

/* ── 表单 ── */
.auth-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
}

/* 输入框：浅灰底无边框，聚焦时转白底 + 品牌色描边（Frappe 风格）。
   登录 / 锁屏是独立入口页，控件高度用 36px，比常规 32px 稍舒展 */
.field-input {
  width: 100%;
  height: 36px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-md);
  transition: background 0.15s ease, border-color 0.15s ease;
}

.field-input::placeholder {
  color: var(--fui-text-disabled);
}

.field-input:hover:not(:disabled):not(:focus) {
  background: var(--fui-neutral-bg-4);
}

.field-input:focus {
  outline: none;
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand);
}

.field-input:disabled {
  color: var(--fui-text-disabled);
}

/* 浏览器自动填充会强刷一层浅色底（暗色下成白底白字），用 inset 阴影盖回 token 底色 */
.field-input:-webkit-autofill,
.field-input:-webkit-autofill:hover,
.field-input:-webkit-autofill:focus {
  -webkit-text-fill-color: var(--fui-text-1);
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-3) inset;
  caret-color: var(--fui-text-1);
}

.field-affix {
  position: relative;
}

.field-affix .field-input {
  padding-right: 32px;
}

.affix-button {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
}

.affix-button:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.remember {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
  cursor: pointer;
  user-select: none;
}

.remember input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--fui-brand);
  cursor: pointer;
}

.auth-error {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-danger-fg);
}

.submit-button {
  height: 36px;
  margin-top: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  font-family: inherit;
  font-size: var(--fui-fs-md);
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease;
}

.submit-button:hover:not(:disabled) {
  background: var(--fui-brand-hover);
}

.submit-button:active:not(:disabled) {
  background: var(--fui-brand-pressed);
}

.submit-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.submit-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.spinner {
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: var(--fui-radius-full);
  animation: spin 0.8s linear infinite;
}

.auth-footer {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  text-align: center;
}

.footer-dot {
  margin: 0 6px;
}

/* ── 底部连接状态栏 ── */
.auth-statusbar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 32px;
  padding: 4px 16px;
  box-sizing: border-box;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.status-text {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.status-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: var(--fui-radius-full);
  background: var(--fui-text-disabled);
}

.is-checking .status-dot {
  background: var(--fui-brand);
  animation: pulse 1s ease-in-out infinite alternate;
}

.is-ok .status-dot {
  background: var(--fui-success-fg);
}

.is-version-mismatch .status-dot {
  background: var(--fui-warning-fg);
}

.is-version-mismatch .status-text {
  color: var(--fui-warning-fg);
}

.is-unreachable .status-dot {
  background: var(--fui-danger-fg);
}

.is-unreachable .status-text {
  color: var(--fui-danger-fg);
}

.status-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.status-button {
  height: 24px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}

.status-button:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.status-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

@keyframes pulse {
  to { opacity: 0.3; }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
