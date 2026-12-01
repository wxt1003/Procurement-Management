<script setup lang="ts">
/**
 * 采购单列表（还原原型视觉：卡片头内嵌导出 Excel 与新建采购单、首字供货商头像、柔和指示器胶囊与进度条）。
 * 点击行仍跳转到真实采购单据页（/purchase/orders/:id）。
 */
import { computed } from 'vue'
import Button from 'primevue/button'
import Pagination from '../layout/Pagination.vue'
import PurchasePaymentStatus from './PurchasePaymentStatus.vue'
import { formatPurchaseDiffReason } from '../../domain/accountExpense'
import { supplierTypeLabel } from '../../domain/purchasePresentation'
import type { PurchaseOrder } from '../../types'
import type { PurchaseOrderFilterState } from '../../composables/purchase/usePurchaseOrders'

const props = defineProps<{
  orders: PurchaseOrder[]
  loading: boolean
  total: number
  page: number
  pageSize: number
  filters: PurchaseOrderFilterState
  exporting?: boolean
  exportTitle?: string
  canCreate?: boolean
}>()

const emit = defineEmits<{
  open: [order: PurchaseOrder]
  page: [value: number]
  pageSize: [value: number]
  export: []
  create: []
  refresh: []
}>()

const CARD_TITLES: Record<string, string> = {
  pending: '未提完的采购单',
  done: '已提完的采购单',
  draft: '采购单草稿',
}
const cardTitle = computed(() => {
  const state = props.filters.status === 'DRAFT' ? 'draft' : props.filters.pickState
  return (state && CARD_TITLES[state]) || '全部采购单'
})

function formatQty(value: number) {
  return Number(value ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

function formatCurrency(value: number) {
  return Number(value ?? 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function pickPercent(picked: number, total: number) {
  if (!(total > 0)) return 0
  return Math.min(100, Math.round((picked / total) * 100))
}

function pickState(order: { pickedQty: number; totalQty: number }) {
  if (order.pickedQty <= 0) return 'none'
  if (order.pickedQty >= order.totalQty) return 'done'
  return 'partial'
}

function pickLabel(order: { pickedQty: number; totalQty: number }) {
  const state = pickState(order)
  if (state === 'none') return '未提货'
  if (state === 'done') return '已提完'
  return '部分提货'
}

function pickTitle(order: PurchaseOrder) {
  const base = `${pickLabel(order)}：已提 ${formatQty(order.pickedQty)} / ${formatQty(order.totalQty)}`
  return order.remainingQty > 0 ? `${base}，剩 ${formatQty(order.remainingQty)}` : base
}

function supplierAvatarIndex(id: number | undefined | null, name?: string | null) {
  if (id && id > 0) return (id - 1) % 5
  const text = (name || '').trim()
  let hash = 0
  for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return hash % 5
}

function supplierInitial(name?: string | null) {
  return (name || '供').trim().slice(0, 1) || '供'
}

/** 本页合计只算已开单：草稿还没向供货商开单 */
const pageTotals = computed(() => {
  const opened = props.orders.filter(order => order.status === 'OPEN')
  return {
    qty: opened.reduce((sum, order) => sum + order.totalQty, 0),
    remaining: opened.reduce((sum, order) => sum + order.remainingQty, 0),
    goods: opened.reduce((sum, order) => sum + order.totalAmount, 0),
    fee: opened.reduce((sum, order) => sum + order.feeAmount, 0),
    payable: opened.reduce((sum, order) => sum + order.payableAmount, 0),
  }
})
</script>

<template>
  <section class="sk-card" aria-label="采购单列表">
    <header class="sk-card-head">
      <h2 class="sk-card-title">{{ cardTitle }}</h2>
      <div class="pl-head-tools">
        <span class="sk-count po-count">共 <strong>{{ total }}</strong> 张</span>

        <Button size="small" severity="secondary" text title="刷新最新数据" @click="emit('refresh')">
          <FluentIcon name="sync" :size="14" :class="{ spin: loading }" />
          <span>刷新</span>
        </Button>

        <span class="pl-sep" aria-hidden="true" />

        <Button
          size="small"
          severity="secondary"
          outlined
          :disabled="exporting"
          :aria-busy="exporting"
          :title="exportTitle"
          @click="emit('export')"
        >
          <FluentIcon :name="exporting ? 'sync' : 'arrow-download'" :size="14" :class="{ spin: exporting }" />
          <span>导出 Excel</span>
        </Button>

        <Button
          v-if="canCreate"
          size="small"
          title="一次向供货商开单多个编号，货可分批提取"
          @click="emit('create')"
        >
          <FluentIcon name="add" :size="14" />
          <span>新建采购单</span>
        </Button>
      </div>
    </header>

    <div class="sk-scroll" tabindex="0" role="region" aria-label="备货型采购单列表">
      <div v-if="loading && orders.length === 0" class="sk-empty">
        <div class="pl-empty-ico">
          <FluentIcon name="sync" :size="20" class="spin" />
        </div>
        <span>正在加载采购单…</span>
      </div>
      <div v-else-if="orders.length === 0" class="sk-empty">
        <div class="pl-empty-ico">
          <FluentIcon name="receipt" :size="20" />
        </div>
        <strong>暂无匹配的采购单</strong>
        <span class="pl-empty-sub">可点击右上角「新建采购单」开立备货单据</span>
      </div>

      <table v-else class="sk-table po-table" aria-label="备货型采购单">
        <colgroup>
          <col style="width: 112px" />
          <col style="width: 210px" />
          <col style="width: 220px" />
          <col />
          <col style="width: 76px" />
          <col style="width: 128px" />
          <col style="width: 260px" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">采购日期</th>
            <th scope="col">采购单号</th>
            <th scope="col">供货商</th>
            <th scope="col">提货进度</th>
            <th scope="col" class="ctr">编号数</th>
            <th scope="col" class="num" title="应付 = 货款 + 费用">应付金额</th>
            <th scope="col">结算</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="order in orders"
            :key="order.id"
            class="is-row"
            tabindex="0"
            :class="{ 'is-muted': order.status === 'VOID' }"
            :title="order.status === 'DRAFT' ? '点击打开草稿' : '点击打开采购单'"
            @click="emit('open', order)"
            @keydown.enter="emit('open', order)"
          >
            <td class="tnum muted">{{ order.date }}</td>

            <td :title="order.orderNo || undefined">
              <span class="po-order-no">
                <template v-if="order.orderNo">
                  <span class="ellipsis strong tnum">{{ order.orderNo }}</span>
                </template>
                <template v-else>
                  <span class="pl-ind pl-ind--gray">草稿</span>
                  <span class="muted">未分配单号</span>
                </template>
                <span v-if="order.status === 'VOID'" class="pl-ind pl-ind--red">已作废</span>
              </span>
            </td>

            <td :title="order.supplierName">
              <span class="pl-supplier">
                <span class="pl-sup-ava" :class="`pl-sup-ava--${supplierAvatarIndex(order.supplierId, order.supplierName)}`">
                  {{ supplierInitial(order.supplierName) }}
                </span>
                <span class="pl-supplier-name">{{ order.supplierName }}</span>
                <span v-if="order.supplierType" class="pl-supplier-kind">{{ supplierTypeLabel(order.supplierType) }}</span>
              </span>
            </td>

            <td>
              <span v-if="order.status === 'DRAFT'" class="muted">开单 {{ formatQty(order.totalQty) }} · 草稿</span>
              <span v-else-if="order.status === 'VOID'" class="muted">开单 {{ formatQty(order.totalQty) }} · 已作废，不计入统计</span>
              <div v-else class="po-progress" :title="pickTitle(order)">
                <div class="po-progress-track">
                  <div
                    class="po-progress-bar"
                    :class="[`is-${pickState(order)}`, { 'is-empty': order.pickedQty <= 0 }]"
                    role="progressbar"
                    :aria-valuenow="order.pickedQty"
                    aria-valuemin="0"
                    :aria-valuemax="order.totalQty"
                    :aria-label="`${order.orderNo} ${pickLabel(order)}`"
                    :style="{ width: `${pickPercent(order.pickedQty, order.totalQty)}%` }"
                  />
                </div>
                <div class="po-progress-text">
                  <span class="tnum">
                    已提 <strong class="po-picked">{{ formatQty(order.pickedQty) }}</strong> / {{ formatQty(order.totalQty) }}
                  </span>
                  <strong v-if="order.remainingQty > 0" class="tnum po-remaining">剩 {{ formatQty(order.remainingQty) }}</strong>
                  <span v-else class="pl-ind pl-ind--green po-done-pill">提完</span>
                </div>
              </div>
            </td>

            <td class="ctr tnum">{{ order.itemCount }}</td>

            <td
              class="num strong"
              :title="order.feeAmount !== 0
                ? `货款 ¥${formatCurrency(order.totalAmount)}　上车费 ¥${formatCurrency(order.itemFeeAmount)}　整单费用 ¥${formatCurrency(order.orderFeeAmount)}`
                : undefined"
            >
              ¥{{ formatCurrency(order.payableAmount) }}
            </td>

            <td>
              <span v-if="order.status === 'DRAFT' || order.status === 'VOID'" class="muted">—</span>
              <span v-else class="po-pay">
                <PurchasePaymentStatus
                  :payable="order.payableAmount"
                  :paid="order.payAmount"
                  :recorded="order.payAmount > 0"
                  :reason="formatPurchaseDiffReason(order.payDiffReason, order.payDiffNote)"
                >
                  <span class="pl-ind" :class="order.payStatus === 1 ? 'pl-ind--green' : order.payAmount > 0 ? 'pl-ind--blue' : 'pl-ind--orange'">
                    {{ order.payStatus === 1 ? '已结清' : order.payAmount > 0 ? '部分付款' : '未结清' }}
                  </span>
                </PurchasePaymentStatus>
                <span
                  class="tnum muted ellipsis"
                  :title="`已付 ¥${formatCurrency(order.payAmount)} / 应付 ¥${formatCurrency(order.payableAmount)}`"
                >
                  ¥{{ formatCurrency(order.payAmount) }} / {{ formatCurrency(order.payableAmount) }}
                </span>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Pagination
      class="pl-pagination"
      :total="total"
      :page="page"
      :page-size="pageSize"
      @change="value => emit('page', value)"
      @update:page-size="value => emit('pageSize', value)"
    >
      <div class="pl-summary">
        <span class="pl-sum-label">本页合计</span>
        <span class="pl-sum-item">开单 <strong class="tnum">{{ formatQty(pageTotals.qty) }}</strong></span>
        <span class="pl-sum-item">未提 <strong class="tnum po-remaining">{{ formatQty(pageTotals.remaining) }}</strong></span>
        <span class="pl-sum-item">货款 <strong class="tnum">¥{{ formatCurrency(pageTotals.goods) }}</strong></span>
        <span class="pl-sum-item">费用 <strong class="tnum">¥{{ formatCurrency(pageTotals.fee) }}</strong></span>
        <span class="pl-sum-item">应付 <strong class="tnum">¥{{ formatCurrency(pageTotals.payable) }}</strong></span>
      </div>
    </Pagination>
  </section>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./purchase-list.css"></style>
<style scoped>
.po-count {
  margin-right: 4px;
}

.po-table {
  min-width: 1120px;
  table-layout: fixed;
}

.po-table tbody td {
  white-space: nowrap;
  overflow: hidden;
}

.po-table tbody tr.is-muted td,
.po-table tbody tr.is-muted .strong,
.po-table tbody tr.is-muted .pl-supplier-name {
  color: var(--fui-text-3);
  font-weight: 400;
}

.po-order-no {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  min-width: 0;
  vertical-align: middle;
}

.po-progress {
  display: grid;
  grid-template-columns: minmax(76px, 1fr) 156px;
  align-items: center;
  column-gap: 12px;
  min-width: 0;
}

.po-progress-track {
  height: 6px;
  overflow: hidden;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-3);
}

.po-progress-bar {
  height: 100%;
  min-width: 4px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-success-fg);
  transition: width 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.po-progress-bar.is-empty {
  min-width: 0;
}

.po-progress-bar.is-partial {
  background-color: var(--fui-brand);
}

.po-progress-text {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  overflow: hidden;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  white-space: nowrap;
}

.po-picked {
  color: var(--fui-text-1);
  font-weight: 600;
}

.po-remaining {
  color: var(--fui-warning-fg);
  font-weight: 600;
}

.po-done-pill {
  height: 18px;
}

.po-pay {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  min-width: 0;
}
</style>
