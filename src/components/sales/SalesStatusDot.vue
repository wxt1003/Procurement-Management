<script setup lang="ts">
/** 6px 状态点（与 SalesDebtBadge 对齐）。说法见 domain/salesPresentation.ts，列表和单据页同一套 */
import { computed } from 'vue'
import { salesStatusView } from '../../domain/salesPresentation'
import type { SalesOrder } from '../../types'

const props = defineProps<{ order: Pick<SalesOrder, 'status' | 'docType' | 'reversedById'> }>()
const view = computed(() => salesStatusView(props.order))
</script>

<template>
  <span class="status-dot" :class="`is-${view.tone}`">{{ view.label }}</span>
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
</style>
