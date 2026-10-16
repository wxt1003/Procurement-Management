<script setup lang="ts">
/**
 * 每日流水的四张指标卡：今日总收入 / 今日总支出 / 当日净结余 / 当日类型金额排行。
 * 2026-10-16 改成和进货管理页同一套卡片（common/metric-cards.css）：
 * 收入数字固定绿、支出固定红、净结余黑（为负转红）；占比条统一品牌色，含义写在标签右侧。
 */
import { computed } from 'vue'
import { formatMoney } from '../../utils/money'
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

const yuan = (val: number) => `¥${formatMoney(val)}`
const isLong = (text: string) => text.length > 11

// ── 和前日比：tone 为 good / bad / 空（灰） ──
type Trend = { text: string; tone: '' | 'is-good' | 'is-bad' }

/**
 * 按百分比比，upTone / downTone 是涨、跌各标什么色。
 * 前日为 0 时没法算百分比，只写文字不上色
 */
function rateTrend(cur: number, prev: number, upTone: Trend['tone'], downTone: Trend['tone']): Trend {
  if (prev <= 0) return { text: cur > 0 ? '前日为 0' : '与前日持平', tone: '' }
  const rate = Math.round(((cur - prev) / prev) * 1000) / 10
  if (rate === 0) return { text: '与前日持平', tone: '' }
  return rate > 0
    ? { text: `较前日 +${rate}%`, tone: upTone }
    : { text: `较前日 ${rate}%`, tone: downTone }
}

// 收入：涨了标绿，少了不标红（收入有起伏是常事）；支出：多花了标红，少花了标绿
const incomeTrend = computed(() => rateTrend(props.incomeTotal, props.prevIncomeTotal, 'is-good', ''))
const expenseTrend = computed(() => rateTrend(props.expenseTotal, props.prevExpenseTotal, 'is-bad', 'is-good'))

const balanceTrend = computed<Trend>(() => {
  const diff = props.balance - props.prevBalance
  if (diff === 0) return { text: '与前日持平', tone: '' }
  return diff > 0
    ? { text: `较前日 +${yuan(diff)}`, tone: 'is-good' }
    : { text: `较前日 -${yuan(Math.abs(diff))}`, tone: 'is-bad' }
})

// ── 占比条 ──
// 收入、支出两张卡各自占当日收支合计的比例，两条加起来是 100%
const incomeShare = computed(() => {
  const total = props.incomeTotal + props.expenseTotal
  return total > 0 ? Math.round((props.incomeTotal / total) * 100) : 0
})
const expenseShare = computed(() => {
  const total = props.incomeTotal + props.expenseTotal
  return total > 0 ? 100 - incomeShare.value : 0
})

// 结余率 = 净结余 ÷ 收入：收入里留下了多少；支出超过收入时为 0
const balanceRate = computed(() => {
  if (props.incomeTotal <= 0 || props.balance <= 0) return 0
  return Math.min(100, Math.round((props.balance / props.incomeTotal) * 100))
})
const balanceRateNote = computed(() => {
  if (props.balance < 0) return '支出超过收入'
  if (props.incomeTotal <= 0) return '今日无收入'
  return `结余率 ${balanceRate.value}%`
})

// 净结余为负时按会计习惯加括号
const balanceDisplay = computed(() => (props.balance < 0 ? `(${yuan(Math.abs(props.balance))})` : yuan(props.balance)))

// ── 当日不同类型的金额合计排行 Top 3 ──
const typeRanking = computed(() => {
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
    ...item,
    percent: maxAmount > 0 ? Math.max(6, Math.round((item.amount / maxAmount) * 100)) : 0,
  }))
})
</script>

<template>
  <div class="pk-row" role="region" aria-label="今日账户指标">
    <div class="pk-card">
      <div class="pk-label"><span>今日总收入</span><span class="pk-label-note">占收支 {{ incomeShare }}%</span></div>
      <div class="pk-value is-success" :class="{ 'is-long': isLong(yuan(incomeTotal)) }">{{ yuan(incomeTotal) }}</div>
      <div class="pk-line">
        <span class="pk-trend" :class="incomeTrend.tone">{{ incomeTrend.text }}</span>
        <span><strong>{{ incomeCount }}</strong> 笔 · 前日 {{ yuan(prevIncomeTotal) }}</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="incomeShare" aria-valuemin="0" aria-valuemax="100" aria-label="收入占当日收支合计比例">
        <i :style="{ width: `${incomeShare}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>今日总支出</span><span class="pk-label-note">占收支 {{ expenseShare }}%</span></div>
      <div class="pk-value is-danger" :class="{ 'is-long': isLong(yuan(expenseTotal)) }">{{ yuan(expenseTotal) }}</div>
      <div class="pk-line">
        <span class="pk-trend" :class="expenseTrend.tone">{{ expenseTrend.text }}</span>
        <span><strong>{{ expenseCount }}</strong> 笔 · 前日 {{ yuan(prevExpenseTotal) }}</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="expenseShare" aria-valuemin="0" aria-valuemax="100" aria-label="支出占当日收支合计比例">
        <i :style="{ width: `${expenseShare}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>当日净结余</span><span class="pk-label-note">{{ balanceRateNote }}</span></div>
      <div class="pk-value" :class="{ 'is-danger': balance < 0, 'is-long': isLong(balanceDisplay) }">{{ balanceDisplay }}</div>
      <div class="pk-line">
        <span class="pk-trend" :class="balanceTrend.tone">{{ balanceTrend.text }}</span>
        <span>前日 {{ yuan(prevBalance) }}</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="balanceRate" aria-valuemin="0" aria-valuemax="100" aria-label="结余率：净结余占收入比例">
        <i :style="{ width: `${balanceRate}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>当日类型金额排行</span></div>
      <div v-if="typeRanking.length" class="pk-rank">
        <div v-for="(item, idx) in typeRanking" :key="item.type" class="pk-rank-row">
          <span class="pk-rank-no">{{ idx + 1 }}</span>
          <span class="pk-rank-name" :title="`${item.type}（${item.count} 笔）`">{{ item.type }}<small>{{ item.count }} 笔</small></span>
          <span class="pk-rank-amount">{{ yuan(item.amount) }}</span>
          <span class="pk-rank-track"><i :style="{ width: `${item.percent}%` }" /></span>
        </div>
      </div>
      <div v-else class="pk-rank-empty">当日暂无分类流水</div>
    </div>
  </div>
</template>

<style scoped src="../common/metric-cards.css"></style>
