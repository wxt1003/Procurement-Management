<script setup lang="ts">
/** 数据库备份（Scheme 1 直展设置行）：立即备份、保留份数、备份目录。只给系统管理员 */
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

const backupConfig = ref<DatabaseBackupConfig | null>(null)
const backupKeepInput = ref(10)
const backupConfigBusy = ref(false)
const backupDirPickable = canPickBackupDir()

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

const backupUsageBadge = computed(() => {
  const config = backupConfig.value
  if (!config) return '正在读取备份信息…'
  if (config.fileCount === 0) return '暂无备份文件'
  return `已有 ${config.fileCount} 个备份 · 共 ${formatBytes(config.totalSize)}`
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

onMounted(loadBackupConfig)
</script>

<template>
  <section class="erp-panel-box">
    <div class="erp-panel-box-head">
      <h2 class="erp-panel-box-title">
        <span>数据库备份与留存策略</span>
        <span class="erp-panel-box-sub">备份为压缩包（.db.gz）；关闭软件时自动备份一次，当天数据无变动则跳过</span>
      </h2>
      <span class="status-dot-badge ok tnum">{{ backupUsageBadge }}</span>
    </div>

    <!-- 行 1：备份目录与立即备份 -->
    <div class="setting-row">
      <div class="setting-row-info">
        <div class="setting-row-title">
          <span>备份存储目录</span>
          <span v-if="backupDirIsCustom" class="status-dot-badge brand">已自定义</span>
        </div>
        <div class="setting-row-desc tnum">
          目录：{{ lastBackupPath || backupConfig?.dir || '读取中…' }}
          <template v-if="backupConfig?.latest?.createdAt">
            （最近一次备份：{{ backupConfig.latest.createdAt }}）
          </template>
        </div>
      </div>

      <div class="setting-row-control">
        <Button
          v-if="backupDirPickable"
          severity="secondary"
          outlined
          size="small"
          :disabled="backupConfigBusy"
          @click="doOpenBackupDir"
        >
          <FluentIcon name="folder-open" :size="14" />
          <span>打开目录</span>
        </Button>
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
          v-if="backupDirIsCustom"
          severity="secondary"
          text
          size="small"
          :disabled="backupConfigBusy"
          @click="doResetBackupDir"
        >
          <span>恢复默认</span>
        </Button>
        <Button
          size="small"
          :loading="backupBusy"
          :disabled="backupBusy"
          @click="doBackupDatabase"
        >
          <FluentIcon :name="backupBusy ? 'sync' : 'save'" :size="14" :class="{ spin: backupBusy }" />
          <span>立即创建备份</span>
        </Button>
      </div>
    </div>

    <!-- 行 2：保留份数 -->
    <div class="setting-row">
      <div class="setting-row-info">
        <div class="setting-row-title">自动清理与保留份数</div>
        <div class="setting-row-desc">
          自动备份与手动备份各保留最近指定份数，超出部分在每次备份完成后自动清理；恢复数据时将 .db.gz 解压为 .db 即可
        </div>
      </div>

      <div class="setting-row-control">
        <span class="backup-unit">保留最近</span>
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
        <span class="backup-unit">份</span>
        <Button
          size="small"
          :disabled="backupConfigBusy || !backupKeepDirty"
          @click="applyBackupConfig({ keep: Number(backupKeepInput) })"
        >
          <FluentIcon name="checkmark" :size="14" />
          <span>保存份数</span>
        </Button>
      </div>
    </div>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.backup-unit {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.backup-keep-input {
  width: 76px;
}

.backup-keep-input :deep(.backup-keep-field) {
  width: 100%;
  text-align: right;
}
</style>
