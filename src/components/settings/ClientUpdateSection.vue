<script setup lang="ts">
/**
 * 设置页「软件版本与在线更新」面板（全员直连 VPS 版）：
 * - 主机（本机直连模式）：从更新服务器检查最新正式版，展示更新日志、下载进度与一键升级，
 *   并在未主动重启时支持“退出程序后自动静默升级”。
 * - 远程客户端（远程节点模式）：严格跟随主机当前版本号，从更新服务器直连同步对应安装包。
 */
import { computed, onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import { serverStatus } from '../../services/serverStatus'
import {
  appUpdateState,
  canAutoUpdate,
  cancelAppUpdateDownload,
  formatBytes,
  formatSpeed,
  getUpdaterStatus,
  retryUpdateFlow,
  runUpdateCheck,
  startReleaseDownload,
  triggerInstallReadyUpdate,
  type UpdaterRuntimeStatus,
} from '../../services/clientUpdateService'

const toast = useToast()

const supported = canAutoUpdate()
const runtimeInfo = ref<UpdaterRuntimeStatus | null>(null)
const checkingManual = ref(false)
const confirmVisible = ref(false)

const isRemote = computed(() => serverStatus.isRemote)
const release = computed(() => appUpdateState.release)
const isDownloading = computed(() => appUpdateState.phase === 'downloading')
const isInstalling = computed(() => appUpdateState.phase === 'installing')
const isReady = computed(() => appUpdateState.phase === 'ready')
const percent = computed(() => (
  appUpdateState.total > 0 ? Math.min(100, Math.round((appUpdateState.received / appUpdateState.total) * 100)) : 0
))
const speedText = computed(() => formatSpeed(appUpdateState.speedBytesPerSec))

function formatDateTime(iso: string | null | undefined) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function loadStatus() {
  if (!supported) return
  try {
    runtimeInfo.value = await getUpdaterStatus()
  } catch {
    // 忽略读取异常
  }
}

async function handleCheckUpdate() {
  checkingManual.value = true
  try {
    const result = await runUpdateCheck({
      hostVersion: isRemote.value ? serverStatus.serverVersion : undefined,
      autoDownload: false,
      silentErrors: false,
    })
    if (result && !result.hasUpdate && !result.aheadOfHost) {
      toast.add({
        severity: 'success',
        summary: '当前已是最新版本',
        detail: `v${result.currentVersion}`,
        life: 3000,
      })
    }
  } finally {
    checkingManual.value = false
  }
}

async function handleDownload() {
  if (!release.value) return
  await startReleaseDownload(release.value)
}

async function handleCancelDownload() {
  await cancelAppUpdateDownload()
}

async function handleRetry() {
  await retryUpdateFlow(isRemote.value ? serverStatus.serverVersion : undefined)
}

async function handleInstallNow() {
  try {
    await triggerInstallReadyUpdate()
  } catch {
    confirmVisible.value = false
  }
}

onMounted(loadStatus)
</script>

<template>
  <section v-if="supported" class="erp-panel-box">
    <div class="erp-panel-box-head">
      <h2 class="erp-panel-box-title">
        <span>软件在线更新</span>
        <span class="erp-panel-box-sub">
          <template v-if="isRemote">自动与主机版本保持一致，从更新服务器直接下载同步</template>
          <template v-else>从更新服务器检测新版本并后台预下载，退出软件时可自动静默升级</template>
        </span>
      </h2>
      <div class="cu-badges">
        <span class="status-dot-badge brand tnum">当前版本 v{{ appUpdateState.currentVersion }}</span>
        <span v-if="isRemote && serverStatus.serverVersion" class="status-dot-badge neutral tnum">
          主机版本 v{{ serverStatus.serverVersion }}
        </span>
        <span v-if="isReady && release" class="status-dot-badge ok tnum">
          已就绪 v{{ release.version }}
        </span>
        <span v-else-if="appUpdateState.hasUpdate && appUpdateState.forceUpdate && release" class="status-dot-badge warn tnum">
          需强制升级 v{{ release.version }}
        </span>
        <span v-else-if="appUpdateState.hasUpdate && release" class="status-dot-badge neutral tnum">
          发现新版本 v{{ release.version }}
        </span>
        <span v-else-if="appUpdateState.checkedAt" class="status-dot-badge ok">已是最新</span>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-row-info">
        <div class="setting-row-title">
          <template v-if="release && appUpdateState.hasUpdate">
            <span>目标版本：</span>
            <span class="tnum">
              v{{ release.version }}（{{ formatBytes(release.size) }}<template v-if="release.publishedAt"> · {{ formatDateTime(release.publishedAt) }}</template>）
            </span>
          </template>
          <template v-else-if="appUpdateState.aheadOfHost">
            <span>当前客户端版本高于主机（主机 v{{ appUpdateState.hostVersion }}）</span>
          </template>
          <template v-else>
            <span>更新服务器状态：</span>
            <span class="cu-empty">
              {{ appUpdateState.checkedAt ? `最近检查 ${formatDateTime(appUpdateState.checkedAt)} · 已是最新版本` : '尚未检查更新' }}
            </span>
          </template>
        </div>

        <div class="setting-row-desc">
          <template v-if="isDownloading">
            正在从更新服务器下载 v{{ release?.version }}：{{ percent }}%（{{ formatBytes(appUpdateState.received) }} / {{ formatBytes(appUpdateState.total) }}<template v-if="speedText"> · {{ speedText }}</template>）<template v-if="appUpdateState.resumed"> · 断点续传</template>
          </template>
          <template v-else-if="isReady && !isRemote">
            安装包已通过 Ed25519 签名与 SHA-512 校验。可立即重启升级，或在正常关闭软件时自动静默完成升级。
          </template>
          <template v-else-if="isReady && isRemote">
            与主机一致的 v{{ release?.version }} 安装包已下载完成，点击「立即升级」重启后即可恢复同步。
          </template>
          <template v-else-if="appUpdateState.yanked">
            主机当前版本 v{{ appUpdateState.hostVersion }} 已在更新服务器撤回，请先在主机端升级至最新正式版。
          </template>
          <template v-else-if="appUpdateState.phase === 'missing'">
            更新服务器暂未找到 v{{ appUpdateState.hostVersion }} 安装包，请确认管理员已在更新后台发布该版本。
          </template>
          <template v-else-if="appUpdateState.aheadOfHost">
            客户端版本高于主机时禁止向旧主机写入，请先在主机上执行在线升级。
          </template>
          <template v-else-if="!isRemote">
            检测到新版本后会自动在后台预下载；即使未点击立即升级，正常退出程序也会在关服自动备份后静默安装新版本。
          </template>
          <template v-else>
            远程客户端始终以主机当前版本为准，避免提前升级导致无法连接主机。
          </template>
        </div>

        <div v-if="isDownloading" class="cu-progress-track">
          <div class="cu-progress-fill" :style="{ width: `${percent}%` }" />
        </div>

        <div v-if="release?.releaseNotes && appUpdateState.hasUpdate" class="cu-release-notes">
          <div class="cu-release-notes-title">更新说明</div>
          <div class="cu-release-notes-body">{{ release.releaseNotes }}</div>
        </div>

        <small v-if="appUpdateState.errorText" class="form-err">{{ appUpdateState.errorText }}</small>
      </div>

      <div class="setting-row-control">
        <Button
          v-if="isDownloading"
          size="small"
          severity="secondary"
          outlined
          @click="handleCancelDownload"
        >
          <FluentIcon name="dismiss" :size="14" />
          <span>暂停下载</span>
        </Button>

        <Button
          v-else-if="isReady && release"
          size="small"
          :loading="isInstalling"
          :disabled="isInstalling"
          @click="isRemote ? handleInstallNow() : (confirmVisible = true)"
        >
          <FluentIcon name="arrow-clockwise" :size="14" />
          <span>立即升级到 v{{ release.version }}</span>
        </Button>

        <Button
          v-else-if="appUpdateState.hasUpdate && release && appUpdateState.phase !== 'error'"
          size="small"
          @click="handleDownload"
        >
          <FluentIcon name="arrow-download" :size="14" />
          <span>下载 v{{ release.version }}</span>
        </Button>

        <Button
          v-else-if="appUpdateState.phase === 'error'"
          size="small"
          @click="handleRetry"
        >
          <FluentIcon name="arrow-clockwise" :size="14" />
          <span>重试更新</span>
        </Button>

        <Button
          size="small"
          severity="secondary"
          outlined
          :loading="checkingManual || appUpdateState.phase === 'checking'"
          :disabled="checkingManual || isDownloading || isInstalling"
          @click="handleCheckUpdate"
        >
          <FluentIcon name="sync" :size="14" :class="{ spin: checkingManual || appUpdateState.phase === 'checking' }" />
          <span>检查更新</span>
        </Button>
      </div>
    </div>

    <Dialog v-model:visible="confirmVisible" modal :draggable="false" header="升级本机主机" :style="{ width: '440px' }">
      <div class="password-form">
        <p class="dialog-desc">
          将先安全关闭本机数据服务并完成数据库自动备份，再用 v{{ release?.version }} 安装包静默升级，装完后自动重新打开。
          升级期间（约 1 分钟）其他客户端会暂时断开连接，请确认当前无人正在开单。
        </p>
      </div>
      <template #footer>
        <Button size="small" label="稍后（退出时自动升级）" severity="secondary" text :disabled="isInstalling" @click="confirmVisible = false" />
        <Button size="small" :loading="isInstalling" :disabled="isInstalling" @click="handleInstallNow">
          <FluentIcon name="arrow-clockwise" :size="14" />
          <span>立即升级</span>
        </Button>
      </template>
    </Dialog>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.cu-badges {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.cu-empty {
  font-weight: 400;
  color: var(--fui-text-3);
}

.cu-progress-track {
  margin-top: 8px;
  height: 6px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  overflow: hidden;
  max-width: 360px;
}

.cu-progress-fill {
  height: 100%;
  background: var(--fui-brand);
  transition: width 200ms ease;
}

.cu-release-notes {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  max-width: 520px;
}

.cu-release-notes-title {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-2);
  margin-bottom: 4px;
}

.cu-release-notes-body {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
