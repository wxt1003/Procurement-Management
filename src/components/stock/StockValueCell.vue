<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  valueCents?: number | null
  missingRows?: number
}>(), { missingRows: 0 })

const text = computed(() => {
  const cents = props.valueCents
  if (cents == null) return '—'
  const amount = (Math.abs(cents) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${cents < 0 ? '−' : ''}¥${amount}`
})
const title = computed(() => props.missingRows > 0
  ? `${props.missingRows} 个非零库存批次缺少成本，未计入${props.valueCents == null ? '' : '；当前为已知成本的部分金额'}`
  : '结存 × 批次加权平均入库成本，负库存以负金额计入')
</script>

<template>
  <span class="stock-value" :title="title">
    <span class="stock-value-number" :class="{ 'is-negative': valueCents != null && valueCents < 0, 'is-missing': valueCents == null }">{{ text }}</span>
    <span v-if="missingRows > 0" class="stock-value-warning">{{ valueCents == null ? '缺成本' : '部分' }}</span>
  </span>
</template>

<style scoped>
.stock-value { display: inline-flex; align-items: baseline; justify-content: flex-end; gap: 6px; white-space: nowrap; }
.stock-value-number { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.stock-value-number.is-negative { color: var(--fui-danger-fg); }
.stock-value-number.is-missing { color: var(--fui-text-3); }
.stock-value-warning { font-size: var(--fui-fs-xs); color: var(--fui-warning-fg); }
</style>
