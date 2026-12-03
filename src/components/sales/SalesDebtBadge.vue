<script setup lang="ts">
/**
 * 欠款状态小标。钱已到位（已付清 / 已退款 / 账本已结清）绿色；记进账本还没结清（已记账 / 已冲减）蓝色；
 * 「未记账 / 未冲减」用空心点、中性色——现结的单本来就不记，不是待办；只有红冲后挂账、退货记反两种才标红。
 */
import { computed } from 'vue'
import { salesDebtView } from '../../domain/salesPresentation'
import type { SalesOrder } from '../../types'

const props = defineProps<{
  order: Pick<SalesOrder, 'debtState' | 'docType'>
    & Partial<Pick<SalesOrder, 'paymentMethod' | 'paymentMethods' | 'ledgerSettled' | 'totalCents' | 'status' | 'reversedById'>>
  chip?: boolean
}>()
const view = computed(() => salesDebtView(props.order))
</script>

<template>
  <span v-if="view.tone === 'na'" class="debt-na">—</span>
  <span v-else class="debt-badge" :class="[`is-${view.tone}`, { 'is-chip': chip }]" :title="view.title || undefined">
    <span class="debt-label">{{ view.label }}</span>
  </span>
</template>

<style scoped>
.debt-na { color: var(--fui-text-3); }
.debt-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
}
.debt-badge::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  box-sizing: border-box;
  background: currentColor;
}
.is-done { color: var(--fui-success-fg); }
.is-booked { color: var(--fui-info-fg); }
.is-none { color: var(--fui-text-3); }
.is-none::before { background: transparent; border: 1px solid currentColor; }
.is-wrong { color: var(--fui-danger-fg); font-weight: 600; }

.debt-badge.is-chip {
  max-width: 100%;
  height: 20px;
  padding: 0 8px;
  gap: 4px;
  border: none;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
  line-height: 1;
  vertical-align: middle;
}
.debt-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.debt-badge.is-chip.is-done { background-color: var(--fui-success-bg); }
.debt-badge.is-chip.is-booked { background-color: var(--fui-info-bg); }
.debt-badge.is-chip.is-none { background-color: var(--fui-neutral-bg-3); }
.debt-badge.is-chip.is-wrong { background-color: var(--fui-danger-bg); }
</style>
