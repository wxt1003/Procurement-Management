<script setup lang="ts">
/**
 * 「四联针式排版」的格式库：把编辑中的排版另存成命名格式（存在当前门店库，出库单 / 退货单各一份清单），
 * 随时套用回来；导出成 .json 文件备份、拷到别的门店或电脑，再从文件导入。
 *
 * 列表第一行是系统默认排版（原来的「恢复默认」）。套用、导入都只换掉编辑中的排版，要点「保存」才用来打印。
 */
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import {
  DOT_MATRIX_PRESET_NAME_MAX,
  defaultDotMatrixLayout,
  dotMatrixFileContent,
  dotMatrixFileName,
  dotMatrixKindName,
  normalizeDotMatrixPresetName,
  parseDotMatrixFile,
  type DotMatrixKind,
  type DotMatrixLayout,
  type DotMatrixPreset,
} from '../../domain/dotMatrixLayout'
import { deleteDotMatrixPreset, listDotMatrixPresets, saveDotMatrixPreset } from '../../services/settingsService'
import { useAppToast } from '../../composables/useAppToast'

const props = defineProps<{
  visible: boolean
  kind: DotMatrixKind
  /** 编辑中的排版（可能没保存） */
  layout: DotMatrixLayout
  /** 编辑中的排版有没保存的修改：套用 / 导入会把它换掉 */
  dirty: boolean
  /** 编辑中的排版最近一次套用 / 另存的格式名，另存时默认填它 */
  currentName: string
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  /** 套用格式或导入文件：kind 可能和当前不同（导入的是另一种单据的文件） */
  apply: [payload: { kind: DotMatrixKind; layout: DotMatrixLayout; name: string; from: string }]
  /** 编辑中的排版另存成了这个名字 */
  named: [name: string]
}>()

const appToast = useAppToast()
const kindName = computed(() => dotMatrixKindName(props.kind))
const presets = ref<DotMatrixPreset[]>([])
const loading = ref(false)
const busy = ref(false)
const name = ref('')
/** 点了一次「删除」、等确认的那一条 */
const pendingDelete = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

const trimmed = computed(() => normalizeDotMatrixPresetName(name.value))
const overwriting = computed(() => presets.value.some(item => item.name === trimmed.value))

watch(() => props.visible, async open => {
  if (!open) return
  name.value = props.currentName
  pendingDelete.value = ''
  loading.value = true
  try {
    presets.value = await listDotMatrixPresets(props.kind)
  } catch (err) {
    presets.value = []
    appToast.error('格式库读取失败', err)
  } finally {
    loading.value = false
  }
}, { immediate: true })

function formatTime(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function saveAs() {
  if (!trimmed.value) return
  busy.value = true
  try {
    const overwritten = overwriting.value
    presets.value = await saveDotMatrixPreset(props.kind, trimmed.value, props.layout)
    appToast.success(overwritten ? '已覆盖' : '已另存', `格式「${trimmed.value}」`, 2500)
    emit('named', trimmed.value)
  } catch (err) {
    appToast.error('另存失败', err)
  } finally {
    busy.value = false
  }
}

function applyDefault() {
  emit('apply', { kind: props.kind, layout: defaultDotMatrixLayout(props.kind), name: '', from: '系统默认排版' })
  emit('update:visible', false)
}

function applyPreset(preset: DotMatrixPreset) {
  emit('apply', { kind: props.kind, layout: preset.layout, name: preset.name, from: `格式「${preset.name}」` })
  emit('update:visible', false)
}

async function removePreset(preset: DotMatrixPreset) {
  if (pendingDelete.value !== preset.name) {
    pendingDelete.value = preset.name
    return
  }
  busy.value = true
  try {
    presets.value = await deleteDotMatrixPreset(props.kind, preset.name)
    pendingDelete.value = ''
  } catch (err) {
    appToast.error('删除失败', err)
  } finally {
    busy.value = false
  }
}

function download(presetName: string, layout: DotMatrixLayout) {
  const blob = new Blob([dotMatrixFileContent(props.kind, presetName, layout)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = dotMatrixFileName(props.kind, presetName)
  link.click()
  URL.revokeObjectURL(url)
}

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const parsed = parseDotMatrixFile(await file.text())
    emit('apply', { kind: parsed.kind, layout: parsed.layout, name: parsed.name, from: `文件「${file.name}」` })
    emit('update:visible', false)
  } catch (err) {
    appToast.error('导入失败', err)
  }
}
</script>

<template>
  <Dialog
    :visible="visible" modal :draggable="false" :dismissable-mask="!busy" :closable="!busy"
    :style="{ width: '520px', maxWidth: 'calc(100vw - 32px)' }"
    @update:visible="emit('update:visible', $event)"
  >
    <template #header>
      <div class="dmp-header">
        <div class="dmp-title">格式库 · {{ kindName }}</div>
        <p class="dmp-desc">另存几套排版随时切换；导出成文件可以备份，或拷到别的门店、电脑再导入</p>
      </div>
    </template>

    <div class="dmp-body">
      <div class="dmp-save">
        <InputText
          v-model="name" size="small" :maxlength="DOT_MATRIX_PRESET_NAME_MAX" placeholder="给编辑中的排版起个名字，如「爱普生 LQ-630K」"
          class="dmp-name" @keydown.enter.prevent="saveAs"
        />
        <Button size="small" :disabled="!trimmed || busy" @click="saveAs">{{ overwriting ? '覆盖' : '另存为' }}</Button>
      </div>
      <p v-if="dirty" class="dmp-note">编辑中的排版有没保存的修改：套用或导入会把它换掉，可以先另存一份。</p>

      <ul class="dmp-list">
        <li class="dmp-item">
          <div class="dmp-main">
            <div class="dmp-item-name">系统默认</div>
            <div class="dmp-item-time">自带的排版，不能改、不能删</div>
          </div>
          <Button size="small" text :disabled="busy" @click="applyDefault">套用</Button>
        </li>
        <li v-if="loading" class="dmp-empty">正在加载...</li>
        <li v-else-if="!presets.length" class="dmp-empty">还没有另存过格式</li>
        <li v-for="preset in presets" :key="preset.name" class="dmp-item" :class="{ on: preset.name === currentName }">
          <div class="dmp-main">
            <div class="dmp-item-name">{{ preset.name }}</div>
            <div class="dmp-item-time">{{ formatTime(preset.savedAt) }}</div>
          </div>
          <Button size="small" text :disabled="busy" @click="applyPreset(preset)">套用</Button>
          <Button size="small" text severity="secondary" :disabled="busy" @click="download(preset.name, preset.layout)">导出</Button>
          <Button
            size="small" text :severity="pendingDelete === preset.name ? 'danger' : 'secondary'" :disabled="busy"
            @click="removePreset(preset)"
          >{{ pendingDelete === preset.name ? '确认删除' : '删除' }}</Button>
        </li>
      </ul>
    </div>

    <template #footer>
      <div class="dmp-footer">
        <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onFile">
        <Button size="small" severity="secondary" outlined :disabled="busy" @click="fileInput?.click()">从文件导入…</Button>
        <Button size="small" severity="secondary" outlined :disabled="busy" @click="download(trimmed || currentName, layout)">导出编辑中的排版</Button>
        <span class="dmp-gap" />
        <Button size="small" severity="secondary" outlined :disabled="busy" @click="emit('update:visible', false)">关闭</Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.dmp-header { min-width: 0; }
.dmp-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); }
.dmp-desc { margin: 4px 0 0; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }

.dmp-body { display: flex; flex-direction: column; gap: 10px; }
.dmp-save { display: flex; gap: 8px; }
.dmp-name { flex: 1; min-width: 0; }
.dmp-note { margin: 0; font-size: var(--fui-fs-xs); line-height: 1.6; color: var(--fui-warning-fg); }
.dmp-empty { padding: 12px 0; border-top: 1px solid var(--fui-stroke-subtle); text-align: center; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }

.dmp-list {
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 320px;
  overflow: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
}
.dmp-item { display: flex; align-items: center; gap: 4px; padding: 6px 8px 6px 12px; }
.dmp-item + .dmp-item { border-top: 1px solid var(--fui-stroke-subtle); }
.dmp-item.on { background: var(--fui-brand-subtle); }
.dmp-main { flex: 1; min-width: 0; }
.dmp-item-name { font-size: var(--fui-fs-base); color: var(--fui-text-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dmp-item-time { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }

.dmp-footer { display: flex; align-items: center; gap: 8px; width: 100%; }
.dmp-gap { flex: 1; }
</style>
