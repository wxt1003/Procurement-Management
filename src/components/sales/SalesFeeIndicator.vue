<script setup lang="ts">
import { computed } from 'vue'
import { salesExtraFeesText } from '../../domain/salesPresentation'
import type { SalesOrder } from '../../types'

const props = defineProps<{
  order: Pick<SalesOrder, 'fees' | 'roundOffCents' | 'docType' | 'sourceDocType'>
}>()
const text = computed(() => salesExtraFeesText(props.order))
const tooltip = computed(() => ({ value: text.value, class: 'sales-fee-tooltip', showDelay: 120 }))
</script>

<template>
  <span v-if="text" v-tooltip.top="tooltip" class="sales-fee-indicator" tabindex="0" title="" :aria-label="text" @click.stop @keydown.enter.stop @keydown.space.stop.prevent>
    <FluentIcon name="error-circle" :size="14" />
  </span>
</template>

<style scoped>
.sales-fee-indicator {
  display: inline-flex; align-items: center; vertical-align: middle; margin-right: 4px;
  color: var(--fui-warning-fg); cursor: help;
}
.sales-fee-indicator:focus-visible { outline: 2px solid var(--fui-warning-fg); outline-offset: 2px; border-radius: 50%; }
</style>
