<script setup lang="ts">
/**
 * 入库单台账：已经审核过账的采购入库单，以及由它们派生的退货单与红冲记录。
 * 挂在「采购入库」页的「已入库」页签下（原独立的入库单台账页 2026-09-23 并入）。
 *
 * 采购退货必须引用原入库单。退货 / 红冲从单据详情页发起（2026-10-03 台账去掉了操作列，点单号或双击一行进详情）。
 * 入库单、退货单、红冲单**放在同一个列表里**按日期倒序排，每行用「类型」标出是哪一种；
 * 数量的正负和颜色、「原单 / 原因」都按行自己的单据类型判断。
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
import { supplierTypeClass, supplierTypeLabel } from '../../domain/purchasePresentation'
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
        <div>
          <h2 class="sk-card-title">入库单台账</h2>
          <p class="sk-card-sub">入库单、采购退货单、红冲记录 · 按日期倒序 · 双击一行打开单据</p>
        </div>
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
          <FluentIcon name="box" :size="32" />
          <template v-if="hasFilters">
            <strong>没有匹配的单据</strong>
            <span>调整筛选条件，或清除筛选后重试</span>
          </template>
          <template v-else>
            <strong>暂无入库单</strong>
            <span>入库单在「待审核」页签审核通过后自动产生；退货、红冲都从入库单那一行发起</span>
            <Button size="small" class="fui-btn-primary mt-2" @click="emit('go-pending')">
              <FluentIcon name="clipboard-list" :size="14" />
              <span>去待审核</span>
            </Button>
          </template>
        </div>

        <table v-else class="sk-table ledger-table">
          <thead>
            <tr>
              <th style="width: 104px">日期</th>
              <th style="width: 220px">供应商</th>
              <th style="width: 250px">单号</th>
              <th style="width: 200px" title="入库的货来自哪张采购单；调货记录没有单号">来源单号</th>
              <th>原单 / 原因</th>
              <th class="num" style="width: 52px">行数</th>
              <th class="num" style="width: 84px">数量</th>
              <th class="num" style="width: 60px">差异</th>
              <th v-if="canViewCost" class="num" style="width: 104px">入库成本</th>
              <th style="width: 176px">审核</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="order in orders" :key="order.id" class="is-row" @dblclick="emit('open-order', order.id)">
              <td class="tnum muted nowrap">{{ order.date }}</td>
              <td :title="order.supplierName">
                <span class="supplier-cell">
                  <span v-if="order.supplierType" class="supplier-kind" :class="supplierTypeClass(order.supplierType)">
                    {{ supplierTypeLabel(order.supplierType) }}
                  </span>
                  <span class="supplier-name">{{ order.supplierName || '—' }}</span>
                </span>
              </td>
              <td class="strong tnum nowrap">
                <span class="pill pill--plain pill--type" :class="`pill--${order.docType.toLowerCase()}`" :title="DOC_LABEL[order.docType].title">
                  {{ DOC_LABEL[order.docType].label }}
                </span>
                <button type="button" class="order-no" @click.stop="emit('open-order', order.id)">{{ order.orderNo }}</button>
                <span v-if="order.reversedById > 0" class="pill pill--plain pill--reject" :title="`被 ${order.reversedByNo} 红冲`">
                  已红冲
                </span>
              </td>
              <td class="ellipsis" :title="sourceTitle(order)">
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
              <td class="ellipsis">
                <span v-if="order.docType === 'IN'" class="muted">—</span>
                <template v-else>
                  <span class="tnum src-no">{{ order.sourceOrderNo || '—' }}</span>
                  <span v-if="order.reason" class="src-reason">{{ order.reason }}</span>
                </template>
              </td>
              <td class="num">{{ order.itemCount }}</td>
              <td class="num" :class="order.docType === 'IN' ? 'is-in' : 'is-out'">
                {{ order.docType === 'IN' ? '+' : '−' }}{{ order.totalQty.toLocaleString() }}
              </td>
              <td class="num" :class="{ 'is-diff': order.diffQty !== 0, muted: order.diffQty === 0 }">
                {{ order.diffQty === 0 ? '—' : order.diffQty }}
              </td>
              <td v-if="canViewCost" class="num">
                {{ order.totalCost == null ? '—' : `¥${formatMoney(order.totalCost)}` }}
              </td>
              <td class="ellipsis">
                <span>{{ order.approvedByName || '—' }}</span>
                <span class="tnum muted approved-at">{{ approvedTime(order) }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="sk-foot">
        <span>
          退货、红冲在单据详情里发起（点单号或双击一行）。退货：货进过库又退回去，可部分退 · 红冲：整张单就是错误，整单反向冲销、原单永久只读
        </span>
        <Pagination
          :total="total" :page="page" :page-size="pageSize"
          @change="onPageChange" @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>
  </div>
</template>

<style scoped src="./stock-page.css"></style>
<style scoped>
.inbound-ledger { flex: 1; min-height: 0; display: flex; flex-direction: column; }

/* 列宽是定死的：窗口再窄也不能把「供应商」挤没，宁可横向滚动 */
.ledger-table { min-width: 1300px; table-layout: fixed; }
.ledger-table td { white-space: nowrap; }
.ledger-table .is-in { color: var(--fui-success-fg); }
.ledger-table .is-out { color: var(--fui-danger-fg); }
.ledger-table .is-diff { color: var(--fui-warning-fg); font-weight: 600; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nowrap { white-space: nowrap; }
.approved-at { margin-left: 6px; font-size: var(--fui-fs-sm); }

.order-no {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: var(--fui-font-number); font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-brand);
}
.order-no:hover { text-decoration: underline; }
.src-po { font-size: var(--fui-fs-sm); font-weight: 500; }

/* 供应商：类型胶囊 + 名称（名称过长省略，胶囊不压缩）。胶囊配色和进货管理页同一套 */
.supplier-cell { display: flex; align-items: center; gap: 6px; min-width: 0; }
.supplier-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.supplier-kind {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  height: 20px; padding: 0 6px; box-sizing: border-box;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-full, 9999px);
  font-size: var(--fui-fs-xs); font-weight: 600; line-height: 1; white-space: nowrap;
}
.supplier-type-default { background: var(--fui-neutral-bg-4); color: var(--fui-text-3); }
.supplier-type-0 { background: var(--fui-info-bg); color: var(--fui-info-fg); }
.supplier-type-1 { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.supplier-type-2 { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.supplier-type-3 { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.supplier-type-4 { background: var(--fui-brand-subtle); color: var(--fui-brand-foreground); }
.supplier-type-5 { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.supplier-type-6 { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.supplier-type-7 { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.supplier-type-8 { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.supplier-type-9 { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }

.src-no { font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.src-reason {
  margin-left: 6px; padding: 0 6px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: var(--fui-fs-xs); white-space: nowrap;
}

.pill {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px;
  margin-left: 6px;
  border-radius: var(--fui-radius-circular, 9999px);
  font-size: var(--fui-fs-xs); font-weight: 600; white-space: nowrap;
  border: 1px solid transparent;
}
.pill--reject { background: var(--fui-danger-bg); color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }
/* 类型标签放在单号前面：入库蓝、退货橙、红冲红 */
.pill--type { margin: 0 8px 0 0; }
.pill--in { background: var(--fui-brand-subtle); color: var(--fui-brand); border-color: var(--fui-brand-border); }
.pill--return { background: var(--fui-warning-bg); color: var(--fui-warning-fg); border-color: var(--fui-warning-stroke); }
.pill--reversal { background: var(--fui-danger-bg); color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }

.spin { animation: ledger-spin 1s linear infinite; }
@keyframes ledger-spin { to { transform: rotate(360deg); } }
</style>
