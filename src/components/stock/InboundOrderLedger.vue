<script setup lang="ts">
/**
 * 入库单台账：已经审核过账的采购入库单，以及由它们派生的退货单与红冲记录。
 * 挂在「采购入库」页的「已入库」页签下（原独立的入库单台账页 2026-09-23 并入）。
 *
 * 采购退货必须引用原入库单。退货 / 红冲从单据详情页发起（2026-10-03 台账去掉了操作列，点单号或双击一行进详情）。
 * 入库单、退货单、红冲单**放在同一个列表里**按日期倒序排，每行用「类型」标出是哪一种；
 * 「原单 / 原因」按行自己的单据类型判断，「入库摘要」展示前 2 个商品编号与总项数（悬停看全部明细）。
 * 台账没有汇总指标，所以混排不会让「本月入库」这类口径失真。
 *
 * 搜索框和筛选（单据日期、单据类型）都在父页工具栏上，这里只通过 props 接收：
 * `search` 只在真正提交搜索时变化；`docType` 不传 = 三种单据都看。
 * 卡片、表格、分页脚的样式与库存管理同一套（components/stock/stock-page.css，2026-10-01 统一）。
 */
import { computed, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import Pagination from '../layout/Pagination.vue'
import { getInboundOrdersPaged } from '../../services/stockInboundService'
import { usePagedList } from '../../composables/usePagedList'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import { usePermissions } from '../../composables/usePermissions'
import { useCurrentWarehouse } from '../../composables/useCurrentWarehouse'
import { formatMoney } from '../../utils/money'
import { inboundItemSummaryView, type InboundItemSummaryView } from '../../domain/inboundReview'
import { supplierTypeLabel } from '../../domain/purchasePresentation'
import type {
  InboundDocType,
  StockInboundFilters,
  StockInboundOrder,
} from '../../types'

const props = defineProps<{
  search: string
  docType?: InboundDocType
  dateFrom?: string
  dateTo?: string
  /** 审核时间范围（YYYY-MM-DD） */
  approvedFrom?: string
  approvedTo?: string
}>()
const emit = defineEmits<{
  'open-order': [id: number]
  'go-pending': []
  'clear-filters': []
}>()

const { canViewCost } = usePermissions()
const router = useRouter()

/** 来源单号：备货型采购单号（可点开），调货记录没有单号 */
function sourceTitle(order: StockInboundOrder) {
  return [...order.purchaseOrders.map(item => item.orderNo), ...(order.hasDirectRecords ? ['调货记录'] : [])].join('、')
}
function openPurchaseOrder(id: number) {
  void router.push(`/purchase/orders/${id}`)
}
/** 只列顶栏「当前仓库」的单据 */
const { currentWarehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()

const {
  rows: orders,
  total,
  page,
  pageSize,
  loading,
  filters,
  resultFrom,
  resultTo,
  reload,
  applyFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<StockInboundOrder, StockInboundFilters>({
  defaultFilters: () => ({
    search: props.search, docType: props.docType ?? 'ALL', dateFrom: props.dateFrom, dateTo: props.dateTo,
    approvedFrom: props.approvedFrom, approvedTo: props.approvedTo,
  }),
  defaultPageSize: 25,
  load: params => getInboundOrdersPaged({ ...params, warehouseId: currentWarehouseId.value || undefined }),
})

/** 类型列的标签与说明；入库增加库存，退货和红冲都是扣减 */
const DOC_LABEL: Record<InboundDocType, { label: string; title: string }> = {
  IN: { label: '入库', title: '采购入库单 · 审核通过后产生，库存已增加' },
  RETURN: { label: '退货', title: '采购退货单 · 退回给供应商，库存扣减' },
  REVERSAL: { label: '红冲', title: '红冲记录 · 整单作废的更正，库存反向扣回' },
}

/** 有没有生效的筛选：空状态据此说「没有匹配」还是「暂无入库单」 */
const hasFilters = computed(() => Boolean(
  props.search || props.docType || props.dateFrom || props.dateTo || props.approvedFrom || props.approvedTo,
))

// 搜索词和各个筛选任一变化都重新查，回到第一页
watch(
  () => [props.search, props.docType, props.dateFrom, props.dateTo, props.approvedFrom, props.approvedTo] as const,
  ([search, docType, dateFrom, dateTo, approvedFrom, approvedTo]) => {
    filters.value.search = search
    filters.value.docType = docType ?? 'ALL'
    filters.value.dateFrom = dateFrom
    filters.value.dateTo = dateTo
    filters.value.approvedFrom = approvedFrom
    filters.value.approvedTo = approvedTo
    void applyFilters()
  },
)

function approvedTime(order: StockInboundOrder) {
  return order.approvedAt ? order.approvedAt.slice(5, 16) : ''
}
function reasonTitle(order: StockInboundOrder) {
  return [order.sourceOrderNo, order.reason].filter(Boolean).join(' · ') || undefined
}
function approvedTitle(order: StockInboundOrder) {
  return [order.approvedByName, approvedTime(order)].filter(Boolean).join(' ') || undefined
}
const EMPTY_ITEM_SUMMARY: InboundItemSummaryView = { codes: '', countText: '', truncated: false, title: '' }
const itemSummaryById = computed(() => new Map(orders.value.map(order => [order.id, inboundItemSummaryView(order)])))
function itemSummary(order: StockInboundOrder): InboundItemSummaryView {
  return itemSummaryById.value.get(order.id) ?? EMPTY_ITEM_SUMMARY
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

onMounted(async () => {
  await ensureCurrentWarehouse()
  void reload()
})
watch(currentWarehouseId, () => { void applyFilters() })
useDataSyncRefresh(['stock'], async () => { await reload({ silent: true }) })

defineExpose({ reload })
</script>

<template>
  <div class="inbound-ledger">
    <section class="sk-card" aria-label="入库单台账">
      <header class="sk-card-head">
        <h2 class="sk-card-title">入库单台账</h2>
        <span class="sk-count">
          第 <strong>{{ resultFrom }}–{{ resultTo }}</strong> 张 / 共 {{ total }} 张
        </span>
      </header>

      <div class="sk-scroll">
        <div v-if="loading" class="sk-empty">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载...</span>
        </div>

        <div v-else-if="orders.length === 0" class="sk-empty">
          <FluentIcon :name="hasFilters ? 'search' : 'box'" :size="32" class="empty-icon" />
          <template v-if="hasFilters">
            <strong>没有匹配的单据</strong>
            <button type="button" class="sk-clear" @click="emit('clear-filters')">清除筛选</button>
          </template>
          <template v-else>
            <strong>暂无入库单</strong>
            <Button size="small" class="empty-act" @click="emit('go-pending')">
              <FluentIcon name="clipboard-list" :size="14" />
              <span>去待审核</span>
            </Button>
          </template>
        </div>

        <table v-else class="sk-table ledger-table">
          <thead>
            <tr>
              <th style="width: 108px">日期</th>
              <th style="width: 250px">单号</th>
              <th style="width: 220px">供应商</th>
              <th style="width: 232px">入库摘要</th>
              <th style="width: 200px" title="入库的货来自哪张采购单；调货记录没有单号">来源</th>
              <th class="num" style="width: 60px">差异</th>
              <th>原单 / 原因</th>
              <th v-if="canViewCost" class="num" style="width: 104px">入库成本</th>
              <th style="width: 180px">审核</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="order in orders" :key="order.id"
              tabindex="0"
              class="is-row" :class="{ 'is-muted': order.reversedById > 0 }"
              @dblclick="emit('open-order', order.id)"
              @keydown.enter="emit('open-order', order.id)"
            >
              <td class="tnum muted nowrap">{{ order.date }}</td>
              <td class="strong tnum">
                <span class="order-cell">
                  <span class="pill pill--plain pill--type" :class="`pill--${order.docType.toLowerCase()}`" :title="DOC_LABEL[order.docType].title">
                    {{ DOC_LABEL[order.docType].label }}
                  </span>
                  <button type="button" class="order-no ellipsis" :title="order.orderNo" @click.stop="emit('open-order', order.id)">{{ order.orderNo }}</button>
                  <span v-if="order.reversedById > 0" class="pill pill--plain pill--reject" :title="`被 ${order.reversedByNo} 红冲`">
                    已红冲
                  </span>
                </span>
              </td>
              <td :title="order.supplierName || undefined">
                <span v-if="order.supplierName" class="supplier-cell">
                  <span class="supplier-ava" :class="`supplier-ava--${supplierAvatarIndex(order.supplierId, order.supplierName)}`">
                    {{ supplierInitial(order.supplierName) }}
                  </span>
                  <span class="supplier-name">{{ order.supplierName }}</span>
                  <span v-if="order.supplierType" class="supplier-kind">{{ supplierTypeLabel(order.supplierType) }}</span>
                </span>
                <span v-else class="muted">—</span>
              </td>
              <td :title="itemSummary(order).title || undefined">
                <span v-if="itemSummary(order).countText" class="goods-cell">
                  <span v-if="itemSummary(order).codes" class="goods-codes tnum">{{ itemSummary(order).codes }}</span>
                  <span class="goods-count tnum" :class="{ 'is-gap': itemSummary(order).codes && !itemSummary(order).truncated }">{{ itemSummary(order).countText }}</span>
                </span>
                <span v-else class="muted">—</span>
              </td>
              <td class="ellipsis" :title="sourceTitle(order) || undefined">
                <template v-if="order.purchaseOrders.length">
                  <button type="button" class="order-no src-po" title="打开这张采购单" @click.stop="openPurchaseOrder(order.purchaseOrders[0].id)">
                    {{ order.purchaseOrders[0].orderNo }}
                  </button>
                  <span v-if="order.purchaseOrders.length > 1" class="muted"> 等 {{ order.purchaseOrders.length }} 张</span>
                  <span v-if="order.hasDirectRecords" class="muted"> · 含调货</span>
                </template>
                <span v-else-if="order.hasDirectRecords" class="muted">调货记录</span>
                <span v-else class="muted">—</span>
              </td>
              <td class="num" :class="{ 'is-diff': order.diffQty !== 0, muted: order.diffQty === 0 }">
                {{ order.diffQty === 0 ? '—' : order.diffQty }}
              </td>
              <td class="ellipsis" :title="order.docType === 'IN' ? undefined : reasonTitle(order)">
                <span v-if="order.docType === 'IN'" class="muted">—</span>
                <template v-else>
                  <span class="tnum src-no">{{ order.sourceOrderNo || '—' }}</span>
                  <span v-if="order.reason" class="src-reason">{{ order.reason }}</span>
                </template>
              </td>
              <td v-if="canViewCost" class="num">
                {{ order.totalCost == null ? '—' : `¥${formatMoney(order.totalCost)}` }}
              </td>
              <td class="ellipsis" :title="approvedTitle(order)">
                <span>{{ order.approvedByName || '—' }}</span>
                <span class="tnum muted approved-at">{{ approvedTime(order) }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <Pagination
        class="il-pagination"
        :total="total" :page="page" :page-size="pageSize"
        @change="onPageChange" @update:page-size="onPageSizeChange"
      />
    </section>
  </div>
</template>

<style scoped src="./stock-page.css"></style>
<style scoped>
.inbound-ledger { flex: 1; min-height: 0; display: flex; flex-direction: column; }

.empty-icon { color: var(--fui-text-disabled); }
.empty-act { margin-top: 8px; gap: 6px; }

/* 列宽是定死的：窗口再窄也不能把「供应商」「原单 / 原因」「入库摘要」挤没，宁可横向滚动 */
.ledger-table { min-width: 1480px; table-layout: fixed; }
.ledger-table thead th:first-child,
.ledger-table tbody td:first-child { padding-left: 16px; }
.ledger-table thead th:last-child,
.ledger-table tbody td:last-child { padding-right: 16px; }
.ledger-table tbody td { white-space: nowrap; overflow: hidden; }
.ledger-table tbody tr:last-child td { border-bottom: none; }
.ledger-table .is-diff { color: var(--fui-warning-fg); font-weight: 600; }
.ledger-table tbody tr.is-muted td,
.ledger-table tbody tr.is-muted .strong,
.ledger-table tbody tr.is-muted .supplier-name,
.ledger-table tbody tr.is-muted .is-diff { color: var(--fui-text-3); font-weight: 400; }
.ledger-table tbody tr.is-muted .order-no { color: var(--fui-text-2); font-weight: 500; }
.sk-card > .pg-bar.il-pagination { padding: 6px 16px; }

.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nowrap { white-space: nowrap; }
.approved-at { margin-left: 6px; font-size: var(--fui-fs-sm); }
.goods-cell { display: flex; align-items: baseline; min-width: 0; }
.goods-codes { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.goods-count { flex: 0 0 auto; white-space: nowrap; color: var(--fui-text-3); }
.goods-count.is-gap { margin-left: 4px; }

.order-cell { display: flex; align-items: center; gap: 6px; min-width: 0; }
.order-no {
  min-width: 0; border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: var(--fui-font-number); font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-brand);
}
.order-no:hover { text-decoration: underline; }
.src-po { font-size: var(--fui-fs-sm); font-weight: 500; }

/* 供货商：彩色首字头像 + 名称 + 柔和类型文字（与进货管理页一致） */
.supplier-cell {
  display: inline-flex; align-items: center; gap: 8px;
  min-width: 0; max-width: 100%; vertical-align: middle;
}
.supplier-ava {
  width: 22px; height: 22px; border-radius: var(--fui-radius-md); flex-shrink: 0;
  font-size: var(--fui-fs-xs); font-weight: 600;
  display: inline-flex; align-items: center; justify-content: center;
}
.supplier-ava--0 {
  background-color: color-mix(in srgb, var(--fui-chart-1) 14%, var(--fui-neutral-bg-1));
  color: var(--fui-chart-1);
}
.supplier-ava--1 {
  background-color: color-mix(in srgb, var(--fui-chart-3) 14%, var(--fui-neutral-bg-1));
  color: var(--fui-chart-3);
}
.supplier-ava--2 {
  background-color: color-mix(in srgb, var(--fui-chart-2) 14%, var(--fui-neutral-bg-1));
  color: var(--fui-chart-2);
}
.supplier-ava--3 {
  background-color: color-mix(in srgb, var(--fui-chart-7) 14%, var(--fui-neutral-bg-1));
  color: var(--fui-chart-7);
}
.supplier-ava--4 {
  background-color: color-mix(in srgb, var(--fui-chart-5) 14%, var(--fui-neutral-bg-1));
  color: var(--fui-chart-5);
}
.supplier-name {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--fui-text-1); font-weight: 500;
}
.supplier-kind { flex-shrink: 0; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }

.src-no { font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.src-reason {
  margin-left: 6px; padding: 0 6px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: var(--fui-fs-xs); white-space: nowrap;
}

/* 沿用 stock-page.css 的 .pill（20px 高、--fui-radius-full），去掉外边框，只配间距与单据语义色 */
.pill--type,
.pill--reject { flex: none; padding: 0 6px; border: none; }
.pill--reject { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
/* 类型标签放在单号前面：入库蓝、退货橙、红冲红 */
.pill--in { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.pill--return { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.pill--reversal { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

.spin { animation: ledger-spin 1s linear infinite; }
@keyframes ledger-spin { to { transform: rotate(360deg); } }
</style>
