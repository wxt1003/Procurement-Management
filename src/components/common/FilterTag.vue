<script setup lang="ts">
/**
 * 筛选栏里已生效的一项：「字段 值 ×」。和 FilterMenu（＋ 添加筛选）配套，列表页共用一个样子。
 * 点 × 发 clear，由页面决定清掉之后回到什么值。
 */
defineProps<{ label: string; value: string }>()
const emit = defineEmits<{ clear: [] }>()
</script>

<template>
  <span class="ft-tag">
    <span class="ft-fn">{{ label }}</span><b>{{ value }}</b>
    <button type="button" class="ft-x" :title="`清除「${label}」`" @click="emit('clear')">×</button>
  </span>
</template>

<style scoped>
.ft-tag {
  height: 28px;
  padding: 0 4px 0 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
  white-space: nowrap;
}
.ft-fn { color: var(--fui-text-3); }
.ft-tag b { font-weight: 600; }
.ft-x {
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
  cursor: pointer;
}
.ft-x:hover { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
</style>
