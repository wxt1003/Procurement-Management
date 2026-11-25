<script setup lang="ts" generic="T">
/**
 * 明细行的色号下拉：点开列出同一编号的各色号（父组件负责取），选一个就把这一行换成那个色号。
 * 外观和编号格一样（.sd-code-select）。浮层 fixed 定位贴着按钮：单据外框是 overflow:hidden，absolute 会被截。
 * 键盘：↑↓ 打开 / 移动，回车选中，Esc 收起。
 */
import { nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import { useAppToast } from '../../composables/useAppToast'
import { useColorLabel } from '../../composables/useColorLabel'
import type { SalesColorChoice } from './salesDraft'

const props = defineProps<{
  colorCode: string
  disabled?: boolean
  load: () => Promise<SalesColorChoice<T>[]>
}>()
const emit = defineEmits<{ pick: [choice: SalesColorChoice<T>] }>()

/** 同一色号分放几处时由调用方标出现在是哪一处，没标就按色号相同 */
function isCurrent(choice: SalesColorChoice<unknown>) {
  return choice.current ?? choice.colorCode === props.colorCode
}

const { colorLabel } = useColorLabel()
const appToast = useAppToast()

const open = ref(false)
const loading = ref(false)
// shallowRef：候选里的 value 是父组件的原始对象，不需要（也不该）被包成响应式
const choices = shallowRef<SalesColorChoice<T>[]>([])
const highlight = ref(-1)
const btnRef = ref<HTMLButtonElement | null>(null)
const popRef = ref<HTMLElement | null>(null)
const popStyle = ref<Record<string, string>>({})

const POP_WIDTH = 280

function place() {
  const btn = btnRef.value
  if (!btn || !open.value) return
  const rect = btn.getBoundingClientRect()
  const below = window.innerHeight - rect.bottom - 12
  const above = rect.top - 12
  const flip = below < 160 && above > below
  const maxHeight = Math.max(120, Math.min(300, flip ? above : below))
  popStyle.value = {
    left: `${Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - POP_WIDTH - 12)))}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
    ...(flip ? { bottom: `${Math.round(window.innerHeight - rect.top + 2)}px` } : { top: `${Math.round(rect.bottom + 2)}px` }),
  }
}

function listen(on: boolean) {
  const method = on ? 'addEventListener' : 'removeEventListener'
  window[method]('resize', place)
  window[method]('scroll', place, true)
}

async function show() {
  if (props.disabled || open.value) return
  open.value = true
  choices.value = []
  highlight.value = -1
  loading.value = true
  listen(true)
  await nextTick()
  place()
  try {
    const list = await props.load()
    if (!open.value) return
    choices.value = list
    highlight.value = list.findIndex(isCurrent)
    await nextTick()
    place()
  } catch (err) {
    appToast.error('读取色号失败', err)
    close()
  } finally {
    loading.value = false
  }
}

function close() {
  if (!open.value) return
  open.value = false
  choices.value = []
  listen(false)
}

function toggle() {
  if (open.value) close()
  else void show()
}

function choose(choice: SalesColorChoice<T>) {
  if (choice.disabled) return
  close()
  // 同一色号换一处库位也算换了（2026-10-23 起一个色号可以分放几处）
  if (!isCurrent(choice)) emit('pick', choice)
}

function move(step: number) {
  if (!open.value) {
    void show()
    return
  }
  const count = choices.value.length
  if (!count) return
  highlight.value = (highlight.value + step + count) % count
  void nextTick(() => popRef.value?.querySelector('.color-opt.is-hl')?.scrollIntoView({ block: 'nearest' }))
}

function onEnter() {
  const choice = choices.value[highlight.value]
  if (open.value && choice) choose(choice)
  else toggle()
}

/** 焦点离开按钮就收起（点浮层里的项时按钮不会失焦，见 @mousedown.prevent） */
function onBlur(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && popRef.value?.contains(event.relatedTarget)) return
  close()
}

onBeforeUnmount(() => listen(false))
</script>

<template>
  <span class="sd-code-select" :class="{ 'is-open': open }">
    <button
      ref="btnRef" type="button" class="color-trigger" :disabled="disabled"
      :title="disabled ? (colorCode ? colorLabel(colorCode) : undefined) : (colorCode ? `${colorLabel(colorCode)} · 点击切换色号` : '点击切换色号')"
      @click="toggle" @blur="onBlur"
      @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
      @keydown.enter.prevent="onEnter" @keydown.esc.prevent="close"
    >
      <span v-if="colorCode" class="sd-batch" :class="{ 'is-df': colorCode === 'DF' }">{{ colorLabel(colorCode) }}</span>
      <span v-else class="color-placeholder">—</span>
      <FluentIcon name="chevron-down" :size="12" class="color-chevron" />
    </button>
    <div v-if="open" ref="popRef" class="color-pop" :style="popStyle" tabindex="-1" @mousedown.prevent>
      <div v-if="loading" class="color-empty">正在读取色号…</div>
      <div v-else-if="!choices.length" class="color-empty">没有可选的色号</div>
      <button
        v-for="(choice, i) in choices" :key="choice.key ?? choice.colorCode" type="button" class="color-opt"
        :class="{ 'is-hl': i === highlight, 'is-current': isCurrent(choice), 'is-done': choice.disabled }"
        :title="`${colorLabel(choice.colorCode)} · ${choice.side}`"
        @click="choose(choice)"
      >
        <span class="sd-batch" :class="{ 'is-df': choice.colorCode === 'DF' }">{{ colorLabel(choice.colorCode) }}</span>
        <span class="tnum color-side" :class="{ 'is-err-text': choice.warn }">{{ choice.side }}</span>
      </button>
    </div>
  </span>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
/* 箭头放在按钮 flex 布局里并禁止压缩，色号再长也只会截断省略，不会和箭头重叠 */
.sd-code-select > .color-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 0 6px;
  line-height: normal;
}
.color-placeholder { min-width: 0; }
.sd-code-select .color-chevron {
  flex-shrink: 0;
  color: var(--fui-text-3);
}
.sd-code-select.is-open .color-chevron { transform: rotate(180deg); }
.color-pop {
  position: fixed;
  z-index: 20;
  width: 280px;
  overflow-y: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}
.color-opt {
  width: 100%;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: none;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  text-align: left;
  cursor: pointer;
}
.color-opt:last-child { border-bottom: none; }
.color-opt:hover, .color-opt.is-hl { background: var(--fui-neutral-hover); }
.color-opt.is-current { font-weight: 600; color: var(--fui-text-1); }
.color-opt.is-done { color: var(--fui-text-disabled); cursor: not-allowed; }
.color-side {
  margin-left: auto;
  flex-shrink: 0;
  max-width: 60%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.color-empty { padding: 12px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
</style>
