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

interface RankItem {
  supplier: string
  amount: number | null
  percent: number
  isEmpty?: boolean
}

// 供货商金额排行 Top 3 (始终保持 3 个稳定槽位，杜绝高度忽高忽低)
const supplierRanking = computed<RankItem[]>(() => {
  const purchases = (props.records || []).filter(r => r.qty > 0)
  const map: Record<string, number> = {}
  purchases.forEach(r => {
    const name = r.supplierName || '未知供货商'
    map[name] = (map[name] || 0) + (r.subtotal || r.qty * r.price)
  })

  const list = Object.entries(map).map(([supplier, amount]) => ({ supplier, amount }))
  list.sort((a, b) => b.amount - a.amount)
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

// 计算退货待退款金额与笔数
const unrefundedStats = computed(() => {
  const returns = (props.records || []).filter(r => r.qty < 0)
  const pending = returns.filter(r => r.payStatus === 0)
  const amount = pending.reduce((sum, r) => sum + Math.abs(r.subtotal || r.qty * r.price), 0)
  const totalAmount = returns.reduce((sum, r) => sum + Math.abs(r.subtotal || r.qty * r.price), 0)
  return {
    amount,
    count: pending.length,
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
  <div class="fb-kpi-row">
    <!-- Card 1: 本月进货金额 -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>本月进货金额</span>
        <i class="ti ti-calendar-stats" style="color: var(--status-processing-text, #2563EB)"></i>
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value">¥{{ formatCurrency(stats?.monthlyAmount) }}</div>
        <span class="fb-kpi-trend info">{{ stats?.totalRecords ? `占全部 ${monthlyRecordShare}%` : '—' }}</span>
      </div>
      <div class="fb-kpi-progress">
        <div class="fb-kpi-progress-bar" :style="{ width: `${monthlyRecordShare}%`, backgroundColor: 'var(--status-processing-text, #2563EB)' }"></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--status-processing-text, #2563EB); font-weight: 500">本月进货 {{ stats?.monthlyRecords ?? 0 }} 笔</span>
        <span>共 {{ stats?.totalRecords ?? 0 }} 条记录</span>
      </div>
    </div>

    <!-- Card 2: 未付款金额 (待付) -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>未付款金额 (待付)</span>
        <i class="ti ti-clock-dollar" style="color: var(--status-attention-text, #B45309)"></i>
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value" style="color: var(--status-attention-text, #B45309)">
          ¥{{ formatCurrency(stats?.unpaidAmount) }}
        </div>
        <span class="fb-kpi-trend warning">占比 {{ unpaidPercent }}%</span>
      </div>
      <div class="fb-kpi-progress">
        <div class="fb-kpi-progress-bar" :style="{ width: `${Math.max(15, unpaidPercent)}%`, backgroundColor: 'var(--status-attention-text, #B45309)' }"></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--status-attention-text, #B45309); font-weight: 500">共 {{ stats?.unpaidSupplierCount ?? 0 }} 家供货商待结清</span>
        <span style="color: var(--text-faint, #999999)">对公结款</span>
      </div>
    </div>

    <!-- Card 3: 当前结果退货待追回 (待退) -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>当前结果退货待追回</span>
        <i class="ti ti-receipt-refund" style="color: var(--status-danger-text, #B91C1C)"></i>
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value" style="color: var(--status-danger-text, #B91C1C)">
          ¥{{ formatCurrency(unrefundedStats.amount) }}
        </div>
        <span class="fb-kpi-trend danger">待回款 {{ unrefundedStats.count }} 笔</span>
      </div>
      <div class="fb-kpi-progress">
        <div class="fb-kpi-progress-bar" :style="{ width: `${unrefundedStats.percent}%`, backgroundColor: 'var(--status-danger-text, #B91C1C)' }"></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--status-danger-text, #B91C1C); font-weight: 500">待追回 {{ unrefundedStats.count }} 笔</span>
        <span style="color: var(--text-faint, #999999)">当前结果集</span>
      </div>
    </div>

    <!-- Card 4: 本月供货商金额排行 (Mini Chart) -->
    <div class="fb-kpi-card is-chart">
      <div class="fb-kpi-head">
        <span>供货商金额排行</span>
        <i class="ti ti-chart-bar" style="color: var(--blue-600, #1E8AE6)"></i>
      </div>
      
      <div class="fb-supplier-chart">
        <div v-for="(sup, idx) in supplierRanking" :key="idx" class="fb-rank-row">
          <div class="fb-rank-info">
            <span class="fb-rank-badge" :style="sup.isEmpty ? { opacity: 0.35 } : {}">{{ idx + 1 }}</span>
            <span class="fb-rank-name" :style="sup.isEmpty ? { color: 'var(--text-tertiary, #999999)' } : {}" :title="sup.supplier">{{ sup.supplier }}</span>
            <span class="fb-rank-val tnum" :style="sup.isEmpty ? { color: 'var(--text-tertiary, #999999)' } : {}">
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
