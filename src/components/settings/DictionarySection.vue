<script setup lang="ts">
/**
 * 「名称字典」统一面板行（方案 A1）：付款方式、库位、销售/采购单据费用名称四处共用。
 * - 左侧固定宽度：字典标题 + 数量角标 + 「? 规则提示」 + 可选「按编号排序」；
 * - 中间自适应区：常驻铺开可拖拽胶囊列表，高度严格贴合自身胶囊行数，零留白；
 * - 右侧操作区：「+ 添加」固定占位，输入框与确定/取消按钮在其下方向左浮出。
 */
import { computed, onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import Popover from 'primevue/popover'
import draggable from 'vuedraggable'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { errMsg } from '../../utils/errors'
import type { IconName } from '../common/icons'

export interface DictionaryUsage {
  inUse: boolean
  /** 服务端拼好的引用说明，如「每日流水 12 条」 */
  summary: string
  /** 已停用（只有支持停用的字典才有） */
  disabled?: boolean
}

export interface DictionaryApi {
  list: () => Promise<string[]>
  /** 读不到时返回 null（服务层吞掉了错误），界面按「使用情况读取中」处理 */
  usage: () => Promise<Record<string, DictionaryUsage> | null>
  add: (name: string) => Promise<string>
  remove: (name: string) => Promise<unknown>
  reorder: (names: string[]) => Promise<string[]>
  /** 停用 / 重新启用；不给就没有停用入口 */
  setActive?: (name: string, active: boolean) => Promise<unknown>
}

const props = withDefaults(defineProps<{
  /** 名词，用来拼提示文案：「付款方式」「库位」「费用名称」 */
  noun: string
  title: string
  desc: string
  icon?: IconName
  placeholder: string
  api: DictionaryApi
  /** 标题下方的简短规则标签，如「首位默认」「内置 TMP」 */
  ruleTag?: string
  /** 排第一位的胶囊是否显示「默认」角标 */
  firstIsDefault?: boolean
  /** 没被引用时 title 提示的说法 */
  unusedText?: string
  /** 删除确认里说明删掉之后的影响 */
  deleteEffect: string
  /** 加完一个后是否保持输入框打开，默认收起恢复为按钮 */
  keepOpenAfterAdd?: boolean
  /** 顺序保存成功的提示名词（默认同 noun） */
  orderNoun?: string
  /** 区块底部的说明，每条一段 */
  hints?: string[]
  /** 一键排序：按钮文字、确认框里说明排序规则的话、排序函数 */
  autoSort?: { label: string; rule: string; sort: (names: string[]) => string[] }
}>(), {
  icon: undefined,
  ruleTag: '规则说明',
  firstIsDefault: false,
  hints: () => [],
  unusedText: '还没用过，可以删除',
  keepOpenAfterAdd: false,
  orderNoun: undefined,
})

const toast = useToast()
const { confirmDanger, askConfirm } = useConfirmDialog()

const items = ref<string[]>([])
/** null = 使用情况还没读到；这时不显示「可删除」的假象，交给服务端拦截 */
const usage = ref<Record<string, DictionaryUsage> | null>(null)
const adding = ref(false)
const addPopover = ref<InstanceType<typeof Popover>>()
const addAnchor = ref<HTMLElement | null>(null)
const addSaving = ref(false)
const newName = ref('')
const error = ref('')
const orderSaving = ref(false)
const showHints = ref(false)

const ruleTooltip = computed(() => {
  const parts = [props.desc, ...props.hints].filter(Boolean)
  return parts.join('\n• ')
})

function isLocked(name: string) {
  return usage.value?.[name]?.inUse === true
}

function isDisabled(name: string) {
  return usage.value?.[name]?.disabled === true
}

function itemTitle(name: string) {
  const current = usage.value?.[name]
  if (!current) return `${name}（使用情况读取中…）`
  if (current.disabled) {
    return current.inUse
      ? `${name}：已停用，新记录里不能再选；已有 ${current.summary}，历史记录照旧显示`
      : `${name}：已停用，没有往来记录，可以删除`
  }
  if (current.inUse) {
    return props.api.setActive
      ? `${name}：已有 ${current.summary}，不能删除；不再使用可以停用`
      : `${name}：已有 ${current.summary}，不能删除`
  }
  return `${name}：${props.unusedText}`
}

async function loadUsage() {
  usage.value = await props.api.usage()
}

async function load() {
  items.value = await props.api.list()
  await loadUsage()
}

/** 拖动结束后落库；存失败就把服务端的真实顺序拉回来，免得界面显示一个没生效的排法 */
async function persistOrder() {
  orderSaving.value = true
  try {
    items.value = await props.api.reorder([...items.value])
    toast.add({ severity: 'success', summary: `已保存${props.orderNoun ?? props.noun}顺序`, life: 1800 })
  } catch (err) {
    toast.add({ severity: 'error', summary: '保存顺序失败', detail: errMsg(err), life: 4000 })
    items.value = await props.api.list()
  } finally {
    orderSaving.value = false
  }
}

/** 一键排序：会盖掉手动拖好的顺序，先确认；已经是这个顺序就不用存 */
async function applyAutoSort() {
  const autoSort = props.autoSort
  if (!autoSort || orderSaving.value) return
  const sorted = autoSort.sort([...items.value])
  if (sorted.every((name, index) => items.value[index] === name)) {
    toast.add({ severity: 'info', summary: `${props.noun}已经是这个顺序`, life: 1800 })
    return
  }
  const ok = await askConfirm({
    header: autoSort.label,
    message: `${autoSort.rule}现在手动拖好的顺序会被替换，之后仍可拖动调整。`,
    acceptLabel: '排序',
  })
  if (!ok) return
  items.value = sorted
  await persistOrder()
}

function openAdd(event: MouseEvent) {
  newName.value = ''
  error.value = ''
  // 以右对齐按钮的隐形锚点定位，使浮层向左展开且在内容高度变化时保持右对齐。
  addPopover.value?.toggle(event, addAnchor.value ?? undefined)
}

function resetAdd() {
  adding.value = false
  newName.value = ''
  error.value = ''
}

function cancelAdd() {
  addPopover.value?.hide()
}

async function doAdd() {
  if (addSaving.value) return
  const clean = newName.value.trim()
  if (!clean) { error.value = `${props.noun}不能为空`; return }
  if (items.value.includes(clean)) { error.value = `该${props.noun}已存在`; return }
  addSaving.value = true
  try {
    const saved = await props.api.add(clean)
    items.value.push(saved)
    newName.value = ''
    error.value = ''
    if (!props.keepOpenAfterAdd) cancelAdd()
    await loadUsage()
    toast.add({ severity: 'success', summary: `已添加${props.noun}`, detail: saved, life: 2000 })
  } catch (err) {
    error.value = errMsg(err, '添加失败')
  } finally {
    addSaving.value = false
  }
}

function askDelete(name: string) {
  const current = usage.value?.[name]
  if (current?.inUse) {
    toast.add({ severity: 'warn', summary: `该${props.noun}不能删除`, detail: `「${name}」已有 ${current.summary}`, life: 4000 })
    return
  }
  confirmDanger({
    header: `删除${props.noun}`,
    message: `确定删除「${name}」吗？${props.deleteEffect}`,
    onAccept: () => doDelete(name),
  })
}

function askDisable(name: string) {
  askConfirm({
    header: `停用${props.noun}`,
    message: `确定停用「${name}」吗？停用后新记录里不能再选它，已有的记录照旧显示，之后也可以重新启用。`,
    acceptLabel: '停用',
  }).then(ok => { if (ok) void doSetActive(name, false) })
}

async function doSetActive(name: string, active: boolean) {
  if (!props.api.setActive) return
  try {
    await props.api.setActive(name, active)
    toast.add({ severity: 'info', summary: `已${active ? '启用' : '停用'}${props.noun}`, detail: name, life: 2000 })
  } catch (err) {
    toast.add({ severity: 'error', summary: `${active ? '启用' : '停用'}失败`, detail: errMsg(err), life: 5000 })
  } finally {
    await loadUsage()
  }
}

async function doDelete(name: string) {
  try {
    await props.api.remove(name)
    items.value = items.value.filter(item => item !== name)
    toast.add({ severity: 'info', summary: `已删除${props.noun}`, detail: name, life: 2000 })
  } catch (err) {
    toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(err), life: 5000 })
  } finally {
    await loadUsage()
  }
}

onMounted(load)
</script>

<template>
  <div class="dict-unified-row">
    <!-- 左栏：字典名称、数量角标、规则说明提示与排序入口 -->
    <div class="dict-unified-label">
      <div class="dict-unified-label-top">
        <span>{{ title }}</span>
        <span class="dict-count-badge tnum">{{ items.length }}</span>
      </div>
      <div class="dict-unified-label-meta">
        <button
          type="button"
          class="dict-rule-tip"
          :class="{ 'is-open': showHints }"
          :title="ruleTooltip"
          @click="showHints = !showHints"
        >
          ? {{ ruleTag }}
        </button>
        <button
          v-if="autoSort && items.length > 1"
          type="button"
          class="dict-sort-link"
          :disabled="orderSaving"
          :title="autoSort.rule"
          @click="applyAutoSort"
        >
          <FluentIcon name="arrow-sort" :size="12" />
          <span>{{ autoSort.label }}</span>
        </button>
      </div>
    </div>

    <!-- 中间自适应区：胶囊流 + 按需展开的规则说明与错误提示 -->
    <div class="dict-unified-pills">
      <draggable
        v-model="items"
        :item-key="(name: string) => name"
        class="method-list"
        handle=".method-drag"
        ghost-class="method-ghost"
        drag-class="method-dragging"
        :animation="150"
        :disabled="orderSaving"
        @end="persistOrder"
      >
        <template #item="{ element: name, index }">
          <div
            class="method-item"
            :class="{ 'is-locked': isLocked(name) && !isDisabled(name), 'is-disabled': isDisabled(name) }"
            :title="itemTitle(name)"
          >
            <button
              type="button"
              class="method-drag"
              title="拖动调整顺序"
              :aria-label="`拖动调整「${name}」的顺序`"
            >
              <FluentIcon name="arrow-sort" :size="13" />
            </button>
            <span class="method-name">{{ name }}</span>
            <span v-if="firstIsDefault && index === 0" class="method-badge-brand">默认</span>
            <span v-else-if="name === 'TMP'" class="method-badge-brand">系统</span>
            <span v-if="isDisabled(name)" class="method-tag">已停用</span>
            <!-- 停用的：随时可以重新启用 -->
            <button
              v-if="isDisabled(name) && api.setActive"
              type="button"
              class="method-action"
              title="重新启用"
              :aria-label="`重新启用「${name}」`"
              @click="doSetActive(name, true)"
            >
              <FluentIcon name="eye" :size="12" />
            </button>
            <!-- 用着的：删不掉，但不再用可以停用 -->
            <button
              v-else-if="isLocked(name) && api.setActive"
              type="button"
              class="method-action"
              title="停用"
              :aria-label="`停用「${name}」`"
              @click="askDisable(name)"
            >
              <FluentIcon name="eye-off" :size="12" />
            </button>
            <span v-if="isLocked(name)" class="method-lock">
              <FluentIcon name="lock" :size="12" />
            </span>
            <button
              v-else
              type="button"
              class="method-remove"
              title="删除"
              @click="askDelete(name)"
            >
              <FluentIcon name="dismiss" :size="12" />
            </button>
          </div>
        </template>
      </draggable>

      <div v-if="showHints" class="dict-hints-drawer">
        <p class="dict-hints-desc">{{ desc }}</p>
        <div v-for="hint in hints" :key="hint" class="dict-hint-item">
          <FluentIcon name="info" :size="13" />
          <span>{{ hint }}</span>
        </div>
      </div>
    </div>

    <!-- 按钮始终固定占位，浮层不参与当前行布局 -->
    <div class="dict-unified-actions">
      <span ref="addAnchor" class="dict-add-anchor" aria-hidden="true" />
      <Button
        class="dict-add-trigger"
        size="small"
        severity="secondary"
        outlined
        :aria-expanded="adding"
        aria-haspopup="dialog"
        @click="openAdd"
      >
        <FluentIcon name="add" :size="12" />
        <span>添加</span>
      </Button>

      <Popover
        ref="addPopover"
        class="dict-add-popover"
        :aria-label="`添加${noun}`"
        @show="adding = true"
        @hide="resetAdd"
      >
        <div class="dict-inline-add">
          <InputText
            v-model="newName"
            :placeholder="placeholder"
            size="small"
            class="dict-add-input"
            :aria-label="noun"
            :aria-invalid="!!error"
            :class="{ 'p-invalid': !!error }"
            autofocus
            @input="error = ''"
            @keyup.enter="doAdd"
            @keyup.esc="cancelAdd"
          />
          <Button label="确定" size="small" :loading="addSaving" @click="doAdd" />
          <Button
            text
            rounded
            size="small"
            severity="secondary"
            title="取消"
            aria-label="取消添加"
            @click="cancelAdd"
          >
            <FluentIcon name="dismiss" :size="14" />
          </Button>
          <small v-if="error" class="method-err" role="alert">{{ error }}</small>
        </div>
      </Popover>
    </div>
  </div>
</template>

<style scoped>
.dict-unified-row {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-1);
}

.dict-unified-row:last-child {
  border-bottom: none;
}

.dict-unified-label {
  width: 172px;
  flex-shrink: 0;
  padding-top: 2px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dict-unified-label-top {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  display: flex;
  align-items: center;
  gap: 6px;
}

.dict-count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 6px;
  height: 18px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.dict-unified-label-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dict-rule-tip {
  appearance: none;
  background: transparent;
  border: none;
  border-bottom: 1px dashed var(--fui-stroke-1);
  padding: 0 2px;
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: color 0.12s ease, border-color 0.12s ease;
}

.dict-rule-tip:hover,
.dict-rule-tip.is-open {
  color: var(--fui-brand);
  border-bottom-color: var(--fui-brand);
}

.dict-sort-link {
  appearance: none;
  background: transparent;
  border: none;
  padding: 0 2px;
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-brand);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.dict-sort-link:hover:not(:disabled) {
  color: var(--fui-brand-hover);
  text-decoration: underline;
}

.dict-sort-link:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dict-unified-pills {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dict-unified-actions {
  position: relative;
  width: 68px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.dict-add-anchor {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(280px, calc(100vw - 16px));
  pointer-events: none;
}

.dict-add-trigger {
  width: 68px;
}

/* Popover 通过 Teleport 挂到 body，使用专属全局类限定浮层样式。 */
:global(.p-popover.dict-add-popover) {
  width: 280px;
  max-width: calc(100vw - 16px);
  margin: 6px 0 0;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}

:global(.dict-add-popover::before),
:global(.dict-add-popover::after) {
  display: none;
}

:global(.dict-add-popover .p-popover-content) {
  padding: 10px;
}

.dict-inline-add {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.dict-add-input {
  flex: 1;
  min-width: 0;
  width: 0;
}

.dict-hints-drawer {
  padding: 8px 10px;
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dict-hints-desc {
  margin: 0;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-2);
  line-height: 1.5;
}

.dict-hint-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  line-height: 1.5;
  color: var(--fui-text-3);
}

/* ── 胶囊列表 ──────────────────────────────────────────────────────── */

.method-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.method-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 6px 0 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-1);
  user-select: none;
  transition: border-color 0.12s ease, background-color 0.12s ease;
}

.method-item:hover {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-3);
}

.method-drag {
  width: 18px;
  height: 20px;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  opacity: 0.6;
  transition: opacity 0.12s, color 0.12s;
  flex-shrink: 0;
}

.method-item:hover .method-drag {
  opacity: 1;
  color: var(--fui-brand);
}

.method-drag:active {
  cursor: grabbing;
}

.method-ghost {
  opacity: 0.4;
  border-style: dashed;
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.method-dragging {
  box-shadow: var(--fui-shadow-flyout);
}

.method-name {
  font-weight: 500;
  white-space: nowrap;
}

.method-badge-brand {
  font-size: var(--fui-fs-xs);
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
  padding: 0 4px;
  border-radius: var(--fui-radius-sm);
  font-weight: 600;
  line-height: 16px;
}

.method-remove {
  width: 20px;
  height: 20px;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0.6;
  transition: all 0.12s;
  flex-shrink: 0;
}

.method-item:hover .method-remove {
  opacity: 1;
}

.method-remove:hover {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.method-item.is-locked {
  background: var(--fui-neutral-bg-2);
  border-style: dashed;
  color: var(--fui-text-2);
}

.method-lock {
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--fui-text-3);
  flex-shrink: 0;
}

.method-action {
  width: 20px;
  height: 20px;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: all 0.12s;
  flex-shrink: 0;
}

.method-item:hover .method-action,
.method-action:focus-visible {
  opacity: 1;
}

.method-action:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.method-item.is-disabled {
  background: var(--fui-neutral-bg-2);
  border-style: dashed;
  color: var(--fui-text-3);
  opacity: 0.65;
}

.method-item.is-disabled .method-name {
  text-decoration: line-through;
  font-weight: 400;
}

.method-tag {
  padding: 0 4px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-4);
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.method-err {
  display: block;
  width: 100%;
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-xs);
}
</style>
