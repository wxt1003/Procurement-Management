<script setup lang="ts">
import { computed } from 'vue'
import type { DebtCustomerRank } from '../../types'

const props = withDefaults(
  defineProps<{
    totalReceivable: number
    monthDebt?: number
    monthDebtCount?: number
    monthPayment?: number
    monthPaymentCount?: number
    topCustomers?: DebtCustomerRank[]
    debtLedgerCount?: number
    activeLedgerCount?: number
    creditLedgerCount?: number
  }>(),
  {
    monthDebt: 0,
    monthDebtCount: 0,
    monthPayment: 0,
    monthPaymentCount: 0,
    topCustomers: () => [],
    debtLedgerCount: 0,
    activeLedgerCount: 0,
    creditLedgerCount: 0,
  }
)

function formatMoney(val: number | undefined | null) {
  const num = Number(val || 0)
  return num.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// 账本欠款占比（有欠款账本 / 活跃账本）
const debtLedgerRatio = computed(() => {
  if (!props.activeLedgerCount) return 0
  return Math.min(100, Math.round((props.debtLedgerCount / props.activeLedgerCount) * 100))
})

// 回款率 / 进度
const paymentRate = computed(() => {
  const debt = props.monthDebt || 0
  const pay = props.monthPayment || 0
  if (debt <= 0 && pay <= 0) return 0
  if (debt <= 0 && pay > 0) return 100
  return Math.min(100, Math.round((pay / debt) * 100))
})

// 客户排行 Top 3
const customerRanking = computed<DebtCustomerRank[]>(() => {
  const list = (props.topCustomers || []).filter(c => !c.isEmpty && c.debtAmount > 0)
  const maxDebt = list[0]?.debtAmount || 0

  const top3: DebtCustomerRank[] = list.slice(0, 3).map(item => ({
    customerId: item.customerId,
    customer: item.customer,
    phone: item.phone,
    ledgerCount: item.ledgerCount,
    debtAmount: item.debtAmount,
    percent: maxDebt > 0 ? Math.max(12, Math.round((item.debtAmount / maxDebt) * 100)) : 0,
    isEmpty: false,
  }))

  while (top3.length < 3) {
    top3.push({
      customerId: 0,
      customer: top3.length === 0 ? '暂无欠款客户' : '—',
      ledgerCount: 0,
      debtAmount: 0,
      percent: 0,
      isEmpty: true,
    })
  }

  return top3
})
</script>

<template>
  <div class="fb-kpi-row" role="region" aria-label="客户欠款与回款统计指标">
    <!-- Card 1: 总欠款 (待收总欠款) -->
    <article class="fb-kpi-card">
      <div class="kpi-head">
        <span class="kpi-label">待收总欠款</span>
        <span class="kpi-icon-wrap tone-danger">
          <FluentIcon name="wallet" :size="16" />
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-danger">¥{{ formatMoney(props.totalReceivable) }}</strong>
        <span class="fb-kpi-trend danger">
          有欠款 {{ props.debtLedgerCount }} 本
        </span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          :style="{ width: `${debtLedgerRatio}%`, backgroundColor: 'var(--fui-status-danger-fg, #BC1010)' }"
        ></div>
      </div>
      <div class="kpi-footer">
        <span>已激活 <strong class="kpi-highlight">{{ props.activeLedgerCount }}</strong> 本账本</span>
        <span v-if="props.creditLedgerCount > 0" class="kpi-sub-hint">结余 {{ props.creditLedgerCount }} 本</span>
        <span v-else class="kpi-sub-hint">全部账本汇总</span>
      </div>
    </article>

    <!-- Card 2: 本月欠款 (本月新增欠款) -->
    <article class="fb-kpi-card">
      <div class="kpi-head">
        <span class="kpi-label">本月新增欠款</span>
        <span class="kpi-icon-wrap tone-danger">
          <FluentIcon name="trending-up" :size="16" />
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-danger">¥{{ formatMoney(props.monthDebt) }}</strong>
        <span class="fb-kpi-trend danger">
          本月发生
        </span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          :style="{ width: props.monthDebt > 0 ? '100%' : '0%', backgroundColor: 'var(--fui-status-danger-fg, #BC1010)' }"
        ></div>
      </div>
      <div class="kpi-footer">
        <span>本月已录入 <strong class="kpi-highlight">{{ props.monthDebtCount }}</strong> 笔欠款</span>
        <span class="kpi-sub-hint">送货单赊账</span>
      </div>
    </article>

    <!-- Card 3: 本月收款 (本月已收货款) -->
    <article class="fb-kpi-card">
      <div class="kpi-head">
        <span class="kpi-label">本月已收货款</span>
        <span class="kpi-icon-wrap tone-success">
          <FluentIcon name="cash" :size="16" />
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-success">¥{{ formatMoney(props.monthPayment) }}</strong>
        <span class="fb-kpi-trend up">
          回款率 {{ paymentRate }}%
        </span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          :style="{ width: `${paymentRate}%`, backgroundColor: 'var(--fui-status-success-fg, #0E700E)' }"
        ></div>
      </div>
      <div class="kpi-footer">
        <span>本月已登记 <strong class="kpi-highlight">{{ props.monthPaymentCount }}</strong> 笔收款</span>
        <span class="kpi-sub-hint">资金流水入账</span>
      </div>
    </article>

    <!-- Card 4: 欠款客户排行 Top 3 -->
    <article class="fb-kpi-card is-chart">
      <div class="kpi-head">
        <span class="kpi-label">欠款客户排行 Top 3</span>
        <span class="kpi-icon-wrap tone-neutral">
          <FluentIcon name="chart" :size="16" />
        </span>
      </div>

      <div class="fb-type-chart">
        <div
          v-for="(item, idx) in customerRanking"
          :key="item.customerId || idx"
          class="fb-rank-row"
          :class="{ 'is-empty': item.isEmpty }"
        >
          <div class="fb-rank-info">
            <span class="fb-rank-badge">{{ idx + 1 }}</span>
            <span class="fb-rank-name" :title="item.isEmpty ? '' : item.customer">
              <span>{{ item.customer }}</span>
              <small v-if="!item.isEmpty && item.ledgerCount > 1" class="fb-rank-count">
                ({{ item.ledgerCount }}本)
              </small>
            </span>
            <span v-if="!item.isEmpty" class="fb-rank-val tnum">¥{{ formatMoney(item.debtAmount) }}</span>
            <span v-else class="fb-rank-val-placeholder">—</span>
          </div>
          <div class="fb-rank-track">
            <div
              class="fb-rank-bar"
              :style="{ width: `${item.percent}%`, backgroundColor: idx === 0 ? 'var(--fui-status-danger-fg, #BC1010)' : 'var(--fui-brand, #0F6CBD)' }"
            ></div>
          </div>
        </div>
      </div>
    </article>
  </div>
</template>

<style scoped>
.fb-kpi-row {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  align-items: stretch;
  box-sizing: border-box;
}

.fb-kpi-card {
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  box-shadow: var(--fui-shadow-card, 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14));
  height: 124px;
  min-height: 124px;
  box-sizing: border-box;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.fb-kpi-card:hover {
  border-color: var(--fui-stroke-1, #D1D1D1);
  box-shadow: var(--fui-shadow-flyout, 0 0 2px rgba(0, 0, 0, 0.12), 0 4px 8px rgba(0, 0, 0, 0.14));
}

.fb-kpi-card.is-chart {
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
  font-size: 12px;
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
  font-size: 13px;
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
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-size: 20px;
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

.fb-kpi-trend {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 12px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: var(--fui-radius-full, 9999px);
  line-height: 14px;
  white-space: nowrap;
  font-family: var(--fui-font-number, sans-serif);
  letter-spacing: -0.3px;
}
.fb-kpi-trend.up {
  background-color: var(--fui-status-success-bg, #DFF6DD);
  color: var(--fui-status-success-fg, #0E700E);
}
.fb-kpi-trend.danger {
  background-color: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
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
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  gap: 6px;
}

.kpi-sub-hint {
  color: var(--fui-text-3, #616161);
  font-family: var(--fui-font-number, sans-serif);
  font-size: 12px;
  letter-spacing: -0.2px;
}

.kpi-highlight {
  font-weight: 600;
  color: var(--fui-text-2, #424242);
  font-family: var(--fui-font-number, sans-serif);
  letter-spacing: -0.2px;
}

/* ── Mini Customer Ranking Chart in Card 4 ── */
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
  background: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-3, #616161);
  font-size: 8.5px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-family: var(--fui-font-number, sans-serif);
}

.fb-rank-row:first-child:not(.is-empty) .fb-rank-badge {
  background: var(--fui-status-danger-fg, #BC1010);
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

.fb-rank-row.is-empty .fb-rank-name {
  color: var(--fui-text-3, #8D8D8D);
}

.fb-rank-count {
  color: var(--fui-text-3, #616161);
  font-size: 9.5px;
}

.fb-rank-val {
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  font-size: 12px;
  font-family: var(--fui-font-number, sans-serif);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.2px;
}

.fb-rank-val-placeholder {
  color: var(--fui-text-3, #8D8D8D);
  font-size: 11px;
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

/* ── Dark Theme Adaptations ── */
:global(.dark) .fb-kpi-card,
:global([data-theme="dark"]) .fb-kpi-card {
  background-color: #1F1F1F;
  border-color: #383838;
}

:global(.dark) .fb-kpi-card:hover,
:global([data-theme="dark"]) .fb-kpi-card:hover {
  border-color: #525252;
}

:global(.dark) .fb-rank-badge,
:global([data-theme="dark"]) .fb-rank-badge {
  background-color: #333333;
  color: #CCCCCC;
}

:global(.dark) .fb-rank-track,
:global([data-theme="dark"]) .fb-rank-track {
  background-color: #2D2D2D;
}

:global(.dark) .fb-kpi-progress,
:global([data-theme="dark"]) .fb-kpi-progress {
  background-color: #2D2D2D;
}

/* ── Responsive Grid ── */
@media (max-width: 1200px) {
  .fb-kpi-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .fb-kpi-row {
    grid-template-columns: 1fr;
  }
}
</style>
