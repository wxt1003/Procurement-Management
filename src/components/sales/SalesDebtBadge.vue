<script setup lang="ts">
/**
 * 欠款状态小标。钱已到位（已付清 / 已退款 / 账本已结清）绿色；记进账本还没结清（已记账 / 已冲减）蓝色；
 * 「未记账 / 未冲减」用空心点、中性色——现结的单本来就不记，不是待办；只有红冲后挂账、退货记反两种才标红。
 */
import { computed } from 'vue'
import { salesDebtView } from '../../domain/salesPresentation'
import type { SalesOrder } from '../../types'

const props = defineProps<{
  order: Pick<SalesOrder, 'debtState' | 'docType'> & Partial<Pick<SalesOrder, 'paymentMethod' | 'paymentMethods' | 'ledgerSettled'>>
}>()
const view = computed(() => salesDebtView(props.order))
</script>

<template>
  <span v-if="view.tone === 'na'" class="debt-na">—</span>
  <span v-else class="debt-badge" :class="`is-${view.tone}`" :title="view.title || undefined">{{ view.label }}</span>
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
</style>
