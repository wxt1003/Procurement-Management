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
.pg-bar { display: flex; align-items: center; gap: 3px; padding: 4px 10px; background: #f5f7fa; border-top: 1px solid #d0d8e4; flex-shrink: 0; }
.pg-info { font-size: 11px; color: #666; margin-right: 6px; white-space: nowrap; }
.pg-btn { min-width: 26px; height: 24px; padding: 0 5px; border: 1px solid #c0c8d2; border-radius: 2px; background: #fff; font-size: 12px; font-family: inherit; color: #333; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.pg-btn:hover:not(:disabled) { background: #dce6f5; border-color: #3b5998; color: #3b5998; }
.pg-btn:disabled { color: #bbb; cursor: default; background: #f5f5f5; }
.pg-btn.active { background: #3b5998; color: #fff; border-color: #2d4373; font-weight: 600; }
.pg-btn.ellipsis { border-color: transparent; background: transparent; cursor: default; }
.pg-size { height: 24px; margin-left: 8px; border: 1px solid #c0c8d2; border-radius: 2px; font-size: 11px; font-family: inherit; padding: 0 4px; background: #fff; cursor: pointer; }
</style>
