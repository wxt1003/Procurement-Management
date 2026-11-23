<script setup lang="ts">
/**
 * 调货记录页签的四张指标卡：进货金额 / 未付款 / 退货待退款 / 供货商排行。
 * 2026-10-15 改回卡片（用户定），外观照数据分析页的指标卡，未付款、待退款数字固定上状态色，其余黑字 + 品牌色占比条。
 */
import { computed } from 'vue'
import type { DashboardStats, PurchaseRecord } from '../../types'
import type { PurchaseFilterState } from '../../domain/purchasePresentation'

const props = defineProps<{
  stats: DashboardStats | null
  records?: PurchaseRecord[]
  filters?: PurchaseFilterState
}>()

const formatCurrency = (val: number | undefined | null) => {
  if (val == null) return '0.00'
  return val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const yuan = (val: number | undefined | null) => `¥${formatCurrency(val)}`

const isDateFiltered = computed(() => Boolean(props.filters?.dateFrom || props.filters?.dateTo))

const periodTitle = computed(() => {
  if (!isDateFiltered.value) return '本月进货金额'
  if (props.filters?.dateFrom && props.filters?.dateTo) {
    const fromStr = props.filters.dateFrom instanceof Date ? props.filters.dateFrom.toISOString().slice(0, 10) : String(props.filters.dateFrom)
    const toStr = props.filters.dateTo instanceof Date ? props.filters.dateTo.toISOString().slice(0, 10) : String(props.filters.dateTo)
    if (fromStr === toStr) return '今日进货金额'
  }
  return '所选区间进货'
})

// 供货商金额排行 Top 3（取自后端全量筛选聚合结果）
const supplierRanking = computed(() => {
  const backendList = props.stats?.topSuppliers
  let list: { supplier: string; amount: number }[] = []
  if (backendList && backendList.length > 0) {
    list = backendList
  } else if (!props.stats) {
    // 降级保护：统计还没回来时按本页记录估一个
    const map: Record<string, number> = {}
    for (const r of (props.records || []).filter(r => r.qty > 0)) {
      const name = r.supplierName || '未知供货商'
      map[name] = (map[name] || 0) + (r.subtotal || r.qty * r.price)
    }
    list = Object.entries(map).map(([supplier, amount]) => ({ supplier, amount })).sort((a, b) => b.amount - a.amount)
  }
  const maxAmount = list[0]?.amount ?? 0
  return list.slice(0, 3).map(item => ({
    ...item,
    percent: maxAmount > 0 ? Math.max(6, Math.round((item.amount / maxAmount) * 100)) : 0,
  }))
})

const unrefundedPercent = computed(() => {
  const total = props.stats?.totalReturnAmount ?? 0
  return total > 0 ? Math.round(((props.stats?.unrefundedAmount ?? 0) / total) * 100) : 0
})

const unpaidPercent = computed(() => {
  const totalMonthly = props.stats?.monthlyAmount || 0
  if (!totalMonthly) return 0
  return Math.min(100, Math.round(((props.stats?.unpaidAmount || 0) / totalMonthly) * 100))
})

const monthlyRecordShare = computed(() => {
  const total = props.stats?.totalRecords || 0
  return total > 0 ? Math.min(100, Math.round(((props.stats?.monthlyRecords || 0) / total) * 100)) : 0
})

const isLong = (text: string) => text.length > 11
</script>

<template>
  <div class="pk-row" role="region" aria-label="进货统计指标">
    <div class="pk-card">
      <div class="pk-label"><span>{{ periodTitle }}</span></div>
      <div class="pk-value" :class="{ 'is-long': isLong(yuan(stats?.monthlyAmount)) }">{{ yuan(stats?.monthlyAmount) }}</div>
      <div class="pk-line">
        <span>{{ isDateFiltered ? '区间' : '本月' }} <strong>{{ stats?.monthlyRecords ?? 0 }}</strong> 笔</span>
        <span>共 {{ stats?.totalRecords ?? 0 }} 条记录</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="monthlyRecordShare" aria-valuemin="0" aria-valuemax="100" :aria-label="`${periodTitle}笔数占全部记录比例`">
        <i :style="{ width: `${monthlyRecordShare}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>未付款金额</span><span class="pk-label-note">占 {{ unpaidPercent }}%</span></div>
      <div class="pk-value" :class="{ 'is-warn': (stats?.unpaidAmount ?? 0) > 0, 'is-long': isLong(yuan(stats?.unpaidAmount)) }">{{ yuan(stats?.unpaidAmount) }}</div>
      <div class="pk-line">
        <span><strong>{{ stats?.unpaidSupplierCount ?? 0 }}</strong> 家供货商待结清</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="unpaidPercent" aria-valuemin="0" aria-valuemax="100" aria-label="未付款比例">
        <i :style="{ width: `${unpaidPercent}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label">
        <span>{{ isDateFiltered ? '所选区间待退款' : '退货待退款' }}</span>
        <span class="pk-label-note">{{ isDateFiltered ? '当前区间' : '全部记录' }}</span>
      </div>
      <div class="pk-value" :class="{ 'is-danger': (stats?.unrefundedAmount ?? 0) > 0, 'is-long': isLong(yuan(stats?.unrefundedAmount)) }">{{ yuan(stats?.unrefundedAmount) }}</div>
      <div class="pk-line">
        <span>待退款 <strong>{{ stats?.unrefundedCount ?? 0 }}</strong> 笔</span>
        <span>占退货 {{ unrefundedPercent }}%</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="unrefundedPercent" aria-valuemin="0" aria-valuemax="100" aria-label="退货待退款比例">
        <i :style="{ width: `${unrefundedPercent}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>{{ isDateFiltered ? '区间供货商排行' : '供货商金额排行' }}</span></div>
      <div v-if="supplierRanking.length" class="pk-rank">
        <div v-for="(sup, idx) in supplierRanking" :key="sup.supplier" class="pk-rank-row">
          <span class="pk-rank-no">{{ idx + 1 }}</span>
          <span class="pk-rank-name" :title="sup.supplier">{{ sup.supplier }}</span>
          <span class="pk-rank-amount">¥{{ Number(sup.amount).toLocaleString('zh-CN', { maximumFractionDigits: 0 }) }}</span>
          <span class="pk-rank-track"><i :style="{ width: `${sup.percent}%` }" /></span>
        </div>
      </div>
      <div v-else class="pk-rank-empty">暂无匹配供货商</div>
    </div>
  </div>
</template>

<style scoped src="../common/metric-cards.css"></style>
