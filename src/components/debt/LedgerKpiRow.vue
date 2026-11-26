<script setup lang="ts">
/**
 * 地址账本的顶部统计条指标项：待收总欠款 / 本月新增欠款 / 本月欠款到账 / 欠款客户排行（悬停展开 Top 3）。
 * 配合 PageStatBar 使用，统一全站极简顶部统计通栏规范。
 */
import { computed } from 'vue'
import StatBarItem from '../common/StatBarItem.vue'
import StatRankPopover, { type StatRankEntry } from '../common/StatRankPopover.vue'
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

// 有欠款的账本占活跃账本的比例
const debtLedgerRatio = computed(() => {
  if (!props.activeLedgerCount) return 0
  return Math.min(100, Math.round((props.debtLedgerCount / props.activeLedgerCount) * 100))
})

// 本月新增欠款占待收总欠款的比例
const monthDebtShare = computed(() => {
  if (props.totalReceivable <= 0) return 0
  return Math.min(100, Math.round((props.monthDebt / props.totalReceivable) * 100))
})

const receivableTooltip = computed(() => {
  const parts = [`共 ${props.activeLedgerCount} 本活跃`, `欠款账本占 ${debtLedgerRatio.value}%`]
  if (props.creditLedgerCount > 0) parts.push(`结余 ${props.creditLedgerCount} 本`)
  return parts.join(' · ')
})

const monthDebtTooltip = computed(() => `占待收 ${monthDebtShare.value}% · 送货单赊账`)

const receiptTooltip = computed(
  () => `每日流水到账 · 账本冲减 ${yuan(props.monthLedgerReduction)}（账本收款、定金抵扣及减免）`,
)

// 欠款客户排行 Top 3，条子按和第一名相比的长短
const customerRanking = computed<StatRankEntry[]>(() => {
  const list = props.topCustomers.filter(c => !c.isEmpty && c.debtAmount > 0)
  const maxDebt = list[0]?.debtAmount ?? 0
  return list.slice(0, 3).map((item, idx) => ({
    key: item.customerId || idx,
    name: item.customer,
    meta: item.ledgerCount > 1 ? `${item.ledgerCount} 本` : undefined,
    valueText: yuan(item.debtAmount),
    percent: maxDebt > 0 ? Math.max(6, Math.round((item.debtAmount / maxDebt) * 100)) : 0,
  }))
})
</script>

<template>
  <StatBarItem
    label="待收总欠款"
    :value="yuan(totalReceivable)"
    tone="danger"
    :sub="`${debtLedgerCount} 本`"
    hoverable
    v-tooltip.bottom="receivableTooltip"
  />

  <StatBarItem
    label="本月新增欠款"
    :value="yuan(monthDebt)"
    tone="danger"
    :sub="`${monthDebtCount} 笔`"
    hoverable
    v-tooltip.bottom="monthDebtTooltip"
  />

  <StatBarItem
    label="本月欠款到账"
    :value="yuan(monthAccountReceipt)"
    tone="success"
    :sub="`${monthAccountReceiptCount} 笔`"
    hoverable
    v-tooltip.bottom="receiptTooltip"
  />

  <StatBarItem
    label="欠款客户排行"
    :value="customerRanking[0]?.name || '—'"
    text-value
  >
    <template #popover>
      <StatRankPopover
        title="欠款客户排行 Top 3"
        :items="customerRanking"
        empty-text="暂无欠款客户"
      />
    </template>
  </StatBarItem>
</template>
