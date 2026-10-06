<script setup lang="ts" generic="T extends string">
/**
 * 页头里的页签（原型 specs/002-inventory/prototypes/page-tabs.html，方案 A）。
 *
 * 页签是**导航**，放在页头标题下方、贴着页头底边；筛选控件属于页签内容区，
 * 不和页签放在同一行。数字徽标只标「待处理」（待审核、草稿），为 0 不显示，
 * 历史单据类页签不标总数。
 *
 * 键盘：左右方向键切换，Home / End 到首尾（WAI-ARIA tabs 模式）。
 */
import { nextTick, ref } from 'vue'

export interface PageTab<V extends string = string> {
  value: V
  label: string
  /** 待处理数量。0 / 不传 = 不显示 */
  count?: number
  /** 'warn' = 需要注意的待处理（如草稿），默认中性色 */
  tone?: 'warn'
}

const props = defineProps<{
  modelValue: T
  tabs: PageTab<T>[]
  ariaLabel?: string
}>()

const emit = defineEmits<{ 'update:modelValue': [value: T] }>()

const listRef = ref<HTMLElement | null>(null)

function select(value: T) {
  if (value !== props.modelValue) emit('update:modelValue', value)
}

function onKeydown(event: KeyboardEvent) {
  const index = props.tabs.findIndex(tab => tab.value === props.modelValue)
  const last = props.tabs.length - 1
  let next = index
  if (event.key === 'ArrowRight') next = index >= last ? 0 : index + 1
  else if (event.key === 'ArrowLeft') next = index <= 0 ? last : index - 1
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = last
  else return
  event.preventDefault()
  select(props.tabs[next].value)
  void nextTick(() => listRef.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}
</script>

<template>
  <div ref="listRef" class="page-tabs" role="tablist" :aria-label="ariaLabel" @keydown="onKeydown">
    <button
      v-for="tab in tabs"
      :key="tab.value"
      type="button"
      role="tab"
      class="page-tab"
      :class="{ on: tab.value === modelValue }"
      :aria-selected="tab.value === modelValue"
      :tabindex="tab.value === modelValue ? 0 : -1"
      @click="select(tab.value)"
    >
      <span>{{ tab.label }}</span>
      <span v-if="tab.count" class="page-tab-count" :class="{ 'is-warn': tab.tone === 'warn' }">{{ tab.count }}</span>
    </button>
  </div>
</template>

<style scoped>
.page-tabs { display: flex; align-items: flex-end; gap: 4px; }
.page-tab {
  position: relative;
  display: inline-flex; align-items: center; gap: 6px;
  height: 36px; padding: 0 12px;
  border: none; border-radius: 4px 4px 0 0; background: transparent;
  font-family: inherit; font-size: var(--fui-fs-base); color: var(--fui-text-2);
  cursor: pointer; white-space: nowrap;
  transition: background-color .12s ease, color .12s ease;
}
.page-tab:hover { color: var(--fui-text-1); background: var(--fui-neutral-hover); }
.page-tab:focus-visible { outline: 2px solid var(--fui-stroke-focus-2, var(--fui-brand)); outline-offset: -2px; }
.page-tab.on { color: var(--fui-text-1); font-weight: 600; }
/* 选中下划线压在页头底边上 */
.page-tab.on::after {
  content: ''; position: absolute; left: 8px; right: 8px; bottom: -1px;
  height: 2px; border-radius: 2px; background: var(--fui-brand);
}
.page-tab-count {
  min-width: 18px; height: 18px; padding: 0 6px;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 9999px;
  font-family: var(--fui-font-number); font-size: var(--fui-fs-xs); font-weight: 600;
  background: var(--fui-neutral-bg-3); color: var(--fui-text-2);
}
.page-tab.on .page-tab-count { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.page-tab-count.is-warn,
.page-tab.on .page-tab-count.is-warn { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
</style>
