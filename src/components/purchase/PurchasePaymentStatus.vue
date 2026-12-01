<script setup lang="ts">
import { computed } from 'vue'
import { purchasePaymentDifference } from '../../domain/purchasePaymentDifference'

const props = defineProps<{
  payable: number
  paid?: number | null
  recorded: boolean
  refund?: boolean
  reason?: string | null
}>()
const difference = computed(() => purchasePaymentDifference(props.payable, props.paid, props.recorded, props.refund, props.reason))
</script>

<template>
  <span class="purchase-payment-status">
    <slot />
    <span
      v-if="difference"
      v-tooltip.top="{ value: difference, showDelay: 120, autoHide: false }"
      class="purchase-payment-warning"
      role="img"
      :aria-label="difference"
      tabindex="0"
      @click.stop
      @keydown.enter.stop
      @keydown.space.stop
    >
      <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false">
        <circle cx="6" cy="3.4" r="0.85" fill="currentColor" />
        <path d="M6 5.4v3.4" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
      </svg>
    </span>
  </span>
</template>

<style scoped>
.purchase-payment-status { position: relative; display: inline-flex; align-items: center; vertical-align: middle; }
.purchase-payment-warning {
  position: absolute; inset-block-start: -4px; inset-inline-end: -4px;
  display: inline-flex; align-items: center; justify-content: center;
  width: 12px; height: 12px; border: 1px solid var(--fui-warning-fg); border-radius: var(--fui-radius-full);
  color: var(--fui-text-3); background: var(--fui-neutral-bg-1);
  cursor: help;
  transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease;
}
.purchase-payment-warning::after { content: ''; position: absolute; inset: -3px; }
.purchase-payment-warning:hover,
.purchase-payment-warning:focus-visible {
  color: var(--fui-warning-fg);
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-fg);
}
.purchase-payment-warning:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  .purchase-payment-warning { transition: none; }
}
@media (forced-colors: active) {
  .purchase-payment-warning { color: CanvasText; background: Canvas; border-color: CanvasText; }
}
</style>
