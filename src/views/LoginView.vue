<template>
  <div class="auth-page">
    <!-- 方案一背景层：科技细网格 + 十字节点 + 径向遮罩 + 弥散极光 + 抽象机柜线框 -->
    <div class="auth-backdrop" aria-hidden="true">
      <div class="theme-aurora-bg"></div>
      <div class="theme-aurora-crosses"></div>
      <div class="theme-aurora-mask"></div>
      <div class="aurora-blob aurora-blob--1"></div>
      <div class="aurora-blob aurora-blob--2"></div>
      <div class="aurora-blob aurora-blob--3"></div>

      <svg class="aurora-datacenter-svg" viewBox="0 0 200 200" fill="none">
        <path d="M20 180 L100 140 L180 180 L100 220 Z" stroke="currentColor" stroke-width="1.5" />
        <path d="M20 140 L100 100 L180 140 L100 180 Z" stroke="currentColor" stroke-width="1.5" />
        <path d="M20 100 L100 60 L180 100 L100 140 Z" stroke="currentColor" stroke-width="1.5" />
        <line x1="20" y1="100" x2="20" y2="180" stroke="currentColor" stroke-width="1.5" />
        <line x1="100" y1="60" x2="100" y2="220" stroke="currentColor" stroke-width="1.5" />
        <line x1="180" y1="100" x2="180" y2="180" stroke="currentColor" stroke-width="1.5" />
      </svg>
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
      <div class="auth-column">
        <!-- 卡片上方品牌标识：程序图标在上，名称在下 -->
        <div class="brand-hero">
          <div class="brand-icon-box" aria-hidden="true">
            <img :src="appIconUrl" class="brand-logo-img" alt="AIO DataCenter" draggable="false" />
          </div>
          <h1 class="brand-title-text">AIO DataCenter</h1>
        </div>

        <!-- 扁平化居中登录卡片 -->
        <section class="login-card" aria-label="登录">
          <div class="card-top-accent" aria-hidden="true"></div>

          <form class="auth-form" novalidate @submit.prevent="handleLogin">
            <div class="field">
              <label for="username">用户名</label>
              <div
                class="field-control"
                :class="{ 'is-disabled': loading, 'is-error': errorMessage && errorField === 'username' }"
              >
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
                  @input="clearValidationError"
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
                <span v-if="capsLockOn" class="capslock-hint" role="status">
                  <FluentIcon name="warning" :size="12" />
                  <span>大写锁定已开启</span>
                </span>
              </div>
              <div
                class="field-control"
                :class="{ 'is-disabled': loading, 'is-error': errorMessage && errorField === 'password' }"
              >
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
                  @input="clearValidationError"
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

              <button
                type="button"
                class="forgot-hint"
                title="请联系所属组织的系统管理员在「用户管理」中重置密码"
                @click="forgotTipVisible = !forgotTipVisible"
              >
                忘记密码？
              </button>
            </div>

            <transition name="auth-fade">
              <div v-if="forgotTipVisible && !errorMessage" class="auth-info" role="status">
                <FluentIcon name="info" :size="14" class="info-icon" />
                <span>请联系所属组织的系统管理员在「用户管理」中重置密码</span>
              </div>
            </transition>

            <transition name="auth-fade">
              <div v-if="errorMessage" class="auth-error" role="alert">
                <FluentIcon name="error-circle" :size="15" class="error-icon" />
                <span>{{ errorMessage }}</span>
              </div>
            </transition>

            <button
              type="submit"
              class="submit-button"
              :disabled="loading || loginBlocked"
            >
              <span v-if="loading" class="spinner"></span>
              <span>{{ loading ? '正在验证身份…' : forceUpdateBlocked ? '请先完成强制升级' : '进入工作台' }}</span>
              <FluentIcon v-if="!loading && !forceUpdateBlocked" name="arrow-right" :size="15" class="submit-arrow" />
            </button>
          </form>
        </section>

        <!-- 卡片下方：服务连接遥测卡片 -->
        <div class="telemetry-strip" :class="telemetryStripClass">
          <div class="telemetry-header">
            <div class="status-indicator" :title="serverStatus.error || statusText">
              <span class="status-dot"></span>
              <span class="status-label">{{ statusBadgeLabel }}</span>
              <span class="telemetry-inline-target">· {{ statusText }}</span>
            </div>

            <div class="status-actions">
              <button
                v-if="canCheckUpdate && (versionBlocked || forceUpdateBlocked)"
                type="button"
                class="status-button status-button--brand"
                @click="handleTelemetryUpdateAction"
              >
                <FluentIcon name="arrow-download" :size="12" />
                <span>{{ appUpdateState.phase === 'ready' ? '立即升级' : '查看更新' }}</span>
              </button>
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

        <!-- 底部说明与客户端版本/节点模式/在线更新 -->
        <div class="footer-meta-note">
          <span>如需开通新账号或重置密码，请联系系统管理员</span>
          <span class="footer-meta-sub">
            <span>客户端版本 v{{ appVersion }}</span>
            <span class="meta-dot">·</span>
            <span>{{ serverStatus.isRemote ? '远程节点模式' : '本机直连模式' }}</span>
            <template v-if="canCheckUpdate">
              <span class="meta-dot">·</span>
              <button
                type="button"
                class="footer-update-btn"
                :class="{ 'is-highlight': hasActionableUpdate }"
                :disabled="manualCheckingUpdate"
                @click="handleFooterUpdateClick"
              >
                {{ footerUpdateLabel }}
              </button>
            </template>
          </span>
        </div>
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

    <Dialog
      v-model:visible="updateDialogVisible"
      modal
      :draggable="false"
      header="软件在线更新"
      :base-z-index="DIALOG_BASE_Z_INDEX"
      :style="{ width: '460px' }"
    >
      <div class="update-dialog-body">
        <div class="update-version-row">
          <span class="update-ver-chip">当前版本 v{{ appVersion }}</span>
          <span v-if="appUpdateState.release && appUpdateState.hasUpdate" class="update-ver-chip is-brand">
            {{ appUpdateState.forceUpdate ? '强制升级' : '最新版本' }} v{{ appUpdateState.release.version }}
          </span>
          <span v-else-if="appUpdateState.aheadOfHost" class="update-ver-chip is-warn">
            主机版本 v{{ appUpdateState.hostVersion }}
          </span>
          <span v-else-if="appUpdateState.checkedAt" class="update-ver-chip is-ok">
            已是最新
          </span>
        </div>

        <p class="update-dialog-desc">
          <template v-if="appUpdateState.phase === 'downloading' && appUpdateState.release">
            正在从更新服务器下载 v{{ appUpdateState.release.version }}：{{ updatePercent }}%（{{ formatBytes(appUpdateState.received) }} / {{ formatBytes(appUpdateState.total) }}<template v-if="updateSpeedText"> · {{ updateSpeedText }}</template>）<template v-if="appUpdateState.resumed"> · 断点续传</template>
          </template>
          <template v-else-if="appUpdateState.phase === 'ready' && appUpdateState.release">
            v{{ appUpdateState.release.version }}（{{ formatBytes(appUpdateState.release.size) }}）已通过数字签名与完整性校验。
            <template v-if="!serverStatus.isRemote && !appUpdateState.forceUpdate">
              可以点击「立即升级」重启安装，也可以先登录继续使用。
            </template>
            <template v-else>
              点击「立即升级」将关闭软件并自动完成静默安装与重启。
            </template>
          </template>
          <template v-else-if="appUpdateState.phase === 'installing'">
            正在安全关闭服务并启动静默安装，请稍候…
          </template>
          <template v-else-if="appUpdateState.aheadOfHost">
            当前客户端版本（v{{ appVersion }}）高于主机版本（v{{ appUpdateState.hostVersion }}），请先在主机上升级软件后再登录。
          </template>
          <template v-else-if="appUpdateState.yanked">
            主机当前版本 v{{ appUpdateState.hostVersion }} 已在更新服务器上撤回，请先在主机上升级到最新正式版。
          </template>
          <template v-else-if="appUpdateState.phase === 'missing'">
            更新服务器上暂未找到与主机匹配的 v{{ appUpdateState.hostVersion }} 安装包，请联系管理员发布该版本。
          </template>
          <template v-else-if="appUpdateState.hasUpdate && appUpdateState.release">
            发现新版本 v{{ appUpdateState.release.version }}（{{ formatBytes(appUpdateState.release.size) }}），可直接从更新服务器高速下载升级。
          </template>
          <template v-else>
            当前已是最新可用版本（v{{ appVersion }}）。
            <template v-if="!serverStatus.isRemote">每次启动软件时会自动检测新版本并下载，也可随时点击「重新检查」。</template>
          </template>
        </p>

        <div v-if="appUpdateState.phase === 'downloading'" class="update-progress-track">
          <div class="update-progress-fill" :style="{ width: `${updatePercent}%` }"></div>
        </div>

        <div v-if="appUpdateState.release?.releaseNotes && appUpdateState.hasUpdate" class="update-notes-box">
          <div class="update-notes-label">更新说明</div>
          <div class="update-notes-content">{{ appUpdateState.release.releaseNotes }}</div>
        </div>

        <div v-if="appUpdateState.errorText" class="auth-error" role="alert">
          <FluentIcon name="error-circle" :size="15" class="error-icon" />
          <span>{{ appUpdateState.errorText }}</span>
        </div>

        <div class="update-dialog-actions">
          <button
            v-if="appUpdateState.phase === 'downloading' && !loginBlocked"
            type="button"
            class="update-action-btn"
            @click="handleCancelUpdateDownload"
          >
            暂停下载
          </button>
          <button
            v-else-if="appUpdateState.phase !== 'downloading' && appUpdateState.phase !== 'installing'"
            type="button"
            class="update-action-btn"
            :disabled="manualCheckingUpdate || appUpdateState.phase === 'checking'"
            @click="handleManualCheckUpdate"
          >
            {{ manualCheckingUpdate || appUpdateState.phase === 'checking' ? '正在检查…' : '重新检查' }}
          </button>

          <button
            v-if="appUpdateState.phase === 'ready' && appUpdateState.release"
            type="button"
            class="update-action-btn is-primary"
            @click="handleInstallNow"
          >
            立即升级
          </button>
          <button
            v-else-if="appUpdateState.phase === 'available' && appUpdateState.release"
            type="button"
            class="update-action-btn is-primary"
            @click="handleStartDownload"
          >
            下载更新
          </button>
          <button
            v-else-if="appUpdateState.phase === 'error'"
            type="button"
            class="update-action-btn is-primary"
            @click="handleRetryUpdate"
          >
            重试
          </button>
        </div>
      </div>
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
import {
  appUpdateState,
  canAutoUpdate,
  cancelAppUpdateDownload,
  compareVersions,
  formatBytes,
  formatSpeed,
  retryUpdateFlow,
  runUpdateCheck,
  startReleaseDownload,
  triggerInstallReadyUpdate,
} from '../services/clientUpdateService'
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
const errorField = ref<'username' | 'password' | ''>('')
const forgotTipVisible = ref(false)
const rememberMe = ref(false)
const connectionDialogVisible = ref(false)
const updateDialogVisible = ref(false)
const manualCheckingUpdate = ref(false)
const canEditConnection = isDesktopRuntime()
const canCheckUpdate = canAutoUpdate()

const isMaximized = ref(false)
let unsubscribeMaximize: (() => void) | undefined

// 版本不一致时服务端会拒绝写操作，登录进去也用不了，直接拦在登录页
const versionBlocked = computed(() => serverStatus.connection === 'version-mismatch')
// VPS 标记了强制升级时，主机在登录页必须先完成升级再进入工作台
const forceUpdateBlocked = computed(() =>
  !serverStatus.isRemote && appUpdateState.hasUpdate && appUpdateState.forceUpdate,
)
const loginBlocked = computed(() => versionBlocked.value || forceUpdateBlocked.value)

const updatePercent = computed(() => (
  appUpdateState.total > 0 ? Math.min(100, Math.round((appUpdateState.received / appUpdateState.total) * 100)) : 0
))
const updateSpeedText = computed(() => formatSpeed(appUpdateState.speedBytesPerSec))
const hasActionableUpdate = computed(() => appUpdateState.hasUpdate && !appUpdateState.aheadOfHost)

const telemetryStripClass = computed(() => {
  if (forceUpdateBlocked.value && serverStatus.connection === 'ok') return 'is-version-mismatch'
  return `is-${serverStatus.connection}`
})

const footerUpdateLabel = computed(() => {
  if (manualCheckingUpdate.value || appUpdateState.phase === 'checking') return '检查更新中…'
  if (appUpdateState.phase === 'downloading' && appUpdateState.release) {
    return `正在下载 v${appUpdateState.release.version} (${updatePercent.value}%)`
  }
  if (appUpdateState.phase === 'ready' && appUpdateState.release) {
    return `v${appUpdateState.release.version} 已就绪 · 立即升级`
  }
  if (appUpdateState.hasUpdate && appUpdateState.release) {
    return appUpdateState.forceUpdate
      ? `需强制升级 v${appUpdateState.release.version}`
      : `发现新版本 v${appUpdateState.release.version}`
  }
  return '检查更新'
})

const statusBadgeLabel = computed(() => {
  if (forceUpdateBlocked.value && serverStatus.connection === 'ok') return '需要强制升级'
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
  if (forceUpdateBlocked.value && serverStatus.connection === 'ok') {
    const ver = appUpdateState.release?.version || ''
    return ver
      ? `检测到强制升级版本 v${ver}，请完成升级后再登录系统`
      : '检测到强制升级版本，请完成升级后再登录系统'
  }
  const target = serverStatus.isRemote ? `远程服务端 ${serverStatus.apiBaseUrl}` : '本机数据服务'
  switch (serverStatus.connection) {
    case 'checking':
      return `正在连接${target}…`
    case 'ok':
      return `已连接${target}`
    case 'version-mismatch': {
      const srv = serverStatus.serverVersion || ''
      if (srv && compareVersions(srv, serverStatus.clientVersion) < 0) {
        return `客户端版本（v${serverStatus.clientVersion}）高于主机（v${srv}），请先在主机上升级后再登录`
      }
      return `版本不一致：客户端 v${serverStatus.clientVersion}，主机 v${srv || '未知'}，正在从更新服务器同步升级`
    }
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

function clearValidationError() {
  errorMessage.value = ''
  errorField.value = ''
}

function clearUsername() {
  form.username = ''
  clearValidationError()
  document.getElementById('username')?.focus()
}

function checkCapsLock(e: KeyboardEvent) {
  if (typeof e.getModifierState === 'function') {
    capsLockOn.value = e.getModifierState('CapsLock')
  }
}

async function handleManualCheckUpdate() {
  if (!canCheckUpdate) return
  manualCheckingUpdate.value = true
  try {
    await runUpdateCheck({
      hostVersion: serverStatus.isRemote ? serverStatus.serverVersion : undefined,
      autoDownload: true,
      silentErrors: false,
    })
  } finally {
    manualCheckingUpdate.value = false
  }
}

async function handleFooterUpdateClick() {
  if (!canCheckUpdate) return
  updateDialogVisible.value = true
  if (appUpdateState.phase === 'idle' || (!appUpdateState.checkedAt && appUpdateState.phase !== 'downloading' && appUpdateState.phase !== 'ready')) {
    await handleManualCheckUpdate()
  }
}

async function handleTelemetryUpdateAction() {
  if (appUpdateState.phase === 'ready' && appUpdateState.release) {
    await handleInstallNow()
    return
  }
  updateDialogVisible.value = true
  if (appUpdateState.phase === 'idle' || appUpdateState.phase === 'error') {
    await handleManualCheckUpdate()
  }
}

async function handleStartDownload() {
  if (!appUpdateState.release) return
  await startReleaseDownload(appUpdateState.release)
}

async function handleCancelUpdateDownload() {
  await cancelAppUpdateDownload()
}

async function handleRetryUpdate() {
  await retryUpdateFlow(serverStatus.isRemote ? serverStatus.serverVersion : undefined)
}

async function handleInstallNow() {
  try {
    await triggerInstallReadyUpdate()
  } catch {
    updateDialogVisible.value = true
  }
}

async function handleLogin() {
  if (forceUpdateBlocked.value) {
    errorMessage.value = '检测到强制升级版本，请先完成软件升级后再登录'
    errorField.value = ''
    updateDialogVisible.value = true
    return
  }
  if (versionBlocked.value) {
    errorMessage.value = '客户端与主机版本不一致，请等待升级到同一版本后再登录'
    errorField.value = ''
    return
  }
  if (!form.username.trim()) {
    errorMessage.value = '请输入用户名'
    errorField.value = 'username'
    document.getElementById('username')?.focus()
    return
  }
  if (!form.password) {
    errorMessage.value = '请输入密码'
    errorField.value = 'password'
    document.getElementById('password')?.focus()
    return
  }

  loading.value = true
  clearValidationError()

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
      errorField.value = ''
    } else if (err?.code === 'ACCOUNT_DISABLED') {
      errorMessage.value = '该账号已被禁用，请联系系统管理员'
      errorField.value = 'username'
    } else if (err?.code === 'INVALID_CREDENTIALS' || err?.status === 401) {
      errorMessage.value = '用户名或密码错误'
      errorField.value = 'password'
    } else if (err?.code === 'NETWORK_ERROR') {
      errorMessage.value = '无法连接到服务端，请检查网络设置'
      errorField.value = ''
      void refreshServerStatus()
    } else {
      errorMessage.value = err?.message || '登录失败，请稍后重试'
      errorField.value = ''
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

/* ── 方案一背景：科技细网格 + 十字节点 + 径向遮罩 + 弥散极光 ── */
.auth-backdrop {
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 0;
}

.theme-aurora-bg {
  position: absolute;
  inset: 0;
  background-color: var(--fui-neutral-bg-2);
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--fui-brand) 6%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--fui-brand) 6%, transparent) 1px, transparent 1px);
  background-size: 32px 32px;
}

.theme-aurora-crosses {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(color-mix(in srgb, var(--fui-brand) 22%, transparent) 1px, transparent 1px);
  background-size: 128px 128px;
  opacity: 0.6;
}

.theme-aurora-mask {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 50%, transparent 20%, var(--fui-neutral-bg-2) 90%);
}

.aurora-blob {
  position: absolute;
  border-radius: var(--fui-radius-full);
  pointer-events: none;
}

.aurora-blob--1 {
  top: -112px;
  left: -96px;
  width: 520px;
  height: 520px;
  background: color-mix(in srgb, var(--fui-brand) 15%, transparent);
  filter: blur(95px);
  animation: auroraFloat1 14s infinite ease-in-out alternate;
}

.aurora-blob--2 {
  right: -96px;
  bottom: -128px;
  width: 500px;
  height: 500px;
  background: color-mix(in srgb, var(--fui-chart-7) 14%, transparent);
  filter: blur(95px);
  animation: auroraFloat2 18s infinite ease-in-out alternate;
}

.aurora-blob--3 {
  top: 25%;
  right: 25%;
  width: 320px;
  height: 320px;
  background: color-mix(in srgb, var(--fui-brand-border) 28%, transparent);
  filter: blur(80px);
  animation: auroraFloat1 16s infinite ease-in-out alternate-reverse;
}

.aurora-datacenter-svg {
  position: absolute;
  left: 32px;
  bottom: 32px;
  width: 256px;
  height: 256px;
  color: color-mix(in srgb, var(--fui-brand) 8%, transparent);
  display: none;
}

@media (min-width: 1024px) {
  .aurora-datacenter-svg {
    display: block;
  }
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
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 12px 20px 24px;
}

.auth-column {
  width: 100%;
  max-width: 396px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
}

/* ── 卡片上方品牌标识（图标在上，名称在下） ── */
.brand-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-bottom: 20px;
}

.brand-icon-box {
  width: 52px;
  height: 52px;
  border-radius: var(--fui-radius-lg);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  overflow: hidden;
}

.dark .brand-icon-box {
  padding: 6px;
  background: color-mix(in srgb, var(--fui-on-brand) 92%, transparent);
}

.brand-logo-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.brand-title-text {
  margin: 0;
  font-size: var(--fui-fs-display);
  font-weight: 600;
  color: var(--fui-text-1);
  letter-spacing: -0.02em;
  line-height: 1.25;
}

/* ── 扁平化居中登录卡片 ── */
.login-card {
  position: relative;
  width: 100%;
  padding: 24px 32px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  overflow: hidden;
}

.card-top-accent {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  background: var(--fui-brand);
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
  font-weight: 500;
  color: var(--fui-warning-fg);
}

.field-control {
  position: relative;
  display: flex;
  align-items: center;
  height: 38px;
  padding: 0 6px 0 10px;
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-3);
  transition: background 0.15s ease, border-color 0.15s ease;
}

.field-control:hover:not(.is-disabled):not(:focus-within) {
  background: var(--fui-neutral-bg-4);
}

.field-control:focus-within {
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand);
}

.field-control.is-error:not(:focus-within) {
  border-color: var(--fui-danger-fg);
  background: var(--fui-danger-bg);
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
  font-size: var(--fui-fs-base);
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
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-3) inset;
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

/* ── 记住我 & 忘记密码 ── */
.form-options {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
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
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.forgot-hint {
  border: none;
  background: transparent;
  padding: 0;
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  cursor: help;
  transition: color 0.15s ease;
}

.forgot-hint:hover {
  color: var(--fui-brand);
}

/* ── 提示与错误横幅 ── */
.auth-info,
.auth-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: var(--fui-fs-sm);
  line-height: 18px;
}

.auth-info {
  background: var(--fui-info-bg);
  border: 1px solid var(--fui-info-stroke);
  color: var(--fui-info-fg);
}

.auth-error {
  background: var(--fui-danger-bg);
  border: 1px solid var(--fui-danger-stroke);
  color: var(--fui-danger-fg);
}

.info-icon,
.error-icon {
  margin-top: 2px;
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

/* ── 扁平化主提交按钮 ── */
.submit-button {
  width: 100%;
  height: 38px;
  margin-top: 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease, opacity 0.15s ease;
}

.submit-button:hover:not(:disabled) {
  background: var(--fui-brand-hover);
}

.submit-button:hover:not(:disabled) .submit-arrow {
  transform: translateX(3px);
}

.submit-button:active:not(:disabled) {
  background: var(--fui-brand-pressed);
}

.submit-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.submit-button:disabled {
  opacity: 0.58;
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

/* ── 卡片下方扁平化连接遥测卡片 ── */
.telemetry-strip {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.telemetry-strip.is-version-mismatch {
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
}

.telemetry-strip.is-unreachable {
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

.telemetry-strip.is-checking .status-dot {
  background: var(--fui-brand);
  animation: pulse 0.9s ease-in-out infinite alternate;
}

.telemetry-strip.is-ok .status-dot {
  background: var(--fui-success-fg);
}

.telemetry-strip.is-version-mismatch .status-dot {
  background: var(--fui-warning-fg);
}

.telemetry-strip.is-unreachable .status-dot {
  background: var(--fui-danger-fg);
}

.status-label {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.telemetry-inline-target {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.telemetry-detail {
  display: none;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 18px;
  overflow-wrap: anywhere;
}

.telemetry-strip.is-version-mismatch .telemetry-detail,
.telemetry-strip.is-unreachable .telemetry-detail {
  display: block;
}

.telemetry-strip.is-version-mismatch .telemetry-inline-target,
.telemetry-strip.is-unreachable .telemetry-inline-target {
  display: none;
}

.telemetry-strip.is-version-mismatch .status-label,
.telemetry-strip.is-version-mismatch .telemetry-detail {
  color: var(--fui-warning-fg);
}

.telemetry-strip.is-unreachable .status-label,
.telemetry-strip.is-unreachable .telemetry-detail {
  color: var(--fui-danger-fg);
}

.status-actions {
  display: flex;
  align-items: center;
  gap: 6px;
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

.status-button--brand {
  border-color: var(--fui-brand);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
}

.status-button--brand:hover {
  border-color: var(--fui-brand-hover);
  background: var(--fui-brand-hover);
  color: var(--fui-on-brand);
}

/* ── 底部版本与模式说明 ── */
.footer-meta-note {
  margin: 12px 0 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  text-align: center;
  line-height: 18px;
}

.footer-meta-sub {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  flex-wrap: wrap;
  justify-content: center;
}

.footer-update-btn {
  border: none;
  background: transparent;
  padding: 0;
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-2);
  cursor: pointer;
  transition: color 0.15s ease;
}

.footer-update-btn:hover:not(:disabled) {
  color: var(--fui-brand);
}

.footer-update-btn.is-highlight {
  color: var(--fui-brand);
  font-weight: 600;
}

.footer-update-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}

.update-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.update-version-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.update-ver-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--fui-radius-full);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}

.update-ver-chip.is-brand {
  border-color: var(--fui-brand-border);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.update-ver-chip.is-ok {
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.update-ver-chip.is-warn {
  border-color: var(--fui-warning-stroke);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.update-dialog-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-2);
}

.update-progress-track {
  height: 6px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  overflow: hidden;
}

.update-progress-fill {
  height: 100%;
  background: var(--fui-brand);
  transition: width 200ms ease;
}

.update-notes-box {
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.update-notes-label {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-2);
  margin-bottom: 4px;
}

.update-notes-content {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  line-height: 1.6;
  max-height: 160px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.update-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

.update-action-btn {
  height: 32px;
  padding: 0 12px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.update-action-btn:hover:not(:disabled) {
  background: var(--fui-neutral-bg-3);
}

.update-action-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.update-action-btn.is-primary {
  border-color: var(--fui-brand);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
}

.update-action-btn.is-primary:hover:not(:disabled) {
  border-color: var(--fui-brand-hover);
  background: var(--fui-brand-hover);
}

.meta-dot {
  color: var(--fui-text-disabled);
}

@keyframes auroraFloat1 {
  0% { transform: translate(0, 0) scale(1); }
  50% { transform: translate(60px, 40px) scale(1.12); }
  100% { transform: translate(-20px, 70px) scale(0.95); }
}

@keyframes auroraFloat2 {
  0% { transform: translate(0, 0) scale(1); }
  50% { transform: translate(-70px, -50px) scale(1.15); }
  100% { transform: translate(40px, -30px) scale(0.92); }
}

@keyframes pulse {
  to { opacity: 0.35; }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 480px) {
  .login-card {
    padding: 20px;
  }
}
</style>
