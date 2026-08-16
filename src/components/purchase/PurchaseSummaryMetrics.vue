<script setup lang="ts">
import { computed } from 'vue'
import type { DashboardStats, PurchaseRecord } from '../../types'

const props = defineProps<{
  stats: DashboardStats | null
  records?: PurchaseRecord[]
}>()

const formatCurrency = (val: number | undefined | null) => {
  if (val == null) return '0.00'
  return val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// 供货商金额排行 Top 3 (从当前记录或统计数据中派生)
const supplierRanking = computed(() => {
  if (!props.records || props.records.length === 0) {
    return [
      { supplier: '华东铜业精密制造厂', amount: 63750, percent: 100 },
      { supplier: '上海锋行工业自动化系统', amount: 27750, percent: 43 },
      { supplier: '苏州新材料工业集团', amount: 20400, percent: 32 },
    ]
  }

  const purchases = props.records.filter(r => r.qty > 0)
  const map: Record<string, number> = {}
  purchases.forEach(r => {
    const name = r.supplierName || '未知供货商'
    map[name] = (map[name] || 0) + (r.subtotal || r.qty * r.price)
  })

  const list = Object.entries(map).map(([supplier, amount]) => ({ supplier, amount }))
  list.sort((a, b) => b.amount - a.amount)
  const maxAmount = list[0]?.amount || 1
  return list.slice(0, 3).map(item => ({
    ...item,
    percent: Math.max(10, Math.round((item.amount / maxAmount) * 100)),
  }))
})

// 计算退货待退款金额与笔数
const unrefundedStats = computed(() => {
  if (!props.records || props.records.length === 0) {
    return {
      amount: 700,
      count: 1,
    }
  }
  const returns = props.records.filter(r => r.qty < 0 && r.payStatus === 0)
  const amount = returns.reduce((sum, r) => sum + Math.abs(r.subtotal || r.qty * r.price), 0)
  return {
    amount,
    count: returns.length,
  }
})

// 计算未付款比例
const unpaidPercent = computed(() => {
  const totalMonthly = props.stats?.monthlyAmount || 0
  const unpaid = props.stats?.unpaidAmount || 0
  if (!totalMonthly) return 0
  return Math.min(100, Math.round((unpaid / totalMonthly) * 100))
})
</script>

<template>
  <div class="fb-kpi-row">
    <!-- Card 1: 本月进货金额 -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>本月进货金额</span>
        <i class="ti ti-calendar-stats" style="color: var(--blue-600, #1E8AE6)"></i>
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value">¥{{ formatCurrency(stats?.monthlyAmount) }}</div>
        <span class="fb-kpi-trend up"><i class="ti ti-trending-up"></i> +8.2%</span>
      </div>
      <div class="fb-kpi-progress">
        <div class="fb-kpi-progress-bar" style="width: 68%; background-color: var(--blue-500, #33A1FF)"></div>
      </div>
      <div class="fb-kpi-footer">
        <span>本月进货 {{ stats?.monthlyRecords ?? 0 }} 笔</span>
        <span>共 {{ stats?.totalRecords ?? 0 }} 条记录</span>
      </div>
    </div>

    <!-- Card 2: 未付款金额 (待付) -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>未付款金额 (待付)</span>
        <i class="ti ti-clock-dollar" style="color: var(--red-600, #C72525)"></i>
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value" style="color: var(--red-600, #C72525)">
          ¥{{ formatCurrency(stats?.unpaidAmount) }}
        </div>
        <span class="fb-kpi-trend danger">占比 {{ unpaidPercent }}%</span>
      </div>
      <div class="fb-kpi-progress">
        <div class="fb-kpi-progress-bar" :style="{ width: `${Math.max(15, unpaidPercent)}%`, backgroundColor: 'var(--red-500, #E03636)' }"></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--red-600, #C72525); font-weight: 500">共 {{ stats?.unpaidSupplierCount ?? 0 }} 家供货商待结清</span>
        <span style="color: var(--text-faint, #999999)">需对公结清</span>
      </div>
    </div>

    <!-- Card 3: 未退款金额 (待退) -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>未退款金额 (待退)</span>
        <i class="ti ti-receipt-refund" style="color: var(--orange-600, #CC5A09)"></i>
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value" style="color: var(--orange-600, #CC5A09)">
          ¥{{ formatCurrency(unrefundedStats.amount) }}
        </div>
        <span class="fb-kpi-trend warning">待回款 {{ unrefundedStats.count }} 笔</span>
      </div>
      <div class="fb-kpi-progress">
        <div class="fb-kpi-progress-bar" style="width: 24%; background-color: var(--orange-500, #E86C13)"></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--orange-600, #CC5A09); font-weight: 500">退货累计 {{ unrefundedStats.count }} 笔</span>
        <span style="color: var(--text-faint, #999999)">跟进催退</span>
      </div>
    </div>

    <!-- Card 4: 本月供货商金额排行 (Mini Chart) -->
    <div class="fb-kpi-card is-chart">
      <div class="fb-kpi-head">
        <span>本月供货商金额排行</span>
        <i class="ti ti-chart-bar" style="color: var(--blue-600, #1E8AE6)"></i>
      </div>
      
      <div class="fb-supplier-chart">
        <div v-for="(sup, idx) in supplierRanking" :key="sup.supplier" class="fb-rank-row">
          <div class="fb-rank-info">
            <span class="fb-rank-badge">{{ idx + 1 }}</span>
            <span class="fb-rank-name" :title="sup.supplier">{{ sup.supplier }}</span>
            <span class="fb-rank-val tnum">¥{{ Number(sup.amount).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) }}</span>
          </div>
          <div class="fb-rank-track">
            <div class="fb-rank-bar" :style="{ width: `${sup.percent}%` }"></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
