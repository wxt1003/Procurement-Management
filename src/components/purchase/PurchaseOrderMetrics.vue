<script setup lang="ts">
/**
 * 采购管理页头的统计指标项（配合 PageStatBar 使用）：
 * 未提货量 / 未提货金额 / 待提完单据 / 未结清金额。
 */
import StatBarItem from '../common/StatBarItem.vue'
import type { PurchaseOrderStats } from '../../types'

defineProps<{ stats: PurchaseOrderStats | null }>()

function formatCurrency(value: number | undefined | null) {
  if (value == null) return '0.00'
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const yuan = (value: number | undefined | null) => `¥${formatCurrency(value)}`

function formatQty(value: number | undefined | null) {
  return Number(value ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}
</script>

<template>
  <StatBarItem
    label="未提货量"
    :value="formatQty(stats?.pendingQty)"
    :sub="stats?.pendingSupplierCount ? `存 ${stats.pendingSupplierCount} 家` : undefined"
    :tone="(stats?.pendingQty ?? 0) > 0 ? 'warn' : 'default'"
  />

  <StatBarItem
    label="未提货金额"
    :value="yuan(stats?.pendingAmount)"
  />

  <StatBarItem
    label="待提完单据"
    :value="stats?.pendingOrders ?? 0"
    unit="张"
  />

  <StatBarItem
    label="未结清金额"
    :value="yuan(stats?.unpaidAmount)"
    :tone="(stats?.unpaidAmount ?? 0) > 0 ? 'danger' : 'default'"
  />
</template>
