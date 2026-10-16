<script setup lang="ts">
/**
 * 过滤栏里的开关式筛选（2026-10-16 起全站统一）：「仅看欠款客户」「仅看待配置」这类只有开 / 关两态的。
 * 关着是虚线框（和「＋ 添加筛选」一个样子），开了变成筛选标签的蓝底，再点一下关掉。
 * count 可选：给了就跟在文字后面。
 */
defineProps<{
  modelValue: boolean
  label: string
  count?: number
  title?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
</script>

<template>
  <button
    type="button" class="ftg" :class="{ 'is-on': modelValue }" :aria-pressed="modelValue" :title="title"
    @click="emit('update:modelValue', !modelValue)"
  >
    <FluentIcon :name="modelValue ? 'checkmark' : 'filter'" :size="13" />
    <span>{{ label }}</span>
    <span v-if="count != null" class="ftg-count">{{ count }}</span>
  </button>
</template>

<style scoped>
.ftg {
  height: 28px; padding: 0 10px; display: inline-flex; align-items: center; gap: 4px; flex: none;
  border: 1px dashed var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: transparent;
  color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-sm); white-space: nowrap; cursor: pointer;
}
.ftg:hover { border-style: solid; border-color: var(--fui-brand); color: var(--fui-brand); }
.ftg.is-on { border-style: solid; border-color: var(--fui-brand-border); background: var(--fui-brand-subtle); color: var(--fui-brand); font-weight: 600; }
.ftg-count { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-size: var(--fui-fs-xs); font-weight: 500; color: var(--fui-text-3); }
.ftg.is-on .ftg-count { color: var(--fui-brand); }
</style>
