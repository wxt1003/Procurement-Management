<script setup lang="ts">
/**
 * 入库单台账：已经审核过账的采购入库单，以及由它们派生的退货单与红冲记录。
 * 挂在「采购入库」页的「已入库」页签下（原独立的入库单台账页 2026-09-23 并入）。
 *
 * 采购退货必须引用原入库单，所以这里同时也是 M4 采购侧的入口。
 * 入库单、退货单、红冲单**放在同一个列表里**按日期倒序排，每行用「类型」标出是哪一种；
 * 数量的正负和颜色、「原单 / 原因」、退货 / 红冲按钮都按行自己的单据类型判断。
 * 台账没有汇总指标，所以混排不会让「本月入库」这类口径失真。
 *
 * 搜索框和筛选（单据日期、单据类型）都在父页工具栏上，这里只通过 props 接收：
 * `search` 只在真正提交搜索时变化；`docType` 不传 = 三种单据都看。
 * 卡片、表格、分页脚的样式与库存管理同一套（components/stock/stock-page.css，2026-10-01 统一）。
 */
import { computed, onMounted, ref, watch } from 'vue'
import Button from 'primevue/button'
import Pagination from '../layout/Pagination.vue'
import PurchaseReturnModal from './PurchaseReturnModal.vue'
import ReversalConfirmModal from '../common/ReversalConfirmModal.vue'
import {
  getInboundOrdersPaged,
  previewInboundReversal,
  reverseInboundOrder,
} from '../../services/stockInboundService'
import { usePagedList } from '../../composables/usePagedList'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import { usePermissions } from '../../composables/usePermissions'
import { useAppToast } from '../../composables/useAppToast'
import { formatMoney } from '../../utils/money'
import type {
  InboundDocType,
  InboundReversalPreview,
  StockInboundFilters,
  StockInboundOrder,
} from '../../types'

const props = defineProps<{
  search: string
  docType?: InboundDocType
  dateFrom?: string
  dateTo?: string
}>()
const emit = defineEmits<{
  'open-order': [id: number]
  'go-pending': []
}>()

const appToast = useAppToast()
const { canCreateOutbound, canViewCost, has } = usePermissions()

const canReverse = computed(() => has('stock.reverse'))

const returnVisible = ref(false)
const returnSource = ref<StockInboundOrder | null>(null)
const reversalVisible = ref(false)
const reversalPreview = ref<InboundReversalPreview | null>(null)
const reversalBusy = ref(false)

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
  defaultFilters: () => ({ search: props.search, docType: props.docType ?? 'ALL', dateFrom: props.dateFrom, dateTo: props.dateTo }),
  defaultPageSize: 25,
  load: params => getInboundOrdersPaged(params),
})

/** 类型列的标签与说明；入库增加库存，退货和红冲都是扣减 */
const DOC_LABEL: Record<InboundDocType, { label: string; title: string }> = {
  IN: { label: '入库', title: '采购入库单 · 审核通过后产生，库存已增加' },
  RETURN: { label: '退货', title: '采购退货单 · 退回给供应商，库存扣减' },
  REVERSAL: { label: '红冲', title: '红冲记录 · 整单作废的更正，库存反向扣回' },
}

/** 有没有生效的筛选：空状态据此说「没有匹配」还是「暂无入库单」 */
const hasFilters = computed(() => Boolean(props.search || props.docType || props.dateFrom || props.dateTo))

// 搜索词和三个筛选任一变化都重新查，回到第一页
watch(() => [props.search, props.docType, props.dateFrom, props.dateTo] as const, ([search, docType, dateFrom, dateTo]) => {
  filters.value.search = search
  filters.value.docType = docType ?? 'ALL'
  filters.value.dateFrom = dateFrom
  filters.value.dateTo = dateTo
  void applyFilters()
})

function approvedTime(order: StockInboundOrder) {
  return order.approvedAt ? order.approvedAt.slice(5, 16) : ''
}

/* ── 采购退货 ───────────────────────────────────────────────── */

function openReturn(order: StockInboundOrder) {
  returnSource.value = order
  returnVisible.value = true
}

async function onReturnSaved() {
  returnVisible.value = false
  // 退货单已经过账了，新单按日期排在最前面，刷新就能看见
  await reload()
}

/* ── 红冲 ───────────────────────────────────────────────────── */

/**
 * 先预检再确认。预检会算出每行的当前结存与「冲销后会不会转负」——
 * 货已卖出后再冲销当初的入库单必然打负，这是最容易被忽略的一种。
 */
async function openReversal(order: StockInboundOrder) {
  try {
    reversalPreview.value = await previewInboundReversal(order.id)
    reversalVisible.value = true
  } catch (err) {
    appToast.error('不能红冲这张单', err)
  }
}

async function doReverse(payload: { reason: string; remark: string }) {
  const preview = reversalPreview.value
  if (!preview) return
  reversalBusy.value = true
  try {
    const result = await reverseInboundOrder(preview.order.id, payload)
    reversalVisible.value = false
    if (result.negativeLines.length > 0) {
      appToast.warn(
        `已红冲 ${result.reversal.orderNo}，但库存转负`,
        result.negativeLines
          .map(line => `${line.code}/${line.colorCode} 结存 ${line.balanceQty}`)
          .join('；'),
        8000,
      )
    } else {
      appToast.success('已红冲', `${preview.order.orderNo} → ${result.reversal.orderNo}`, 4000)
    }
    await reload()
  } catch (err) {
    appToast.error('红冲失败', err)
  } finally {
    reversalBusy.value = false
  }
}

onMounted(() => { void reload() })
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
              <th style="width: 232px">单号</th>
              <th style="width: 104px">日期</th>
              <th>供应商</th>
              <th style="width: 150px">原单 / 原因</th>
              <th class="num" style="width: 52px">行数</th>
              <th class="num" style="width: 84px">数量</th>
              <th class="num" style="width: 60px">差异</th>
              <th v-if="canViewCost" class="num" style="width: 104px">入库成本</th>
              <th style="width: 128px">审核</th>
              <!-- 只有入库单那几行有「退货 / 红冲」，其余行只有「查看」，按钮居中，列宽按最全的一行留 -->
              <th class="ctr" style="width: 184px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="order in orders" :key="order.id" class="is-row" @dblclick="emit('open-order', order.id)">
              <td class="strong tnum nowrap">
                <span class="pill pill--plain pill--type" :class="`pill--${order.docType.toLowerCase()}`" :title="DOC_LABEL[order.docType].title">
                  {{ DOC_LABEL[order.docType].label }}
                </span>
                <button type="button" class="order-no" @click.stop="emit('open-order', order.id)">{{ order.orderNo }}</button>
                <span v-if="order.reversedById > 0" class="pill pill--plain pill--reject" :title="`被 ${order.reversedByNo} 红冲`">
                  已红冲
                </span>
              </td>
              <td class="tnum muted nowrap">{{ order.date }}</td>
              <td class="ellipsis" :title="order.supplierName">{{ order.supplierName || '—' }}</td>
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
              <td class="ctr">
                <div class="row-actions">
                  <Button text size="small" @click.stop="emit('open-order', order.id)">
                    <FluentIcon name="eye" :size="13" />
                    <span>查看</span>
                  </Button>
                  <Button
                    v-if="order.docType === 'IN' && order.reversedById === 0"
                    text size="small"
                    :disabled="!canCreateOutbound"
                    :title="canCreateOutbound
                      ? '货真的进过库，退回给供应商 → 退货。可部分退、可多次退'
                      : '需要「开销售出库单」权限——采购退货会扣减库存'"
                    @click.stop="openReturn(order)"
                  >
                    <FluentIcon name="arrow-undo" :size="13" />
                    <span>退货</span>
                  </Button>
                  <Button
                    v-if="order.docType === 'IN' && order.reversedById === 0"
                    text size="small" severity="danger"
                    :disabled="!canReverse"
                    :title="canReverse
                      ? '这张入库单从头到尾就是个错误 → 红冲。只能整单冲，原单从此永久只读'
                      : '需要「红冲单据」权限'"
                    @click.stop="openReversal(order)"
                  >
                    <FluentIcon name="dismiss-circle" :size="13" />
                    <span>红冲</span>
                  </Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="sk-foot">
        <span>
          退货：货进过库又退回去，可部分退 · 红冲：整张单就是错误，整单反向冲销、原单永久只读。用错不会算错库存，但会让采购统计失真
        </span>
        <Pagination
          :total="total" :page="page" :page-size="pageSize"
          @change="onPageChange" @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>

    <PurchaseReturnModal
      :visible="returnVisible"
      :source-order="returnSource"
      @saved="onReturnSaved"
      @close="returnVisible = false"
    />

    <ReversalConfirmModal
      v-if="reversalPreview"
      :visible="reversalVisible"
      kind="inbound"
      :order-no="reversalPreview.order.orderNo"
      :party-name="reversalPreview.order.supplierName"
      :stock-lines="reversalPreview.stockLines"
      :negative-line-count="reversalPreview.negativeLineCount"
      :busy="reversalBusy"
      @confirm="doReverse"
      @close="reversalVisible = false"
    />
  </div>
</template>

<style scoped src="./stock-page.css"></style>
<style scoped>
.inbound-ledger { flex: 1; min-height: 0; display: flex; flex-direction: column; }

/* 列宽是定死的：窗口再窄也不能把「供应商」挤没，宁可横向滚动 */
.ledger-table { min-width: 1180px; table-layout: fixed; }
.ledger-table td { white-space: nowrap; }
.ledger-table .is-in { color: var(--fui-success-fg); }
.ledger-table .is-out { color: var(--fui-danger-fg); }
.ledger-table .is-diff { color: var(--fui-warning-fg); font-weight: 600; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nowrap { white-space: nowrap; }
.approved-at { margin-left: 6px; font-size: 11.5px; }

.order-no {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: var(--fui-font-number); font-size: 13px; font-weight: 600; color: var(--fui-brand);
}
.order-no:hover { text-decoration: underline; }

.src-no { font-size: 12px; color: var(--fui-text-2); }
.src-reason {
  margin-left: 6px; padding: 1px 6px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: 10.5px; white-space: nowrap;
}

.row-actions { display: flex; align-items: center; justify-content: center; gap: 2px; }
/* 按钮文字不折行：列一窄，「查看 / 退货 / 红冲」会被挤成一字一行 */
.row-actions :deep(.p-button) { height: 26px; padding: 0 7px; font-size: 11px; white-space: nowrap; }
.row-actions :deep(.p-button-label), .row-actions :deep(.p-button) span { white-space: nowrap; }

.pill {
  display: inline-flex; align-items: center; height: 18px; padding: 0 7px;
  margin-left: 6px;
  border-radius: var(--fui-radius-circular, 9999px);
  font-size: 10.5px; font-weight: 600; white-space: nowrap;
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
