<script setup lang="ts">
/**
 * 客户端自动升级提示（2026-10-27）。只在远程客户端上工作：
 * 服务端版本和本机不一致、主机上有同版本安装包 → 自动下载 → 倒计时后退出并静默安装，装完自动重新打开。
 * 版本不一致时写操作都会被服务端拒绝，所以不让用户一直拖着，「稍后」只推迟 5 分钟。
 *
 * 防死循环：装过某个版本、重开后还是旧版本（安装被拦、装到别的目录），就不再自动装，改成提示手动安装。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import packageJson from '../../../package.json'
import { serverStatus } from '../../services/serverStatus'
import {
  canAutoUpdate,
  compareVersions,
  downloadClientUpdate,
  formatBytes,
  getClientUpdateInfo,
  installDownloadedUpdate,
  onClientUpdateProgress,
  type ClientUpdateDownload,
} from '../../services/clientUpdateService'
import { errMsg } from '../../utils/errors'

type Phase = 'idle' | 'downloading' | 'ready' | 'installing' | 'missing' | 'error'

const ATTEMPT_KEY = 'clientUpdate.lastAttempt'
const CHECK_INTERVAL_MS = 60_000
const COUNTDOWN_SECONDS = 15
const POSTPONE_MS = 5 * 60_000

const clientVersion = packageJson.version
const phase = ref<Phase>('idle')
const target = ref<ClientUpdateDownload | null>(null)
const serverVersion = ref('')
const received = ref(0)
const total = ref(0)
const errorText = ref('')
const countdown = ref(0)
/** 用户关掉「主机没有安装包」提示后，同一个服务端版本不再弹 */
const dismissedVersion = ref('')

let checkTimer: number | null = null
let countdownTimer: number | null = null
let postponeTimer: number | null = null
let unsubscribeProgress: (() => void) | null = null
let checking: Promise<void> | null = null

const enabled = canAutoUpdate() && serverStatus.isRemote

const percent = computed(() => (total.value > 0 ? Math.min(100, Math.round((received.value / total.value) * 100)) : 0))

const visible = computed(() => {
  if (phase.value === 'idle') return false
  if (phase.value === 'missing') return dismissedVersion.value !== serverVersion.value
  return true
})

function readAttempt(): string {
  return localStorage.getItem(ATTEMPT_KEY) ?? ''
}

function check(): Promise<void> {
  // 挂载、版本变化和定时轮询共用一次检查，锁在第一个 await 之前生效。
  if (checking) return checking
  if (!enabled || phase.value === 'downloading' || phase.value === 'ready' || phase.value === 'installing') {
    return Promise.resolve()
  }
  checking = checkForUpdate().finally(() => { checking = null })
  return checking
}

async function checkForUpdate() {
  let info
  try {
    info = await getClientUpdateInfo()
  } catch {
    // 连不上、或者服务端还是不认识这个接口的老版本：登录页 / 状态栏自有提示，这里不打扰
    return
  }
  serverVersion.value = info.serverVersion
  if (info.serverVersion === clientVersion) {
    phase.value = 'idle'
    localStorage.removeItem(ATTEMPT_KEY)
    return
  }
  // 客户端比服务端新：该升的是主机，不往回装
  if (compareVersions(info.serverVersion, clientVersion) < 0) {
    phase.value = 'idle'
    return
  }
  const pkg = info.package
  if (!pkg || pkg.version !== info.serverVersion) {
    phase.value = 'missing'
    return
  }
  if (readAttempt() === pkg.version) {
    phase.value = 'error'
    errorText.value = `已经自动安装过 ${pkg.version}，但软件还是 ${clientVersion}。请关闭软件后，手动运行主机发来的安装包。`
    return
  }
  await startDownload(pkg)
}

async function startDownload(pkg: ClientUpdateDownload) {
  target.value = pkg
  phase.value = 'downloading'
  received.value = 0
  total.value = pkg.size
  errorText.value = ''
  try {
    await downloadClientUpdate(pkg)
    phase.value = 'ready'
    startCountdown()
  } catch (error) {
    phase.value = 'error'
    errorText.value = errMsg(error, '下载新版本失败')
  }
}

function startCountdown() {
  stopCountdown()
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
  if (!target.value) return
  phase.value = 'installing'
  localStorage.setItem(ATTEMPT_KEY, target.value.version)
  try {
    await installDownloadedUpdate(target.value.version)
  } catch (error) {
    localStorage.removeItem(ATTEMPT_KEY)
    phase.value = 'error'
    errorText.value = errMsg(error, '启动安装失败')
  }
}

function postpone() {
  stopCountdown()
  countdown.value = 0
  if (postponeTimer) window.clearTimeout(postponeTimer)
  postponeTimer = window.setTimeout(startCountdown, POSTPONE_MS)
}

function retry() {
  localStorage.removeItem(ATTEMPT_KEY)
  phase.value = 'idle'
  void check()
}

function dismissMissing() {
  dismissedVersion.value = serverVersion.value
}

// 登录页一查到版本不一致就马上查，不等下一轮
watch(() => serverStatus.serverVersion, version => {
  if (version && version !== clientVersion) void check()
})

onMounted(() => {
  if (!enabled) return
  unsubscribeProgress = onClientUpdateProgress((got, all) => {
    received.value = got
    if (all > 0) total.value = all
  })
  void check()
  checkTimer = window.setInterval(check, CHECK_INTERVAL_MS)
})

onBeforeUnmount(() => {
  if (checkTimer) window.clearInterval(checkTimer)
  if (postponeTimer) window.clearTimeout(postponeTimer)
  stopCountdown()
  unsubscribeProgress?.()
})
</script>

<template>
  <transition name="cu-pop">
    <div v-if="visible" class="cu-card" role="status">
      <div class="cu-head">
        <FluentIcon
          :name="phase === 'error' ? 'warning' : phase === 'missing' ? 'info' : 'arrow-download'"
          :size="16"
          class="cu-icon"
          :class="`is-${phase}`"
        />
        <span class="cu-title">
          <template v-if="phase === 'missing' || phase === 'error'">需要升级到 {{ serverVersion }}</template>
          <template v-else>正在升级到 {{ target?.version }}</template>
        </span>
        <span class="cu-version">当前 {{ clientVersion }}</span>
      </div>

      <template v-if="phase === 'downloading'">
        <div class="cu-bar"><div class="cu-bar-fill" :style="{ width: `${percent}%` }" /></div>
        <div class="cu-text">
          正在从主机下载新版本 {{ percent }}%（{{ formatBytes(received) }} / {{ formatBytes(total) }}），可以继续查看数据
        </div>
      </template>

      <template v-else-if="phase === 'ready'">
        <div class="cu-text">
          <template v-if="countdown > 0">新版本已下载，{{ countdown }} 秒后关闭软件并安装，装完会自动重新打开。</template>
          <template v-else>新版本已下载，5 分钟后再提醒。当前版本不能保存数据。</template>
        </div>
        <div class="cu-actions">
          <button v-if="countdown > 0" type="button" class="cu-btn" @click="postpone">稍后</button>
          <button type="button" class="cu-btn is-primary" @click="install">立即升级</button>
        </div>
      </template>

      <div v-else-if="phase === 'installing'" class="cu-text">正在关闭软件并安装…</div>

      <template v-else-if="phase === 'missing'">
        <div class="cu-text">
          服务端已升级到 {{ serverVersion }}，但主机还没有导入这个版本的安装包。
          请在主机的「参数设置 → 版本升级」里导入，导入后这里会自动下载。
        </div>
        <div class="cu-actions">
          <button type="button" class="cu-btn" @click="dismissMissing">知道了</button>
        </div>
      </template>

      <template v-else-if="phase === 'error'">
        <div class="cu-text is-error">{{ errorText }}</div>
        <div class="cu-actions">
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
  width: 400px;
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

.cu-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cu-icon { color: var(--fui-brand); flex-shrink: 0; }
.cu-icon.is-error { color: var(--fui-warning-fg); }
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
