<script setup lang="ts">
/**
 * 每日流水的顶部统计条指标项：当日总收入 / 当日总支出 / 当日净结余 / 类型排行（悬停展开 Top 3）。
 * 配合 PageStatBar 使用，统一全站极简顶部统计通栏规范。
 */
import { computed } from 'vue'
import { formatMoney } from '../../utils/money'
import StatBarItem, { type StatSubTone } from '../common/StatBarItem.vue'
import StatRankPopover, { type StatRankEntry } from '../common/StatRankPopover.vue'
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
  rows: () => [],
})

const yuan = (val: number) => `¥${formatMoney(val)}`

// ── 和前日比：tone 为 good / bad / default ──
type Trend = { text: string; tone: StatSubTone }

/**
 * 按百分比比，upTone / downTone 是涨、跌各标什么色。
 * 前日为 0 时没法算百分比，只写文字不上色。
 */
function rateTrend(cur: number, prev: number, upTone: StatSubTone, downTone: StatSubTone): Trend {
  if (prev <= 0) return { text: cur > 0 ? '前日为 0' : '与前日持平', tone: 'default' }
  const rate = Math.round(((cur - prev) / prev) * 1000) / 10
  if (rate === 0) return { text: '与前日持平', tone: 'default' }
  return rate > 0
    ? { text: `较前日 +${rate}%`, tone: upTone }
    : { text: `较前日 ${rate}%`, tone: downTone }
}

// 收入：涨了标绿，少了不标红（收入有起伏是常事）；支出：多花了标红，少花了标绿
const incomeTrend = computed(() => rateTrend(props.incomeTotal, props.prevIncomeTotal, 'good', 'default'))
const expenseTrend = computed(() => rateTrend(props.expenseTotal, props.prevExpenseTotal, 'bad', 'good'))

const balanceTrend = computed<Trend>(() => {
  const diff = props.balance - props.prevBalance
  if (diff === 0) return { text: '与前日持平', tone: 'default' }
  return diff > 0
    ? { text: `较前日 +${yuan(diff)}`, tone: 'good' }
    : { text: `较前日 -${yuan(Math.abs(diff))}`, tone: 'bad' }
})

// ── 占比与结余率 ──
const incomeShare = computed(() => {
  const total = props.incomeTotal + props.expenseTotal
  return total > 0 ? Math.round((props.incomeTotal / total) * 100) : 0
})
const expenseShare = computed(() => {
  const total = props.incomeTotal + props.expenseTotal
  return total > 0 ? 100 - incomeShare.value : 0
})

const balanceRate = computed(() => {
  if (props.incomeTotal <= 0 || props.balance <= 0) return 0
  return Math.min(100, Math.round((props.balance / props.incomeTotal) * 100))
})
const balanceRateNote = computed(() => {
  if (props.balance < 0) return '支出超过收入'
  if (props.incomeTotal <= 0) return '当日无收入'
  return `结余率 ${balanceRate.value}%`
})

// 净结余为负时按会计习惯加括号
const balanceDisplay = computed(() => (props.balance < 0 ? `(${yuan(Math.abs(props.balance))})` : yuan(props.balance)))

const incomeTooltip = computed(() =>
  `${props.incomeCount} 笔 · 占收支 ${incomeShare.value}% · 前日 ${yuan(props.prevIncomeTotal)}`,
)
const expenseTooltip = computed(() =>
  `${props.expenseCount} 笔 · 占收支 ${expenseShare.value}% · 前日 ${yuan(props.prevExpenseTotal)}`,
)
const balanceTooltip = computed(() =>
  `${balanceTrend.value.text} · 前日 ${yuan(props.prevBalance)}`,
)

// ── 当日不同类型的金额合计排行 Top 3 ──
const typeRanking = computed<StatRankEntry[]>(() => {
  const map: Record<string, { type: string; amount: number; count: number }> = {}
  for (const r of props.rows) {
    const amt = typeof r.amount === 'number' ? Math.abs(r.amount) : 0
    if (!amt) continue
    const type = r.entryType || '其他'
    if (!map[type]) map[type] = { type, amount: 0, count: 0 }
    map[type].amount += amt
    map[type].count += 1
  }
  const list = Object.values(map).sort((a, b) => b.amount - a.amount)
  const maxAmount = list[0]?.amount ?? 0
  return list.slice(0, 3).map(item => ({
    key: item.type,
    name: item.type,
    meta: `${item.count} 笔`,
    valueText: yuan(item.amount),
    percent: maxAmount > 0 ? Math.max(6, Math.round((item.amount / maxAmount) * 100)) : 0,
  }))
})
</script>

<template>
  <StatBarItem
    label="当日总收入"
    :value="yuan(incomeTotal)"
    tone="success"
    :sub="incomeTrend.text"
    :sub-tone="incomeTrend.tone"
    hoverable
    v-tooltip.bottom="incomeTooltip"
  />

  <StatBarItem
    label="当日总支出"
    :value="yuan(expenseTotal)"
    tone="danger"
    :sub="expenseTrend.text"
    :sub-tone="expenseTrend.tone"
    hoverable
    v-tooltip.bottom="expenseTooltip"
  />

  <StatBarItem
    label="当日净结余"
    :value="balanceDisplay"
    :tone="balance < 0 ? 'danger' : 'default'"
    :sub="balanceRateNote"
    :sub-tone="balance < 0 ? 'bad' : 'default'"
    hoverable
    v-tooltip.bottom="balanceTooltip"
  />

  <StatBarItem
    label="类型排行"
    :value="typeRanking[0]?.name || '—'"
    text-value
  >
    <template #popover>
      <StatRankPopover
        title="当日类型金额排行 Top 3"
        :items="typeRanking"
        empty-text="当日暂无分类流水"
      />
    </template>
  </StatBarItem>
</template>
