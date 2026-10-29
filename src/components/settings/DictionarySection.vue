<script setup lang="ts">
/**
 * 「名称字典」区块：付款方式、库位、单据费用名称三处共用。
 * 都是同一套交互：拖动排序后落库、被业务记录引用过的锁住不能删、底部就地添加。
 * 给了 api.setActive 的（目前只有付款方式）还能停用：锁住删不掉的也能从各处选项里拿掉。
 * 以前这三块在 SettingsView 里各抄了一遍模板和逻辑（约 250 行），改一处要改三处。
 * 给了 autoSort 的（目前只有库位）列表上方多一个一键排序按钮，排完和拖动一样落库。
 */
import { onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import draggable from 'vuedraggable'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { errMsg } from '../../utils/errors'
import type { IconName } from '../common/icons'
import { useSectionCollapse } from './useSectionCollapse'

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

const { sectionOpen, toggleSection } = useSectionCollapse()
const props = withDefaults(defineProps<{
  /** 名词，用来拼提示文案：「付款方式」「库位」「费用名称」 */
  noun: string
  title: string
  desc: string
  icon: IconName
  placeholder: string
  api: DictionaryApi
  /** 没被引用时 title 提示的说法 */
  unusedText?: string
  /** 删除确认里说明删掉之后的影响 */
  deleteEffect: string
  /** 加完一个后是否保持输入框打开，方便连续录入 */
  keepOpenAfterAdd?: boolean
  /** 顺序保存成功的提示名词（默认同 noun） */
  orderNoun?: string
  /** 区块底部的说明，每条一段 */
  hints?: string[]
  /** 一键排序：按钮文字、确认框里说明排序规则的话、排序函数 */
  autoSort?: { label: string; rule: string; sort: (names: string[]) => string[] }
}>(), {
  hints: () => [],
  unusedText: '还没用过，可以删除',
  keepOpenAfterAdd: true,
  orderNoun: undefined,
})

const toast = useToast()
const { confirmDanger, askConfirm } = useConfirmDialog()

const items = ref<string[]>([])
/** null = 使用情况还没读到；这时不显示「可删除」的假象，交给服务端拦截 */
const usage = ref<Record<string, DictionaryUsage> | null>(null)
const newName = ref('')
const adding = ref(false)
const error = ref('')
const orderSaving = ref(false)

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

function cancelAdd() {
  adding.value = false
  newName.value = ''
  error.value = ''
}

async function doAdd() {
  const clean = newName.value.trim()
  if (!clean) { error.value = `${props.noun}不能为空`; return }
  if (items.value.includes(clean)) { error.value = `该${props.noun}已存在`; return }
  try {
    const saved = await props.api.add(clean)
    items.value.push(saved)
    newName.value = ''
    error.value = ''
    if (!props.keepOpenAfterAdd) adding.value = false
    await loadUsage()
    toast.add({ severity: 'success', summary: `已添加${props.noun}`, detail: saved, life: 2000 })
  } catch (err) {
    error.value = errMsg(err, '添加失败')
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
    // 删成功要去掉这条；删失败多半是刚被别处用上了，也要把最新情况拉回来
    await loadUsage()
  }
}

onMounted(load)
</script>

<template>
  <section class="settings-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon"><FluentIcon :name="icon" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">{{ title }}</h2>
        <p class="section-desc">{{ desc }}</p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>
    <!-- display: contents：展开时版面和没有这层一样；收起时 v-show 整块藏掉 -->
    <div v-show="sectionOpen" class="section-body">
      <div v-if="autoSort && items.length > 1" class="dict-toolbar">
        <Button size="small" severity="secondary" text :disabled="orderSaving" @click="applyAutoSort">
          <FluentIcon name="arrow-sort" :size="14" />
          <span>{{ autoSort.label }}</span>
        </Button>
      </div>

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
        <template #item="{ element: name }">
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
              <FluentIcon name="arrow-sort" :size="14" />
            </button>
            <span class="method-name">{{ name }}</span>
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

        <!-- 添加入口放在 footer 里跟着胶囊排版走；vuedraggable 只把 item 插槽的元素标成可拖动，footer 不参与排序 -->
        <template #footer>
          <div v-if="!adding" class="method-add" @click="adding = true">
            <FluentIcon name="add" :size="14" class="method-icon" />
            <span class="method-name">添加{{ noun }}</span>
          </div>
          <div v-else class="method-add-row">
            <InputText
              v-model="newName"
              :placeholder="placeholder"
              size="small"
              class="method-add-input"
              :class="{ 'p-invalid': !!error }"
              autofocus
              @keyup.enter="doAdd"
              @keyup.esc="cancelAdd"
            />
            <Button label="添加" size="small" @click="doAdd" />
            <Button text rounded size="small" severity="secondary" @click="cancelAdd">
              <FluentIcon name="dismiss" :size="14" />
            </Button>
          </div>
          <small v-if="error" class="method-err">{{ error }}</small>
        </template>
      </draggable>

      <div v-for="hint in hints" :key="hint" class="method-hint">
        <FluentIcon name="info" :size="14" />
        <span>{{ hint }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
/* 一键排序按钮：列表右上方，不抢列表的位置 */
.dict-toolbar { display: flex; justify-content: flex-end; margin: -4px 0 8px; }

/* Method list */

.method-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.method-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 6px 0 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
  transition: all .15s;
}

.method-item:hover {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

/* 拖动手柄：默认淡一点，hover 到胶囊上才明显，避免一排胶囊显得很吵 */

.method-drag {
  width: 20px;
  height: 22px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  opacity: .55;
  transition: opacity .12s, color .12s;
  flex-shrink: 0;
}

.method-item:hover .method-drag { opacity: 1; color: var(--fui-brand); }

.method-drag:active { cursor: grabbing; }

.method-drag i { font-size: var(--fui-fs-md); }

/* 拖动中：原位留一个淡色占位，跟随鼠标的那个略微抬起 */

.method-ghost {
  opacity: .4;
  border-style: dashed;
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.method-dragging {
  box-shadow: var(--fui-shadow-flyout);
}

.method-icon {
  font-size: var(--fui-fs-lg);
  color: var(--fui-brand);
  flex-shrink: 0;
}

.method-name {
  font-weight: 600;
  white-space: nowrap;
}

.method-remove {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: all .12s;
  flex-shrink: 0;
}

.method-item:hover .method-remove { opacity: 1; }

.method-remove:hover { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

.method-remove i { font-size: var(--fui-fs-sm); }

/* 已被往来记录引用：不再有删除入口，样式上也要一眼看出来是锁定的 */

.method-item.is-locked {
  background: var(--fui-neutral-bg-2);
  border-style: dashed;
  color: var(--fui-text-3);
  cursor: not-allowed;
}

.method-item.is-locked:hover {
  border-color: var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.method-item.is-locked .method-icon {
  color: var(--fui-text-3);
}

.method-lock {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--fui-text-3);
  flex-shrink: 0;
}

.method-lock i { font-size: var(--fui-fs-sm); }

/* 停用 / 启用：和删除按钮一样平时隐藏、hover 胶囊才出现，锁住的胶囊上也要能点 */

.method-action {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: all .12s;
  flex-shrink: 0;
}

.method-item:hover .method-action,
.method-action:focus-visible { opacity: 1; }

.method-action:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }

/* 已停用：名字划掉、整体压暗，一眼看出新记录里不会再出现 */

.method-item.is-disabled {
  background: var(--fui-neutral-bg-2);
  border-style: dashed;
  color: var(--fui-text-3);
}

.method-item.is-disabled:hover {
  border-color: var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.method-item.is-disabled .method-name {
  text-decoration: line-through;
  font-weight: 500;
}

.method-tag {
  padding: 0 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-4);
  font-size: var(--fui-fs-xs);
  line-height: 18px;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.method-hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-3);
}

.method-hint i {
  margin-top: 2px;
  flex-shrink: 0;
}

/* 「添加付款方式」在 draggable 的 footer 里，不再复用 .method-item，胶囊底样式自己带 */

.method-add {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border: 1px dashed var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  font-size: var(--fui-fs-base);
  color: var(--fui-brand);
  cursor: pointer;
  transition: all .15s;
}

.method-add:hover {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.method-add .method-icon { color: var(--fui-brand); }

.method-add .method-name { color: var(--fui-brand); font-weight: 600; }

.method-add-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.method-add-input { flex: 1; min-width: 0; max-width: 200px; }

.method-err {
  display: block;
  width: 100%;
  margin-top: 4px;
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-sm);
}
</style>
