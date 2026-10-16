<script setup lang="ts">
/**
 * 地址账本的四张指标卡：待收总欠款 / 本月新增欠款 / 本月已收货款 / 欠款客户排行。
 * 2026-10-16 改成和进货管理、每日流水同一套卡片（common/metric-cards.css）：
 * 欠款数字固定红、收款固定绿；占比条统一品牌色，含义写在标签右侧。
 */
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
const yuan = (val: number | undefined | null) => `¥${formatMoney(val)}`
const isLong = (text: string) => text.length > 11

// 有欠款的账本占活跃账本的比例
const debtLedgerRatio = computed(() => {
  if (!props.activeLedgerCount) return 0
  return Math.min(100, Math.round((props.debtLedgerCount / props.activeLedgerCount) * 100))
})

// 本月新增欠款占待收总欠款的比例：现在挂着的欠款里有多少是这个月新欠的
const monthDebtShare = computed(() => {
  if (props.totalReceivable <= 0) return 0
  return Math.min(100, Math.round((props.monthDebt / props.totalReceivable) * 100))
})

// 回款率 = 本月收款 ÷ 本月新增欠款；本月没有新欠款时收的都是旧账，比例没意义
const paymentRate = computed(() => {
  if (props.monthDebt <= 0) return 0
  return Math.min(100, Math.round((props.monthPayment / props.monthDebt) * 100))
})
const paymentRateNote = computed(() => (props.monthDebt > 0 ? `回款率 ${paymentRate.value}%` : '本月无新增欠款'))

// 欠款客户排行 Top 3，条子按和第一名相比的长短
const customerRanking = computed(() => {
  const list = props.topCustomers.filter(c => !c.isEmpty && c.debtAmount > 0)
  const maxDebt = list[0]?.debtAmount ?? 0
  return list.slice(0, 3).map(item => ({
    ...item,
    percent: maxDebt > 0 ? Math.max(6, Math.round((item.debtAmount / maxDebt) * 100)) : 0,
  }))
})
</script>

<template>
  <div class="pk-row" role="region" aria-label="客户欠款与回款统计指标">
    <div class="pk-card">
      <div class="pk-label"><span>待收总欠款</span><span class="pk-label-note">欠款账本占 {{ debtLedgerRatio }}%</span></div>
      <div class="pk-value is-danger" :class="{ 'is-long': isLong(yuan(totalReceivable)) }">{{ yuan(totalReceivable) }}</div>
      <div class="pk-line">
        <span><strong>{{ debtLedgerCount }}</strong> 本有欠款 · 共 {{ activeLedgerCount }} 本</span>
        <span v-if="creditLedgerCount > 0">结余 {{ creditLedgerCount }} 本</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="debtLedgerRatio" aria-valuemin="0" aria-valuemax="100" aria-label="有欠款账本占活跃账本比例">
        <i :style="{ width: `${debtLedgerRatio}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>本月新增欠款</span><span class="pk-label-note">占待收 {{ monthDebtShare }}%</span></div>
      <div class="pk-value is-danger" :class="{ 'is-long': isLong(yuan(monthDebt)) }">{{ yuan(monthDebt) }}</div>
      <div class="pk-line">
        <span>本月 <strong>{{ monthDebtCount }}</strong> 笔欠款</span>
        <span>送货单赊账</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="monthDebtShare" aria-valuemin="0" aria-valuemax="100" aria-label="本月新增欠款占待收总欠款比例">
        <i :style="{ width: `${monthDebtShare}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>本月已收货款</span><span class="pk-label-note">{{ paymentRateNote }}</span></div>
      <div class="pk-value is-success" :class="{ 'is-long': isLong(yuan(monthPayment)) }">{{ yuan(monthPayment) }}</div>
      <div class="pk-line">
        <span>本月 <strong>{{ monthPaymentCount }}</strong> 笔收款</span>
        <span>资金流水入账</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="paymentRate" aria-valuemin="0" aria-valuemax="100" aria-label="回款率：本月收款占本月新增欠款比例">
        <i :style="{ width: `${paymentRate}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>欠款客户排行</span></div>
      <div v-if="customerRanking.length" class="pk-rank">
        <div v-for="(item, idx) in customerRanking" :key="item.customerId || idx" class="pk-rank-row">
          <span class="pk-rank-no">{{ idx + 1 }}</span>
          <span class="pk-rank-name" :title="item.customer">{{ item.customer }}<small v-if="item.ledgerCount > 1">{{ item.ledgerCount }} 本</small></span>
          <span class="pk-rank-amount">{{ yuan(item.debtAmount) }}</span>
          <span class="pk-rank-track"><i :style="{ width: `${item.percent}%` }" /></span>
        </div>
      </div>
      <div v-else class="pk-rank-empty">暂无欠款客户</div>
    </div>
  </div>
</template>

<style scoped src="../common/metric-cards.css"></style>
