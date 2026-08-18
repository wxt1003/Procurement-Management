<script setup lang="ts">
import { computed } from 'vue'
import { formatMoney } from '../../utils/money'
import { entryTypeIcon } from '../../domain/accountPresentation'
import type { EntryRow } from '../../composables/useAccountWorkspace'

const props = withDefaults(defineProps<{
  incomeTotal?: number
  expenseTotal?: number
  balance?: number
  incomeCount?: number
  expenseCount?: number
  prevIncomeTotal?: number
  prevExpenseTotal?: number
  prevBalance?: number
  validCount?: number
  incompleteCount?: number
  rows?: EntryRow[]
}>(), {
  incomeTotal: 0,
  expenseTotal: 0,
  balance: 0,
  incomeCount: 0,
  expenseCount: 0,
  prevIncomeTotal: 0,
  prevExpenseTotal: 0,
  prevBalance: 0,
  validCount: 0,
  incompleteCount: 0,
  rows: () => [],
})

// ── Card 1: 收入与前日对比 ──
const incomeTrend = computed(() => {
  const cur = props.incomeTotal ?? 0
  const prev = props.prevIncomeTotal ?? 0
  const diff = cur - prev
  if (prev > 0) {
    const rate = Math.round((diff / prev) * 1000) / 10
    if (rate > 0) return { type: 'up', icon: 'ti ti-trending-up', text: `+${rate}%` }
    if (rate < 0) return { type: 'down', icon: 'ti ti-trending-down', text: `${rate}%` }
    return { type: 'neutral', icon: '', text: '持平' }
  }
  if (cur > 0) return { type: 'up', icon: 'ti ti-trending-up', text: '+100%' }
  return { type: 'neutral', icon: '', text: '持平' }
})

const incomeProgress = computed(() => {
  const cur = props.incomeTotal ?? 0
  const prev = props.prevIncomeTotal ?? 0
  const max = Math.max(cur, prev, 1)
  return Math.min(100, Math.max(12, Math.round((cur / max) * 100)))
})

// ── Card 2: 支出与前日对比 ──
const expenseTrend = computed(() => {
  const cur = props.expenseTotal ?? 0
  const prev = props.prevExpenseTotal ?? 0
  const diff = cur - prev
  if (prev > 0) {
    const rate = Math.round((diff / prev) * 1000) / 10
    if (rate > 0) return { type: 'danger', icon: 'ti ti-trending-up', text: `+${rate}%` }
    if (rate < 0) return { type: 'up', icon: 'ti ti-trending-down', text: `${rate}%` }
    return { type: 'neutral', icon: '', text: '持平' }
  }
  if (cur > 0) return { type: 'danger', icon: 'ti ti-trending-up', text: '+100%' }
  return { type: 'neutral', icon: '', text: '持平' }
})

const expenseProgress = computed(() => {
  const cur = props.expenseTotal ?? 0
  const prev = props.prevExpenseTotal ?? 0
  const max = Math.max(cur, prev, 1)
  return Math.min(100, Math.max(12, Math.round((cur / max) * 100)))
})

// ── Card 3: 净结余与前日对比 ──
const balanceDiff = computed(() => (props.balance ?? 0) - (props.prevBalance ?? 0))

const balanceTrend = computed(() => {
  const diff = balanceDiff.value
  if (diff > 0) return { type: 'up', icon: 'ti ti-trending-up', text: `+¥${formatMoney(diff)}` }
  if (diff < 0) return { type: 'danger', icon: 'ti ti-trending-down', text: `-¥${formatMoney(Math.abs(diff))}` }
  return { type: 'neutral', icon: '', text: '持平' }
})

const balanceDisplay = computed(() => {
  const val = Number(props.balance ?? 0)
  if (val < 0) {
    return `(¥ ${formatMoney(Math.abs(val))})`
  }
  return `¥ ${formatMoney(val)}`
})

const balanceProgress = computed(() => {
  const inc = props.incomeTotal ?? 0
  const exp = props.expenseTotal ?? 0
  const total = inc + exp
  if (total <= 0) return 0
  return Math.min(100, Math.max(10, Math.round((inc / total) * 100)))
})

// ── Card 4: 当日不同类型产生的金额合计排行 ──
const TYPE_COLORS: Record<string, string> = {
  '销售单': '#10B981',
  '定金': '#F59E0B',
  '费用': '#EF4444',
  '欠款入账': '#3B82F6',
  '其他': '#8B5CF6',
}

const typeRanking = computed(() => {
  if (!props.rows || props.rows.length === 0) return []
  const map: Record<string, { type: string, amount: number, count: number }> = {}
  for (const r of props.rows) {
    const amt = typeof r.amount === 'number' ? Math.abs(r.amount) : 0
    if (!amt) continue
    const type = r.entryType || '其他'
    if (!map[type]) {
      map[type] = { type, amount: 0, count: 0 }
    }
    map[type].amount += amt
    map[type].count += 1
  }
  const list = Object.values(map)
  list.sort((a, b) => b.amount - a.amount)
  const maxAmount = list[0]?.amount || 1
  return list.slice(0, 3).map(item => ({
    ...item,
    percent: Math.max(15, Math.round((item.amount / maxAmount) * 100)),
    icon: entryTypeIcon(item.type),
    color: TYPE_COLORS[item.type] || '#6B7280',
  }))
})
</script>

<template>
  <div class="fb-account-kpi-row">
    <!-- Card 1: 今日总收入 -->
    <article class="fb-account-kpi-card">
      <div class="kpi-head">
        <span class="kpi-label">今日总收入</span>
        <span class="kpi-icon-wrap tone-success">
          <i class="ti ti-arrow-up-right"></i>
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-success">¥ {{ formatMoney(props.incomeTotal) }}</strong>
        <span class="fb-kpi-trend" :class="incomeTrend.type">
          <i v-if="incomeTrend.icon" :class="incomeTrend.icon"></i>
          {{ incomeTrend.text }}
        </span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          :style="{ width: `${incomeProgress}%`, backgroundColor: 'var(--green-500, #10B981)' }"
        ></div>
      </div>
      <div class="kpi-footer">
        <span>已记录 <strong class="kpi-highlight">{{ props.incomeCount }}</strong> 笔收入</span>
        <span class="kpi-prev-text">前日 ¥{{ formatMoney(props.prevIncomeTotal) }}</span>
      </div>
    </article>

    <!-- Card 2: 今日总支出 -->
    <article class="fb-account-kpi-card">
      <div class="kpi-head">
        <span class="kpi-label">今日总支出</span>
        <span class="kpi-icon-wrap tone-danger">
          <i class="ti ti-arrow-down-right"></i>
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-danger">¥ {{ formatMoney(props.expenseTotal) }}</strong>
        <span class="fb-kpi-trend" :class="expenseTrend.type">
          <i v-if="expenseTrend.icon" :class="expenseTrend.icon"></i>
          {{ expenseTrend.text }}
        </span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          :style="{ width: `${expenseProgress}%`, backgroundColor: 'var(--red-500, #EF4444)' }"
        ></div>
      </div>
      <div class="kpi-footer">
        <span>已记录 <strong class="kpi-highlight">{{ props.expenseCount }}</strong> 笔支出</span>
        <span class="kpi-prev-text">前日 ¥{{ formatMoney(props.prevExpenseTotal) }}</span>
      </div>
    </article>

    <!-- Card 3: 当日净结余 -->
    <article class="fb-account-kpi-card">
      <div class="kpi-head">
        <span class="kpi-label">当日净结余</span>
        <span class="kpi-icon-wrap tone-neutral">
          <i class="ti ti-scale"></i>
        </span>
      </div>
      <div class="kpi-val-row">
        <strong
          class="kpi-value"
          :class="props.balance >= 0 ? 'text-primary' : 'text-danger'"
        >
          {{ balanceDisplay }}
        </strong>
        <span class="fb-kpi-trend" :class="balanceTrend.type">
          <i v-if="balanceTrend.icon" :class="balanceTrend.icon"></i>
          {{ balanceTrend.text }}
        </span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          :style="{ width: `${balanceProgress}%`, backgroundColor: props.balance >= 0 ? '#10B981' : '#EF4444' }"
        ></div>
      </div>
      <div class="kpi-footer">
        <span v-if="props.balance > 0">结余盈余正常</span>
        <span v-else-if="props.balance < 0" class="text-danger">支出大于收入</span>
        <span v-else>今日收支平衡</span>
        <span class="kpi-prev-text">前日 ¥{{ formatMoney(props.prevBalance) }}</span>
      </div>
    </article>

    <!-- Card 4: 当日不同类型产生的金额合计排行 (Mini Chart) -->
    <article class="fb-account-kpi-card is-chart">
      <div class="kpi-head">
        <span class="kpi-label">当日类型金额排行</span>
        <span class="kpi-icon-wrap tone-neutral">
          <i class="ti ti-chart-bar"></i>
        </span>
      </div>

      <div v-if="typeRanking.length > 0" class="fb-type-chart">
        <div v-for="(item, idx) in typeRanking" :key="item.type" class="fb-rank-row">
          <div class="fb-rank-info">
            <span class="fb-rank-badge">{{ idx + 1 }}</span>
            <span class="fb-rank-name" :title="item.type">
              <i :class="item.icon" class="fb-rank-type-icon"></i>
              <span>{{ item.type }}</span>
              <small class="fb-rank-count">({{ item.count }}笔)</small>
            </span>
            <span class="fb-rank-val tnum">¥{{ formatMoney(item.amount) }}</span>
          </div>
          <div class="fb-rank-track">
            <div class="fb-rank-bar" :style="{ width: `${item.percent}%`, backgroundColor: item.color }"></div>
          </div>
        </div>
      </div>

      <div v-else class="fb-rank-empty">
        <i class="ti ti-chart-pie"></i>
        <span>当日暂无分类流水</span>
      </div>
    </article>
  </div>
</template>

<style scoped>
.fb-account-kpi-row {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  align-items: stretch;
}

.fb-account-kpi-card {
  background-color: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  height: 128px;
  min-height: 128px;
  box-sizing: border-box;
  transition: transform 120ms ease, box-shadow 120ms ease;
}

.fb-account-kpi-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06);
}

.fb-account-kpi-card.is-chart {
  padding: 10px 14px;
  height: 128px;
  min-height: 128px;
  box-sizing: border-box;
}

.kpi-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.kpi-label {
  font-size: 12px;
  color: #6B7280;
  font-weight: 400;
  white-space: nowrap;
}

.kpi-icon-wrap {
  width: 22px;
  height: 22px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
}
.kpi-icon-wrap.tone-success {
  background: #ECFDF5;
  color: #059669;
}
.kpi-icon-wrap.tone-danger {
  background: #FEF2F2;
  color: #DC2626;
}
.kpi-icon-wrap.tone-neutral {
  background: #F3F4F6;
  color: #4B5563;
}

.kpi-val-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}

.kpi-value {
  font-family: var(--font-mono, monospace);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: 0;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.text-success { color: #059669; }
.text-danger { color: #DC2626; }
.text-primary { color: #111827; }
.text-warning { color: #D97706; }

.fb-kpi-trend {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 12px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 4px;
  line-height: 14px;
  white-space: nowrap;
  font-family: var(--font-mono, monospace);
}
.fb-kpi-trend.up {
  background-color: #EEF9F3;
  color: #15803D;
}
.fb-kpi-trend.down {
  background-color: #FFF6EE;
  color: #B45309;
}
.fb-kpi-trend.danger {
  background-color: #FEF2F2;
  color: #DC2626;
}
.fb-kpi-trend.neutral {
  background-color: #F3F4F6;
  color: #6B7280;
}

.fb-kpi-progress {
  height: 3px;
  background-color: #F3F4F6;
  border-radius: 2px;
  overflow: hidden;
  width: 100%;
}

.fb-kpi-progress-bar {
  height: 100%;
  border-radius: 2px;
  transition: width 300ms ease;
}

.kpi-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #9CA3AF;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  gap: 6px;
}

.kpi-prev-text {
  color: #6B7280;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
}

.kpi-highlight {
  font-weight: 600;
  color: #374151;
  font-family: var(--font-mono, monospace);
}

/* ── Mini Type Ranking Chart in Card 4 ── */
.fb-type-chart {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  flex: 1;
  gap: 4px;
  margin-top: 4px;
}

.fb-rank-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fb-rank-info {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  gap: 6px;
}

.fb-rank-badge {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: #F3F4F6;
  color: #6B7280;
  font-size: 8.5px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-family: var(--font-number);
}

.fb-rank-row:first-child .fb-rank-badge {
  background: #0F172A;
  color: #FFFFFF;
}

.fb-rank-name {
  color: #111827;
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.fb-rank-type-icon {
  font-size: 12px;
  color: #6B7280;
  flex-shrink: 0;
}

.fb-rank-count {
  color: #9CA3AF;
  font-size: 9.5px;
}

.fb-rank-val {
  font-weight: 600;
  color: #111827;
  font-size: 12px;
  font-family: var(--font-mono, monospace);
  font-variant-numeric: tabular-nums;
}

.fb-rank-track {
  height: 3px;
  background-color: #F3F4F6;
  border-radius: 2px;
  overflow: hidden;
  width: 100%;
}

.fb-rank-bar {
  height: 100%;
  border-radius: 2px;
  transition: width 300ms ease;
}

.fb-rank-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  color: #9CA3AF;
  font-size: 12px;
  padding: 10px 0;
}

.fb-rank-empty i {
  font-size: 18px;
  color: #D1D5DB;
}

@media (max-width: 1024px) {
  .fb-account-kpi-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .fb-account-kpi-row {
    grid-template-columns: 1fr;
  }
}
</style>
