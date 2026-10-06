<script setup lang="ts">
/** 数据库备份：立即备份、保留份数、备份目录。只给系统管理员（父组件控制显示，后端同样拦截） */
import { computed, onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import InputNumber from 'primevue/inputnumber'
import Button from 'primevue/button'
import {
  backupDatabase, getDatabaseBackupConfig, saveDatabaseBackupConfig,
  type DatabaseBackupConfig,
} from '../../services/settingsService'
import { canPickBackupDir, pickBackupDir, revealBackupDir } from '../../services/remoteConfigService'
import { errMsg } from '../../utils/errors'

const toast = useToast()

const backupBusy = ref(false)
const lastBackupPath = ref('')

// ─── 备份保留策略与目录 ───────────────────────────────────────────────────
const backupConfig = ref<DatabaseBackupConfig | null>(null)
const backupKeepInput = ref(10)
const backupConfigBusy = ref(false)
const backupDirPickable = canPickBackupDir()
// 保留份数和目录配一次就不用再动，默认收起来；当前值折在标题行里，不展开也看得到
const backupSettingsOpen = ref(false)

const backupDirIsCustom = computed(() => !!backupConfig.value?.customDir)

const backupKeepDirty = computed(() =>
  !!backupConfig.value && Number(backupKeepInput.value) !== backupConfig.value.keep,
)

function formatBytes(size: number) {
  if (!Number.isFinite(size) || size <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = size
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

const backupUsageText = computed(() => {
  const config = backupConfig.value
  if (!config) return '正在读取备份信息…'
  if (config.fileCount === 0) return '该目录下还没有备份文件'
  const latest = config.latest?.createdAt ? `，最近一次 ${config.latest.createdAt}` : ''
  return `已有 ${config.fileCount} 个备份，占用 ${formatBytes(config.totalSize)}${latest}`
})

/** 折叠状态下的一行摘要：保留份数 + 当前占用 */
const backupSettingsSummary = computed(() => {
  const config = backupConfig.value
  if (!config) return '读取中…'
  const usage = config.fileCount > 0
    ? `${config.fileCount} 个备份 / ${formatBytes(config.totalSize)}`
    : '暂无备份'
  return `保留 ${config.keep} 份 · ${usage}${config.customDir ? ' · 自定义目录' : ''}`
})

async function loadBackupConfig() {
  try {
    const config = await getDatabaseBackupConfig()
    backupConfig.value = config
    backupKeepInput.value = config.keep
  } catch (error) {
    toast.add({ severity: 'error', summary: '读取备份配置失败', detail: errMsg(error), life: 3500 })
  }
}

async function applyBackupConfig(input: { dir?: string; keep?: number }) {
  backupConfigBusy.value = true
  try {
    const config = await saveDatabaseBackupConfig(input)
    backupConfig.value = config
    backupKeepInput.value = config.keep
    toast.add({ severity: 'success', summary: '备份设置已保存', life: 2000 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存备份设置失败', detail: errMsg(error), life: 4000 })
    // 保存失败时把输入框退回服务端的真实值，避免界面上显示一个并未生效的数字
    if (backupConfig.value) backupKeepInput.value = backupConfig.value.keep
  } finally {
    backupConfigBusy.value = false
  }
}

async function doPickBackupDir() {
  const picked = await pickBackupDir(backupConfig.value?.dir ?? '')
  if (!picked) return
  await applyBackupConfig({ dir: picked })
}

async function doResetBackupDir() {
  await applyBackupConfig({ dir: '' })
}

function doOpenBackupDir() {
  void revealBackupDir(backupConfig.value?.dir ?? '')
}

async function doBackupDatabase() {
  backupBusy.value = true
  try {
    const result = await backupDatabase()
    lastBackupPath.value = result.path
    toast.add({
      severity: 'success',
      summary: '数据库已备份',
      detail: result.removed > 0
        ? `${result.fileName}（已清理 ${result.removed} 个旧备份）`
        : result.fileName,
      life: 3500,
    })
    await loadBackupConfig()
  } catch (error) {
    toast.add({
      severity: 'error',
      summary: '数据库备份失败',
      detail: errMsg(error),
      life: 4000,
    })
  } finally {
    backupBusy.value = false
  }
}

function formatBackupPath(path: string) {
  return path || backupConfig.value?.dir || '备份文件会保存到数据库同级的 backups 文件夹'
}

onMounted(loadBackupConfig)
</script>

<template>
  <section class="settings-section">
    <div class="section-header">
      <div class="section-icon backup-icon"><FluentIcon name="database" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">数据库备份</h2>
        <p class="section-desc">备份为压缩包（.db.gz）；关闭软件时自动备份一次，当天数据没变动则跳过</p>
      </div>
    </div>

    <div class="backup-panel">
      <div class="backup-copy">
        <div class="backup-title">最近备份</div>
        <div class="backup-text">{{ formatBackupPath(lastBackupPath) }}</div>
      </div>
      <Button
        :loading="backupBusy"
        :disabled="backupBusy"
        @click="doBackupDatabase"
      >
        <FluentIcon :name="backupBusy ? 'sync' : 'save'" :size="14" :class="{ spin: backupBusy }" />
        <span>立即备份</span>
      </Button>
    </div>

    <button
      type="button"
      class="backup-settings-toggle"
      :aria-expanded="backupSettingsOpen"
      @click="backupSettingsOpen = !backupSettingsOpen"
    >
      <FluentIcon :name="backupSettingsOpen ? 'chevron-down' : 'chevron-right'" :size="12" />
      <span class="backup-settings-toggle-label">备份设置</span>
      <span class="backup-settings-toggle-summary">{{ backupSettingsSummary }}</span>
    </button>

    <div v-if="backupSettingsOpen" class="backup-settings">
      <!-- 保留份数 -->
      <div class="backup-setting-row">
        <div class="backup-setting-copy">
          <div class="backup-setting-title">保留份数</div>
          <div class="backup-setting-desc">自动与手动各保留最近这么多份，多出来的在备份完成后自动删除</div>
        </div>
        <div class="backup-setting-control">
          <InputNumber
            v-model="backupKeepInput"
            :min="1"
            :max="100"
            :use-grouping="false"
            size="small"
            class="backup-keep-input"
            :input-class="'backup-keep-field'"
            :disabled="backupConfigBusy"
          />
          <Button
            size="small"
            :disabled="backupConfigBusy || !backupKeepDirty"
            @click="applyBackupConfig({ keep: Number(backupKeepInput) })"
          >
            <FluentIcon name="checkmark" :size="14" />
            <span>保存</span>
          </Button>
        </div>
      </div>

      <!-- 备份目录 -->
      <div class="backup-setting-row">
        <div class="backup-setting-copy">
          <div class="backup-setting-title">
            备份目录
            <span v-if="backupDirIsCustom" class="backup-dir-tag">已自定义</span>
          </div>
          <div class="backup-setting-desc backup-dir-path">{{ backupConfig?.dir || '读取中…' }}</div>
          <div class="backup-setting-desc">{{ backupUsageText }}</div>
        </div>
        <div class="backup-setting-control">
          <Button
            v-if="backupDirPickable"
            severity="secondary"
            outlined
            size="small"
            :disabled="backupConfigBusy"
            @click="doPickBackupDir"
          >
            <FluentIcon name="folder" :size="14" />
            <span>更改目录</span>
          </Button>
          <Button
            v-if="backupDirPickable"
            severity="secondary"
            text
            size="small"
            title="在资源管理器中打开"
            :disabled="backupConfigBusy"
            @click="doOpenBackupDir"
          >
            <FluentIcon name="folder-open" :size="14" />
          </Button>
          <Button
            v-if="backupDirIsCustom"
            severity="secondary"
            text
            size="small"
            :disabled="backupConfigBusy"
            @click="doResetBackupDir"
          >
            <span>恢复默认</span>
          </Button>
        </div>
      </div>

      <div v-if="!backupDirPickable" class="backup-hint">
        <FluentIcon name="info" :size="14" />
        <span>当前运行环境无法选择目录（仅桌面客户端可用），备份仍写入上面显示的路径。</span>
      </div>

      <div class="backup-hint">
        <FluentIcon name="info" :size="14" />
        <span>恢复数据时，先把 .db.gz 解压成 .db，再替换数据库文件。</span>
      </div>
    </div>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.backup-icon {
  background: var(--status-success-bg, #f0fdf4);
}

.backup-icon i {
  color: var(--status-success-solid, #16a34a);
}

.backup-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  border: 1px solid var(--status-success-border, #bbf7d0);
  border-radius: var(--radius-md, 8px);
  background: var(--status-success-bg, #f0fdf4);
}

.backup-copy {
  min-width: 0;
}

.backup-title {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--status-success-text, #166534);
}

.backup-text {
  margin-top: 4px;
  font-size: var(--fui-fs-sm);
  color: var(--status-success-text, #166534);
  word-break: break-all;
}

/* 备份保留策略与目录 */

.backup-settings-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  margin-top: 12px;
  padding: 6px 8px;
  border: none;
  border-radius: var(--radius-md, 8px);
  background: transparent;
  color: var(--color-body-mid, #525252);
  font-family: var(--font-sans);
  font-size: var(--fui-fs-sm);
  text-align: left;
  cursor: pointer;
  transition: background-color .12s ease;
}

.backup-settings-toggle:hover {
  background: var(--color-canvas-soft, #f4efe9);
}

.backup-settings-toggle-label {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--color-ink, #201515);
  flex-shrink: 0;
}

/* 折叠时也要能一眼看到当前保留份数和占用，不然还得展开一次才知道 */

.backup-settings-toggle-summary {
  margin-left: auto;
  text-align: right;
  color: var(--color-body-mid, #525252);
}

.backup-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 4px;
}

.backup-setting-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 14px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: var(--color-canvas-soft, #f8f6f0);
}

.backup-setting-copy {
  min-width: 0;
}

.backup-setting-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--color-ink, #201515);
}

.backup-setting-desc {
  margin-top: 3px;
  font-size: var(--fui-fs-sm);
  line-height: 1.5;
  color: var(--color-body-mid, #525252);
}

.backup-dir-path {
  word-break: break-all;
  font-family: var(--font-mono);
  color: var(--color-ink, #201515);
}

.backup-dir-tag {
  padding: 1px 6px;
  border-radius: var(--radius-sm, 4px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}

.backup-setting-control {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.backup-keep-input {
  width: 84px;
}

.backup-keep-input :deep(.backup-keep-field) {
  width: 100%;
}

.backup-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--color-body-mid, #525252);
}
</style>
