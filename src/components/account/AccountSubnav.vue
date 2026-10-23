<script setup lang="ts">
import type { AccountSubView } from '../../composables/account/types'

const props = defineProps<{
  modelValue: AccountSubView
}>()

const emit = defineEmits<{
  'update:modelValue': [value: AccountSubView]
}>()

function select(value: AccountSubView) {
  emit('update:modelValue', value)
}
</script>

<template>
  <!-- Tab 条本身就是卡片的顶盖，
       左侧不留内缩，只切换下方的操作栏与列表 -->
  <div class="account-tabs" role="tablist" aria-label="账户子模块切换">
    <button
      type="button"
      role="tab"
      class="account-tab"
      :class="{ active: props.modelValue === 'entries' }"
      :aria-selected="props.modelValue === 'entries'"
      @click="select('entries')"
    >
      <FluentIcon name="document-table" :size="15" />
      <span>流水记录明细</span>
    </button>
    <button
      type="button"
      role="tab"
      class="account-tab"
      :class="{ active: props.modelValue === 'deposits' }"
      :aria-selected="props.modelValue === 'deposits'"
      @click="select('deposits')"
    >
      <FluentIcon name="money" :size="15" />
      <span>定金管理</span>
    </button>
    <button
      type="button"
      role="tab"
      class="account-tab"
      :class="{ active: props.modelValue === 'report' }"
      :aria-selected="props.modelValue === 'report'"
      @click="select('report')"
    >
      <FluentIcon name="document-text" :size="15" />
      <span>日报</span>
    </button>
  </div>
</template>

<style scoped>
.account-tabs {
  display: flex;
  align-items: stretch;
  gap: 2px;
  /* 左侧不留内缩：tab 自己的 14px padding 已经和下方操作栏的 14px 对齐 */
  padding: 0;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  flex-shrink: 0;
}

.account-tab {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--fui-text-3);
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  transition: color 100ms ease, border-color 100ms ease, background-color 100ms ease;
}

.account-tab:hover {
  color: var(--fui-text-1);
  background-color: var(--fui-neutral-hover);
}

.account-tab.active {
  color: var(--fui-brand);
  border-bottom-color: var(--fui-brand);
}

/* 焦点环内缩：.table-card 带 overflow: hidden，画在外面会被切掉 */
.account-tab:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -3px;
}
</style>
