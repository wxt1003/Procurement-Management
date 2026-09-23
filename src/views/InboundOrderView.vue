<script setup lang="ts">
/**
 * 入库单台账：已经审核过账的采购入库单，以及由它们派生的退货单与红冲记录。
 *
 * **这个页面补的是 M2 的一个缺口**——入库单从审核通过那一刻起就存在，
 * 但此前全项目没有任何界面能看到它们，查一次入库记录只能去翻库存流水。
 * 采购退货必须引用原入库单，所以这里同时也是 M4 采购侧的入口。
 *
 * 三种单据分页签，理由同销售侧：混在一张表里会让「本月入库」这类口径失真。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import SearchBox from '../components/common/SearchBox.vue'
import Pagination from '../components/layout/Pagination.vue'
import PurchaseReturnModal from '../components/stock/PurchaseReturnModal.vue'
import ReversalConfirmModal from '../components/common/ReversalConfirmModal.vue'
import {
  getInboundOrder,
  getInboundOrdersPaged,
  previewInboundReversal,
  reverseInboundOrder,
} from '../services/stockInboundService'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useAppToast } from '../composables/useAppToast'
import type {
  InboundDocType,
  InboundReversalPreview,
  StockInboundFilters,
  StockInboundOrder,
} from '../types'

const appToast = useAppToast()
const { canCreateOutbound, has } = usePermissions()

const canReverse = computed(() => has('stock.reverse'))

const detailOrder = ref<StockInboundOrder | null>(null)
const detailVisible = ref(false)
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
  hasFilters,
  reload,
  applyFilters,
  resetFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<StockInboundOrder, StockInboundFilters>({
  defaultFilters: () => ({ search: '', docType: 'IN' }),
  defaultPageSize: 30,
  load: params => getInboundOrdersPaged(params),
})

const DOC_TABS: Array<{ value: InboundDocType; label: string; icon: string; desc: string }> = [
  { value: 'IN', label: '采购入库单', icon: 'box', desc: '审核通过后产生 · 库存已增加' },
  { value: 'RETURN', label: '采购退货单', icon: 'arrow-undo', desc: '退回给供应商 · 库存扣减' },
  { value: 'REVERSAL', label: '红冲记录', icon: 'dismiss-circle', desc: '整单作废的更正 · 库存反向扣回' },
]

const activeDocType = computed(() => (filters.value.docType ?? 'IN') as InboundDocType)
const activeTab = computed(() => DOC_TABS.find(tab => tab.value === activeDocType.value) ?? DOC_TABS[0])

function switchDocType(value: InboundDocType) {
  if (filters.value.docType === value) return
  filters.value.docType = value
  applyFilters()
}

async function openDetail(order: StockInboundOrder) {
  detailOrder.value = await getInboundOrder(order.id)
  detailVisible.value = true
}

/* ── 采购退货 ───────────────────────────────────────────────── */

function openReturn(order: StockInboundOrder) {
  returnSource.value = order
  returnVisible.value = true
}

async function onReturnSaved() {
  returnVisible.value = false
  // 退货单已经过账了，切到退货页签让人看见结果
  filters.value.docType = 'RETURN'
  await applyFilters()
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

/* 带着 ?open=<入库单 id> 过来（待入库审核页的入库回执、今日已入库）时直接打开详情 */
const route = useRoute()
const router = useRouter()
function consumeOpenQuery() {
  const id = Number(route.query.open)
  if (!(id > 0)) return
  void router.replace({ query: { ...route.query, open: undefined } })
  void openDetail({ id } as StockInboundOrder)
}
watch(() => route.query.open, consumeOpenQuery)

onMounted(() => {
  void reload()
  consumeOpenQuery()
})
useDataSyncRefresh(['stock'], async () => { await reload({ silent: true }) })
</script>

<template>
  <div class="fui-inbound-workspace">
    <header class="page-bar">
      <div class="page-heading">
        <h1>入库单台账</h1>
        <p class="heading-desc">已过账的采购入库单 · 退货与红冲的入口</p>
      </div>
    </header>

    <nav class="doc-tabs">
      <button
        v-for="tab in DOC_TABS" :key="tab.value"
        type="button" class="doc-tab"
        :class="{ active: activeDocType === tab.value }"
        @click="switchDocType(tab.value)"
      >
        <FluentIcon :name="tab.icon" :size="14" />
        <span>{{ tab.label }}</span>
      </button>
      <span class="doc-tab-desc">{{ activeTab.desc }}</span>
    </nav>

    <div class="fui-toolbar-row">
      <section class="fui-filter-card">
        <SearchBox
          v-model="filters.search"
          placeholder="搜索单号 / 供应商..."
          :debounce="300" @search="applyFilters"
        />
        <button v-if="hasFilters" type="button" class="clear-filter-btn" @click="resetFilters">
          <FluentIcon name="filter-dismiss" :size="13" />
          <span>重置筛选</span>
        </button>
      </section>

      <section class="fui-action-card">
        <Button size="small" severity="secondary" outlined @click="$router.push('/stock-inbound')">
          <FluentIcon name="clipboard-list" :size="14" />
          <span>待入库审核</span>
        </Button>
        <Button size="small" severity="secondary" outlined @click="$router.push('/stock')">
          <FluentIcon name="box" :size="14" />
          <span>库存台账</span>
        </Button>
      </section>
    </div>

    <section class="fui-list-card">
      <header class="fui-list-header">
        <div>
          <h2 class="fui-header-title">{{ activeTab.label }}</h2>
          <p class="fui-header-subtitle">双击行查看明细 · 入库单一经过账即不可修改</p>
        </div>
        <span class="fui-count-display">
          显示 <strong>{{ resultFrom }} - {{ resultTo }}</strong> / {{ total }} 张
        </span>
      </header>

      <div class="fui-table-scroll">
        <div v-if="loading" class="fui-empty-state">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载...</span>
        </div>

        <div v-else-if="orders.length === 0" class="fui-empty-state">
          <FluentIcon :name="activeTab.icon" :size="32" />
          <template v-if="activeDocType === 'IN'">
            <strong>暂无入库单</strong>
            <span>入库单在「待入库审核」里审核通过后自动产生</span>
            <Button size="small" class="fui-btn-primary mt-2" @click="$router.push('/stock-inbound')">
              <FluentIcon name="clipboard-list" :size="14" />
              <span>去待入库审核</span>
            </Button>
          </template>
          <template v-else-if="activeDocType === 'RETURN'">
            <strong>还没有采购退货单</strong>
            <span>退货不能凭空开——到「采购入库单」页签找到原单，点那一行的「退货」</span>
          </template>
          <template v-else>
            <strong>还没有红冲记录</strong>
            <span>红冲用于整单作废审错的入库单</span>
          </template>
        </div>

        <table v-else class="fui-inbound-table">
          <thead>
            <tr>
              <th style="width: 170px">单号</th>
              <th style="width: 96px">日期</th>
              <th>供应商</th>
              <th v-if="activeDocType !== 'IN'" style="width: 170px">原单 / 原因</th>
              <th class="num" style="width: 64px">行数</th>
              <th class="num" style="width: 92px">数量</th>
              <th class="num" style="width: 82px">差异</th>
              <th style="width: 92px">审核人</th>
              <th class="ctr" style="width: 200px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="order in orders" :key="order.id" @dblclick="openDetail(order)">
              <td class="strong tnum">
                {{ order.orderNo }}
                <span v-if="order.reversedById > 0" class="pill pill--reject" :title="`被 ${order.reversedByNo} 红冲`">
                  已红冲
                </span>
              </td>
              <td class="tnum muted">{{ order.date }}</td>
              <td class="ellipsis" :title="order.supplierName">{{ order.supplierName || '—' }}</td>
              <td v-if="activeDocType !== 'IN'" class="ellipsis">
                <span class="tnum src-no">{{ order.sourceOrderNo || '—' }}</span>
                <span v-if="order.reason" class="src-reason">{{ order.reason }}</span>
              </td>
              <td class="num">{{ order.itemCount }}</td>
              <td class="num" :class="activeDocType === 'IN' ? 'is-in' : 'is-out'">
                {{ activeDocType === 'IN' ? '+' : '−' }}{{ order.totalQty }}
              </td>
              <td class="num" :class="{ 'is-out': order.diffQty < 0, muted: order.diffQty === 0 }">
                {{ order.diffQty === 0 ? '—' : order.diffQty }}
              </td>
              <td class="muted">{{ order.approvedByName || '—' }}</td>
              <td class="ctr">
                <div class="fui-row-actions">
                  <Button text size="small" @click.stop="openDetail(order)">
                    <FluentIcon name="eye" :size="13" />
                    <span>查看</span>
                  </Button>
                  <Button
                    v-if="activeDocType === 'IN' && order.reversedById === 0"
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
                    v-if="activeDocType === 'IN' && order.reversedById === 0"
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

      <footer class="fui-pagination-wrap">
        <Pagination
          :total="total" :page="page" :page-size="pageSize"
          @change="onPageChange" @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>

    <div class="fui-footnote">
      <strong>退货还是红冲？</strong>
      「货真的进过库又退回去了」→ 退货，产生新流水、可部分退；
      「这张单从头到尾就是个错误」→ 红冲，整单反向冲销、原单永久只读。
      用错不会算错库存，但会让采购统计失真。
    </div>
  </div>

  <!-- 明细抽屉：入库单的全貌用只读表格展示即可，没有可编辑的东西 -->
  <div v-if="detailVisible && detailOrder" class="fui-drawer-mask" @click.self="detailVisible = false">
    <aside class="fui-drawer">
      <header class="fui-drawer-head">
        <div>
          <div class="fui-drawer-title">{{ detailOrder.orderNo }}</div>
          <div class="fui-drawer-sub">
            {{ detailOrder.date }} · {{ detailOrder.supplierName }} · {{ detailOrder.warehouseName }}
          </div>
        </div>
        <button type="button" class="fui-drawer-close" @click="detailVisible = false">
          <FluentIcon name="dismiss" :size="16" />
        </button>
      </header>

      <div v-if="detailOrder.sourceOrderNo || detailOrder.reversedByNo" class="fui-drawer-links">
        <span v-if="detailOrder.sourceOrderNo" class="link-chip">
          <FluentIcon name="link" :size="11" /> 原单 {{ detailOrder.sourceOrderNo }}
        </span>
        <span v-if="detailOrder.reversedByNo" class="link-chip is-danger">
          <FluentIcon name="arrow-undo" :size="11" /> 已被 {{ detailOrder.reversedByNo }} 红冲
        </span>
        <span v-if="detailOrder.reason" class="link-chip">{{ detailOrder.reason }}</span>
      </div>

      <div class="fui-drawer-body">
        <table class="fui-inbound-table">
          <thead>
            <tr>
              <th style="width: 104px">编号</th>
              <th style="width: 88px">规格</th>
              <th class="ctr" style="width: 70px">色号</th>
              <th class="num" style="width: 76px">开单量</th>
              <th class="num" style="width: 76px">实收</th>
              <th class="num" style="width: 70px">差异</th>
              <th>差异原因</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in detailOrder.items ?? []" :key="item.id">
              <td class="strong tnum">{{ item.code }}</td>
              <td class="muted">{{ item.spec }}</td>
              <td class="ctr">
                <span class="batch" :class="{ 'batch--df': item.colorCode === 'DF' }">{{ item.colorCode }}</span>
              </td>
              <td class="num muted">{{ item.orderedQty }}</td>
              <td class="num strong">{{ item.receivedQty }}</td>
              <td class="num" :class="{ 'is-out': item.diffQty < 0, 'is-in': item.diffQty > 0, muted: item.diffQty === 0 }">
                {{ item.diffQty === 0 ? '—' : item.diffQty }}
              </td>
              <td class="muted">{{ item.diffReason || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </aside>
  </div>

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
</template>

<style scoped>
.fui-inbound-workspace {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; gap: 14px;
  padding: 0 20px 24px; overflow: hidden;
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

.page-bar {
  min-height: 52px; margin: 0 -20px; padding: 0 20px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  flex: 0 0 auto;
}
.page-heading { display: flex; flex-direction: column; justify-content: center; gap: 2px; }
.page-heading h1 {
  margin: 0; font-size: 16px; font-weight: 600; color: var(--fui-text-1);
  line-height: 1.25; letter-spacing: -0.2px; white-space: nowrap;
}
.heading-desc { margin: 0; font-size: 11.5px; color: var(--fui-text-3); white-space: nowrap; }

.doc-tabs { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.doc-tab {
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 14px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-3);
  font-family: inherit; font-size: 12.5px; cursor: pointer;
  transition: all 0.12s ease; white-space: nowrap;
}
.doc-tab:hover { background: var(--fui-neutral-hover); }
.doc-tab.active {
  background: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
  color: var(--fui-brand); font-weight: 600;
}
.doc-tab-desc { margin-left: 6px; font-size: 11.5px; color: var(--fui-text-3); }

.fui-toolbar-row { display: flex; align-items: center; gap: 12px; flex-shrink: 0; }
.fui-filter-card { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.fui-action-card { flex-shrink: 0; display: flex; align-items: center; gap: 8px; }

.clear-filter-btn {
  display: inline-flex; align-items: center; gap: 5px;
  border: none; background: transparent; padding: 4px 8px;
  border-radius: var(--fui-radius-md); font-family: inherit;
  font-size: 12px; color: var(--fui-brand); cursor: pointer; white-space: nowrap;
}
.clear-filter-btn:hover { background-color: var(--fui-brand-subtle); }

.fui-list-card {
  flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-subtle);
}
.fui-list-header {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 10px 16px; border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2); flex-shrink: 0;
}
.fui-header-title { margin: 0; color: var(--fui-text-1); font-size: 13px; font-weight: 600; line-height: 18px; }
.fui-header-subtitle { margin: 0; color: var(--fui-text-3); font-size: 11px; line-height: 14px; }
.fui-count-display {
  color: var(--fui-text-3); font-size: 12px;
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.fui-count-display strong { color: var(--fui-text-1); font-weight: 600; }

.fui-table-scroll { flex: 1; min-height: 0; overflow: auto; }

.fui-inbound-table { width: 100%; border-collapse: collapse; font-size: 13px; table-layout: fixed; }
.fui-inbound-table thead th {
  position: sticky; top: 0; z-index: 2; padding: 7px 12px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.fui-inbound-table tbody td { padding: 6px 12px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.fui-inbound-table tbody tr { cursor: pointer; transition: background-color 0.12s ease; }
.fui-inbound-table tbody tr:hover { background-color: var(--fui-neutral-hover); }
.fui-inbound-table .num, .fui-inbound-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.fui-inbound-table .ctr, .fui-inbound-table th.ctr { text-align: center; }
.fui-inbound-table .muted { color: var(--fui-text-3); }
.fui-inbound-table .strong { font-weight: 600; color: var(--fui-text-1); }
.fui-inbound-table .is-in { color: var(--fui-success-fg); }
.fui-inbound-table .is-out { color: var(--fui-danger-fg); }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.src-no { font-size: 12px; color: var(--fui-text-2); }
.src-reason {
  margin-left: 6px; padding: 1px 6px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: 10.5px; white-space: nowrap;
}

.fui-row-actions { display: flex; align-items: center; justify-content: center; gap: 2px; }
.fui-row-actions :deep(.p-button) { height: 26px; padding: 0 7px; font-size: 11px; }

.pill {
  display: inline-flex; align-items: center; height: 18px; padding: 0 7px;
  margin-left: 6px;
  border-radius: var(--fui-radius-circular, 9999px);
  font-size: 10.5px; font-weight: 600; white-space: nowrap;
  border: 1px solid transparent;
}
.pill--reject { background: var(--fui-danger-bg); color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }

.fui-empty-state {
  min-height: 260px; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 8px;
  color: var(--fui-text-3); font-size: 13px;
}
.fui-empty-state strong { color: var(--fui-text-1); font-size: 14px; }

.fui-pagination-wrap {
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  padding: 6px 12px; display: flex; justify-content: flex-end;
}

.fui-footnote {
  flex-shrink: 0; font-size: 11.5px; line-height: 1.7; color: var(--fui-text-3);
  padding: 9px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-neutral-bg-2);
}
.fui-footnote strong { color: var(--fui-text-2); }

/* 明细抽屉 */
.fui-drawer-mask {
  position: fixed; inset: 0; z-index: 1200;
  background: rgba(0, 0, 0, 0.32);
  display: flex; justify-content: flex-end;
}
.fui-drawer {
  width: 760px; max-width: 94vw; height: 100%;
  display: flex; flex-direction: column;
  background: var(--fui-neutral-bg-1);
  box-shadow: -8px 0 28px rgba(0, 0, 0, 0.14);
}
.fui-drawer-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 14px 18px; border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2); flex-shrink: 0;
}
.fui-drawer-title {
  font-family: var(--fui-font-number); font-size: 15px; font-weight: 600; color: var(--fui-text-1);
}
.fui-drawer-sub { margin-top: 2px; font-size: 11.5px; color: var(--fui-text-3); }
.fui-drawer-close {
  width: 30px; height: 30px; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: var(--fui-radius-md, 4px);
  background: transparent; color: var(--fui-text-3); cursor: pointer;
}
.fui-drawer-close:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.fui-drawer-links {
  display: flex; flex-wrap: wrap; gap: 6px;
  padding: 10px 18px; border-bottom: 1px solid var(--fui-stroke-subtle);
  flex-shrink: 0;
}
.link-chip {
  display: inline-flex; align-items: center; gap: 4px;
  height: 20px; padding: 0 8px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  font-size: 11px; color: var(--fui-text-2); white-space: nowrap;
}
.link-chip.is-danger {
  background: var(--fui-danger-bg); border-color: var(--fui-danger-stroke); color: var(--fui-danger-fg);
  font-weight: 600;
}
.fui-drawer-body { flex: 1; min-height: 0; overflow: auto; }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.batch {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: var(--fui-font-number); font-size: 10.5px; font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.dark .page-bar,
.dark .fui-list-card,
.dark .fui-list-header,
.dark .fui-pagination-wrap { background-color: var(--fui-neutral-bg-2); border-color: var(--fui-stroke-2); }
.dark .fui-inbound-table thead th { background-color: var(--fui-neutral-bg-2); }

@media (max-width: 1050px) {
  .fui-inbound-workspace { overflow-y: auto; }
  .fui-list-card { min-height: 520px; }
}
</style>
