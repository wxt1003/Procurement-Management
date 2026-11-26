<script setup lang="ts">
/**
 * 调货管理页头的统计指标项（配合 PageStatBar 使用）：
 * 本月进货 / 未付款（可点快筛）/ 退货待退款（可点快筛）/ 供货商排行（悬停展开 Top 3）。
 */
import { computed } from 'vue'
import StatBarItem from '../common/StatBarItem.vue'
import StatRankPopover, { type StatRankEntry } from '../common/StatRankPopover.vue'
import type { DashboardStats, PurchaseRecord } from '../../types'
import type { PurchaseFilterState } from '../../domain/purchasePresentation'

const props = defineProps<{
  stats: DashboardStats | null
  records?: PurchaseRecord[]
  filters?: PurchaseFilterState
}>()

const emit = defineEmits<{
  quickFilterUnpaid: []
  quickFilterReturn: []
}>()

const formatCurrency = (val: number | undefined | null) => {
  if (val == null) return '0.00'
  return val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const yuan = (val: number | undefined | null) => `¥${formatCurrency(val)}`

const isDateFiltered = computed(() => Boolean(props.filters?.dateFrom || props.filters?.dateTo))

const periodTitle = computed(() => {
  if (!isDateFiltered.value) return '本月进货'
  if (props.filters?.dateFrom && props.filters?.dateTo) {
    const fromStr = props.filters.dateFrom instanceof Date ? props.filters.dateFrom.toISOString().slice(0, 10) : String(props.filters.dateFrom)
    const toStr = props.filters.dateTo instanceof Date ? props.filters.dateTo.toISOString().slice(0, 10) : String(props.filters.dateTo)
    if (fromStr === toStr) return '今日进货'
  }
  return '区间进货'
})

const supplierRanking = computed<StatRankEntry[]>(() => {
  const backendList = props.stats?.topSuppliers
  let list: { supplier: string; amount: number }[] = []
  if (backendList && backendList.length > 0) {
    list = backendList
  } else if (!props.stats) {
    const map: Record<string, number> = {}
    for (const r of (props.records || []).filter(r => r.qty > 0)) {
      const name = r.supplierName || '未知供货商'
      map[name] = (map[name] || 0) + (r.subtotal || r.qty * r.price)
    }
    list = Object.entries(map).map(([supplier, amount]) => ({ supplier, amount })).sort((a, b) => b.amount - a.amount)
  }
  const maxAmount = list[0]?.amount ?? 0
  return list.slice(0, 3).map(item => ({
    key: item.supplier,
    name: item.supplier,
    valueText: yuan(item.amount),
    percent: maxAmount > 0 ? Math.max(6, Math.round((item.amount / maxAmount) * 100)) : 0,
  }))
})

const isUnpaidActive = computed(() =>
  props.filters?.qtyDirection === 'in' && props.filters?.payStatus === 0,
)
const isReturnActive = computed(() =>
  props.filters?.qtyDirection === 'out' && props.filters?.payStatus === 0,
)
</script>

<template>
  <StatBarItem
    :label="periodTitle"
    :value="yuan(stats?.monthlyAmount)"
    :sub="`${stats?.monthlyRecords ?? 0} 笔`"
    :title="`全部共 ${stats?.totalRecords ?? 0} 条记录`"
  />

  <StatBarItem
    label="未付款"
    :value="yuan(stats?.unpaidAmount)"
    :sub="`${stats?.unpaidSupplierCount ?? 0} 家`"
    :tone="(stats?.unpaidAmount ?? 0) > 0 ? 'warn' : 'default'"
    clickable
    :active="isUnpaidActive"
    title="点击快速筛选：待付款的进货记录"
    @click="emit('quickFilterUnpaid')"
  />

  <StatBarItem
    :label="isDateFiltered ? '区间待退款' : '退货待退款'"
    :value="yuan(stats?.unrefundedAmount)"
    :sub="`${stats?.unrefundedCount ?? 0} 笔`"
    :tone="(stats?.unrefundedAmount ?? 0) > 0 ? 'danger' : 'default'"
    clickable
    :active="isReturnActive"
    title="点击快速筛选：退货待退款记录"
    @click="emit('quickFilterReturn')"
  />

  <StatBarItem
    label="供货商排行"
    :value="supplierRanking[0]?.name || '—'"
    text-value
  >
    <template #popover>
      <StatRankPopover
        :title="isDateFiltered ? '所选区间供货商进货额 Top 3' : '本月供货商进货额 Top 3'"
        :items="supplierRanking"
        empty-text="暂无匹配供货商"
      />
    </template>
  </StatBarItem>
</template>
