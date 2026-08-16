<script setup lang="ts">
import { computed } from 'vue'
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

const balanceDisplay = computed(() => {
  const val = Number(props.balance || 0)
  if (val < 0) {
    return `(¥ ${formatMoney(Math.abs(val))})`
  }
  return `¥ ${formatMoney(val)}`
})
</script>

<template>
  <div class="fb-account-kpi-row">
    <!-- Card 1: Income -->
    <article class="fb-account-kpi-card">
      <div class="kpi-head">
        <span class="kpi-label">今日总收入</span>
        <span class="kpi-icon-wrap tone-success">
          <i class="ti ti-arrow-up-right"></i>
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-success">¥ {{ formatMoney(props.incomeTotal) }}</strong>
      </div>
      <div class="kpi-footer">
        <span>已记录 <strong class="kpi-highlight">{{ props.incomeCount }}</strong> 笔收入</span>
      </div>
    </article>

    <!-- Card 2: Expense -->
    <article class="fb-account-kpi-card">
      <div class="kpi-head">
        <span class="kpi-label">今日总支出</span>
        <span class="kpi-icon-wrap tone-danger">
          <i class="ti ti-arrow-down-right"></i>
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-danger">¥ {{ formatMoney(props.expenseTotal) }}</strong>
      </div>
      <div class="kpi-footer">
        <span>已记录 <strong class="kpi-highlight">{{ props.expenseCount }}</strong> 笔支出</span>
      </div>
    </article>

    <!-- Card 3: Balance -->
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
      </div>
      <div class="kpi-footer">
        <span v-if="props.balance > 0">今日结余正常</span>
        <span v-else-if="props.balance < 0" class="text-danger">注意：今日支出大于收入</span>
        <span v-else>今日收支平衡</span>
      </div>
    </article>

    <!-- Card 4: Total Transactions -->
    <article class="fb-account-kpi-card">
      <div class="kpi-head">
        <span class="kpi-label">流水总笔数</span>
        <span class="kpi-icon-wrap tone-neutral">
          <i class="ti ti-list-check"></i>
        </span>
      </div>
      <div class="kpi-val-row">
        <strong class="kpi-value text-primary">{{ formatNumber(props.validCount) }}</strong>
      </div>
      <div class="kpi-footer">
        <span v-if="props.incompleteCount > 0" class="text-warning">
          待补充 <strong class="kpi-highlight">{{ props.incompleteCount }}</strong> 笔
        </span>
        <span v-else>所有流水已完整录入</span>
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
}

.fb-account-kpi-card {
  background-color: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
  min-height: 94px;
  transition: transform 120ms ease, box-shadow 120ms ease;
}

.fb-account-kpi-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06);
}

.kpi-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.kpi-label {
  font-size: 11.5px;
  color: #6B7280;
  font-weight: 500;
  white-space: nowrap;
}

.kpi-icon-wrap {
  width: 24px;
  height: 24px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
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
}

.kpi-value {
  font-family: var(--font-mono, monospace);
  font-size: 20px;
  font-weight: 750;
  line-height: 1.15;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.text-success { color: #059669; }
.text-danger { color: #DC2626; }
.text-primary { color: #111827; }
.text-warning { color: #D97706; }

.kpi-footer {
  font-size: 11px;
  color: #9CA3AF;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kpi-highlight {
  font-weight: 600;
  color: #374151;
  font-family: var(--font-mono, monospace);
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
