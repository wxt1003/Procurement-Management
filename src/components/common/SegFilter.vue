<script setup lang="ts">
/**
 * 过滤栏里的分段按钮（2026-10-16 起全站统一）：选项只有三五个、要随手切换的筛选用它，
 * 一眼能看到全部选项；选项多、不常用的放进「＋ 添加筛选」（FilterMenu）。
 *
 * 「全部」也是一个选项，由调用方放在 options 里（value 用 '' 或 null），这里不替它加。
 * count 可选：给了就在文字后面显示一个灰色小数字，按全量统计的才给，只数本页的会误导。
 * 高 28px，和筛选标签、日期按钮同高。放在 FilterBar 左侧最前面。
 * 值的类型由调用方收窄（update:modelValue 里 as 一下），这里统一按 string | number | null | undefined 传。
 */
type SegValue = string | number | null | undefined
defineProps<{
  modelValue: SegValue
  options: ReadonlyArray<{ label: string; value: SegValue; count?: number; title?: string }>
  /** 这组按钮筛的是什么，读屏用，例如「入库状态」 */
  label: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: SegValue] }>()
</script>

<template>
  <div class="seg" role="radiogroup" :aria-label="label">
    <button
      v-for="option in options"
      :key="String(option.value)"
      type="button"
      role="radio"
      :aria-checked="modelValue === option.value"
      :class="{ 'is-on': modelValue === option.value }"
      :title="option.title"
      @click="emit('update:modelValue', option.value)"
    >
      <span>{{ option.label }}</span>
      <span v-if="option.count != null" class="seg-count">{{ option.count }}</span>
    </button>
  </div>
</template>

<style scoped>
.seg {
  display: inline-flex; flex: none; gap: 2px; padding: 2px;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md);
  background: var(--fui-segmented-bg, var(--fui-neutral-bg-3));
}
.seg button {
  display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 10px;
  border: 0; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-sm); font-weight: 500;
  white-space: nowrap; cursor: pointer;
}
.seg button:hover { color: var(--fui-text-1); }
.seg button.is-on { background-color: var(--fui-neutral-bg-1); color: var(--fui-brand); font-weight: 600; box-shadow: var(--fui-shadow-card); }
/* 外壳只有 2px 内边距，焦点环往里收，不顶出边框 */
.seg button:focus-visible { outline-offset: -1px; }
.seg-count { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.seg button.is-on .seg-count { color: var(--fui-brand); }
</style>
