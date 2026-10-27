<script setup lang="ts">
/**
 * 设置页「版本升级」卡片（2026-10-27）：只在主机（本机运行数据服务）上显示。
 * 微信收到的新版安装包在这里导入：本机用它给局域网客户端自动升级；比本机新的还能直接升级本机。
 * 本机已经手动装好新版的，也要在这里再导入一次同版本的安装包，客户端才有得下载。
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
import { useSectionCollapse } from './useSectionCollapse'

const { sectionOpen, toggleSection } = useSectionCollapse()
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
  <section v-if="state?.isHost" class="settings-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon"><FluentIcon name="arrow-download" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">版本升级</h2>
        <p class="section-desc">导入新版本安装包后，本机升级，局域网里的客户端发现版本不一致会自动下载安装</p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>

    <div v-show="sectionOpen" class="section-body">
      <div class="settings-body">
        <div class="cu-rows">
          <div class="cu-row">
            <span class="cu-label">本机版本</span>
            <span class="cu-value">{{ state.currentVersion }}</span>
          </div>
          <div class="cu-row">
            <span class="cu-label">已导入的安装包</span>
            <span v-if="pkg" class="cu-value">
              {{ pkg.version }}
              <span class="cu-meta">{{ formatBytes(pkg.size) }} · {{ formatDateTime(pkg.importedAt) }} 导入 · {{ pkg.fileName }}</span>
            </span>
            <span v-else class="cu-value is-empty">未导入</span>
          </div>
        </div>

        <div v-if="pkgMatches" class="cu-note is-ok">
          <FluentIcon name="checkmark-circle" :size="16" />
          <span>客户端可以从本机下载 {{ pkg?.version }}，打开软件后会自动升级。</span>
        </div>
        <div v-else-if="pkgIsNewer" class="cu-note is-warn">
          <FluentIcon name="warning" :size="16" />
          <span>已导入 {{ pkg?.version }}，本机还没升级。升级本机后客户端才会跟着升级。</span>
        </div>
        <div v-else class="cu-note is-warn">
          <FluentIcon name="info" :size="16" />
          <span>还没有和本机同版本的安装包，客户端没法自动升级。请导入 {{ state.currentVersion }} 或更新的安装包。</span>
        </div>

        <small v-if="errorText" class="form-err">{{ errorText }}</small>

        <div class="cu-actions">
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
.cu-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-2);
}

.cu-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.cu-label {
  width: 96px;
  flex-shrink: 0;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2);
}

.cu-value {
  min-width: 0;
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  word-break: break-all;
}
.cu-value.is-empty {
  font-weight: 400;
  color: var(--fui-text-3);
}

.cu-meta {
  margin-left: 8px;
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  color: var(--fui-text-3);
}

.cu-note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid;
  border-radius: var(--fui-radius-lg);
  font-size: var(--fui-fs-base);
  line-height: 1.5;
}
.cu-note i { margin-top: 2px; flex-shrink: 0; }
.cu-note.is-ok {
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}
.cu-note.is-warn {
  border-color: var(--fui-warning-stroke);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.cu-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-2);
}
</style>
