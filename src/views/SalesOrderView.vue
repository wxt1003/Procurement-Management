<script setup lang="ts">
/**
 * 销售业务台账 /sales-orders。原型见 specs/002-inventory/prototypes/sales-v3.html v3.2。
 *
 * · 两个页签：销售出库单（**红冲单也列在这里**——红冲很少，单开页签不值；红冲单整行降灰、
 *   不计入统计）、销售退货单。
 * · 列表只看、不操作：过账、作废、退货、红冲都进单据页做——过账前人至少要看一眼单据内容。
 * · 欠款列只陈述事实（已记账 / 未记账）。没有「现结」字段，所以「未记账」不是待办；
 *   只有「红冲后欠款还挂着」「退货欠款记反」两种才算需要人工处理。
 * · 统计口径同后端 getSalesStats：退货记负数，红冲单和被红冲的原单都不计。
 */
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SearchBox from '../components/common/SearchBox.vue'
import PageTabs, { type PageTab } from '../components/layout/PageTabs.vue'
import Pagination from '../components/layout/Pagination.vue'
import SalesStatusDot from '../components/sales/SalesStatusDot.vue'
import SalesDebtBadge from '../components/sales/SalesDebtBadge.vue'
import { getSalesOrdersPaged, getSalesStats } from '../services/salesService'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useRouteTab } from '../composables/useRouteTab'
import { formatMoney } from '../utils/money'
import type {
  SalesDebtFilter,
  SalesListSort,
  SalesListStatus,
  SalesOrder,
  SalesOrderFilters,
  SalesStats,
} from '../types'

const router = useRouter()
const { canApproveInbound } = usePermissions()

type TabKey = 'out' | 'return'
interface TabFilters {
  search: string
  status?: SalesListStatus
  debt?: SalesDebtFilter
  sort: SalesListSort
}

const DOC_TYPES: Record<TabKey, string> = { out: 'OUT,REVERSAL', return: 'RETURN' }
const TAB_DESC: Record<TabKey, string> = {
  out: '开单 → 过账扣库存 · 红冲单也列在这里（不计入统计）',
  return: '按地址退货 · 计入销售统计（负数）',
}

const STATUS_OPTIONS: Record<TabKey, Array<{ label: string; value: SalesListStatus }>> = {
  out: [
    { label: '草稿', value: 'DRAFT' },
    { label: '已过账', value: 'POSTED' },
    { label: '已红冲', value: 'REVERSED' },
    { label: '红冲单', value: 'REVERSAL' },
    { label: '已作废', value: 'VOID' },
  ],
  return: [
    { label: '草稿', value: 'DRAFT' },
    { label: '已过账', value: 'POSTED' },
    { label: '已作废', value: 'VOID' },
  ],
}
const DEBT_OPTIONS: Record<TabKey, Array<{ label: string; value: SalesDebtFilter }>> = {
  out: [
    { label: '已记账', value: 'done' },
    { label: '未记账', value: 'none' },
    { label: '需人工处理', value: 'attention' },
  ],
  return: [
    { label: '已冲减', value: 'done' },
    { label: '未冲减', value: 'none' },
    { label: '异常', value: 'attention' },
  ],
}
const SORT_OPTIONS: Array<{ label: string; value: SalesListSort }> = [
  { label: '草稿置顶 · 日期新→旧', value: 'recent' },
  { label: '日期新→旧', value: 'date-desc' },
  { label: '日期旧→新', value: 'date-asc' },
  { label: '金额高→低', value: 'amount' },
]

const blankFilters = (): TabFilters => ({ search: '', status: undefined, debt: undefined, sort: 'recent' })

const stats = ref<SalesStats>({
  monthOrders: 0, monthQty: 0, monthAmountCents: 0,
  draftCount: 0, outDraftCount: 0, returnDraftCount: 0,
  debtAttentionCount: 0, debtAttentionOutCount: 0, debtAttentionReturnCount: 0,
})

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
} = usePagedList<SalesOrder, SalesOrderFilters>({
  defaultFilters: () => ({ ...blankFilters(), docType: DOC_TYPES.out }),
  defaultPageSize: 25,
  load: params => getSalesOrdersPaged(params),
})

/*
 * 页签写进地址栏 ?tab=return（出库是默认页签，不写）。每个页签记住自己的筛选条件，
 * 切回来还是原样。首次（immediate）只对齐筛选条件，数据由 onMounted 统一加载。
 */
const tab = useRouteTab('/sales-orders', ['out', 'return'] as const, 'out')
const tabFilters: Record<TabKey, TabFilters> = { out: blankFilters(), return: blankFilters() }
let currentTab: TabKey = 'out'
let tabReady = false
watch(tab, (next) => {
  if (next !== currentTab) {
    const { search = '', status, debt, sort = 'recent' } = filters.value
    tabFilters[currentTab] = { search, status: status as SalesListStatus | undefined, debt, sort }
    filters.value = { ...tabFilters[next], docType: DOC_TYPES[next] }
    currentTab = next
    if (tabReady) void applyFilters()
  }
  tabReady = true
}, { immediate: true })

const docTabs = computed<PageTab<TabKey>[]>(() => [
  { value: 'out', label: '销售出库单', count: stats.value.outDraftCount || undefined, tone: 'warn' },
  { value: 'return', label: '销售退货单', count: stats.value.returnDraftCount || undefined, tone: 'warn' },
])

/* ── 筛选 ── */
const statusLabel = computed(() => STATUS_OPTIONS[tab.value].find(o => o.value === filters.value.status)?.label)
const debtLabel = computed(() => DEBT_OPTIONS[tab.value].find(o => o.value === filters.value.debt)?.label)
const hasFilters = computed(() => Boolean(filters.value.search || filters.value.status || filters.value.debt))

function setStatus(value?: SalesListStatus) {
  filters.value.status = value
  void applyFilters()
}
function setDebt(value?: SalesDebtFilter) {
  filters.value.debt = value
  void applyFilters()
}
function clearFilters() {
  filters.value = { ...blankFilters(), sort: filters.value.sort, docType: DOC_TYPES[tab.value] }
  void applyFilters()
}

/** 「欠款需人工处理」：跳到有问题单据的那个页签并筛出来 */
function jumpAttention() {
  const here = tab.value === 'out' ? stats.value.debtAttentionOutCount : stats.value.debtAttentionReturnCount
  const target: TabKey = here > 0 ? tab.value : (tab.value === 'out' ? 'return' : 'out')
  tabFilters[target] = { ...blankFilters(), debt: 'attention' }
  if (target === tab.value) setDebt('attention')
  else tab.value = target
}

/* ── 数据 ── */
async function refreshStats() {
  stats.value = await getSalesStats()
}
async function refreshAll(silent = false) {
  await Promise.all([reload({ silent }), refreshStats()])
}

function openOrder(order: SalesOrder) {
  void router.push(`/sales-orders/${order.id}`)
}

const monthAmount = computed(() => stats.value.monthAmountCents / 100)

onMounted(() => { void refreshAll() })
// keepAlive：从单据页回来（可能刚过账、作废、红冲过）静默刷新一次
let mounted = false
onActivated(() => {
  if (mounted) void refreshAll(true)
  mounted = true
})
useDataSyncRefresh(['stock'], async () => { await refreshAll(true) })
</script>

<template>
  <div class="sales-page">
    <section class="list-sheet">
      <header class="hd">
        <div class="hd-row">
          <div class="hd-title">
            <h2>销售业务</h2>
            <p>{{ TAB_DESC[tab] }}</p>
          </div>
          <div class="stat-chips">
            <div class="stat-chip" title="含退货单；红冲单与被红冲的原单不计">
              <span class="stat-label">本月出库</span><span class="stat-val">{{ stats.monthOrders }}</span><span class="stat-label">单</span>
            </div>
            <div class="stat-chip" title="退货记负数">
              <span class="stat-label">本月数量</span><span class="stat-val">{{ stats.monthQty }}</span>
            </div>
            <div class="stat-chip" title="退货记负数">
              <span class="stat-label">本月金额</span><span class="stat-val">¥{{ formatMoney(monthAmount) }}</span>
            </div>
            <button
              v-if="stats.debtAttentionCount > 0" type="button" class="stat-chip is-warn"
              title="红冲后欠款流水还挂着、退货欠款记成了正数——点一下筛出来" @click="jumpAttention"
            >
              <span class="stat-label">欠款需人工处理</span><span class="stat-val">{{ stats.debtAttentionCount }}</span>
            </button>
          </div>
          <div class="hd-actions">
            <Button v-if="tab === 'out'" size="small" @click="router.push('/sales-orders/new')">
              <FluentIcon name="add" :size="14" />
              <span>新建销售单</span>
            </Button>
            <Button
              v-else size="small" :disabled="!canApproveInbound"
              :title="canApproveInbound ? '选地址，列出这个工地卖出过的货，填退多少即可' : '需要「审核采购入库」权限——退货会让库存回补'"
              @click="router.push('/sales-orders/returns/new')"
            >
              <FluentIcon name="add" :size="14" />
              <span>新建退货单</span>
            </Button>
          </div>
        </div>
        <PageTabs v-model="tab" :tabs="docTabs" aria-label="销售单据类型" />
      </header>

      <div class="fbar">
        <div class="fgroup">
          <span v-if="filters.status" class="tag-filter">
            <span class="fn">状态</span><b>{{ statusLabel }}</b>
            <button type="button" class="x" title="清除" @click="setStatus(undefined)">×</button>
          </span>
          <Select
            v-else :model-value="null" :options="STATUS_OPTIONS[tab]" option-label="label" option-value="value"
            placeholder="＋ 状态" class="add-filter" @update:model-value="setStatus"
          />
          <span v-if="filters.debt" class="tag-filter">
            <span class="fn">欠款</span><b>{{ debtLabel }}</b>
            <button type="button" class="x" title="清除" @click="setDebt(undefined)">×</button>
          </span>
          <Select
            v-else :model-value="null" :options="DEBT_OPTIONS[tab]" option-label="label" option-value="value"
            placeholder="＋ 欠款" class="add-filter" @update:model-value="setDebt"
          />
          <button v-if="hasFilters" type="button" class="clear-filter" @click="clearFilters">
            <FluentIcon name="filter-dismiss" :size="13" />
            <span>清除筛选</span>
          </button>
        </div>
        <div class="fgroup">
          <SearchBox
            v-model="filters.search" placeholder="搜索单号 / 客户 / 地址 / 商品编号"
            :debounce="300" @search="applyFilters"
          />
          <Select
            v-model="filters.sort" :options="SORT_OPTIONS" option-label="label" option-value="value"
            class="sort-select" @change="applyFilters"
          />
        </div>
      </div>

      <div class="lc-scroll">
        <div v-if="loading" class="empty-state">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载…</span>
        </div>

        <div v-else-if="orders.length === 0" class="empty-state">
          <template v-if="hasFilters">
            <strong>没有符合条件的单据</strong>
            <button type="button" class="clear-filter" @click="clearFilters">清除筛选</button>
          </template>
          <template v-else-if="tab === 'out'">
            <strong>暂无销售单</strong>
            <span>开一张单把货发出去，过账后库存自动扣减</span>
            <Button size="small" @click="router.push('/sales-orders/new')">
              <FluentIcon name="add" :size="14" />
              <span>新建销售单</span>
            </Button>
          </template>
          <template v-else>
            <strong>还没有退货单</strong>
            <span>退货按地址开：选好客户和地址，就会列出这个工地卖出过的货，填退多少即可</span>
          </template>
        </div>

        <!-- 销售出库单（含红冲单） -->
        <table v-else-if="tab === 'out'" class="dt">
          <colgroup>
            <col style="width: 224px"><col style="width: 108px"><col><col style="width: 56px"><col style="width: 90px">
            <col style="width: 120px"><col style="width: 112px"><col style="width: 96px"><col style="width: 100px">
          </colgroup>
          <thead>
            <tr>
              <th>单号</th><th>日期</th><th>客户 / 送货地址</th><th class="num">行数</th><th class="num">出库量</th>
              <th class="num">金额</th><th>欠款</th><th>状态</th><th>经手人</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="order in orders" :key="order.id"
              :class="{ 'is-muted': order.docType === 'REVERSAL' }"
              :title="order.docType === 'REVERSAL' ? `冲销 ${order.sourceOrderNo} · ${order.reason}` : undefined"
              @click="openOrder(order)"
            >
              <td class="tnum strong ellipsis">
                <span v-if="order.orderNo">{{ order.orderNo }}</span>
                <span v-else class="no-number" title="草稿不占单号，过账时才分配">草稿 · 未分配</span>
              </td>
              <td class="tnum muted">{{ order.date }}</td>
              <td class="ellipsis" :title="order.address">
                <span class="strong">{{ order.customerName || '—' }}</span><span class="addr">{{ order.address }}</span>
              </td>
              <td class="num">{{ order.itemCount }}</td>
              <template v-if="order.docType === 'REVERSAL'">
                <td class="num is-back" title="红冲回补库存">+{{ order.totalQty }}</td>
                <td class="num" title="红冲单不计入销售统计">(¥{{ formatMoney(order.totalCents / 100) }})</td>
              </template>
              <template v-else-if="order.reversedById > 0">
                <td class="num muted" title="已整单红冲，库存已全部回补"><s>{{ order.totalQty }}</s></td>
                <td class="num muted"><s>¥{{ formatMoney(order.totalCents / 100) }}</s></td>
              </template>
              <template v-else>
                <td class="num">{{ order.totalQty }}</td>
                <td class="num strong">¥{{ formatMoney(order.totalCents / 100) }}</td>
              </template>
              <td><SalesDebtBadge :order="order" /></td>
              <td><SalesStatusDot :order="order" /></td>
              <td class="muted ellipsis">{{ order.createdByName || '—' }}</td>
            </tr>
          </tbody>
        </table>

        <!-- 销售退货单 -->
        <table v-else class="dt">
          <colgroup>
            <col style="width: 190px"><col style="width: 108px"><col><col style="width: 90px"><col style="width: 190px">
            <col style="width: 56px"><col style="width: 80px"><col style="width: 116px"><col style="width: 132px">
            <col style="width: 84px"><col style="width: 100px">
          </colgroup>
          <thead>
            <tr>
              <th>单号</th><th>日期</th><th>客户 / 送货地址</th><th>原因</th><th>来源原单</th><th class="num">行数</th>
              <th class="num">退货数</th><th class="num">退款金额</th><th>欠款</th><th>状态</th><th>制单人</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="order in orders" :key="order.id" @click="openOrder(order)">
              <td class="tnum strong ellipsis">
                <span v-if="order.orderNo">{{ order.orderNo }}</span>
                <span v-else class="no-number" title="草稿不占单号，过账时才分配">草稿 · 未分配</span>
              </td>
              <td class="tnum muted">{{ order.date }}</td>
              <td class="ellipsis" :title="order.address">
                <span class="strong">{{ order.customerName || '—' }}</span><span class="addr">{{ order.address }}</span>
              </td>
              <td class="ellipsis">{{ order.reason || '—' }}</td>
              <!-- 来源原单跨多张时只列第一张，其余折成「等 N 张」，悬停看全部 -->
              <td class="tnum ellipsis" :title="order.returnSourceNos.join('、')">
                {{ order.returnSourceNos[0] || '—' }}<span v-if="order.returnSourceNos.length > 1" class="muted"> 等 {{ order.returnSourceNos.length }} 张</span>
              </td>
              <td class="num">{{ order.itemCount }}</td>
              <td class="num is-back">+{{ order.totalQty }}</td>
              <td class="num strong">−¥{{ formatMoney(order.totalCents / 100) }}</td>
              <td><SalesDebtBadge :order="order" /></td>
              <td><SalesStatusDot :order="order" /></td>
              <td class="muted ellipsis">{{ order.createdByName || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="lc-foot">
        <span>显示 <strong>{{ resultFrom }} - {{ resultTo }}</strong> / {{ total }} 张</span>
        <Pagination
          :total="total" :page="page" :page-size="pageSize"
          @change="onPageChange" @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>
  </div>
</template>

<style scoped>
.sales-page {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 14px 20px 20px;
  overflow: hidden;
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

.list-sheet {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

/* ── 页头：标题 / 指标 / 动作，下面一行页签 ── */
.hd { flex: 0 0 auto; padding: 0 20px; border-bottom: 1px solid var(--fui-stroke-2); }
.hd-row { min-height: 54px; padding-top: 4px; display: flex; align-items: center; gap: 20px; }
.hd-title h2 { margin: 0; font-size: 16px; font-weight: 600; color: var(--fui-text-1); white-space: nowrap; }
.hd-title p { margin: 1px 0 0; font-size: 11.5px; color: var(--fui-text-3); white-space: nowrap; }
.hd-actions { flex-shrink: 0; display: flex; align-items: center; gap: 8px; }
.hd-actions :deep(.p-button) { gap: 6px; }

.stat-chips {
  flex: 1 1 auto;
  min-width: 0;
  padding-left: 20px;
  display: flex;
  align-items: center;
  gap: 18px;
  overflow: hidden;
  border-left: 1px solid var(--fui-stroke-2);
}
.stat-chip {
  display: flex;
  align-items: baseline;
  gap: 5px;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  white-space: nowrap;
}
.stat-label { font-size: 11.5px; color: var(--fui-text-3); }
.stat-val {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1);
}
button.stat-chip { cursor: pointer; }
.stat-chip.is-warn .stat-val { color: var(--fui-danger-fg); }
.stat-chip.is-warn:hover .stat-label { color: var(--fui-brand); text-decoration: underline; }

/* ── 筛选条 ── */
.fbar {
  flex: 0 0 auto;
  padding: 8px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}
.fgroup { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tag-filter {
  height: 28px;
  padding: 0 4px 0 9px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-text-1);
  font-size: 12px;
}
.tag-filter .fn { color: var(--fui-text-3); }
.tag-filter b { font-weight: 600; }
.tag-filter .x {
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  font-size: 13px;
  cursor: pointer;
}
.tag-filter .x:hover { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.add-filter { width: 108px; }
.add-filter:not(:hover) { border-style: dashed; }
.sort-select { width: 170px; }
.clear-filter {
  padding: 4px 8px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.clear-filter:hover { background: var(--fui-brand-subtle); }

/* ── 表格 ── */
.lc-scroll { flex: 1; min-height: 0; overflow: auto; }
.dt { width: 100%; min-width: 1100px; border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: 13px; }
.dt th {
  position: sticky;
  top: 0;
  z-index: 2;
  height: 36px;
  padding: 0 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-3);
  font-size: 11.5px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
}
.dt td {
  height: 40px;
  padding: 0 12px;
  overflow: hidden;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-2);
  white-space: nowrap;
  vertical-align: middle;
}
.dt th:first-child, .dt td:first-child { padding-left: 20px; }
.dt th:last-child, .dt td:last-child { padding-right: 20px; }
.dt tbody tr { cursor: pointer; }
.dt tbody tr:hover td { background: var(--fui-neutral-hover); }
.dt tbody tr.is-muted td { color: var(--fui-text-3); }
.dt tbody tr.is-muted .strong { color: var(--fui-text-2); font-weight: 500; }
.dt .num { text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; }
.strong { font-weight: 600; color: var(--fui-text-1); }
.muted { color: var(--fui-text-3); }
.is-back { color: var(--fui-success-fg); }
.addr { margin-left: 6px; font-size: 12px; color: var(--fui-text-3); }
.no-number { color: var(--fui-text-3); font-weight: 400; font-style: italic; }

.empty-state {
  min-height: 260px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-3);
}
.empty-state strong { color: var(--fui-text-1); font-size: 14px; }
.empty-state :deep(.p-button) { gap: 6px; }

.lc-foot {
  flex: 0 0 auto;
  padding: 6px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-size: 12px;
  font-family: var(--fui-font-number);
}
.lc-foot strong { color: var(--fui-text-1); font-weight: 600; }

.spin { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

@media (max-width: 1050px) {
  .stat-chips { display: none; }
}
</style>
