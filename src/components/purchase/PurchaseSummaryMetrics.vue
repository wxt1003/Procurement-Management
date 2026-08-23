<script setup lang="ts">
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

interface RankItem {
  supplier: string
  amount: number | null
  percent: number
  isEmpty?: boolean
}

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

const periodFooter = computed(() => {
  if (!isDateFiltered.value) return `本月进货 ${props.stats?.monthlyRecords ?? 0} 笔`
  return `区间进货 ${props.stats?.monthlyRecords ?? 0} 笔`
})

// 供货商金额排行 Top 3 (取自后端全量筛选聚合结果，保持 3 个稳定槽位)
const supplierRanking = computed<RankItem[]>(() => {
  const backendList = props.stats?.topSuppliers
  let list: { supplier: string; amount: number }[] = []
  if (backendList && backendList.length > 0) {
    list = backendList
  } else if (!props.stats) {
    // 降级保护
    const purchases = (props.records || []).filter(r => r.qty > 0)
    const map: Record<string, number> = {}
    purchases.forEach(r => {
      const name = r.supplierName || '未知供货商'
      map[name] = (map[name] || 0) + (r.subtotal || r.qty * r.price)
    })
    list = Object.entries(map).map(([supplier, amount]) => ({ supplier, amount }))
    list.sort((a, b) => b.amount - a.amount)
  }

  const maxAmount = list[0]?.amount ?? 0
  const top3: RankItem[] = list.slice(0, 3).map(item => ({
    supplier: item.supplier,
    amount: item.amount,
    percent: maxAmount > 0 ? Math.max(10, Math.round((item.amount / maxAmount) * 100)) : 0,
    isEmpty: false,
  }))

  // 始终补齐到 3 个固定槽位，确保 DOM 结构与高度绝对恒定
  while (top3.length < 3) {
    top3.push({
      supplier: top3.length === 0 ? '暂无匹配供货商' : '—',
      amount: null,
      percent: 0,
      isEmpty: true,
    })
  }

  return top3
})

// 计算退货待退款金额与笔数（统计所有分页数据）
const unrefundedStats = computed(() => {
  const amount = props.stats?.unrefundedAmount ?? 0
  const count = props.stats?.unrefundedCount ?? 0
  const totalAmount = props.stats?.totalReturnAmount ?? 0
  return {
    amount,
    count,
    percent: totalAmount > 0 ? Math.round((amount / totalAmount) * 100) : 0,
  }
})

// 计算未付款比例
const unpaidPercent = computed(() => {
  const totalMonthly = props.stats?.monthlyAmount || 0
  const unpaid = props.stats?.unpaidAmount || 0
  if (!totalMonthly) return 0
  return Math.min(100, Math.round((unpaid / totalMonthly) * 100))
})

const monthlyRecordShare = computed(() => {
  const monthly = props.stats?.monthlyRecords || 0
  const total = props.stats?.totalRecords || 0
  return total > 0 ? Math.min(100, Math.round((monthly / total) * 100)) : 0
})
</script>

<template>
  <div class="fb-kpi-row" role="region" aria-label="进货统计指标">
    <!-- Card 1: 进货金额 -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>{{ periodTitle }}</span>
        <FluentIcon name="calendar" :size="16" style="color: var(--fui-brand)" />
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value">¥{{ formatCurrency(stats?.monthlyAmount) }}</div>
        <span class="fb-kpi-trend info">{{ stats?.totalRecords ? `占全部 ${monthlyRecordShare}%` : '—' }}</span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          role="progressbar"
          :aria-valuenow="monthlyRecordShare"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-label="`${periodTitle}占比`"
          :style="{ width: `${monthlyRecordShare}%`, backgroundColor: 'var(--fui-brand)' }"
        ></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--fui-brand); font-weight: 600">{{ periodFooter }}</span>
        <span>共 {{ stats?.totalRecords ?? 0 }} 条记录</span>
      </div>
    </div>

    <!-- Card 2: 未付款金额 (待付) -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>未付款金额 (待付)</span>
        <FluentIcon name="clock" :size="16" style="color: var(--fui-status-warning-fg)" />
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value" style="color: var(--fui-status-warning-fg)">
          ¥{{ formatCurrency(stats?.unpaidAmount) }}
        </div>
        <span class="fb-kpi-trend warning">占比 {{ unpaidPercent }}%</span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          role="progressbar"
          :aria-valuenow="unpaidPercent"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="未付款比例"
          :style="{ width: `${Math.max(15, unpaidPercent)}%`, backgroundColor: 'var(--fui-status-warning-fg)' }"
        ></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--fui-status-warning-fg); font-weight: 600">共 {{ stats?.unpaidSupplierCount ?? 0 }} 家供货商待结清</span>
        <span style="color: var(--fui-text-3)">对公结款</span>
      </div>
    </div>

    <!-- Card 3: 退货待退款金额 (全部分页) -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>{{ isDateFiltered ? '所选区间待退款' : '退货待退款金额' }}</span>
        <FluentIcon name="arrow-undo" :size="16" style="color: var(--fui-status-danger-fg)" />
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value" style="color: var(--fui-status-danger-fg)">
          ¥{{ formatCurrency(unrefundedStats.amount) }}
        </div>
        <span class="fb-kpi-trend danger">待退款 {{ unrefundedStats.count }} 笔</span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          role="progressbar"
          :aria-valuenow="unrefundedStats.percent"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="退货待退款比例"
          :style="{ width: `${unrefundedStats.percent}%`, backgroundColor: 'var(--fui-status-danger-fg)' }"
        ></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--fui-status-danger-fg); font-weight: 600">待退款 {{ unrefundedStats.count }} 笔</span>
        <span style="color: var(--fui-text-3)">{{ isDateFiltered ? '当前区间统计' : '全部记录统计' }}</span>
      </div>
    </div>

    <!-- Card 4: 供货商金额排行 (Mini Chart) -->
    <div class="fb-kpi-card is-chart">
      <div class="fb-kpi-head">
        <span>{{ isDateFiltered ? '区间供货商排行' : '供货商金额排行' }}</span>
        <FluentIcon name="chart" :size="16" style="color: var(--fui-brand)" />
      </div>
      
      <div class="fb-supplier-chart">
        <div v-for="(sup, idx) in supplierRanking" :key="idx" class="fb-rank-row">
          <div class="fb-rank-info">
            <span class="fb-rank-badge" :style="sup.isEmpty ? { opacity: 0.35 } : {}">{{ idx + 1 }}</span>
            <span class="fb-rank-name" :style="sup.isEmpty ? { color: 'var(--fui-text-3)' } : {}" :title="sup.supplier">{{ sup.supplier }}</span>
            <span class="fb-rank-val tnum" :style="sup.isEmpty ? { color: 'var(--fui-text-3)' } : {}">
              {{ sup.amount != null ? `¥${Number(sup.amount).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}` : '—' }}
            </span>
          </div>
          <div class="fb-rank-track">
            <div class="fb-rank-bar" :style="{ width: `${sup.percent}%`, opacity: sup.isEmpty ? 0 : 1 }"></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
