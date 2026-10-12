<script setup lang="ts">
/**
 * 采购单列表。2026-10-11 起只做列表：点一行进采购单据页（/purchase/orders/:id），
 * 原来的行展开（明细、登记提货、勾选导出）去掉了——提货、付款都在单据页上做，
 * 导出改成顶部筛选栏的「导出明细」按当前筛选导出。草稿没有单号，显示「草稿」。
 */
import { computed } from 'vue'
import Pagination from '../layout/Pagination.vue'
import { supplierTypeClass, supplierTypeLabel } from '../../domain/purchasePresentation'
import type { PayStatus, PickState, PurchaseOrder } from '../../types'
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
  /** 状态快选：草稿 / 未提完 / 已提完 / 全部 */
  filterState: [value: 'draft' | PickState | null]
  filterPay: [value: PayStatus | null]
  refresh: []
}>()

const COLUMN_COUNT = 7

const stateFilter = computed(() => props.filters.status === 'DRAFT' ? 'draft' : props.filters.pickState)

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
  <div class="fb-grid-container">
    <div class="fb-grid-toolbar">
      <div class="fb-grid-toolbar-left">
        <!-- 状态快选：默认停在「未提完」 -->
        <div class="fb-segment-group" title="快速筛选单据状态">
          <button
            type="button" class="fb-segment-btn" :class="{ active: stateFilter === 'pending' }"
            @click="emit('filterState', 'pending')"
          >
            <span class="po-seg-dot is-warn"></span>
            <span>未提完</span>
          </button>
          <button
            type="button" class="fb-segment-btn" :class="{ active: stateFilter === 'done' }"
            @click="emit('filterState', 'done')"
          >
            <span class="po-seg-dot is-ok"></span>
            <span>已提完</span>
          </button>
          <button
            type="button" class="fb-segment-btn" :class="{ active: stateFilter === 'draft' }"
            title="还没确认开单的草稿" @click="emit('filterState', 'draft')"
          >
            <span class="po-seg-dot"></span>
            <span>草稿</span>
          </button>
          <button
            type="button" class="fb-segment-btn" :class="{ active: stateFilter == null }"
            @click="emit('filterState', null)"
          >
            <span>全部</span>
          </button>
        </div>

        <div class="fb-toolbar-divider"></div>

        <div class="fb-segment-group" title="快速筛选结算状态">
          <button
            type="button" class="fb-segment-btn" :class="{ active: filters.payStatus == null }"
            @click="emit('filterPay', null)"
          >
            <span>全部</span>
          </button>
          <button
            type="button" class="fb-segment-btn" :class="{ active: filters.payStatus === 0 }"
            @click="emit('filterPay', 0)"
          >
            <span class="po-seg-dot is-danger"></span>
            <span>未结清</span>
          </button>
          <button
            type="button" class="fb-segment-btn" :class="{ active: filters.payStatus === 1 }"
            @click="emit('filterPay', 1)"
          >
            <span class="po-seg-dot is-ok"></span>
            <span>已结清</span>
          </button>
        </div>
      </div>

      <div class="fb-grid-toolbar-right">
        <button type="button" class="fb-btn sm" title="刷新最新数据" @click="emit('refresh')">
          <FluentIcon name="sync" :size="14" /> 刷新
        </button>
      </div>
    </div>

    <div class="fb-table-wrap" tabindex="0" role="region" aria-label="备货型采购单列表">
      <table class="fb-table po-table" aria-label="备货型采购单">
        <thead>
          <tr>
            <th scope="col" style="width: 160px">采购单号</th>
            <th scope="col" style="width: 104px">采购日期</th>
            <th scope="col" style="min-width: 150px">供货商信息</th>
            <th scope="col" style="width: 84px; text-align: center">编号数</th>
            <th scope="col" style="min-width: 190px">提货进度</th>
            <th scope="col" style="width: 136px; text-align: right" title="应付 = 货款 + 费用">应付金额</th>
            <th scope="col" style="min-width: 150px">结算</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading && orders.length === 0">
            <td :colspan="COLUMN_COUNT" class="po-empty-cell">
              <div class="po-empty">
                <FluentIcon name="sync" :size="24" class="spin po-empty-spin" />
                <span>正在加载采购单...</span>
              </div>
            </td>
          </tr>
          <tr v-else-if="orders.length === 0">
            <td :colspan="COLUMN_COUNT" class="po-empty-cell">
              <div class="po-empty">
                <FluentIcon name="receipt" :size="32" class="po-empty-icon" />
                <span class="po-empty-title">暂无匹配的采购单</span>
                <span>一次向供货商开单多个编号时，在这里建单跟踪未提货量</span>
              </div>
            </td>
          </tr>

          <tr
            v-for="order in orders" :key="order.id" class="po-summary-row" tabindex="0"
            :title="order.status === 'DRAFT' ? '点击打开草稿' : '点击打开采购单'"
            @click="emit('open', order)" @keydown.enter="emit('open', order)"
          >
            <td class="tnum po-no-cell">
              <template v-if="order.orderNo">{{ order.orderNo }}</template>
              <span v-else class="po-draft-tag">草稿 · 未分配单号</span>
              <span v-if="order.status === 'VOID'" class="po-void-tag">已作废</span>
            </td>
            <td class="tnum po-muted-cell">{{ order.date }}</td>
            <td :title="order.supplierName">
              <span class="pv-supplier-cell">
                <span v-if="order.supplierType" class="supplier-kind" :class="supplierTypeClass(order.supplierType)">
                  {{ supplierTypeLabel(order.supplierType) }}
                </span>
                <span class="supplier-name po-supplier-name">{{ order.supplierName }}</span>
              </span>
            </td>
            <td class="tnum" style="text-align: center">{{ order.itemCount }}</td>

            <!-- 提货进度：进度条本身就把状态说清楚了，状态文字留在 title 里。草稿还没开单，没有进度 -->
            <td>
              <span v-if="order.status === 'DRAFT'" class="po-muted-cell">开单 {{ formatQty(order.totalQty) }} · 草稿</span>
              <span v-else-if="order.status === 'VOID'" class="po-muted-cell">开单 {{ formatQty(order.totalQty) }} · 已作废，不计入统计</span>
              <div v-else class="po-progress-cell" :title="pickTitle(order)">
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

            <td class="tnum" style="text-align: right">
              <!-- 单行显示（行高和调货记录一致）；有费用时拆分写在悬停提示里 -->
              <span
                class="po-amount-main"
                :title="order.feeAmount !== 0
                  ? `货款 ¥${formatCurrency(order.totalAmount)}　上车费 ¥${formatCurrency(order.itemFeeAmount)}　整单费用 ¥${formatCurrency(order.orderFeeAmount)}`
                  : undefined"
              >¥{{ formatCurrency(order.payableAmount) }}</span>
            </td>

            <td>
              <span v-if="order.status === 'DRAFT' || order.status === 'VOID'" class="po-muted-cell">—</span>
              <span v-else class="po-pay-cell" :class="{ 'is-paid': order.payStatus === 1 }">
                <span class="po-pay-status">{{ order.payStatus === 1 ? '已结清' : '未结清' }}</span>
                <span class="tnum po-pay-amount">¥{{ formatCurrency(order.payAmount) }} / {{ formatCurrency(order.payableAmount) }}</span>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Pagination
      :total="total" :page="page" :page-size="pageSize"
      @change="value => emit('page', value)" @update:page-size="value => emit('pageSize', value)"
    >
      <span class="po-page-summary">
        本页开单 <strong class="tnum">{{ formatQty(pageTotals.qty) }}</strong>
        · 未提 <strong class="tnum po-remaining">{{ formatQty(pageTotals.remaining) }}</strong>
        · 货款 <strong class="tnum">¥{{ formatCurrency(pageTotals.goods) }}</strong>
        · 费用 <strong class="tnum">¥{{ formatCurrency(pageTotals.fee) }}</strong>
        · 应付 <strong class="tnum">¥{{ formatCurrency(pageTotals.payable) }}</strong>
      </span>
    </Pagination>
  </div>
</template>

<style scoped>
.po-seg-dot { width: 6px; height: 6px; border-radius: var(--fui-radius-full); background: var(--fui-text-3); }
.po-seg-dot.is-warn { background: var(--fui-warning-fg); }
.po-seg-dot.is-ok { background: var(--fui-success-fg); }
.po-seg-dot.is-danger { background: var(--fui-danger-fg); }
.po-no-cell { font-weight: 600; color: var(--fui-text-1); }
.po-muted-cell { color: var(--fui-text-3); }
.po-supplier-name { color: var(--fui-text-1); }
.po-draft-tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border: 1px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-sm);
  font-weight: 500;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.po-void-tag {
  margin-left: 6px;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border: 1px solid var(--fui-danger-stroke);
  border-radius: var(--fui-radius-sm);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}
.po-summary-row { cursor: pointer; }
/* 行高对齐调货记录：那边数量格下面有一行「≈ N 箱」换算，行高约 48px，不是表格默认的 40px */
.po-table tbody td { height: 48px; }
/* 结算格以前能单独点开付款，现在整行进单据页：不再给它单独的悬停框 */
.po-pay-cell, .po-pay-cell:hover { border-color: transparent; background: transparent; cursor: inherit; }
/* 结算格排成一行：行高和调货记录一致 */
.po-pay-cell { flex-direction: row; align-items: center; gap: 6px; padding: 0; }
.po-summary-row:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: -2px; }
.po-empty-cell { padding: 48px 16px; text-align: center; color: var(--fui-text-disabled); }
.po-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; font-size: var(--fui-fs-sm); }
.po-empty-title { font-size: var(--fui-fs-md); color: var(--fui-text-3); }
.po-empty-icon { opacity: 0.5; }
.po-empty-spin { color: var(--fui-brand); }
</style>
