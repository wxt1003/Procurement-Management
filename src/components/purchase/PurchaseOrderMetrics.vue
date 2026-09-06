<script setup lang="ts">
import { computed } from 'vue'
import type { PurchaseOrderStats } from '../../types'

const props = defineProps<{ stats: PurchaseOrderStats | null }>()

function formatCurrency(value: number | undefined | null) {
  if (value == null) return '0.00'
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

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
</script>

<template>
  <div class="fb-kpi-row" role="region" aria-label="采购单统计指标">
    <!-- Card 1: 未提货量 —— 这个页面存在的理由 -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>未提货量</span>
        <FluentIcon name="box" :size="16" style="color: var(--fui-status-warning-fg)" />
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value" style="color: var(--fui-status-warning-fg)">
          {{ formatQty(stats?.pendingQty) }}
        </div>
        <span class="fb-kpi-trend info">已提 {{ pickedPercent }}%</span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          role="progressbar"
          :aria-valuenow="pickedPercent"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="已提货比例"
          :style="{ width: `${pickedPercent}%`, backgroundColor: 'var(--fui-status-success-fg)' }"
        ></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--fui-status-warning-fg); font-weight: 600">
          存 {{ stats?.pendingSupplierCount ?? 0 }} 家供货商处
        </span>
        <span>开单 {{ formatQty(stats?.totalQty) }} · 已提 {{ formatQty(stats?.pickedQty) }}</span>
      </div>
    </div>

    <!-- Card 2: 未提货金额 -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>未提货金额</span>
        <FluentIcon name="wallet" :size="16" style="color: var(--fui-brand)" />
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value">¥{{ formatCurrency(stats?.pendingAmount) }}</div>
        <span class="fb-kpi-trend info">按剩余量计</span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          role="progressbar"
          :aria-valuenow="100 - pickedPercent"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="未提货金额比例"
          :style="{ width: `${Math.max(6, 100 - pickedPercent)}%`, backgroundColor: 'var(--fui-brand)' }"
        ></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--fui-brand); font-weight: 600">开单货款 ¥{{ formatCurrency(stats?.totalAmount) }}</span>
        <span style="color: var(--fui-text-3)">压在供货商处的货值</span>
      </div>
    </div>

    <!-- Card 3: 待提完单据 -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>待提完单据</span>
        <FluentIcon name="clock" :size="16" style="color: var(--fui-status-warning-fg)" />
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value">{{ stats?.pendingOrders ?? 0 }}</div>
        <span class="fb-kpi-trend warning">占比 {{ pendingOrderPercent }}%</span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          role="progressbar"
          :aria-valuenow="pendingOrderPercent"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="待提完单据比例"
          :style="{ width: `${pendingOrderPercent}%`, backgroundColor: 'var(--fui-status-warning-fg)' }"
        ></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--fui-status-warning-fg); font-weight: 600">共 {{ stats?.totalOrders ?? 0 }} 张采购单</span>
        <span style="color: var(--fui-text-3)">当前筛选范围</span>
      </div>
    </div>

    <!-- Card 4: 未结清金额 -->
    <div class="fb-kpi-card">
      <div class="fb-kpi-head">
        <span>未结清金额</span>
        <FluentIcon name="credit-card" :size="16" style="color: var(--fui-status-danger-fg)" />
      </div>
      <div class="fb-kpi-val-row">
        <div class="fb-kpi-value" style="color: var(--fui-status-danger-fg)">
          ¥{{ formatCurrency(stats?.unpaidAmount) }}
        </div>
        <span class="fb-kpi-trend danger">已付 {{ paidPercent }}%</span>
      </div>
      <div class="fb-kpi-progress">
        <div
          class="fb-kpi-progress-bar"
          role="progressbar"
          :aria-valuenow="paidPercent"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="已付款比例"
          :style="{ width: `${paidPercent}%`, backgroundColor: 'var(--fui-status-success-fg)' }"
        ></div>
      </div>
      <div class="fb-kpi-footer">
        <span style="color: var(--fui-status-danger-fg); font-weight: 600">累计已付 ¥{{ formatCurrency(stats?.paidAmount) }}</span>
        <span style="color: var(--fui-text-3)" :title="`货款 ¥${formatCurrency(stats?.totalAmount)} + 费用 ¥${formatCurrency(stats?.feeAmount)}`">
          应付 ¥{{ formatCurrency(stats?.payableAmount) }}
        </span>
      </div>
    </div>
  </div>
</template>
