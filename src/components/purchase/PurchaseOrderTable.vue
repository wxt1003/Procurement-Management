<script setup lang="ts">
/**
 * 采购单列表。2026-10-11 起只做列表：点一行进采购单据页（/purchase/orders/:id），
 * 原来的行展开（明细、登记提货、勾选导出）去掉了——提货、付款都在单据页上做，
 * 导出改成页头的「导出明细」按当前筛选导出。草稿没有单号，显示「草稿」。
 * 2026-10-15 套列表页模板（.sk-card / .sk-table）；提货、结算快选挪进过滤栏的「添加筛选」。
 */
import { computed } from 'vue'
import Button from 'primevue/button'
import Pagination from '../layout/Pagination.vue'
import PurchasePaymentStatus from './PurchasePaymentStatus.vue'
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
}>()

const emit = defineEmits<{
  open: [order: PurchaseOrder]
  page: [value: number]
  pageSize: [value: number]
  refresh: []
}>()

const CARD_TITLES: Record<string, string> = { pending: '未提完的采购单', done: '已提完的采购单', draft: '采购单草稿' }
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

/** 三种提货状态决定进度条的色彩语义 */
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
        <span class="sk-count">共 <strong>{{ total }}</strong> 张</span>
        <Button size="small" severity="secondary" text title="刷新最新数据" @click="emit('refresh')">
          <FluentIcon name="sync" :size="14" :class="{ spin: loading }" />
          <span>刷新</span>
        </Button>
      </div>
    </header>

    <div class="sk-scroll" tabindex="0" role="region" aria-label="备货型采购单列表">
      <div v-if="loading && orders.length === 0" class="sk-empty">
        <FluentIcon name="sync" :size="24" class="spin" />
        <span>正在加载采购单…</span>
      </div>
      <div v-else-if="orders.length === 0" class="sk-empty">
        <FluentIcon name="receipt" :size="32" class="pl-empty-icon" />
        <strong>暂无匹配的采购单</strong>
      </div>

      <table v-else class="sk-table po-table" aria-label="备货型采购单">
        <colgroup>
          <!-- 供货商定宽，剩下的宽度都给提货进度（这个页签最要看的一列）；单号列留够「已作废」标签的位置 -->
          <col style="width: 100px"><col style="width: 210px"><col style="width: 200px"><col>
          <col style="width: 64px"><col style="width: 128px"><col style="width: 260px">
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
            v-for="order in orders" :key="order.id" class="is-row" tabindex="0"
            :class="{ 'is-muted': order.status === 'VOID' }"
            :title="order.status === 'DRAFT' ? '点击打开草稿' : '点击打开采购单'"
            @click="emit('open', order)" @keydown.enter="emit('open', order)"
          >
            <td class="tnum muted">{{ order.date }}</td>
            <td class="tnum strong" :title="order.orderNo || undefined">
              <span class="po-order-no">
                <span v-if="order.orderNo" class="ellipsis">{{ order.orderNo }}</span>
                <span v-else class="po-draft-tag">草稿 · 未分配单号</span>
                <span v-if="order.status === 'VOID'" class="po-void-tag">已作废</span>
              </span>
            </td>
            <td :title="order.supplierName">
              <span class="pl-supplier">
                <span v-if="order.supplierType" class="supplier-kind">
                  {{ supplierTypeLabel(order.supplierType) }}
                </span>
                <span class="pl-supplier-name">{{ order.supplierName }}</span>
              </span>
            </td>
            <!-- 提货进度：进度条本身就把状态说清楚了，状态文字留在 title 里。草稿还没开单，没有进度 -->
            <td>
              <span v-if="order.status === 'DRAFT'" class="muted">开单 {{ formatQty(order.totalQty) }} · 草稿</span>
              <span v-else-if="order.status === 'VOID'" class="muted">开单 {{ formatQty(order.totalQty) }} · 已作废，不计入统计</span>
              <div v-else class="po-progress" :title="pickTitle(order)">
                <div class="po-progress-track" :class="`is-${pickState(order)}`">
                  <div
                    class="po-progress-bar" :class="[`is-${pickState(order)}`, { 'is-empty': order.pickedQty <= 0 }]"
                    role="progressbar" :aria-valuenow="order.pickedQty" aria-valuemin="0" :aria-valuemax="order.totalQty"
                    :aria-label="`${order.orderNo} ${pickLabel(order)}`"
                    :style="{ width: `${pickPercent(order.pickedQty, order.totalQty)}%` }"
                  ></div>
                </div>
                <div class="po-progress-text">
                  <span class="tnum">
                    已提 <strong class="po-picked">{{ formatQty(order.pickedQty) }}</strong> / {{ formatQty(order.totalQty) }}
                  </span>
                  <strong v-if="order.remainingQty > 0" class="tnum po-remaining">剩 {{ formatQty(order.remainingQty) }}</strong>
                </div>
              </div>
            </td>

            <td class="ctr tnum">{{ order.itemCount }}</td>

            <!-- 单行显示；有费用时拆分写在悬停提示里 -->
            <td
              class="num strong"
              :title="order.feeAmount !== 0
                ? `货款 ¥${formatCurrency(order.totalAmount)}　上车费 ¥${formatCurrency(order.itemFeeAmount)}　整单费用 ¥${formatCurrency(order.orderFeeAmount)}`
                : undefined"
            >¥{{ formatCurrency(order.payableAmount) }}</td>

            <td>
              <span v-if="order.status === 'DRAFT' || order.status === 'VOID'" class="muted">—</span>
              <span v-else class="po-pay">
                <PurchasePaymentStatus :payable="order.payableAmount" :paid="order.payAmount" :recorded="order.payAmount > 0">
                  <span class="pill" :class="order.payStatus === 1 ? 'pill--done' : 'pill--pending'">{{ order.payStatus === 1 ? '已结清' : '未结清' }}</span>
                </PurchasePaymentStatus>
                <span
                  class="tnum muted ellipsis"
                  :title="`已付 ¥${formatCurrency(order.payAmount)} / 应付 ¥${formatCurrency(order.payableAmount)}`"
                >¥{{ formatCurrency(order.payAmount) }} / {{ formatCurrency(order.payableAmount) }}</span>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Pagination
      class="pl-pagination"
      :total="total" :page="page" :page-size="pageSize"
      @change="value => emit('page', value)" @update:page-size="value => emit('pageSize', value)"
    >
      <span class="pl-summary">
        本页开单 <strong class="tnum">{{ formatQty(pageTotals.qty) }}</strong>
        · 未提 <strong class="tnum po-remaining">{{ formatQty(pageTotals.remaining) }}</strong>
        · 货款 <strong class="tnum">¥{{ formatCurrency(pageTotals.goods) }}</strong>
        · 费用 <strong class="tnum">¥{{ formatCurrency(pageTotals.fee) }}</strong>
        · 应付 <strong class="tnum">¥{{ formatCurrency(pageTotals.payable) }}</strong>
      </span>
    </Pagination>
  </section>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./purchase-list.css"></style>
<style scoped>
/* 定宽列加起来约 960，提货进度吃剩下的（至少留 240）；再窄就横向滚动 */
.po-table { min-width: 1200px; table-layout: fixed; }
/* 与调货记录实际需要的行高一致，保留上下各 8px 留白 */
.po-table tbody td { height: 45px; white-space: nowrap; overflow: hidden; }
.po-table tbody tr.is-muted td,
.po-table tbody tr.is-muted .strong,
.po-table tbody tr.is-muted .pl-supplier-name { color: var(--fui-text-3); font-weight: 400; }
.po-order-no { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; min-width: 0; vertical-align: middle; }
.po-draft-tag {
  display: inline-flex; align-items: center; height: 20px; padding: 0 6px;
  border: 1px dashed var(--fui-stroke-1); border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-3);
}
.po-void-tag {
  flex-shrink: 0; display: inline-flex; align-items: center; height: 20px; padding: 0 6px;
  border: 1px solid var(--fui-danger-stroke); border-radius: var(--fui-radius-sm);
  background: var(--fui-danger-bg); color: var(--fui-danger-fg);
  font-family: var(--fui-font-base); font-size: var(--fui-fs-xs); font-weight: 500;
}

/*
 * 提货进度条。状态全靠这条进度条表达，所以它必须自己说清三件事：一件没提、提了一部分、提完了。
 * 空槽也要有语义：未提货时把槽染成浅琥珀 + 同色描边，而不是看着像「这行没数据」。
 */
/* 进度条 + 定宽的文字区：文字长短不同，条子长度也每行一样 */
.po-progress { display: grid; grid-template-columns: minmax(64px, 1fr) 150px; align-items: center; column-gap: 12px; min-width: 0; }
.po-progress-track {
  height: 8px; overflow: hidden; border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-4); box-shadow: inset 0 0 0 1px var(--fui-stroke-subtle);
}
.po-progress-track.is-none { background-color: var(--fui-warning-bg); box-shadow: inset 0 0 0 1px var(--fui-warning-stroke); }
.po-progress-track.is-done { box-shadow: inset 0 0 0 1px var(--fui-success-stroke); }
.po-progress-bar {
  height: 100%;
  /* 只提了一两件时百分比会四舍五入成 0，条子缩没了会被误读成「未提货」 */
  min-width: 4px;
  border-radius: var(--fui-radius-full); background-color: var(--fui-success-fg);
  transition: width 200ms cubic-bezier(.4, 0, .2, 1);
}
.po-progress-bar.is-empty { min-width: 0; }
.po-progress-bar.is-partial { background-color: var(--fui-brand); }
.po-progress-text { display: flex; align-items: center; justify-content: space-between; gap: 8px; overflow: hidden; font-size: var(--fui-fs-xs); color: var(--fui-text-3); white-space: nowrap; }
/* 已提数量是这一列真正要读的数字，比分母重一档 */
.po-picked { color: var(--fui-text-1); font-weight: 600; }
/* 未提货数量是这个模块的核心数字，单独给强调色 */
.po-remaining { color: var(--fui-warning-fg); font-weight: 600; }
.po-pay { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; min-width: 0; }
</style>
