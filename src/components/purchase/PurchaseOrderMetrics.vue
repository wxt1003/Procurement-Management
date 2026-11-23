<script setup lang="ts">
/**
 * 采购单页签的四张指标卡：未提货量 / 未提货金额 / 待提完单据 / 未结清金额。
 * 未提货量是这个页签存在的理由，排第一。
 * 2026-10-15 改回卡片（用户定），外观照数据分析页的指标卡，未结清数字固定红色，其余黑字 + 品牌色占比条。
 */
import { computed } from 'vue'
import type { PurchaseOrderStats } from '../../types'

const props = defineProps<{ stats: PurchaseOrderStats | null }>()

function formatCurrency(value: number | undefined | null) {
  if (value == null) return '0.00'
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const yuan = (value: number | undefined | null) => `¥${formatCurrency(value)}`

function formatQty(value: number | undefined | null) {
  return Number(value ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

/** 已提比例：进度条填的是「已经拉回来的部分」。 */
const pickedPercent = computed(() => {
  const total = props.stats?.totalQty ?? 0
  if (!total) return 0
  return Math.min(100, Math.round(((props.stats?.pickedQty ?? 0) / total) * 100))
})

const pendingOrderPercent = computed(() => {
  const total = props.stats?.totalOrders ?? 0
  if (!total) return 0
  return Math.min(100, Math.round(((props.stats?.pendingOrders ?? 0) / total) * 100))
})

const paidPercent = computed(() => {
  // 分母是应付（含费用），跟结清判定同一口径
  const total = props.stats?.payableAmount ?? 0
  if (!total) return 0
  return Math.min(100, Math.round(((props.stats?.paidAmount ?? 0) / total) * 100))
})

const isLong = (text: string) => text.length > 11
</script>

<template>
  <div class="pk-row" role="region" aria-label="采购单统计指标">
    <div class="pk-card">
      <div class="pk-label"><span>未提货量</span><span class="pk-label-note">已提 {{ pickedPercent }}%</span></div>
      <div class="pk-value">{{ formatQty(stats?.pendingQty) }}</div>
      <div class="pk-line">
        <span>存 <strong>{{ stats?.pendingSupplierCount ?? 0 }}</strong> 家供货商处</span>
        <span>开单 {{ formatQty(stats?.totalQty) }} · 已提 {{ formatQty(stats?.pickedQty) }}</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="pickedPercent" aria-valuemin="0" aria-valuemax="100" aria-label="已提货比例">
        <i :style="{ width: `${pickedPercent}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>未提货金额</span></div>
      <div class="pk-value" :class="{ 'is-long': isLong(yuan(stats?.pendingAmount)) }">{{ yuan(stats?.pendingAmount) }}</div>
      <div class="pk-line">
        <span>开单货款 <strong>{{ yuan(stats?.totalAmount) }}</strong></span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="100 - pickedPercent" aria-valuemin="0" aria-valuemax="100" aria-label="未提货比例">
        <i :style="{ width: `${100 - pickedPercent}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>待提完单据</span><span class="pk-label-note">占 {{ pendingOrderPercent }}%</span></div>
      <div class="pk-value">{{ stats?.pendingOrders ?? 0 }}<small>张</small></div>
      <div class="pk-line">
        <span>共 <strong>{{ stats?.totalOrders ?? 0 }}</strong> 张采购单</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="pendingOrderPercent" aria-valuemin="0" aria-valuemax="100" aria-label="待提完单据比例">
        <i :style="{ width: `${pendingOrderPercent}%` }" />
      </div>
    </div>

    <div class="pk-card">
      <div class="pk-label"><span>未结清金额</span><span class="pk-label-note">已付 {{ paidPercent }}%</span></div>
      <div class="pk-value" :class="{ 'is-danger': (stats?.unpaidAmount ?? 0) > 0, 'is-long': isLong(yuan(stats?.unpaidAmount)) }">{{ yuan(stats?.unpaidAmount) }}</div>
      <div class="pk-line">
        <span>累计已付 <strong>{{ yuan(stats?.paidAmount) }}</strong></span>
        <span
          v-tooltip.bottom="{ value: `货款 ${yuan(stats?.totalAmount)} + 费用 ${yuan(stats?.feeAmount)}`, showDelay: 120 }"
          class="pom-payable"
        >应付 {{ yuan(stats?.payableAmount) }}</span>
      </div>
      <div class="pk-bar" role="progressbar" :aria-valuenow="paidPercent" aria-valuemin="0" aria-valuemax="100" aria-label="已付款比例">
        <i :style="{ width: `${paidPercent}%` }" />
      </div>
    </div>
  </div>
</template>

<style scoped src="../common/metric-cards.css"></style>
<style scoped>
.pom-payable { cursor: help; text-decoration: underline dotted var(--fui-stroke-2); text-underline-offset: 2px; }
</style>
