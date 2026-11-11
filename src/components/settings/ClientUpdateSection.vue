<script setup lang="ts">
/**
 * 设置页「版本升级」直展面板（Scheme 1）：只在主机（本机运行数据服务）上显示。
 * 微信收到的新版安装包在这里导入：本机用它给局域网客户端自动升级；比本机新的还能直接升级本机。
 */
import { computed, onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import {
  compareVersions,
  formatBytes,
  getHostUpdateState,
  importUpdatePackage,
  installHostUpdate,
  type ClientUpdateHostState,
} from '../../services/clientUpdateService'
import { errMsg } from '../../utils/errors'

const toast = useToast()

const state = ref<ClientUpdateHostState | null>(null)
const importing = ref(false)
const installing = ref(false)
const errorText = ref('')
const confirmVisible = ref(false)

const pkg = computed(() => state.value?.package ?? null)
const pkgIsNewer = computed(() => !!pkg.value && !!state.value && compareVersions(pkg.value.version, state.value.currentVersion) > 0)
const pkgMatches = computed(() => !!pkg.value && pkg.value.version === state.value?.currentVersion)

function formatDateTime(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function load() {
  try {
    state.value = await getHostUpdateState()
  } catch (error) {
    errorText.value = errMsg(error, '读取升级信息失败')
  }
}

async function doImport() {
  errorText.value = ''
  importing.value = true
  try {
    const result = await importUpdatePackage()
    if (!result) return
    state.value = result.state
    if (result.needsInstall) {
      confirmVisible.value = true
    } else {
      toast.add({ severity: 'success', summary: `已导入 ${result.state.package?.version} 安装包`, detail: '客户端会自动下载升级', life: 3000 })
    }
  } catch (error) {
    errorText.value = errMsg(error, '导入失败')
  } finally {
    importing.value = false
  }
}

async function doInstall() {
  errorText.value = ''
  installing.value = true
  try {
    await installHostUpdate()
  } catch (error) {
    installing.value = false
    confirmVisible.value = false
    errorText.value = errMsg(error, '启动升级失败')
  }
}

onMounted(load)
</script>

<template>
  <section v-if="state?.isHost" class="erp-panel-box">
    <div class="erp-panel-box-head">
      <h2 class="erp-panel-box-title">
        <span>客户端版本升级</span>
        <span class="erp-panel-box-sub">导入新版安装包后本机可一键升级，局域网客户端打开软件时自动下载同步</span>
      </h2>
      <div class="cu-badges">
        <span class="status-dot-badge brand tnum">本机版本 {{ state.currentVersion }}</span>
        <span v-if="pkgMatches" class="status-dot-badge ok tnum">已备好客户端包 {{ pkg?.version }}</span>
        <span v-else-if="pkgIsNewer" class="status-dot-badge neutral tnum">待升级到 {{ pkg?.version }}</span>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-row-info">
        <div class="setting-row-title">
          <span>已导入的安装包：</span>
          <span v-if="pkg" class="tnum">{{ pkg.version }} ({{ formatBytes(pkg.size) }} · {{ formatDateTime(pkg.importedAt) }} · {{ pkg.fileName }})</span>
          <span v-else class="cu-empty">尚未导入安装包</span>
        </div>
        <div class="setting-row-desc">
          <template v-if="pkgMatches">客户端可以从本机下载 {{ pkg?.version }}，打开软件后会自动升级。</template>
          <template v-else-if="pkgIsNewer">已导入 {{ pkg?.version }}，本机还没升级。升级本机后客户端才会跟着升级。</template>
          <template v-else>还没有和本机同版本的安装包，客户端无法自动升级。请导入 {{ state.currentVersion }} 或更新的安装包。</template>
        </div>
        <small v-if="errorText" class="form-err">{{ errorText }}</small>
      </div>

      <div class="setting-row-control">
        <Button v-if="pkgIsNewer" size="small" severity="secondary" outlined :disabled="installing" @click="confirmVisible = true">
          <FluentIcon name="arrow-clockwise" :size="14" />
          <span>升级本机到 {{ pkg?.version }}</span>
        </Button>
        <Button size="small" :loading="importing" :disabled="importing || installing" @click="doImport">
          <FluentIcon :name="importing ? 'sync' : 'folder-open'" :size="14" :class="{ spin: importing }" />
          <span>{{ importing ? '正在导入…' : '导入安装包' }}</span>
        </Button>
      </div>
    </div>

    <Dialog v-model:visible="confirmVisible" modal :draggable="false" header="升级本机" :style="{ width: '440px' }">
      <div class="password-form">
        <p class="dialog-desc">
          将关闭软件，用 {{ pkg?.version }} 安装包静默升级，装完自动重新打开。
          升级期间（约 1 分钟）客户端会断开连接，请确认没有人正在开单。
        </p>
      </div>
      <template #footer>
        <Button size="small" label="取消" severity="secondary" text :disabled="installing" @click="confirmVisible = false" />
        <Button size="small" :loading="installing" :disabled="installing" @click="doInstall">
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
</style>
