<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Pagination from '../layout/Pagination.vue'
import { supplierTypeClass, supplierTypeLabel } from '../../domain/purchasePresentation'
import type {
  PayStatus,
  PickState,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseOrderItem,
} from '../../types'
import type { PurchaseOrderFilterState } from '../../composables/purchase/usePurchaseOrders'
import type { ConversionDisplay, ConvertibleRow } from '../../domain/specConversion'

const props = defineProps<{
  orders: PurchaseOrder[]
  loading: boolean
  total: number
  page: number
  pageSize: number
  filters: PurchaseOrderFilterState
  expandedOrderId: number | null
  expandedDetail: PurchaseOrderDetail | null
  detailLoading: boolean
  /** 阶段 4a：只读换算展示。返回 null 表示这一行算不出来，直接不显示 */
  describeConversion: (row: ConvertibleRow) => ConversionDisplay | null
  /** 已勾选待导出的明细行 id，跨采购单累计，收起单据也不清空 */
  selectedItemIds: Set<number>
  selectedCount: number
  selectedOrderCount: number
}>()

/** 除不尽要看得见：它是「换算录错了」最直接的信号（也可能是厂家允许拆整）。 */
function toConversionHint(display: ConversionDisplay | null, withWeight = false) {
  if (!display) return null
  const weight = withWeight && display.weightText ? ` · ${display.weightText}` : ''
  return {
    text: `≈ ${display.boxText}${weight}`,
    inexact: !display.exact,
    // 提示里的单位跟着规格走：这一行可能是箱，也可能是盒 / 包
    title: display.exact
      ? '按规格换算，仅供核对，不参与金额计算'
      : `除不尽：可能是换算录错了，也可能是厂家允许不足一整${display.baseUnit}`,
  }
}

/**
 * 展开的明细行 → 换算展示，按行 id 预先算好（模板里一行会取好几次）。
 * 解析走 goodsSpecId 而不是 spec 文本：那个编号可能单独绑了别的换算规则（备忘录 4.3）。
 */
const conversionByItem = computed(() => {
  const map = new Map<number, ReturnType<typeof toConversionHint>>()
  for (const item of props.expandedDetail?.items ?? []) {
    map.set(item.id, toConversionHint(props.describeConversion({
      spec: item.spec, unit: item.unit, qty: item.qty, specId: item.goodsSpecId,
    })))
  }
  return map
})

function itemConversion(id: number) {
  return conversionByItem.value.get(id) ?? null
}

const emit = defineEmits<{
  toggleExpand: [order: PurchaseOrder]
  edit: [order: PurchaseOrder]
  remove: [order: PurchaseOrder]
  pickup: [item: PurchaseOrderItem]
  pay: [order: PurchaseOrder]
  page: [value: number]
  pageSize: [value: number]
  filterPick: [value: PickState | null]
  filterPay: [value: PayStatus | null]
  refresh: []
  toggleItemSelect: [item: PurchaseOrderItem]
  toggleOrderItemsSelect: [checked: boolean]
  clearSelection: []
  exportExcel: []
  exportImage: []
  submitInbound: [items: PurchaseOrderItem[]]
  withdrawInbound: [items: PurchaseOrderItem[]]
}>()

/* ── 入库审核（方案 B：提货后再提交，与直发型同一套两步走） ──────────
   备货型的可入库量是**已提货 − 已入库**，不是开单量：没提到手的货不能入库。
   所以这里的判断全部看 inboundableQty，而不是 qty。                    */

const SUBMIT_LABEL: Record<number, string> = {
  0: '待提交', 1: '待审核', 2: '已入库', 3: '已驳回', 9: '历史',
}
const SUBMIT_TONE: Record<number, string> = {
  0: 'none', 1: 'partial', 2: 'done', 3: 'danger', 9: 'none',
}

/** 可提交：草稿或被驳回，且手上有提到货还没入库的量 */
function canSubmitItem(item: PurchaseOrderItem) {
  return (item.submitStatus === 0 || item.submitStatus === 3) && item.inboundableQty > 0
}

/** 可撤回：已提交但还没被审核 */
function canWithdrawItem(item: PurchaseOrderItem) {
  return item.submitStatus === 1 || item.submitStatus === 3
}

/** 为什么这一行提交不了——静默置灰会让人以为功能坏了 */
function inboundHint(item: PurchaseOrderItem) {
  if (item.submitStatus === 1) return '已提交，等待持「审核采购入库」权限的其他账号审核'
  if (item.submitStatus === 2) return '已全部入库'
  if (item.submitStatus === 9) return '进销存上线前的历史记录，不进入库流程'
  if (item.inboundableQty > 0) {
    return `可提交入库 ${formatQty(item.inboundableQty)}（已提货 ${formatQty(item.pickedQty)} − 已入库 ${formatQty(item.receivedQty ?? 0)}）`
  }
  return item.pickedQty > 0
    ? `已提货 ${formatQty(item.pickedQty)} 全部入库完毕，提新货后可再提交`
    : '尚未提货。备货型只有提到手的货才能入库，请先登记提货'
}

const submittableItems = computed(
  () => (props.expandedDetail?.items ?? []).filter(canSubmitItem),
)

const COLUMN_COUNT = 9

function isItemSelected(item: PurchaseOrderItem) {
  return props.selectedItemIds.has(item.id)
}

/** 展开这张单的明细是否已全选（空明细不算全选，否则表头勾会误导） */
const isExpandedAllSelected = computed(() => {
  const items = props.expandedDetail?.items ?? []
  return items.length > 0 && items.every(item => props.selectedItemIds.has(item.id))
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

/** 三种提货状态决定摘要行的色彩语义。 */
function pickState(order: { pickedQty: number; totalQty: number }) {
  if (order.pickedQty <= 0) return 'none'
  if (order.pickedQty >= order.totalQty) return 'done'
  return 'partial'
}

/** 明细行的提货状态，与摘要行同一套色彩语义 */
function itemState(item: PurchaseOrderItem) {
  return pickState({ pickedQty: item.pickedQty, totalQty: item.qty })
}

function pickLabel(order: { pickedQty: number; totalQty: number }) {
  const state = pickState(order)
  if (state === 'none') return '未提货'
  if (state === 'done') return '已提完'
  return '部分提货'
}

/** 状态文字从表格里撤了（进度条已经表达），但悬浮和读屏还留着 */
function pickTitle(order: { pickedQty: number; totalQty: number; remainingQty: number }) {
  const base = `${pickLabel(order)}：已提 ${formatQty(order.pickedQty)} / ${formatQty(order.totalQty)}`
  return order.remainingQty > 0 ? `${base}，剩 ${formatQty(order.remainingQty)}` : base
}

/* ── 展开明细的可视高度 ──────────────────────────────────────────────
   1920×1080 下表格可视区只有 300~450px，展开第 N 行时前面 N-1 行已经把
   高度吃掉了，明细一多就被挤到可视区外面。两件事一起做：
   ① 展开时把这张单的摘要行滚到表头正下方，明细直接拿到剩下的全部高度；
   ② 再多就让明细区自己内部滚（子表头吸顶），摘要行和分页条不跟着跑。   */
const tableWrap = ref<HTMLElement | null>(null)
const detailMaxHeight = ref<number | null>(null)

const detailScrollStyle = computed(() =>
  detailMaxHeight.value ? { maxHeight: `${detailMaxHeight.value}px` } : undefined,
)

function headerHeight(wrap: HTMLElement) {
  return wrap.querySelector('thead')?.getBoundingClientRect().height ?? 0
}

/** 把展开的摘要行顶到表头下面：offsetParent 就是 .fb-table-wrap（它是 position: relative） */
function scrollExpandedToTop() {
  const wrap = tableWrap.value
  const row = wrap?.querySelector<HTMLElement>('tr.po-summary-row.expanded')
  if (!wrap || !row) return
  wrap.scrollTo({ top: Math.max(0, row.offsetTop - headerHeight(wrap)), behavior: 'smooth' })
}

function measureDetailMaxHeight() {
  const wrap = tableWrap.value
  const panel = wrap?.querySelector<HTMLElement>('.po-detail-panel')
  const scroller = wrap?.querySelector<HTMLElement>('.po-detail-scroll')
  if (!wrap || !panel || !scroller) {
    detailMaxHeight.value = null
    return
  }
  const summaryH = wrap.querySelector<HTMLElement>('tr.po-summary-row.expanded')?.offsetHeight ?? 40
  // 面板里除内滚区以外的部分（内边距、整单费用、备注）高度与内滚区无关，可以直接减掉
  const extra = panel.offsetHeight - scroller.offsetHeight
  const next = Math.max(200, Math.round(wrap.clientHeight - headerHeight(wrap) - summaryH - extra - 8))
  // 差几个像素不写回，免得和 ResizeObserver 互相触发
  if (detailMaxHeight.value == null || Math.abs(detailMaxHeight.value - next) > 2) {
    detailMaxHeight.value = next
  }
}

watch(
  () => [props.expandedOrderId, props.expandedDetail?.id ?? null] as const,
  async ([orderId]) => {
    if (orderId == null) {
      detailMaxHeight.value = null
      return
    }
    await nextTick()
    scrollExpandedToTop()
    measureDetailMaxHeight()
  },
)

let wrapObserver: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !tableWrap.value) return
  wrapObserver = new ResizeObserver(() => {
    if (props.expandedOrderId != null) measureDetailMaxHeight()
  })
  wrapObserver.observe(tableWrap.value)
})
onBeforeUnmount(() => {
  wrapObserver?.disconnect()
  wrapObserver = null
})

const pageTotals = computed(() => ({
  qty: props.orders.reduce((sum, order) => sum + order.totalQty, 0),
  remaining: props.orders.reduce((sum, order) => sum + order.remainingQty, 0),
  goods: props.orders.reduce((sum, order) => sum + order.totalAmount, 0),
  fee: props.orders.reduce((sum, order) => sum + order.feeAmount, 0),
  payable: props.orders.reduce((sum, order) => sum + order.payableAmount, 0),
}))
</script>

<template>
  <div class="fb-grid-container">
    <div class="fb-grid-toolbar">
      <div class="fb-grid-toolbar-left">
        <!-- 提货状态快选：默认停在「未提完」 -->
        <div class="fb-segment-group" title="快速筛选提货状态">
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters.pickState === 'pending' }"
            @click="emit('filterPick', 'pending')"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-warning-fg, #BC4B09)"></span>
            <span>未提完</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters.pickState === 'done' }"
            @click="emit('filterPick', 'done')"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-success-fg, #0E700E)"></span>
            <span>已提完</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters.pickState == null }"
            @click="emit('filterPick', null)"
          >
            <span>全部</span>
          </button>
        </div>

        <div class="fb-toolbar-divider"></div>

        <div class="fb-segment-group" title="快速筛选结算状态">
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters.payStatus == null }"
            @click="emit('filterPay', null)"
          >
            <span>全部</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters.payStatus === 0 }"
            @click="emit('filterPay', 0)"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-danger-fg, #BC1010)"></span>
            <span>未结清</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters.payStatus === 1 }"
            @click="emit('filterPay', 1)"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-success-fg, #0E700E)"></span>
            <span>已结清</span>
          </button>
        </div>
      </div>

      <!-- 新建入口统一放在上方录入区，这里不重复 -->
      <div class="fb-grid-toolbar-right">
        <!-- 勾选是跨采购单累计的，所以这条一直挂在工具栏上，不随展开的单据走 -->
        <template v-if="selectedCount > 0">
          <span class="fb-chip po-export-chip">
            已选 {{ selectedCount }} 个编号<template v-if="selectedOrderCount > 1"> · {{ selectedOrderCount }} 张单</template>
          </span>
          <button
            type="button"
            class="fb-btn sm"
            title="按勾选的编号导出 Excel（含上车费，不含整单费用）"
            @click="emit('exportExcel')"
          >
            <FluentIcon name="document-table" :size="14" /> 导出 Excel
          </button>
          <button
            type="button"
            class="fb-btn sm"
            title="按勾选的编号导出 PNG 图片（含上车费，不含整单费用）"
            @click="emit('exportImage')"
          >
            <FluentIcon name="image" :size="14" /> 导出图片
          </button>
          <button type="button" class="fb-btn sm" title="清空已勾选的编号" @click="emit('clearSelection')">
            <FluentIcon name="dismiss" :size="14" /> 清空
          </button>
          <div class="fb-toolbar-divider"></div>
        </template>
        <button type="button" class="fb-btn sm" title="刷新最新数据" @click="emit('refresh')">
          <FluentIcon name="refresh" :size="14" /> 刷新
        </button>
      </div>
    </div>

    <div ref="tableWrap" class="fb-table-wrap" tabindex="0" role="region" aria-label="备货型采购单列表">
      <table class="fb-table po-table" aria-label="备货型采购单">
        <thead>
          <tr>
            <th scope="col" style="width: 36px"></th>
            <th scope="col" style="width: 150px">采购单号</th>
            <th scope="col" style="width: 104px">采购日期</th>
            <th scope="col" style="min-width: 150px">供货商信息</th>
            <th scope="col" style="width: 84px; text-align: center">编号数</th>
            <th scope="col" style="min-width: 190px">提货进度</th>
            <th scope="col" style="width: 136px; text-align: right" title="应付 = 货款 + 费用">应付金额</th>
            <th scope="col" style="min-width: 150px">结算</th>
            <th scope="col" style="width: 96px; text-align: center">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading && orders.length === 0">
            <td :colspan="COLUMN_COUNT" style="text-align: center; padding: 48px 16px; color: var(--fui-text-disabled)">
              <div style="display: flex; flex-direction: column; align-items: center; gap: 8px">
                <FluentIcon name="sync" :size="24" class="spin" style="color: var(--fui-brand)" />
                <span>正在加载采购单...</span>
              </div>
            </td>
          </tr>
          <tr v-else-if="orders.length === 0">
            <td :colspan="COLUMN_COUNT" style="text-align: center; padding: 48px 16px; color: var(--fui-text-disabled)">
              <div style="display: flex; flex-direction: column; align-items: center; gap: 8px">
                <FluentIcon name="receipt" :size="28" style="opacity: 0.5" />
                <span style="font-size: 14px; color: var(--fui-text-3)">暂无匹配的采购单</span>
                <span style="font-size: 12px; color: var(--fui-text-disabled)">
                  一次向供货商开单多个编号时，在这里建单跟踪未提货量
                </span>
              </div>
            </td>
          </tr>

          <template v-for="order in orders" :key="order.id">
            <tr
              class="po-summary-row"
              :class="{ expanded: expandedOrderId === order.id }"
              @click="emit('toggleExpand', order)"
            >
              <td style="text-align: center">
                <FluentIcon
                  :name="expandedOrderId === order.id ? 'chevron-down' : 'chevron-right'"
                  :size="12"
                  style="color: var(--fui-text-3)"
                />
              </td>
              <td class="tnum" style="font-weight: 600; color: var(--fui-text-1)">{{ order.orderNo }}</td>
              <td class="tnum" style="color: var(--fui-text-3)">{{ order.date }}</td>
              <td :title="order.supplierName">
                <span class="pv-supplier-cell">
                  <span
                    v-if="order.supplierType"
                    class="supplier-kind"
                    :class="supplierTypeClass(order.supplierType)"
                  >
                    {{ supplierTypeLabel(order.supplierType) }}
                  </span>
                  <span class="supplier-name" style="color: var(--fui-text-1)">{{ order.supplierName }}</span>
                </span>
              </td>
              <td class="tnum" style="text-align: center">{{ order.itemCount }}</td>

              <!-- 提货进度：这一列是整张表的重点。
                   不放「未提货 / 部分提货」的状态 chip——进度条本身就把状态说清楚了，
                   chip 只是把同一件事再写一遍，还占掉一行的横向空间。状态文字留在 title 里。 -->
              <td>
                <div class="po-progress-cell" :title="pickTitle(order)">
                  <div class="po-progress-track" :class="`is-${pickState(order)}`">
                    <div
                      class="po-progress-bar"
                      :class="[`is-${pickState(order)}`, { 'is-empty': order.pickedQty <= 0 }]"
                      role="progressbar"
                      :aria-valuenow="order.pickedQty"
                      aria-valuemin="0"
                      :aria-valuemax="order.totalQty"
                      :aria-label="`${order.orderNo} ${pickLabel(order)}`"
                      :style="{ width: `${pickPercent(order.pickedQty, order.totalQty)}%` }"
                    ></div>
                  </div>
                  <div class="po-progress-text">
                    <span class="tnum">
                      已提 <strong class="po-picked">{{ formatQty(order.pickedQty) }}</strong> / {{ formatQty(order.totalQty) }}
                    </span>
                    <strong v-if="order.remainingQty > 0" class="tnum po-remaining">
                      剩 {{ formatQty(order.remainingQty) }}
                    </strong>
                  </div>
                </div>
              </td>

              <td class="tnum" style="text-align: right">
                <div class="po-amount-cell">
                  <span class="po-amount-main">¥{{ formatCurrency(order.payableAmount) }}</span>
                  <span
                    v-if="order.feeAmount !== 0"
                    class="po-amount-sub"
                    :title="`货款 ¥${formatCurrency(order.totalAmount)}　上车费 ¥${formatCurrency(order.itemFeeAmount)}　整单费用 ¥${formatCurrency(order.orderFeeAmount)}`"
                  >
                    货款 {{ formatCurrency(order.totalAmount) }} + 费 {{ formatCurrency(order.feeAmount) }}
                  </span>
                </div>
              </td>

              <td>
                <button
                  type="button"
                  class="po-pay-cell"
                  :class="{ 'is-paid': order.payStatus === 1 }"
                  :title="order.payStatus === 1 ? '已结清，点击可修改付款方式与日期' : '点击登记付款'"
                  @click.stop="emit('pay', order)"
                >
                  <span class="po-pay-status">{{ order.payStatus === 1 ? '已结清' : '未结清' }}</span>
                  <span class="tnum po-pay-amount">
                    ¥{{ formatCurrency(order.payAmount) }} / {{ formatCurrency(order.payableAmount) }}
                  </span>
                </button>
              </td>

              <td style="text-align: center">
                <div class="po-row-actions">
                  <button
                    type="button"
                    class="cell-copy-btn"
                    title="编辑采购单"
                    :aria-label="`编辑采购单 ${order.orderNo}`"
                    @click.stop="emit('edit', order)"
                  >
                    <FluentIcon name="edit" :size="12" />
                  </button>
                  <button
                    type="button"
                    class="cell-copy-btn"
                    title="删除采购单"
                    :aria-label="`删除采购单 ${order.orderNo}`"
                    @click.stop="emit('remove', order)"
                  >
                    <FluentIcon name="delete" :size="12" />
                  </button>
                </div>
              </td>
            </tr>

            <!-- 展开区：按编号看剩余量并登记提货 -->
            <tr v-if="expandedOrderId === order.id" class="po-detail-row">
              <td :colspan="COLUMN_COUNT">
                <div v-if="detailLoading && !expandedDetail" class="po-detail-loading">
                  <FluentIcon name="sync" :size="16" class="spin" style="color: var(--fui-brand)" />
                  <span>正在加载明细...</span>
                </div>
                <div v-else-if="expandedDetail" class="po-detail-panel">
                  <div class="po-detail-hd">
                    <FluentIcon name="tag" :size="12" />
                    <span class="po-detail-hd-title">编号明细</span>
                    <span class="po-detail-hd-count tnum">共 {{ expandedDetail.items.length }} 个编号</span>
                    <!-- 一次把这张单上「提到货还没入库」的行全提交，
                         省得逐行点——备货型一张单常有好几个编号同批到货 -->
                    <button
                      v-if="submittableItems.length > 0"
                      type="button"
                      class="po-detail-hd-action"
                      title="把本单已提货但还没入库的编号一并提交入库审核"
                      @click="emit('submitInbound', submittableItems)"
                    >
                      <FluentIcon name="arrow-upload" :size="12" />
                      提交入库 ({{ submittableItems.length }})
                    </button>
                  </div>
                  <!-- 编号明细：轻表头，提货进度作为其中一列。
                       内滚区的圆角/边框/裁剪归它，子表头靠它吸顶 -->
                  <div class="po-detail-scroll" :style="detailScrollStyle">
                    <table class="po-item-table" aria-label="采购单编号明细">
                      <thead>
                        <tr>
                          <th scope="col" style="width: 34px; text-align: center">
                            <input
                              type="checkbox"
                              :checked="isExpandedAllSelected"
                              :aria-label="`勾选 ${expandedDetail.orderNo} 的全部编号`"
                              title="勾选本单全部编号"
                              @change="emit('toggleOrderItemsSelect', ($event.target as HTMLInputElement).checked)"
                            />
                          </th>
                          <th scope="col" style="width: 132px">商品编号</th>
                          <th scope="col" style="min-width: 120px">规格</th>
                          <th scope="col" style="width: 82px" title="色号（批次号）">色号</th>
                          <th scope="col" style="min-width: 150px">提货进度</th>
                          <th scope="col" style="width: 76px; text-align: right">开单</th>
                          <th scope="col" style="width: 76px; text-align: right">已提</th>
                          <th scope="col" style="width: 82px; text-align: right">未提</th>
                          <th scope="col" style="width: 88px; text-align: right">单价</th>
                          <th scope="col" style="width: 88px; text-align: right" title="按开单量收取的上车费">上车费</th>
                          <th scope="col" style="width: 104px; text-align: right">小计</th>
                          <th scope="col" style="width: 92px; text-align: center" title="提货后提交入库审核，审核过账才增加库存">入库</th>
                          <th scope="col" style="width: 168px; text-align: right">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr
                          v-for="item in expandedDetail.items"
                          :key="item.id"
                          :class="{ 'is-cleared': item.remainingQty <= 0, 'is-export-selected': isItemSelected(item) }"
                        >
                          <td style="text-align: center">
                            <input
                              type="checkbox"
                              :checked="isItemSelected(item)"
                              :aria-label="`勾选 ${item.code} 用于导出`"
                              @change="emit('toggleItemSelect', item)"
                            />
                          </td>
                          <td class="tnum po-item-code">{{ item.code }}</td>
                          <td class="po-item-spec" :title="item.spec">
                            {{ item.spec || '—' }}<template v-if="item.unit"> · {{ item.unit }}</template>
                          </td>
                          <!-- 色号（批次号）：同编号不同色号有色差，提货时要对得上 -->
                          <td class="po-item-color tnum" :title="item.colorCode || ''">{{ item.colorCode || '—' }}</td>
                          <td>
                            <div class="po-item-progress">
                              <div class="po-progress-track" :class="`is-${itemState(item)}`">
                                <div
                                  class="po-progress-bar"
                                  :class="[`is-${itemState(item)}`, { 'is-empty': item.pickedQty <= 0 }]"
                                  role="progressbar"
                                  :aria-valuenow="item.pickedQty"
                                  aria-valuemin="0"
                                  :aria-valuemax="item.qty"
                                  :aria-label="`${item.code} 提货进度`"
                                  :style="{ width: `${pickPercent(item.pickedQty, item.qty)}%` }"
                                ></div>
                              </div>
                              <span class="po-item-percent tnum">{{ pickPercent(item.pickedQty, item.qty) }}%</span>
                            </div>
                          </td>
                          <td class="tnum po-cell-right">
                            {{ formatQty(item.qty) }}
                            <span
                              v-if="itemConversion(item.id)"
                              class="spec-conversion"
                              :class="{ 'is-inexact': itemConversion(item.id)!.inexact }"
                              :title="itemConversion(item.id)!.title"
                            >{{ itemConversion(item.id)!.text }}</span>
                          </td>
                          <td class="tnum po-cell-right po-cell-muted">{{ formatQty(item.pickedQty) }}</td>
                          <td class="tnum po-cell-right">
                            <strong :class="item.remainingQty > 0 ? 'po-remaining' : 'po-cell-muted'">
                              {{ formatQty(item.remainingQty) }}
                            </strong>
                          </td>
                          <td class="tnum po-cell-right po-cell-muted">¥{{ formatCurrency(item.price) }}</td>
                          <td
                            class="tnum po-cell-right po-cell-muted"
                            :title="item.feeRate ? `${formatCurrency(item.feeRate)} / ${item.unit || '单位'} × ${formatQty(item.qty)}` : ''"
                          >
                            {{ item.feeAmount ? `¥${formatCurrency(item.feeAmount)}` : '—' }}
                          </td>
                          <td class="tnum po-cell-right">¥{{ formatCurrency(item.subtotal + (item.feeAmount ?? 0)) }}</td>

                          <!-- 入库状态。备货型走「提货 → 提交 → 他人审核过账」，
                               过账才真正增加库存；这一列让状态在明细里就能看见 -->
                          <td style="text-align: center">
                            <span
                              class="po-inbound-pill"
                              :class="`is-${SUBMIT_TONE[item.submitStatus] ?? 'none'}`"
                              :title="inboundHint(item)"
                            >{{ SUBMIT_LABEL[item.submitStatus] ?? '待提交' }}</span>
                            <div
                              v-if="(item.receivedQty ?? 0) > 0 && item.submitStatus !== 2"
                              class="po-inbound-sub tnum"
                              :title="`已入库 ${formatQty(item.receivedQty ?? 0)} / 开单 ${formatQty(item.qty)}`"
                            >已入 {{ formatQty(item.receivedQty ?? 0) }}</div>
                          </td>

                          <td class="po-cell-right">
                            <div class="po-item-actions">
                              <button
                                v-if="item.remainingQty > 0"
                                type="button"
                                class="po-pick-link"
                                :title="`登记 ${item.code} 本次提货`"
                                @click="emit('pickup', item)"
                              >
                                <FluentIcon name="box" :size="13" /> 提货
                              </button>
                              <!-- 提完了也要能翻出流水来撤销，别把这行做成死路 -->
                              <button
                                v-else
                                type="button"
                                class="po-pick-badge is-done is-link"
                                :title="`查看 ${item.code} 的提货记录`"
                                @click="emit('pickup', item)"
                              >
                                已提完
                              </button>

                              <button
                                v-if="canSubmitItem(item)"
                                type="button"
                                class="po-inbound-link"
                                :title="inboundHint(item)"
                                @click="emit('submitInbound', [item])"
                              >
                                <FluentIcon name="arrow-upload" :size="13" /> 提交入库
                              </button>
                              <button
                                v-else-if="canWithdrawItem(item)"
                                type="button"
                                class="po-inbound-link is-muted"
                                :title="`撤回 ${item.code} 的入库申请`"
                                @click="emit('withdrawInbound', [item])"
                              >
                                <FluentIcon name="arrow-undo" :size="13" /> 撤回
                              </button>
                            </div>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <!-- 整单费用挂在单据上，不属于任何编号，单独列在明细下面 -->
                  <div v-if="expandedDetail.fees?.length" class="po-detail-fees">
                    <div class="po-detail-fees-hd">
                      <FluentIcon name="wallet" :size="12" />
                      <span>整单费用</span>
                    </div>
                    <ul class="po-detail-fee-list">
                      <li v-for="fee in expandedDetail.fees" :key="fee.id">
                        <span class="po-detail-fee-name">{{ fee.name }}</span>
                        <span class="tnum po-detail-fee-amount">¥{{ formatCurrency(fee.amount) }}</span>
                        <span v-if="fee.remark" class="po-detail-fee-remark">{{ fee.remark }}</span>
                      </li>
                    </ul>
                    <div class="po-detail-fee-total tnum">
                      货款 ¥{{ formatCurrency(expandedDetail.totalAmount) }}
                      + 费用 ¥{{ formatCurrency(expandedDetail.feeAmount) }}
                      = 应付 <strong>¥{{ formatCurrency(expandedDetail.payableAmount) }}</strong>
                    </div>
                  </div>

                  <div v-if="expandedDetail.remark" class="po-detail-remark">
                    <FluentIcon name="note" :size="12" />
                    <span>{{ expandedDetail.remark }}</span>
                  </div>
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>

    <Pagination
      :total="total"
      :page="page"
      :page-size="pageSize"
      @change="value => emit('page', value)"
      @update:page-size="value => emit('pageSize', value)"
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
