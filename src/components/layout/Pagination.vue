<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  total: number
  page: number
  pageSize: number
}>()

const emit = defineEmits<{
  (e: 'change', page: number): void
  (e: 'update:pageSize', size: number): void
}>()

const totalPages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))

// Show at most 7 page buttons with ellipsis
const pages = computed(() => {
  const tp = totalPages.value
  const cur = props.page
  if (tp <= 7) return Array.from({ length: tp }, (_, i) => i + 1)
  const result: (number | '...')[] = []
  result.push(1)
  if (cur > 4) result.push('...')
  for (let i = Math.max(2, cur - 2); i <= Math.min(tp - 1, cur + 2); i++) result.push(i)
  if (cur < tp - 3) result.push('...')
  result.push(tp)
  return result
})

function go(p: number | '...') {
  if (p === '...' || p === props.page) return
  emit('change', p)
}

function onSizeChange(e: Event) {
  const size = Number((e.target as HTMLSelectElement).value)
  emit('update:pageSize', size)
  emit('change', 1)
}
</script>

<template>
  <div class="pg-bar">
    <span class="pg-info">共 {{ total }} 条，第 {{ page }} / {{ totalPages }} 页</span>
    <button class="pg-btn" :disabled="page <= 1" @click="emit('change', page - 1)">
      <i class="ti ti-chevron-left"></i>
    </button>
    <button
      v-for="p in pages" :key="String(p)"
      class="pg-btn" :class="{ active: p === page, ellipsis: p === '...' }"
      :disabled="p === '...'"
      @click="go(p)"
    >{{ p }}</button>
    <button class="pg-btn" :disabled="page >= totalPages" @click="emit('change', page + 1)">
      <i class="ti ti-chevron-right"></i>
    </button>
    <select class="pg-size" :value="pageSize" @change="onSizeChange">
      <option :value="25">25 条/页</option>
      <option :value="50">50 条/页</option>
      <option :value="100">100 条/页</option>
      <option :value="200">200 条/页</option>
    </select>
  </div>
</template>

<style scoped>
.pg-bar { display: flex; align-items: center; gap: 4px; padding: 6px 12px; background: var(--color-canvas-soft, #f4efe9); border-top: 1px solid var(--color-mute, #d8d3c5); flex-shrink: 0; }
.pg-info { font-size: 11.5px; color: var(--color-body-mid, #939084); margin-right: 6px; white-space: nowrap; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.pg-btn { min-width: 26px; height: 26px; padding: 0 6px; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 6px); background: #fff; font-size: 12px; font-family: var(--font-mono); font-variant-numeric: tabular-nums; color: var(--color-body, #605d52); cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all .14s ease; }
.pg-btn:hover:not(:disabled) { background: var(--color-primary-soft, #fff3ec); border-color: var(--color-primary, #ff4f00); color: var(--color-primary, #ff4f00); }
.pg-btn:disabled { color: var(--color-ink-faint, #b8b4a8); cursor: default; background: var(--color-canvas-inset, #ede7df); border-color: var(--color-border-subtle, #eae5d9); }
.pg-btn.active { background: var(--color-primary, #ff4f00); color: #fff; border-color: var(--color-primary-hover, #e04500); font-weight: 700; }
.pg-btn.ellipsis { border-color: transparent; background: transparent; cursor: default; }
.pg-size { height: 26px; margin-left: 8px; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 6px); font-size: 11.5px; font-family: inherit; padding: 0 6px; background: #fff; color: var(--color-body, #605d52); cursor: pointer; }
.pg-size:focus { border-color: var(--color-primary, #ff4f00); outline: none; }
</style>
