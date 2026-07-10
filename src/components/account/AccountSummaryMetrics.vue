<script setup lang="ts">
import { formatMoney } from '../../utils/money'

const props = defineProps<{
  incomeTotal: number
  expenseTotal: number
  balance: number
  incomeCount: number
  expenseCount: number
  validCount: number
  incompleteCount: number
}>()

function formatNumber(value: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}
</script>

<template>
  <div class="summary-metrics">
    <article class="metric-card metric-income">
      <div class="metric-top">
        <div class="metric-label-text">
          <span>今日收入 (Today Income)</span>
        </div>
        <i class="ti ti-trending-up metric-icon"></i>
      </div>
      <strong class="metric-value">￥ {{ formatMoney(props.incomeTotal) }}</strong>
      <p class="metric-desc"><span class="metric-desc-highlight metric-desc-highlight--income">+{{ props.incomeCount }}笔</span> 收入记录</p>
    </article>
    <article class="metric-card metric-expense">
      <div class="metric-top">
        <div class="metric-label-text">
          <span>今日支出 (Today Expense)</span>
        </div>
        <i class="ti ti-trending-down metric-icon"></i>
      </div>
      <strong class="metric-value">￥ {{ formatMoney(props.expenseTotal) }}</strong>
      <p class="metric-desc"><span class="metric-desc-highlight metric-desc-highlight--expense">{{ props.expenseCount }}笔</span> 支出记录</p>
    </article>
    <article class="metric-card metric-balance">
      <div class="metric-top">
        <div class="metric-label-text">
          <span>今日结余 (Balance)</span>
        </div>
        <i class="ti ti-scale metric-icon"></i>
      </div>
      <strong class="metric-value" :class="props.balance >= 0 ? 'income' : 'expense'">￥ {{ formatMoney(props.balance) }}</strong>
      <p class="metric-desc"><span class="metric-desc-highlight metric-desc-highlight--balance">Stable</span> performance</p>
    </article>
    <article class="metric-card metric-count">
      <div class="metric-top">
        <div class="metric-label-text">
          <span>流水条数 (Transactions)</span>
        </div>
        <i class="ti ti-list-check metric-icon"></i>
      </div>
      <strong class="metric-value">{{ formatNumber(props.validCount) }}</strong>
      <p class="metric-desc"><span class="metric-desc-highlight">{{ props.incompleteCount }}</span> 待补充</p>
    </article>
  </div>
</template>

<style scoped>
.summary-metrics {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.metric-card {
  position: relative;
  min-width: 0;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-areas:
    "icon label"
    "icon value"
    "icon desc";
  align-items: center;
  column-gap: 8px;
  min-height: 82px;
  padding: 12px 12px 12px 14px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
  transition: transform .15s ease, box-shadow .15s ease;
  overflow: hidden;
}

.metric-card::before { content: none; }

.metric-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 8px 18px rgba(15, 23, 42, .08);
}

.metric-top {
  grid-area: label;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.metric-label-text {
  min-width: 0;
  color: #64748b;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metric-icon {
  grid-area: icon;
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: #f8fafc;
  font-size: 19px;
}

.metric-card strong {
  grid-area: value;
  min-width: 0;
  color: #0f172a;
  font-size: 20px;
  font-weight: 900;
  line-height: 1.15;
  letter-spacing: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}

.metric-income .metric-icon,
.metric-income strong { color: #047857; }
.metric-expense .metric-icon,
.metric-expense strong { color: #dc2626; }
.metric-balance .metric-icon,
.metric-balance strong { color: #0369a1; }
.metric-count .metric-icon { color: #999; }

.metric-desc {
  grid-area: desc;
  margin: 0;
  color: #94a3b8;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.2;
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metric-desc-highlight {
  font-weight: 800;
  color: #0f172a;
}

.metric-desc-highlight--income { color: #047857; }
.metric-desc-highlight--expense { color: #dc2626; }
.metric-desc-highlight--balance { color: #0369a1; }

@media (max-width: 1200px) {
  .summary-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 640px) {
  .metric-card { min-height: 74px; padding: 10px; }
}
</style>
