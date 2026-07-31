<script setup lang="ts">
import type { DashboardStats } from '../../types'

defineProps<{
  stats: DashboardStats | null
}>()
</script>

<template>
  <div class="kpi-row">
    <div class="kpi-item c-primary">
      <span class="kpi-lbl">本月进货</span>
      <span class="kpi-val">¥{{ stats?.monthlyAmount?.toLocaleString() ?? '—' }}</span>
      <p>扣除退货的本月进货总金额</p>
      <i class="ti ti-shopping-cart"></i>
    </div>
    <div class="kpi-item c-warn">
      <span class="kpi-lbl">未入库</span>
      <span class="kpi-val">{{ stats?.unstockedCount ?? '—' }}</span>
      <p>所有未入库的进货记录</p>
      <i class="ti ti-package-off"></i>
    </div>
    <div class="kpi-item c-warn">
      <span class="kpi-lbl">未开票</span>
      <span class="kpi-val">{{ stats?.uninvoicedCount ?? '—' }}</span>
      <p>已入库未开票的进货记录数</p>
      <i class="ti ti-receipt-off"></i>
    </div>
    <div class="kpi-item c-danger is-priority">
      <span class="kpi-lbl">未付款（{{ stats?.unpaidSupplierCount ?? 0 }}家）</span>
      <span class="kpi-val">¥{{ stats?.unpaidAmount?.toLocaleString() ?? '—' }}</span>
      <p>截止当前所有未付款的金额</p>
      <i class="ti ti-cash-off"></i>
    </div>
    <div class="kpi-item">
      <span class="kpi-lbl">总记录（本月{{ stats?.monthlyRecords ?? 0 }}）</span>
      <span class="kpi-val">{{ stats?.totalRecords ?? '—' }}</span>
      <p>当月的所有进货、退货记录条目</p>
      <i class="ti ti-list-check"></i>
    </div>
  </div>
</template>
