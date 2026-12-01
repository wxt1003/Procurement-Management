<script setup lang="ts">
/**
 * 全局在线升级浮条（全员直连 VPS 版）：
 * - 远程客户端：主机版本高于本机 → 自动按主机精确版本从 VPS 下载 → 15 秒倒计时自动安装重启（可推迟 5 分钟）。
 * - 主机（强制升级）：检测到强制升级 → 自动从 VPS 下载 → 登录页自动倒计时升级；已登录工作台时不强杀，提示尽快点击或关闭软件时自动升级。
 * - 主机（普通更新）：后台静默预下载 → 下载就绪后显示可关闭提示条（点「退出时升级」隐藏提示，正常关闭软件时自动静默升级）。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { serverStatus } from '../../services/serverStatus'
import {
  appUpdateState,
  canAutoUpdate,
  cancelAppUpdateDownload,
  compareVersions,
  formatBytes,
  formatSpeed,
  retryUpdateFlow,
  runUpdateCheck,
  triggerInstallReadyUpdate,
} from '../../services/clientUpdateService'

const HOST_CHECK_INTERVAL_MS = 15 * 60_000
const REMOTE_CHECK_INTERVAL_MS = 60_000
const COUNTDOWN_SECONDS = 15
const POSTPONE_MS = 5 * 60_000

const route = useRoute()
const enabled = canAutoUpdate()
const isRemote = serverStatus.isRemote

const countdown = ref(0)
/** 用户点击「退出时升级」或「知道了」后，对同一版本不再重复弹出 */
const dismissedVersion = ref('')

let checkTimer: number | null = null
let countdownTimer: number | null = null
let postponeTimer: number | null = null

const targetVersion = computed(() => appUpdateState.release?.version || appUpdateState.hostVersion || '')
const isAuthPage = computed(() => Boolean(route.meta?.public || route.path === '/login' || route.path === '/setup'))
const isMandatoryNow = computed(() => {
  if (isRemote) return appUpdateState.hasUpdate && !appUpdateState.aheadOfHost
  return appUpdateState.hasUpdate && appUpdateState.forceUpdate
})
const shouldAutoCountdown = computed(() => {
  if (appUpdateState.phase !== 'ready') return false
  // 远程客户端落后于主机版本时无法写入，自动倒计时；主机仅在登录页遇到强制升级时自动倒计时，工作台内绝不强杀正在开单的主机
  if (isRemote) return true
  return appUpdateState.forceUpdate && isAuthPage.value
})

const percent = computed(() => (
  appUpdateState.total > 0 ? Math.min(100, Math.round((appUpdateState.received / appUpdateState.total) * 100)) : 0
))

const speedText = computed(() => formatSpeed(appUpdateState.speedBytesPerSec))

const visible = computed(() => {
  if (!enabled) return false
  const phase = appUpdateState.phase
  if (phase === 'idle' || phase === 'checking' || phase === 'available') return false
  if (phase === 'ahead') return false
  if (!isMandatoryNow.value && targetVersion.value && dismissedVersion.value === targetVersion.value) {
    return false
  }
  // 主机普通更新下载过程中保持后台静默，下载就绪后再柔和提示（避免打扰开单）
  if (!isRemote && !appUpdateState.forceUpdate && phase === 'downloading') {
    return false
  }
  if (phase === 'missing' && dismissedVersion.value === targetVersion.value) {
    return false
  }
  return true
})

function check(): Promise<unknown> {
  if (!enabled) return Promise.resolve()
  if (isRemote) {
    const serverVer = serverStatus.serverVersion
    if (!serverVer || compareVersions(serverVer, appUpdateState.currentVersion) <= 0) {
      return Promise.resolve()
    }
    return runUpdateCheck({ hostVersion: serverVer, autoDownload: true, silentErrors: true })
  }
  return runUpdateCheck({ autoDownload: true, silentErrors: true })
}

function startCountdown() {
  stopCountdown()
  if (!shouldAutoCountdown.value) return
  countdown.value = COUNTDOWN_SECONDS
  countdownTimer = window.setInterval(() => {
    countdown.value -= 1
    if (countdown.value <= 0) void install()
  }, 1000)
}

function stopCountdown() {
  if (countdownTimer) window.clearInterval(countdownTimer)
  countdownTimer = null
}

async function install() {
  stopCountdown()
  if (postponeTimer) {
    window.clearTimeout(postponeTimer)
    postponeTimer = null
  }
  try {
    await triggerInstallReadyUpdate()
  } catch {
    // 错误状态已写入 appUpdateState.errorText
  }
}

function postpone() {
  stopCountdown()
  countdown.value = 0
  if (postponeTimer) window.clearTimeout(postponeTimer)
  postponeTimer = window.setTimeout(startCountdown, POSTPONE_MS)
}

function dismissForLater() {
  stopCountdown()
  if (targetVersion.value) dismissedVersion.value = targetVersion.value
}

async function cancelDownload() {
  await cancelAppUpdateDownload()
}

async function retry() {
  dismissedVersion.value = ''
  await retryUpdateFlow(isRemote ? serverStatus.serverVersion : undefined)
}

watch(
  () => [appUpdateState.phase, shouldAutoCountdown.value] as const,
  ([phase, auto]) => {
    if (phase === 'ready' && auto) {
      startCountdown()
    } else if (phase !== 'ready') {
      stopCountdown()
      countdown.value = 0
    }
  },
)

// 远程模式：登录页或健康检查一发现主机版本变化就立即触发检查
watch(
  () => serverStatus.serverVersion,
  version => {
    if (isRemote && version && version !== appUpdateState.currentVersion) {
      void check()
    }
  },
)

onMounted(() => {
  if (!enabled) return
  void check()
  checkTimer = window.setInterval(check, isRemote ? REMOTE_CHECK_INTERVAL_MS : HOST_CHECK_INTERVAL_MS)
})

onBeforeUnmount(() => {
  if (checkTimer) window.clearInterval(checkTimer)
  if (postponeTimer) window.clearTimeout(postponeTimer)
  stopCountdown()
})
</script>

<template>
  <transition name="cu-pop">
    <div v-if="visible" class="cu-card" :class="{ 'is-force': isMandatoryNow }" role="status">
      <div class="cu-head">
        <FluentIcon
          :name="appUpdateState.phase === 'error' || appUpdateState.phase === 'yanked' ? 'warning' : appUpdateState.phase === 'missing' ? 'info' : 'arrow-download'"
          :size="16"
          class="cu-icon"
          :class="`is-${appUpdateState.phase}`"
        />
        <span class="cu-title">
          <template v-if="appUpdateState.phase === 'yanked'">主机版本 {{ targetVersion }} 已被撤回</template>
          <template v-else-if="appUpdateState.phase === 'missing' || appUpdateState.phase === 'error'">
            {{ isMandatoryNow ? `需要升级到 v${targetVersion}` : `新版本 v${targetVersion} 下载失败` }}
          </template>
          <template v-else-if="appUpdateState.phase === 'ready' && !isRemote && !appUpdateState.forceUpdate">
            新版本 v{{ targetVersion }} 已下载就绪
          </template>
          <template v-else-if="appUpdateState.forceUpdate && !isRemote">
            需要强制升级到 v{{ targetVersion }}
          </template>
          <template v-else>正在升级到 v{{ targetVersion }}</template>
        </span>
        <span class="cu-version">当前 v{{ appUpdateState.currentVersion }}</span>
      </div>

      <template v-if="appUpdateState.phase === 'downloading'">
        <div class="cu-bar"><div class="cu-bar-fill" :style="{ width: `${percent}%` }" /></div>
        <div class="cu-text">
          正在从更新服务器下载 {{ percent }}%（{{ formatBytes(appUpdateState.received) }} / {{ formatBytes(appUpdateState.total) }}<template v-if="speedText"> · {{ speedText }}</template>）<template v-if="appUpdateState.resumed"> · 断点续传</template>
        </div>
        <div v-if="!isMandatoryNow" class="cu-actions">
          <button type="button" class="cu-btn" @click="cancelDownload">暂停下载</button>
        </div>
      </template>

      <template v-else-if="appUpdateState.phase === 'ready'">
        <div v-if="appUpdateState.release?.releaseNotes" class="cu-notes">
          {{ appUpdateState.release.releaseNotes }}
        </div>
        <div class="cu-text">
          <template v-if="countdown > 0">
            新版本已校验就绪，{{ countdown }} 秒后关闭软件并静默安装，装完会自动重新打开。
          </template>
          <template v-else-if="!isRemote && appUpdateState.forceUpdate">
            强制升级包已就绪，请保存当前单据后立即升级；关闭软件时也会在自动备份后完成升级。
          </template>
          <template v-else-if="!isRemote">
            新版本已下载校验完成，正常退出软件后会自动静默升级，也可以现在立即重启升级。
          </template>
          <template v-else>
            新版本已下载，5 分钟后再提醒。当前版本与主机不一致，不能保存数据。
          </template>
        </div>
        <div class="cu-actions">
          <button v-if="countdown > 0" type="button" class="cu-btn" @click="postpone">稍后</button>
          <button v-else-if="!isRemote && !appUpdateState.forceUpdate" type="button" class="cu-btn" @click="dismissForLater">退出时自动升级</button>
          <button type="button" class="cu-btn is-primary" @click="install">立即升级</button>
        </div>
      </template>

      <div v-else-if="appUpdateState.phase === 'installing'" class="cu-text">
        正在关闭数据服务并启动静默安装…
      </div>

      <template v-else-if="appUpdateState.phase === 'yanked'">
        <div class="cu-text is-error">
          主机当前版本 v{{ targetVersion }} 已在更新服务器上撤回，请先在主机上升级到最新正式版，客户端会自动同步。
        </div>
        <div class="cu-actions">
          <button type="button" class="cu-btn" @click="retry">重新检测</button>
        </div>
      </template>

      <template v-else-if="appUpdateState.phase === 'missing'">
        <div class="cu-text">
          主机已运行 v{{ targetVersion }}，但更新服务器暂未找到对应版本的安装包，请联系管理员在更新后台发布该版本。
        </div>
        <div class="cu-actions">
          <button type="button" class="cu-btn" @click="dismissForLater">知道了</button>
          <button type="button" class="cu-btn is-primary" @click="retry">重试</button>
        </div>
      </template>

      <template v-else-if="appUpdateState.phase === 'error'">
        <div class="cu-text is-error">{{ appUpdateState.errorText }}</div>
        <div class="cu-actions">
          <button v-if="!isMandatoryNow" type="button" class="cu-btn" @click="dismissForLater">关闭</button>
          <button type="button" class="cu-btn is-primary" @click="retry">重试</button>
        </div>
      </template>
    </div>
  </transition>
</template>

<style scoped>
/* 底部居中：右下角是 Toast，左下角是侧栏状态行。层级要盖过登录页整页 */
.cu-card {
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  width: 420px;
  padding: 12px 16px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-flyout);
  z-index: var(--fui-z-lock);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cu-card.is-force {
  border-color: var(--fui-warning-stroke);
}

.cu-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cu-icon { color: var(--fui-brand); flex-shrink: 0; }
.cu-icon.is-error, .cu-icon.is-yanked { color: var(--fui-warning-fg); }
.cu-icon.is-missing { color: var(--fui-info-fg); }

.cu-title {
  flex: 1;
  min-width: 0;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

.cu-version {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  flex-shrink: 0;
}

.cu-bar {
  height: 4px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  overflow: hidden;
}

.cu-bar-fill {
  height: 100%;
  background: var(--fui-brand);
  transition: width 200ms ease;
}

.cu-notes {
  max-height: 72px;
  overflow: auto;
  padding: 6px 8px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.cu-text {
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-2);
}
.cu-text.is-error { color: var(--fui-danger-fg); }

.cu-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.cu-btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
  transition: background 120ms ease;
}
.cu-btn:hover { background: var(--fui-neutral-bg-3); }

.cu-btn.is-primary {
  border-color: var(--fui-brand);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
}
.cu-btn.is-primary:hover { background: var(--fui-brand-hover); }

.cu-pop-enter-active,
.cu-pop-leave-active {
  transition: opacity 160ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.cu-pop-enter-from,
.cu-pop-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
</style>
