<script setup lang="ts">
import { computed } from 'vue'
import { formatMoney } from '../../utils/money'
import { entryTypeIcon } from '../../domain/accountPresentation'
import type { EntryRow } from '../../composables/useAccountWorkspace'
import type { IconName } from '../common/icons'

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
type Trend = { type: string; icon: IconName | ''; text: string }

const incomeTrend = computed<Trend>(() => {
  const cur = props.incomeTotal ?? 0
  const prev = props.prevIncomeTotal ?? 0
  const diff = cur - prev
  if (prev > 0) {
    const rate = Math.round((diff / prev) * 1000) / 10
    if (rate > 0) return { type: 'up', icon: 'trending-up', text: `+${rate}%` }
    if (rate < 0) return { type: 'down', icon: 'trending-down', text: `${rate}%` }
    return { type: 'neutral', icon: '', text: '持平' }
  }
  if (cur > 0) return { type: 'up', icon: 'trending-up', text: '+100%' }
  return { type: 'neutral', icon: '', text: '持平' }
})

const incomeProgress = computed(() => {
  const cur = props.incomeTotal ?? 0
  const prev = props.prevIncomeTotal ?? 0
  const max = Math.max(cur, prev, 1)
  return Math.min(100, Math.max(12, Math.round((cur / max) * 100)))
})

// ── Card 2: 支出与前日对比 ──
const expenseTrend = computed<Trend>(() => {
  const cur = props.expenseTotal ?? 0
  const prev = props.prevExpenseTotal ?? 0
  const diff = cur - prev
  if (prev > 0) {
    const rate = Math.round((diff / prev) * 1000) / 10
    if (rate > 0) return { type: 'danger', icon: 'trending-up', text: `+${rate}%` }
    if (rate < 0) return { type: 'up', icon: 'trending-down', text: `${rate}%` }
    return { type: 'neutral', icon: '', text: '持平' }
  }
  if (cur > 0) return { type: 'danger', icon: 'trending-up', text: '+100%' }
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

const balanceTrend = computed<Trend>(() => {
  const diff = balanceDiff.value
  if (diff > 0) return { type: 'up', icon: 'trending-up', text: `+¥${formatMoney(diff)}` }
  if (diff < 0) return { type: 'danger', icon: 'trending-down', text: `-¥${formatMoney(Math.abs(diff))}` }
  return { type: 'neutral', icon: '', text: '持平' }
})

const balanceDisplay = computed(() => {
  const val = Number(props.balance ?? 0)
  if (val < 0) {
    return `(¥${formatMoney(Math.abs(val))})`
  }
  return `¥${formatMoney(val)}`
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
  '销售单': '#107C10',
  '定金': '#C19C00',
  '费用': '#C50F1F',
  '欠款入账': '#0F6CBD',
  '其他': '#8764B8',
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
    color: TYPE_COLORS[item.type] || '#616161',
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
          <FluentIcon name="arrow-up-right" :size="14" />
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-success">¥{{ formatMoney(props.incomeTotal) }}</strong>
        <span class="fb-kpi-trend" :class="incomeTrend.type">
          <FluentIcon v-if="incomeTrend.icon" :name="incomeTrend.icon" :size="12" />
          {{ incomeTrend.text }}
        </span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          :style="{ width: `${incomeProgress}%`, backgroundColor: 'var(--fui-status-success-fg, #0E700E)' }"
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
          <FluentIcon name="arrow-down-right" :size="14" />
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-danger">¥{{ formatMoney(props.expenseTotal) }}</strong>
        <span class="fb-kpi-trend" :class="expenseTrend.type">
          <FluentIcon v-if="expenseTrend.icon" :name="expenseTrend.icon" :size="12" />
          {{ expenseTrend.text }}
        </span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          :style="{ width: `${expenseProgress}%`, backgroundColor: 'var(--fui-status-danger-fg, #BC1010)' }"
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
          <FluentIcon name="scales" :size="14" />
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
          <FluentIcon v-if="balanceTrend.icon" :name="balanceTrend.icon" :size="12" />
          {{ balanceTrend.text }}
        </span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          :style="{ width: `${balanceProgress}%`, backgroundColor: props.balance >= 0 ? 'var(--fui-brand, #0F6CBD)' : 'var(--fui-status-danger-fg, #BC1010)' }"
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
          <FluentIcon name="chart" :size="14" />
        </span>
      </div>

      <div v-if="typeRanking.length > 0" class="fb-type-chart">
        <div v-for="(item, idx) in typeRanking" :key="item.type" class="fb-rank-row">
          <div class="fb-rank-info">
            <span class="fb-rank-badge">{{ idx + 1 }}</span>
            <span class="fb-rank-name" :title="item.type">
              <FluentIcon :name="item.icon" :size="12" class="fb-rank-type-icon" />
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
        <FluentIcon name="chart-pie" :size="16" />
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
  gap: 12px;
  align-items: stretch;
}

.fb-account-kpi-card {
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  box-shadow: var(--fui-shadow-card, 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04));
  height: 124px;
  min-height: 124px;
  box-sizing: border-box;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.fb-account-kpi-card:hover {
  border-color: var(--fui-stroke-1, #D1D1D1);
  box-shadow: var(--fui-shadow-flyout, 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04));
}

.fb-account-kpi-card.is-chart {
  padding: 10px 14px;
  height: 124px;
  min-height: 124px;
  box-sizing: border-box;
}

.kpi-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.kpi-label {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  font-weight: 600;
  white-space: nowrap;
}

.kpi-icon-wrap {
  width: 22px;
  height: 22px;
  border-radius: var(--fui-radius-md, 4px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-base);
}
.kpi-icon-wrap.tone-success {
  background: var(--fui-status-success-bg, #DFF6DD);
  color: var(--fui-status-success-fg, #0E700E);
}
.kpi-icon-wrap.tone-danger {
  background: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
}
.kpi-icon-wrap.tone-neutral {
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand-foreground, #0F6CBD);
}

.kpi-val-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 2px 0;
}

.kpi-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-display);
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.3px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.text-success { color: var(--fui-status-success-fg, #0E700E); }
.text-danger { color: var(--fui-status-danger-fg, #BC1010); }
.text-primary { color: var(--fui-text-1, #242424); }
.text-warning { color: var(--fui-status-warning-fg, #835B00); }

.fb-kpi-trend {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  padding: 1px 5px;
  border-radius: var(--fui-radius-full, 9999px);
  line-height: 14px;
  white-space: nowrap;
  font-family: var(--fui-font-number);
  letter-spacing: -0.3px;
}
.fb-kpi-trend.up {
  background-color: var(--fui-status-success-bg, #DFF6DD);
  color: var(--fui-status-success-fg, #0E700E);
}
.fb-kpi-trend.down {
  background-color: var(--fui-status-warning-bg, #FFF4CE);
  color: var(--fui-status-warning-fg, #835B00);
}
.fb-kpi-trend.danger {
  background-color: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
}
.fb-kpi-trend.neutral {
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-3, #616161);
}

.fb-kpi-progress {
  height: 3px;
  background-color: var(--fui-neutral-bg-5, #EBEBEB);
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
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  gap: 6px;
}

.kpi-prev-text {
  color: var(--fui-text-3, #616161);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm);
  letter-spacing: -0.2px;
}

.kpi-highlight {
  font-weight: 600;
  color: var(--fui-text-2, #424242);
  font-family: var(--fui-font-number);
  letter-spacing: -0.2px;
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
  font-size: var(--fui-fs-sm);
  gap: 6px;
}

.fb-rank-badge {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-3, #616161);
  font-size: 8.5px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-family: var(--font-number);
}

.fb-rank-row:first-child .fb-rank-badge {
  background: var(--fui-brand, #0F6CBD);
  color: #FFFFFF;
}

.fb-rank-name {
  color: var(--fui-text-1, #242424);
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
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  flex-shrink: 0;
}

.fb-rank-count {
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-xs);
}

.fb-rank-val {
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  font-size: var(--fui-fs-sm);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.2px;
}

.fb-rank-track {
  height: 3px;
  background-color: var(--fui-neutral-bg-5, #EBEBEB);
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
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  padding: 10px 0;
}

.fb-rank-empty i {
  font-size: var(--fui-fs-xl);
  color: var(--fui-stroke-1, #D1D1D1);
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
