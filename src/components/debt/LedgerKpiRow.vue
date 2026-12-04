<script setup lang="ts">
/**
 * 地址账本的顶部统计条指标项：待收总欠款 / 本月新增欠款 / 本月欠款到账 / 欠款客户排行。
 * 配合 PageStatBar 使用，统一全站极简顶部统计通栏规范。
 */
import { computed } from 'vue'
import StatBarItem from '../common/StatBarItem.vue'
import type { DebtCustomerRank } from '../../types'

const props = withDefaults(
  defineProps<{
    totalReceivable: number
    monthDebt?: number
    monthDebtCount?: number
    monthLedgerReduction?: number
    monthAccountReceipt?: number
    monthAccountReceiptCount?: number
    topCustomers?: DebtCustomerRank[]
    debtLedgerCount?: number
    activeLedgerCount?: number
    creditLedgerCount?: number
  }>(),
  {
    monthDebt: 0,
    monthDebtCount: 0,
    monthLedgerReduction: 0,
    monthAccountReceipt: 0,
    monthAccountReceiptCount: 0,
    topCustomers: () => [],
    debtLedgerCount: 0,
    activeLedgerCount: 0,
    creditLedgerCount: 0,
  },
)

function formatMoney(val: number | undefined | null) {
  const num = Number(val || 0)
  return num.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const yuan = (val: number | undefined | null) => `¥${formatMoney(val)}`

const topCustomerName = computed(() =>
  props.topCustomers.find(c => !c.isEmpty && c.debtAmount > 0)?.customer || '—',
)
</script>

<template>
  <StatBarItem
    label="待收总欠款"
    :value="yuan(totalReceivable)"
    tone="danger"
    :sub="`${debtLedgerCount} 本`"
  />

  <StatBarItem
    label="本月新增欠款"
    :value="yuan(monthDebt)"
    tone="danger"
    :sub="`${monthDebtCount} 笔`"
  />

  <StatBarItem
    label="本月欠款到账"
    :value="yuan(monthAccountReceipt)"
    tone="success"
    :sub="`${monthAccountReceiptCount} 笔`"
  />

  <StatBarItem
    label="欠款客户排行"
    :value="topCustomerName"
    text-value
  />
</template>
