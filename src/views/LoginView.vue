<template>
  <div class="auth-page">
    <!-- 背景装饰层：细网格 + 品牌光晕 -->
    <div class="auth-backdrop" aria-hidden="true">
      <div class="backdrop-glow backdrop-glow--primary"></div>
      <div class="backdrop-glow backdrop-glow--secondary"></div>
      <div class="backdrop-grid"></div>
    </div>

    <!-- 窗口是 frame: false，登录页盖住了 AppTopBar：顶部留一条可拖动区域，右侧配齐窗口控制按钮 -->
    <header class="auth-titlebar">
      <div class="titlebar-brand">
        <img :src="appIconUrl" class="titlebar-logo" alt="" draggable="false" />
        <span class="titlebar-name">AIO DataCenter</span>
        <span class="titlebar-sep">·</span>
        <span class="titlebar-sub">Desktop</span>
      </div>

      <div class="titlebar-controls" aria-label="窗口控制">
        <button
          type="button"
          class="win-button"
          title="最小化"
          aria-label="最小化"
          @click="handleMinimize"
        >
          <FluentIcon name="subtract" :size="12" />
        </button>
        <button
          type="button"
          class="win-button"
          :title="isMaximized ? '还原' : '最大化'"
          :aria-label="isMaximized ? '还原' : '最大化'"
          @click="handleToggleMaximize"
        >
          <FluentIcon :name="isMaximized ? 'square-multiple' : 'square'" :size="12" />
        </button>
        <button
          type="button"
          class="win-button win-button--close"
          title="关闭"
          aria-label="关闭"
          @click="handleClose"
        >
          <FluentIcon name="dismiss" :size="13" />
        </button>
      </div>
    </header>

    <main class="auth-main">
      <div class="auth-shell">
        <!-- 左侧：品牌视觉与系统遥测面板 -->
        <aside class="auth-showcase">
          <div class="showcase-pattern" aria-hidden="true"></div>

          <div class="showcase-top">
            <div class="brand-header">
              <div class="brand-logo-box">
                <img :src="appIconUrl" class="brand-logo-img" alt="AIO DataCenter" draggable="false" />
              </div>
              <div class="brand-meta">
                <div class="brand-title-row">
                  <span class="brand-name">AIO DataCenter</span>
                  <span class="brand-badge">PRO</span>
                </div>
                <span class="brand-domain">Enterprise Resource &amp; Inventory</span>
              </div>
            </div>

            <div class="showcase-hero">
              <h2>全域进销存与经营数据中心</h2>
              <p>采购、仓储、销售、往来账款与多维经营分析一体化实时协同，让每一笔业务清晰可溯。</p>
            </div>

            <div class="showcase-features">
              <div class="feature-item">
                <div class="feature-icon">
                  <FluentIcon name="chart" :size="16" />
                </div>
                <div class="feature-text">
                  <span class="feature-title">多维经营看板</span>
                  <span class="feature-desc">毛利、周转与现金流实时透视分析</span>
                </div>
              </div>

              <div class="feature-item">
                <div class="feature-icon">
                  <FluentIcon name="box" :size="16" />
                </div>
                <div class="feature-text">
                  <span class="feature-title">多仓精准核算</span>
                  <span class="feature-desc">批次追踪、成本核算与库存动态预警</span>
                </div>
              </div>

              <div class="feature-item">
                <div class="feature-icon">
                  <FluentIcon name="shield" :size="16" />
                </div>
                <div class="feature-text">
                  <span class="feature-title">本机与局域网协同</span>
                  <span class="feature-desc">高速本地存储，支持多终端实时同步</span>
                </div>
              </div>
            </div>
          </div>

          <!-- 嵌入式服务连接遥测卡片 -->
          <div class="showcase-bottom">
            <div class="telemetry-card" :class="`is-${serverStatus.connection}`">
              <div class="telemetry-header">
                <div class="status-indicator" :title="serverStatus.error || undefined">
                  <span class="status-dot"></span>
                  <span class="status-label">{{ statusBadgeLabel }}</span>
                </div>

                <div class="status-actions">
                  <button
                    v-if="serverStatus.connection === 'unreachable'"
                    type="button"
                    class="status-button"
                    @click="checkServerStatus"
                  >
                    <FluentIcon name="arrow-clockwise" :size="12" />
                    <span>重试</span>
                  </button>
                  <button
                    v-if="canEditConnection"
                    type="button"
                    class="status-button"
                    @click="connectionDialogVisible = true"
                  >
                    <FluentIcon name="settings" :size="12" />
                    <span>连接设置</span>
                  </button>
                </div>
              </div>

              <div class="telemetry-detail" :title="serverStatus.error || statusText">
                {{ statusText }}
              </div>
            </div>

            <div class="showcase-meta">
              <span>客户端版本 v{{ appVersion }}</span>
              <span class="meta-dot">·</span>
              <span>{{ serverStatus.isRemote ? '远程节点模式' : '本机直连模式' }}</span>
            </div>
          </div>
        </aside>

        <!-- 右侧：登录表单区 -->
        <section class="auth-panel" aria-labelledby="login-heading">
          <div class="panel-inner">
            <div class="auth-heading">
              <div class="heading-eyebrow">
                <FluentIcon name="shield-lock" :size="14" />
                <span>IDENTITY VERIFICATION</span>
              </div>
              <h1 id="login-heading">欢迎登录</h1>
              <p>请输入您的组织账号与密码以继续访问工作台</p>
            </div>

            <form class="auth-form" @submit.prevent="handleLogin">
              <div class="field">
                <label for="username">用户名</label>
                <div class="field-control" :class="{ 'is-disabled': loading }">
                  <span class="field-prefix">
                    <FluentIcon name="person" :size="16" />
                  </span>
                  <input
                    id="username"
                    v-model="form.username"
                    class="field-input"
                    type="text"
                    placeholder="请输入登录用户名"
                    autocomplete="username"
                    :disabled="loading"
                    @input="errorMessage = ''"
                  />
                  <button
                    v-if="form.username && !loading"
                    type="button"
                    class="affix-button"
                    tabindex="-1"
                    title="清空用户名"
                    aria-label="清空用户名"
                    @click="clearUsername"
                  >
                    <FluentIcon name="dismiss" :size="12" />
                  </button>
                </div>
              </div>

              <div class="field">
                <div class="field-label-row">
                  <label for="password">密码</label>
                  <span v-if="capsLockOn" class="capslock-hint">
                    <FluentIcon name="warning" :size="12" />
                    <span>大写锁定已开启</span>
                  </span>
                </div>
                <div class="field-control" :class="{ 'is-disabled': loading }">
                  <span class="field-prefix">
                    <FluentIcon name="lock" :size="16" />
                  </span>
                  <input
                    id="password"
                    v-model="form.password"
                    class="field-input"
                    :type="showPassword ? 'text' : 'password'"
                    placeholder="请输入登录密码"
                    autocomplete="current-password"
                    :disabled="loading"
                    @input="errorMessage = ''"
                    @keydown="checkCapsLock"
                    @keyup="checkCapsLock"
                    @blur="capsLockOn = false"
                  />
                  <button
                    type="button"
                    class="affix-button"
                    tabindex="-1"
                    :title="showPassword ? '隐藏密码' : '显示密码'"
                    :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                    @click="showPassword = !showPassword"
                  >
                    <FluentIcon :name="showPassword ? 'eye-off' : 'eye'" :size="16" />
                  </button>
                </div>
              </div>

              <div class="form-options">
                <label class="remember">
                  <input v-model="rememberMe" type="checkbox" class="remember-checkbox" />
                  <span class="remember-box">
                    <FluentIcon v-if="rememberMe" name="checkmark" :size="11" />
                  </span>
                  <span class="remember-label">记住用户名</span>
                </label>

                <span class="forgot-hint" title="请联系所属组织的系统管理员在「用户管理」中重置密码">
                  忘记密码？
                </span>
              </div>

              <transition name="auth-fade">
                <div v-if="errorMessage" class="auth-error" role="alert">
                  <FluentIcon name="error-circle" :size="15" class="error-icon" />
                  <span>{{ errorMessage }}</span>
                </div>
              </transition>

              <button
                type="submit"
                class="submit-button"
                :disabled="loading || versionBlocked"
              >
                <span v-if="loading" class="spinner"></span>
                <span>{{ loading ? '正在验证身份…' : '进入工作台' }}</span>
                <FluentIcon v-if="!loading" name="arrow-right" :size="15" class="submit-arrow" />
              </button>
            </form>

            <div class="panel-footer">
              <div class="footer-note">
                <FluentIcon name="info" :size="13" />
                <span>如需开通新账号或重置密码，请联系系统管理员</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>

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
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import Dialog from 'primevue/dialog'
import RemoteConnectionPanel from '../components/settings/RemoteConnectionPanel.vue'
import { login } from '../services/authService'
import { serverStatus, checkServerStatus } from '../services/serverStatus'
import { isDesktopRuntime } from '../services/remoteConfigService'
import appIconUrl from '../../build/icon.ico'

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
const capsLockOn = ref(false)
const loading = ref(false)
const errorMessage = ref('')
const rememberMe = ref(false)
const connectionDialogVisible = ref(false)
const canEditConnection = isDesktopRuntime()

const isMaximized = ref(false)
let unsubscribeMaximize: (() => void) | undefined

// 版本不一致时服务端会拒绝写操作，登录进去也用不了，直接拦在登录页
const versionBlocked = computed(() => serverStatus.connection === 'version-mismatch')

const statusBadgeLabel = computed(() => {
  switch (serverStatus.connection) {
    case 'checking':
      return '正在检测连接'
    case 'ok':
      return '服务连接正常'
    case 'version-mismatch':
      return '版本不匹配'
    case 'unreachable':
      return '服务未连接'
  }
})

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

onMounted(async () => {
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

  if (window.desktop?.isWindowMaximized) {
    try {
      isMaximized.value = await window.desktop.isWindowMaximized()
    } catch {
      // 非 Electron 环境忽略
    }
  }
  if (window.desktop?.onWindowMaximizeChange) {
    unsubscribeMaximize = window.desktop.onWindowMaximizeChange((maximized: boolean) => {
      isMaximized.value = maximized
    })
  }
})

onUnmounted(() => {
  unsubscribeMaximize?.()
})

function handleMinimize() {
  window.desktop?.minimizeWindow?.()
}

async function handleToggleMaximize() {
  if (window.desktop?.toggleMaximizeWindow) {
    isMaximized.value = await window.desktop.toggleMaximizeWindow()
  }
}

function handleClose() {
  window.desktop?.closeWindow?.()
}

function clearUsername() {
  form.username = ''
  errorMessage.value = ''
  document.getElementById('username')?.focus()
}

function checkCapsLock(e: KeyboardEvent) {
  if (typeof e.getModifierState === 'function') {
    capsLockOn.value = e.getModifierState('CapsLock')
  }
}

async function handleLogin() {
  if (versionBlocked.value) {
    errorMessage.value = '客户端与服务端版本不一致，请升级到同一版本后再登录'
    return
  }
  if (!form.username.trim()) {
    errorMessage.value = '请输入用户名'
    document.getElementById('username')?.focus()
    return
  }
  if (!form.password) {
    errorMessage.value = '请输入密码'
    document.getElementById('password')?.focus()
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
  user-select: none;
}

/* ── 背景建筑网格与氛围光晕 ── */
.auth-backdrop {
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 0;
}

.backdrop-glow {
  position: absolute;
  border-radius: var(--fui-radius-full);
  filter: blur(80px);
  opacity: 0.55;
}

.backdrop-glow--primary {
  width: 520px;
  height: 520px;
  top: -140px;
  left: -100px;
  background: radial-gradient(circle, var(--fui-brand-subtle) 0%, transparent 70%);
}

.backdrop-glow--secondary {
  width: 480px;
  height: 480px;
  right: -120px;
  bottom: -140px;
  background: radial-gradient(circle, var(--fui-brand-subtle-hover) 0%, transparent 72%);
}

.backdrop-grid {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--fui-stroke-2) 60%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--fui-stroke-2) 60%, transparent) 1px, transparent 1px);
  background-size: 32px 32px;
  mask-image: radial-gradient(ellipse 80% 70% at 50% 50%, var(--fui-text-1) 20%, transparent 100%);
}

/* ── 顶部拖动条 + 窗口控制按钮 ── */
.auth-titlebar {
  position: relative;
  z-index: 2;
  flex-shrink: 0;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 0 16px;
  -webkit-app-region: drag;
}

.titlebar-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}

.titlebar-logo {
  width: 16px;
  height: 16px;
  object-fit: contain;
}

.titlebar-name {
  font-weight: 600;
  color: var(--fui-text-2);
}

.titlebar-sep {
  color: var(--fui-text-disabled);
}

.titlebar-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.titlebar-controls {
  display: flex;
  align-items: stretch;
  height: 40px;
  -webkit-app-region: no-drag;
}

.win-button {
  width: 46px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-text-2);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.win-button:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.win-button:active {
  background: var(--fui-neutral-pressed);
}

.win-button--close:hover {
  background: var(--fui-danger-fg);
  color: var(--fui-on-brand);
}

.win-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

/* ── 主体居中舞台 ── */
.auth-main {
  position: relative;
  z-index: 1;
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px 24px 32px;
}

.auth-shell {
  width: 100%;
  max-width: 880px;
  min-height: 540px;
  display: grid;
  grid-template-columns: 1.05fr 1fr;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-dialog);
  overflow: hidden;
}

/* ── 左侧：品牌展示与遥测区 ── */
.auth-showcase {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 32px;
  background:
    linear-gradient(
      145deg,
      color-mix(in srgb, var(--fui-brand-subtle) 55%, var(--fui-neutral-bg-2)) 0%,
      var(--fui-neutral-bg-2) 55%,
      color-mix(in srgb, var(--fui-brand-subtle) 30%, var(--fui-neutral-bg-1)) 100%
    );
  border-right: 1px solid var(--fui-stroke-2);
  overflow: hidden;
}

.showcase-pattern {
  position: absolute;
  top: -80px;
  right: -80px;
  width: 280px;
  height: 280px;
  border-radius: var(--fui-radius-full);
  border: 1px solid color-mix(in srgb, var(--fui-brand-border) 55%, transparent);
  background: radial-gradient(
    circle,
    color-mix(in srgb, var(--fui-brand-subtle) 65%, transparent) 0%,
    transparent 70%
  );
  pointer-events: none;
}

.showcase-top {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.brand-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand-logo-box {
  width: 40px;
  height: 40px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  box-shadow: var(--fui-shadow-subtle);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 6px;
  box-sizing: border-box;
}

.brand-logo-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.brand-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.brand-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.brand-name {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  letter-spacing: -0.01em;
}

.brand-badge {
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 14px;
  letter-spacing: 0.04em;
}

.brand-domain {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.showcase-hero {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.showcase-hero h2 {
  margin: 0;
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 26px;
}

.showcase-hero p {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
  line-height: 20px;
}

/* ── 能力亮点卡片组 ── */
.showcase-features {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.feature-item {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px;
  border-radius: var(--fui-radius-lg);
  background: color-mix(in srgb, var(--fui-neutral-bg-1) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--fui-stroke-2) 85%, transparent);
  transition: border-color 0.15s ease, background 0.15s ease;
}

.feature-item:hover {
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand-border);
}

.feature-icon {
  width: 32px;
  height: 32px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.feature-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.feature-title {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 18px;
}

.feature-desc {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  line-height: 16px;
}

/* ── 底部连接遥测卡片 ── */
.showcase-bottom {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 24px;
}

.telemetry-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
}

.telemetry-card.is-version-mismatch {
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
}

.telemetry-card.is-unreachable {
  background: var(--fui-danger-bg);
  border-color: var(--fui-danger-stroke);
}

.telemetry-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.status-indicator {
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
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--fui-success-fg) 20%, transparent);
}

.is-version-mismatch .status-dot {
  background: var(--fui-warning-fg);
}

.is-unreachable .status-dot {
  background: var(--fui-danger-fg);
}

.status-label {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-1);
}

.is-version-mismatch .status-label,
.is-version-mismatch .telemetry-detail {
  color: var(--fui-warning-fg);
}

.is-unreachable .status-label,
.is-unreachable .telemetry-detail {
  color: var(--fui-danger-fg);
}

.telemetry-detail {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  line-height: 16px;
  word-break: break-all;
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
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.status-button:hover {
  background: var(--fui-neutral-bg-3);
  border-color: var(--fui-stroke-1);
  color: var(--fui-text-1);
}

.status-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.showcase-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.meta-dot {
  color: var(--fui-text-disabled);
}

/* ── 右侧：登录表单工作区 ── */
.auth-panel {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 48px 32px;
  background: var(--fui-neutral-bg-1);
}

.panel-inner {
  width: 100%;
  max-width: 340px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.auth-heading {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.heading-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  padding: 2px 8px;
  margin-bottom: 4px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  letter-spacing: 0.04em;
}

.auth-heading h1 {
  margin: 0;
  font-size: var(--fui-fs-display);
  font-weight: 600;
  color: var(--fui-text-1);
  letter-spacing: -0.02em;
}

.auth-heading p {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-3);
}

/* ── 表单控件 ── */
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

.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.field label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
}

.capslock-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-warning-fg);
}

.field-control {
  position: relative;
  display: flex;
  align-items: center;
  height: 38px;
  padding: 0 6px 0 10px;
  box-sizing: border-box;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
  transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

.field-control:hover:not(.is-disabled):not(:focus-within) {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-3);
}

.field-control:focus-within {
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand);
  box-shadow: 0 0 0 3px var(--fui-brand-subtle);
}

.field-control.is-disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.field-prefix {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fui-text-3);
  margin-right: 8px;
  flex-shrink: 0;
  transition: color 0.15s ease;
}

.field-control:focus-within .field-prefix {
  color: var(--fui-brand);
}

.field-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-md);
  user-select: text;
}

.field-input::placeholder {
  color: var(--fui-text-disabled);
  font-size: var(--fui-fs-base);
}

.field-input:disabled {
  color: var(--fui-text-disabled);
  cursor: not-allowed;
}

/* 浏览器自动填充会强刷一层浅色底（暗色下成白底白字），用 inset 阴影盖回 token 底色 */
.field-input:-webkit-autofill,
.field-input:-webkit-autofill:hover,
.field-input:-webkit-autofill:focus {
  -webkit-text-fill-color: var(--fui-text-1);
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-2) inset;
  caret-color: var(--fui-text-1);
}

.field-control:focus-within .field-input:-webkit-autofill {
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-1) inset;
}

.affix-button {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin-left: 4px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease;
}

.affix-button:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

/* ── 记住我 & 辅助提示 ── */
.form-options {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.remember {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
}

.remember-checkbox {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
  pointer-events: none;
}

.remember-box {
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-on-brand);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.remember:hover .remember-box {
  border-color: var(--fui-brand);
}

.remember-checkbox:checked + .remember-box {
  background: var(--fui-brand);
  border-color: var(--fui-brand);
}

.remember-checkbox:focus-visible + .remember-box {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.remember-label {
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
}

.forgot-hint {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  cursor: help;
  transition: color 0.15s ease;
}

.forgot-hint:hover {
  color: var(--fui-brand);
}

/* ── 错误横幅 ── */
.auth-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-danger-bg);
  border: 1px solid var(--fui-danger-stroke);
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-danger-fg);
  line-height: 18px;
}

.error-icon {
  flex-shrink: 0;
}

.auth-fade-enter-active,
.auth-fade-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.auth-fade-enter-from,
.auth-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

/* ── 主提交按钮 ── */
.submit-button {
  height: 38px;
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
  box-shadow: var(--fui-shadow-subtle);
  transition: background 0.15s ease, transform 0.12s ease;
}

.submit-button:hover:not(:disabled) {
  background: var(--fui-brand-hover);
}

.submit-button:hover:not(:disabled) .submit-arrow {
  transform: translateX(3px);
}

.submit-button:active:not(:disabled) {
  background: var(--fui-brand-pressed);
  transform: scale(0.99);
}

.submit-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.submit-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.submit-arrow {
  transition: transform 0.15s ease;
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

/* ── 表单底部安全说明 ── */
.panel-footer {
  padding-top: 16px;
  border-top: 1px solid var(--fui-stroke-subtle);
}

.footer-note {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

@keyframes pulse {
  to { opacity: 0.35; }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

/* ── 窄屏自适应 ── */
@media (max-width: 820px) {
  .auth-shell {
    max-width: 420px;
    min-height: auto;
    grid-template-columns: 1fr;
  }

  .auth-showcase {
    padding: 20px 24px;
    border-right: none;
    border-bottom: 1px solid var(--fui-stroke-2);
  }

  .showcase-hero,
  .showcase-features {
    display: none;
  }

  .showcase-bottom {
    margin-top: 16px;
  }

  .auth-panel {
    padding: 32px 24px;
  }
}
</style>
