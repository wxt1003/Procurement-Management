<script setup lang="ts">
/** 6px 状态点（与 SalesDebtBadge 对齐）。说法见 domain/salesPresentation.ts，列表和单据页同一套 */
import { computed } from 'vue'
import { salesStatusView } from '../../domain/salesPresentation'
import type { SalesOrder } from '../../types'

const props = defineProps<{
  order: Pick<SalesOrder, 'status' | 'docType' | 'reversedById'>
  chip?: boolean
}>()
const view = computed(() => salesStatusView(props.order))
</script>

<template>
  <span class="status-dot" :class="[`is-${view.tone}`, { 'is-chip': chip }]">{{ view.label }}</span>
</template>

<style scoped>
.status-dot {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
}
.status-dot::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: currentColor;
}
.is-draft { color: var(--fui-text-3); }
.is-draft::before { background: var(--fui-text-disabled); }
.is-posted { color: var(--fui-success-fg); }
.is-danger { color: var(--fui-danger-fg); }
.is-void { color: var(--fui-text-disabled); text-decoration: line-through; }

.status-dot.is-chip {
  height: 20px;
  padding: 0 8px;
  gap: 4px;
  border: none;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
  line-height: 1;
  vertical-align: middle;
}
.status-dot.is-chip.is-draft { background-color: var(--fui-neutral-bg-3); }
.status-dot.is-chip.is-posted { background-color: var(--fui-success-bg); }
.status-dot.is-chip.is-danger { background-color: var(--fui-danger-bg); }
.status-dot.is-chip.is-void { background-color: var(--fui-neutral-bg-3); }
</style>
