<script setup lang="ts">
/**
 * 入库单台账：已经审核过账的采购入库单，以及由它们派生的退货单与红冲记录。
 * 挂在「采购入库」页的「已入库」页签下（原独立的入库单台账页 2026-09-23 并入）。
 *
 * 采购退货必须引用原入库单，所以这里同时也是 M4 采购侧的入口。
 * 三种单据分二级页签，理由同销售侧：混在一张表里会让「本月入库」这类口径失真。
 *
 * 搜索框在父页工具栏上，`search` 只在真正提交搜索时变化；单据类型是 v-model，
 * 父页要能从 URL（?doc=）指定，退货过账后这里也要切到退货页签。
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

const props = defineProps<{ search: string }>()
const docType = defineModel<InboundDocType>('docType', { default: 'IN' })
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
  defaultFilters: () => ({ search: props.search, docType: docType.value }),
  defaultPageSize: 25,
  load: params => getInboundOrdersPaged(params),
})

const DOC_TABS: Array<{ value: InboundDocType; label: string; icon: string; desc: string }> = [
  { value: 'IN', label: '采购入库单', icon: 'box', desc: '审核通过后产生 · 库存已增加' },
  { value: 'RETURN', label: '采购退货单', icon: 'arrow-undo', desc: '退回给供应商 · 库存扣减' },
  { value: 'REVERSAL', label: '红冲记录', icon: 'dismiss-circle', desc: '整单作废的更正 · 库存反向扣回' },
]

const activeTab = computed(() => DOC_TABS.find(tab => tab.value === docType.value) ?? DOC_TABS[0])

watch(docType, value => {
  if (filters.value.docType === value) return
  filters.value.docType = value
  void applyFilters()
})
watch(() => props.search, value => {
  filters.value.search = value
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
  // 退货单已经过账了，切到退货页签让人看见结果
  if (docType.value === 'RETURN') await reload()
  else docType.value = 'RETURN'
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
    <section class="ledger-card">
      <header class="ledger-head">
        <nav class="doc-tabs">
          <button
            v-for="tab in DOC_TABS" :key="tab.value"
            type="button" class="doc-tab"
            :class="{ active: docType === tab.value }"
            @click="docType = tab.value"
          >
            <FluentIcon :name="tab.icon" :size="13" />
            <span>{{ tab.label }}</span>
          </button>
          <span class="doc-tab-desc">{{ activeTab.desc }}</span>
        </nav>
        <span class="count tnum">
          显示 <strong>{{ resultFrom }} - {{ resultTo }}</strong> / {{ total }} 张
        </span>
      </header>

      <div class="ledger-scroll">
        <div v-if="loading" class="ledger-empty">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载...</span>
        </div>

        <div v-else-if="orders.length === 0" class="ledger-empty">
          <FluentIcon :name="activeTab.icon" :size="32" />
          <template v-if="search">
            <strong>没有匹配的单据</strong>
          </template>
          <template v-else-if="docType === 'IN'">
            <strong>暂无入库单</strong>
            <span>入库单在「待审核」页签审核通过后自动产生</span>
            <Button size="small" class="fui-btn-primary mt-2" @click="emit('go-pending')">
              <FluentIcon name="clipboard-list" :size="14" />
              <span>去待审核</span>
            </Button>
          </template>
          <template v-else-if="docType === 'RETURN'">
            <strong>还没有采购退货单</strong>
            <span>退货不能凭空开——到「采购入库单」里找到原单，点那一行的「退货」</span>
          </template>
          <template v-else>
            <strong>还没有红冲记录</strong>
            <span>红冲用于整单作废审错的入库单</span>
          </template>
        </div>

        <table v-else class="ledger-table">
          <thead>
            <tr>
              <th style="width: 210px">单号</th>
              <th style="width: 116px">日期</th>
              <th>供应商</th>
              <th v-if="docType !== 'IN'" style="width: 170px">原单 / 原因</th>
              <th class="num" style="width: 64px">行数</th>
              <th class="num" style="width: 92px">数量</th>
              <th class="num" style="width: 72px">差异</th>
              <th v-if="canViewCost" class="num" style="width: 112px">入库成本</th>
              <th style="width: 150px">审核</th>
              <!-- 只有入库单有「退货 / 红冲」，另外两种只有「查看」，不用留那么宽 -->
              <th class="ctr" :style="{ width: docType === 'IN' ? '216px' : '100px' }">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="order in orders" :key="order.id" @dblclick="emit('open-order', order.id)">
              <td class="strong tnum nowrap">
                <button type="button" class="order-no" @click.stop="emit('open-order', order.id)">{{ order.orderNo }}</button>
                <span v-if="order.reversedById > 0" class="pill pill--reject" :title="`被 ${order.reversedByNo} 红冲`">
                  已红冲
                </span>
              </td>
              <td class="tnum muted nowrap">{{ order.date }}</td>
              <td class="ellipsis" :title="order.supplierName">{{ order.supplierName || '—' }}</td>
              <td v-if="docType !== 'IN'" class="ellipsis">
                <span class="tnum src-no">{{ order.sourceOrderNo || '—' }}</span>
                <span v-if="order.reason" class="src-reason">{{ order.reason }}</span>
              </td>
              <td class="num">{{ order.itemCount }}</td>
              <td class="num" :class="docType === 'IN' ? 'is-in' : 'is-out'">
                {{ docType === 'IN' ? '+' : '−' }}{{ order.totalQty.toLocaleString() }}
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
                    v-if="docType === 'IN' && order.reversedById === 0"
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
                    v-if="docType === 'IN' && order.reversedById === 0"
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

      <footer class="ledger-foot">
        <Pagination
          :total="total" :page="page" :page-size="pageSize"
          @change="onPageChange" @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>

    <p class="ledger-note">
      <strong>退货还是红冲？</strong>
      「货真的进过库又退回去了」→ 退货，产生新流水、可部分退；
      「这张单从头到尾就是个错误」→ 红冲，整单反向冲销、原单永久只读。
      用错不会算错库存，但会让采购统计失真。
    </p>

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

<style scoped>
.inbound-ledger { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }

.ledger-card {
  flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-subtle);
}
.ledger-head {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 8px 12px; border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2); flex-shrink: 0;
}
.count { color: var(--fui-text-3); font-size: 12px; white-space: nowrap; }
.count strong { color: var(--fui-text-1); font-weight: 600; }

.doc-tabs { display: flex; align-items: center; gap: 6px; min-width: 0; }
.doc-tab {
  display: inline-flex; align-items: center; gap: 6px;
  height: 28px; padding: 0 12px;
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
.doc-tab-desc {
  margin-left: 6px; font-size: 11.5px; color: var(--fui-text-3);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

.ledger-scroll { flex: 1; min-height: 0; overflow: auto; }

.ledger-table { width: 100%; border-collapse: collapse; font-size: 13px; table-layout: fixed; }
.ledger-table thead th {
  position: sticky; top: 0; z-index: 2; padding: 7px 12px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.ledger-table tbody td { padding: 6px 12px; border-bottom: 1px solid var(--fui-stroke-subtle); color: var(--fui-text-2); }
.ledger-table tbody tr { cursor: pointer; transition: background-color 0.12s ease; }
.ledger-table tbody tr:hover { background-color: var(--fui-neutral-hover); }
.ledger-table .num, .ledger-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.ledger-table .ctr, .ledger-table th.ctr { text-align: center; }
.ledger-table .muted { color: var(--fui-text-3); }
.ledger-table .strong { font-weight: 600; color: var(--fui-text-1); }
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

.ledger-empty {
  min-height: 260px; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 8px;
  color: var(--fui-text-3); font-size: 13px;
}
.ledger-empty strong { color: var(--fui-text-1); font-size: 14px; }

.ledger-foot {
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  padding: 6px 12px; display: flex; justify-content: flex-end; flex-shrink: 0;
}

.ledger-note {
  flex-shrink: 0; margin: 0; font-size: 11.5px; line-height: 1.7; color: var(--fui-text-3);
}
.ledger-note strong { color: var(--fui-text-2); }

.spin { animation: ledger-spin 1s linear infinite; }
@keyframes ledger-spin { to { transform: rotate(360deg); } }
</style>
