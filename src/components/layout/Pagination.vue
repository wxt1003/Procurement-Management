<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    total: number
    page: number
    pageSize: number
    compact?: boolean
  }>(),
  {
    compact: false,
  },
)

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
  <div class="pg-bar" :class="{ 'is-compact': compact }">
    <template v-if="compact">
      <div class="pg-compact-wrap">
        <span class="pg-info compact tnum">第 {{ page }} / {{ totalPages }} 页</span>
        <div class="pg-compact-actions">
          <button
            type="button"
            class="pg-btn"
            :disabled="page <= 1"
            title="上一页"
            @click="emit('change', page - 1)"
          >
            <FluentIcon name="chevron-left" :size="12" />
          </button>
          <button
            type="button"
            class="pg-btn"
            :disabled="page >= totalPages"
            title="下一页"
            @click="emit('change', page + 1)"
          >
            <FluentIcon name="chevron-right" :size="12" />
          </button>
          <select class="pg-size pg-size-compact" :value="pageSize" @change="onSizeChange">
            <option :value="25">25条/页</option>
            <option :value="50">50条/页</option>
            <option :value="100">100条/页</option>
            <option :value="200">200条/页</option>
          </select>
        </div>
      </div>
    </template>
    <template v-else>
      <div v-if="$slots.default || $slots.left || $slots.summary" class="pg-left">
        <slot name="left">
          <slot name="summary">
            <slot></slot>
          </slot>
        </slot>
      </div>
      <div class="pg-right">
        <span class="pg-info">共 {{ total }} 条，第 {{ page }} / {{ totalPages }} 页</span>
        <button type="button" class="pg-btn" :disabled="page <= 1" title="上一页" @click="emit('change', page - 1)">
          <FluentIcon name="chevron-left" :size="12" />
        </button>
        <button
          v-for="p in pages" :key="String(p)"
          type="button"
          class="pg-btn" :class="{ active: p === page, ellipsis: p === '...' }"
          :disabled="p === '...'"
          @click="go(p)"
        >{{ p }}</button>
        <button type="button" class="pg-btn" :disabled="page >= totalPages" title="下一页" @click="emit('change', page + 1)">
          <FluentIcon name="chevron-right" :size="12" />
        </button>
        <select class="pg-size" :value="pageSize" @change="onSizeChange">
          <option :value="25">25 条/页</option>
          <option :value="50">50 条/页</option>
          <option :value="100">100 条/页</option>
          <option :value="200">200 条/页</option>
        </select>
      </div>
    </template>
  </div>
</template>

<style scoped>
.pg-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  background: var(--color-canvas-soft, #F8FAFC);
  border-top: 1px solid var(--border, #E5E7EB);
  flex-shrink: 0;
  min-height: 38px;
  box-sizing: border-box;
}

.pg-left {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-sm);
  color: var(--text-secondary, #525866);
  flex-wrap: wrap;
}

.pg-right {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.pg-info {
  font-size: var(--fui-fs-sm);
  color: var(--text-secondary, #6B7280);
  margin-right: 6px;
  white-space: nowrap;
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
}

.pg-btn {
  min-width: 26px;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--border, #D1D5DB);
  border-radius: var(--radius-md, 6px);
  background: var(--surface, #FFFFFF);
  font-size: var(--fui-fs-sm);
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
  color: var(--text-primary, #272835);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all .14s ease;
}

.pg-btn:hover:not(:disabled) {
  background: var(--surface-hover, #F3F4F6);
  border-color: var(--border-strong, #9CA3AF);
  color: var(--text-primary, #111827);
}

.pg-btn:disabled {
  color: var(--text-disabled, #D1D5DB);
  cursor: default;
  background: var(--surface-subtle, #F9FAFB);
  border-color: var(--border, #E5E7EB);
}

/* 前景色要跟主色成对取：暗色下主色是近白底，写死白字会让当前页码直接看不见 */
.pg-btn.active {
  background: var(--primary-bg, #111827);
  color: var(--primary-fg, #FFFFFF);
  border-color: var(--primary-bg, #111827);
  font-weight: 600;
}

.pg-btn.ellipsis {
  border-color: transparent;
  background: transparent;
  cursor: default;
}

.pg-size {
  height: 26px;
  margin-left: 8px;
  border: 1px solid var(--border, #D1D5DB);
  border-radius: var(--radius-md, 6px);
  font-size: var(--fui-fs-sm);
  font-family: var(--font-number);
  padding: 0 6px;
  background: var(--surface, #FFFFFF);
  color: var(--text-primary, #272835);
  cursor: pointer;
}

/* 原生下拉展开的选项列表由系统绘制，要声明暗色配色方案才会跟着变深 */
.dark .pg-size {
  color-scheme: dark;
}

.pg-bar.is-compact {
  padding: 4px 8px;
  min-height: 32px;
}

.pg-compact-wrap {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pg-compact-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.pg-size-compact {
  height: 24px;
  padding: 0 4px;
  font-size: var(--fui-fs-xs);
  margin-left: 2px;
}

.pg-info.compact {
  margin-right: 0;
  font-size: var(--fui-fs-sm);
}
</style>
