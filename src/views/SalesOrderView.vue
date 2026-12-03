<script setup lang="ts">
/**
 * 销售业务台账 /sales-orders。原型见 specs/002-inventory/prototypes/sales-v3.html v3.2。
 *
 * · 两个页签：销售出库单（**红冲单也列在这里**——红冲很少，单开页签不值；红冲单整行降灰、
 *   不计入统计）、销售退货单。
 * · 列表只看、不操作：过账、作废、退货、红冲都进单据页做——过账前人至少要看一眼单据内容。
 * · 欠款列只陈述事实（已记账 / 未记账 / 已付清）。「已付清」= 开单时在收银台选了付款方式，或销售出库单应付金额为 0；
 *   没选的也可能是线下现结，所以「未记账」不是待办；只有「红冲后欠款还挂着」「退货欠款记反」两种才算需要人工处理。
 * · 2026-10-14 用户定：未付款也未记账（退货：未退款也未冲减）的单不能一直挂着，页头下面出一条警告横幅，
 *   两个页签的张数都列出来、点了直接筛；没有关闭按钮，处理完（登记付款或记入账本）张数归零才消失。
 * · 顶部统计同后端 getSalesStats：单量按类型分开数（悬停看明细）；销售、退款金额不计红冲单和被红冲的原单；
 *   毛利只给有「看成本」权限的人（后端就脱敏成 null），按过账时的成本快照算，单据费用不计。
 * · 单据日期用 DateRangeFilter（快捷范围 + 自定义起止），按单据日期筛。两个页签默认都是「今天」（2026-10-25 用户定，
 *   之前是近 7 天），从单据页返回时保留所选范围；点日期标签的 × 看全部日期；「清除筛选」回到默认的今天。横幅「未记账」与页头「欠款需人工处理」统计的是全部日期，
 *   点它们筛选时同时去掉日期范围，否则筛出来的张数对不上。
 * · 版式与库存管理同一套（2026-10-01 用户要求统一）：通栏页头（标题、指标、动作，下面是下划线页签）→ 分割线 →
 *   画布上的过滤栏 → 表格卡片（卡片头、表格、本页合计、分页脚）。样式复用 components/stock/stock-page.css。
 * · 其余筛选只有一个「＋ 添加筛选」入口（FilterMenu）：同一块弹层里先选字段（单据状态 / 欠款状态）再选值；选中的显示成标签。
 *   不提供排序切换，固定「草稿置顶 · 日期新→旧 · 同一天按单号大→小」——待办的草稿总在最上面；
 *   同一天里按单号排（2026-10-27 用户定，以前按建单先后，先建后过账的单会排乱），作废单排在当天最后。
 * · 首列「序号」按分页连续编号（第 2 页接着第 1 页），只是方便数行、对口头说「第几张」，不是单据属性。
 * · 单号：草稿不占正式号段，显示「草稿 · 未分配」；作废的草稿在作废时分配独立号段的号（XSZF / XSTZF，不占 XSCKD / XSTHD），
 *   整行降灰——否则作废单也显示「草稿 · 未分配」，会被当成还没处理的草稿。
 */
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import SplitButton from 'primevue/splitbutton'
import FilterBar from '../components/common/FilterBar.vue'
import PageStatBar from '../components/common/PageStatBar.vue'
import StatBarItem from '../components/common/StatBarItem.vue'
import SearchBox from '../components/common/SearchBox.vue'
import FilterMenu, { type FilterMenuField } from '../components/common/FilterMenu.vue'
import FilterTag from '../components/common/FilterTag.vue'
import DateRangeFilter from '../components/common/DateRangeFilter.vue'
import PageTabs, { type PageTab } from '../components/layout/PageTabs.vue'
import Pagination from '../components/layout/Pagination.vue'
import SalesStatusDot from '../components/sales/SalesStatusDot.vue'
import SalesDebtBadge from '../components/sales/SalesDebtBadge.vue'
import SalesFeeIndicator from '../components/sales/SalesFeeIndicator.vue'
import SalesWalkInTag from '../components/sales/SalesWalkInTag.vue'
import SalesTrackDialog from '../components/sales/SalesTrackDialog.vue'
import { salesItemSummaryView, type SalesItemSummaryView } from '../domain/salesPresentation'
import { getSalesOrdersPaged, getSalesStats } from '../services/salesService'
import { useCurrentWarehouse } from '../composables/useCurrentWarehouse'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useRouteTab } from '../composables/useRouteTab'
import { formatMoney } from '../utils/money'
import { dateToIso } from '../utils/date'
import type {
  SalesDebtFilter,
  SalesListStatus,
  SalesOrder,
  SalesOrderFilters,
  SalesStats,
} from '../types'

const router = useRouter()
const { canCreateOutbound, canViewCost } = usePermissions()

type TabKey = 'out' | 'return'
interface TabFilters {
  search: string
  status?: SalesListStatus
  debt?: SalesDebtFilter
  /** 退货页签：'1' = 只看含无出货记录退货的单（老系统时期卖的货等，事后核对） */
  untracked?: string
  dateFrom?: string
  dateTo?: string
}

const TAB_TITLE: Record<TabKey, string> = { out: '销售出库单', return: '销售退货单' }
/** 红冲单跟着原单走：冲出库单的列在出库页签，冲退货单的列在退货页签 */
const DOC_TYPES: Record<TabKey, string> = { out: 'OUT,REVERSAL_OUT', return: 'RETURN,REVERSAL_RETURN' }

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
    { label: '已红冲', value: 'REVERSED' },
    { label: '红冲单', value: 'REVERSAL' },
    { label: '已作废', value: 'VOID' },
  ],
}
const DEBT_OPTIONS: Record<TabKey, Array<{ label: string; value: SalesDebtFilter }>> = {
  out: [
    { label: '已记账', value: 'done' },
    { label: '未记账', value: 'none' },
    { label: '已付清', value: 'paid' },
    { label: '需人工处理', value: 'attention' },
  ],
  return: [
    { label: '已冲减', value: 'done' },
    { label: '未冲减', value: 'none' },
    { label: '已退款', value: 'paid' },
    { label: '异常', value: 'attention' },
  ],
}
/** 默认单据日期：今天，和 DateRangeFilter 的「今天」快捷项同一算法，标签会显示成「今天」 */
function todayRange() {
  const today = dateToIso(new Date())
  return { dateFrom: today, dateTo: today }
}
const blankFilters = (): TabFilters => ({ search: '', status: undefined, debt: undefined, untracked: undefined, ...todayRange() })
const UNTRACKED_OPTIONS = [{ label: '含无出货记录', value: '1' }]

const stats = ref<SalesStats>({
  monthOrders: 0, monthQty: 0, monthAmountCents: 0,
      monthOutCount: 0, monthOutReversedCount: 0, monthReturnCount: 0, monthReversalCount: 0,
      monthSalesCents: 0, monthRefundCents: 0, monthGrossProfitCents: null, monthCostMissingLines: 0,
  draftCount: 0, outDraftCount: 0, returnDraftCount: 0,
  debtAttentionCount: 0, debtAttentionOutCount: 0, debtAttentionReturnCount: 0,
  debtPendingCount: 0, debtPendingOutCount: 0, debtPendingReturnCount: 0,
  trackOverdueCount: 0, trackDays: 3,
})

/* 调货开单追踪：页头常驻入口随时看清单；超时未开单时额外显示提醒横幅。 */
const trackVisible = ref(false)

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
  // 排序固定：草稿置顶、日期新→旧、同一天按单号大→小
  defaultFilters: () => ({ ...blankFilters(), sort: 'recent', docType: DOC_TYPES.out }),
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
    const { search = '', status, debt, dateFrom, dateTo } = filters.value
    tabFilters[currentTab] = { search, status: status as SalesListStatus | undefined, debt, dateFrom, dateTo }
    filters.value = { ...tabFilters[next], sort: 'recent', docType: DOC_TYPES[next] }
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
/** 日期还是默认的今天：不算「用户加了筛选」，不出「清除筛选」 */
const isDefaultDate = computed(() => {
  const today = todayRange()
  return filters.value.dateFrom === today.dateFrom && filters.value.dateTo === today.dateTo
})
const hasFilters = computed(() => Boolean(
  filters.value.search || filters.value.status || filters.value.debt || filters.value.untracked
  || ((filters.value.dateFrom || filters.value.dateTo) && !isDefaultDate.value),
))

function setStatus(value?: SalesListStatus) {
  filters.value.status = value
  void applyFilters()
}
function setDebt(value?: SalesDebtFilter) {
  filters.value.debt = value
  void applyFilters()
}
function setUntracked(value?: string) {
  filters.value.untracked = value
  void applyFilters()
}
/** 页头统计是全部日期的：从那里点进来筛，去掉日期范围，筛出来的张数才和统计一致 */
function setDebtAllDates(value: SalesDebtFilter) {
  filters.value.dateFrom = undefined
  filters.value.dateTo = undefined
  setDebt(value)
}
function showAllDates() {
  setDateRange({})
}
function setDateRange(range: { from?: string; to?: string }) {
  filters.value.dateFrom = range.from
  filters.value.dateTo = range.to
  void applyFilters()
}
function clearFilters() {
  filters.value = { ...blankFilters(), sort: 'recent', docType: DOC_TYPES[tab.value] }
  void applyFilters()
}

/* 「＋ 添加筛选」：一级选字段（单据状态 / 欠款状态），二级选值；选项随页签变 */
const filterFields = computed<FilterMenuField[]>(() => [
  { key: 'status', label: '单据状态', options: STATUS_OPTIONS[tab.value], value: filters.value.status as string | undefined },
  { key: 'debt', label: '欠款状态', options: DEBT_OPTIONS[tab.value], value: filters.value.debt },
  // 退货里没有出货记录的部分（老系统时期卖的货等）：照常退了，筛出来事后核对
  ...(tab.value === 'return'
    ? [{ key: 'untracked', label: '出货记录', options: UNTRACKED_OPTIONS, value: filters.value.untracked }]
    : []),
])
function onPickFilter(key: string, value: string) {
  if (key === 'status') setStatus(value as SalesListStatus)
  else if (key === 'untracked') setUntracked(value)
  else setDebt(value as SalesDebtFilter)
}

/** 「欠款需人工处理」：跳到有问题单据的那个页签并筛出来 */
function jumpAttention() {
  const here = tab.value === 'out' ? stats.value.debtAttentionOutCount : stats.value.debtAttentionReturnCount
  const target: TabKey = here > 0 ? tab.value : (tab.value === 'out' ? 'return' : 'out')
  tabFilters[target] = { ...blankFilters(), dateFrom: undefined, dateTo: undefined, debt: 'attention' }
  if (target === tab.value) setDebtAllDates('attention')
  else tab.value = target
}

/** 横幅「去处理」：切到对应页签，筛出全部日期里未记账 / 未冲减的单 */
function jumpPending(target: TabKey) {
  tabFilters[target] = { ...blankFilters(), dateFrom: undefined, dateTo: undefined, debt: 'none' }
  if (target === tab.value) setDebtAllDates('none')
  else tab.value = target
}
const pendingBanner = computed(() => [
  { tab: 'out' as const, count: stats.value.debtPendingOutCount, text: '张销售单未付款、也没记入地址账本' },
  { tab: 'return' as const, count: stats.value.debtPendingReturnCount, text: '张退货单未退款、也没冲减欠款' },
].filter(item => item.count > 0))

/* ── 数据 ── */
async function refreshStats() {
  stats.value = await getSalesStats()
}
async function refreshAll(silent = false) {
  await Promise.all([reload({ silent }), refreshStats()])
}

/**
 * 右上角「新建销售单」带下拉：退货单也从这里开，不用先切到退货页签（2026-10-10 用户定）。
 * 主按钮固定开销售单；没有「开销售出库单 / 退货单」权限时退货项置灰
 */
const createMenuItems = computed(() => [
  {
    label: canCreateOutbound.value ? '新建销售退货单' : '新建销售退货单（需「开销售出库单 / 退货单」权限）',
    disabled: !canCreateOutbound.value,
    command: () => { void router.push('/sales-orders/returns/new') },
  },
])

function openOrder(order: SalesOrder) {
  void router.push(`/sales-orders/${order.id}`)
}

/* ── 顶部统计 ── */
const monthOrderTotal = computed(() => stats.value.monthOutCount + stats.value.monthReturnCount + stats.value.monthReversalCount)
/** 「本月单量」悬浮明细：按单据类型拆开；出库单里被红冲的单独注明 */
const orderTooltip = computed(() => {
  const s = stats.value
  const rows = [
    { label: '销售出库单', count: s.monthOutCount, note: s.monthOutReversedCount ? `其中已红冲 ${s.monthOutReversedCount}` : '' },
    { label: '销售退货单', count: s.monthReturnCount, note: '' },
    { label: '红冲单', count: s.monthReversalCount, note: '' },
  ].map(row => `<div class="stat-tt-row"><span class="stat-tt-label">${row.label}${row.note ? `<span class="stat-tt-empty">（${row.note}）</span>` : ''}</span><span class="stat-tt-count">${row.count}</span></div>`)
    .join('')
  return {
    value: `<div class="stat-tt-card"><div class="stat-tt-title">本月已过账</div>${rows}</div>`,
    escape: false,
    class: 'stat-detail-tooltip',
    showDelay: 120,
  }
})
const showProfit = computed(() => canViewCost.value && stats.value.monthGrossProfitCents !== null)
const salesAmountTooltip = { value: '未被红冲的出库单合计，含单据费用', showDelay: 120 }
const refundAmountTooltip = { value: '退货单合计，含单据费用', showDelay: 120 }
const attentionTooltip = { value: '红冲后欠款流水还挂着、退货欠款记成了正数——点一下筛出来', showDelay: 120 }
const profitTooltip = computed(() => ({
  value: [
    '（货款 − 退货货款）−（出库成本 − 退回货的成本）。成本按过账时的批次加权平均入库成本，单据费用不计；红冲单不计。',
    stats.value.monthCostMissingLines ? `有 ${stats.value.monthCostMissingLines} 行找不到入库成本，没算进毛利。` : '',
  ].filter(Boolean).join('\n'),
  class: 'sales-fee-tooltip',
  showDelay: 120,
}))
const yuan = (cents: number) => `${cents < 0 ? '−' : ''}¥${formatMoney(Math.abs(cents) / 100)}`
const partyTitle = (order: SalesOrder) => {
  const who = order.isWalkIn ? (order.recipient ? `散客 · ${order.recipient}` : '散客') : order.customerName
  return [order.address, who].filter(Boolean).join(' · ') || undefined
}
const EMPTY_ITEM_SUMMARY: SalesItemSummaryView = { codes: '', countText: '', truncated: false, title: '' }
const itemSummaryById = computed(() => new Map(orders.value.map(order => [order.id, salesItemSummaryView(order)])))
const itemSummary = (order: SalesOrder) => itemSummaryById.value.get(order.id) ?? EMPTY_ITEM_SUMMARY

/**
 * 表格底部「本页合计」（2026-10-25）：只算本页已过账、没被红冲的单，口径同页头统计——
 * 草稿没出库、作废的不算数；红冲单和被它冲掉的原单互相抵消，算进去就成了正负各一次。
 * 不计入的张数单独写出来，免得和「共 N 张」对不上时以为算错了。
 * 金额按实际销售金额算，不扣定金抵扣（2026-10-27 用户定）：定金是之前收的钱，货还是卖了这么多
 */
/** 出库单的销售金额：不扣定金抵扣（2026-10-27 用户定），列表金额列和本页合计都用它 */
const saleCents = (order: SalesOrder) => order.totalCents + (order.depositCents ?? 0)
const depositTitle = (order: SalesOrder) =>
  order.depositCents ? `已抵扣定金 ¥${formatMoney(order.depositCents / 100)}，实际应收 ¥${formatMoney(order.totalCents / 100)}` : undefined

const pageTotals = computed(() => {
  let count = 0
  let qty = 0
  let cents = 0
  let feeCents = 0
  for (const order of orders.value) {
    if (order.status !== 'POSTED' || order.docType === 'REVERSAL' || order.reversedById > 0) continue
    count += 1
    qty += order.totalQty
    cents += saleCents(order)
    // 销售金额已加回定金，费用也加回，避免把定金抵扣当作优惠费用。
    feeCents += order.feeCents + (order.depositCents ?? 0)
  }
  return { count, skipped: orders.value.length - count, qty: Math.round(qty * 10000) / 10000, cents, feeCents }
})
const pageAmountTooltip = computed(() => ({
  value: `其中包含费用 ${yuan(tab.value === 'return' ? -pageTotals.value.feeCents : pageTotals.value.feeCents)}`,
  showDelay: 120,
}))

onMounted(() => { void refreshAll() })
// keepAlive：从单据页回来（可能刚过账、作废、红冲过）静默刷新一次
let mounted = false
onActivated(() => {
  if (mounted) void refreshAll(true)
  mounted = true
})
useDataSyncRefresh(['stock'], async () => { await refreshAll(true) })
// 列表和统计只看顶栏的当前仓库（仓库参数在 salesService 里统一带）；切换后回到第一页重取
const { currentWarehouseId } = useCurrentWarehouse()
watch(currentWarehouseId, () => { void Promise.all([applyFilters(), refreshStats()]) })
</script>

<template>
  <div class="sk-page">
    <!-- ── 1. 指标、动作，下面是页签 ── -->
    <PageStatBar aria-label="销售业务">
      <StatBarItem v-tooltip.bottom="orderTooltip" label="本月单量" :value="monthOrderTotal" hoverable />
      <StatBarItem v-tooltip.bottom="salesAmountTooltip" label="本月销售金额" :value="yuan(stats.monthSalesCents)" tone="brand" hoverable />
      <StatBarItem v-tooltip.bottom="refundAmountTooltip" label="本月退款金额" :value="yuan(stats.monthRefundCents)" tone="warn" hoverable />
      <StatBarItem
        v-if="showProfit"
        v-tooltip.bottom="profitTooltip"
        label="本月毛利"
        :tone="(stats.monthGrossProfitCents ?? 0) < 0 ? 'danger' : 'success'"
        hoverable
      >
        <template #value>
          <span>{{ yuan(stats.monthGrossProfitCents ?? 0) }}</span>
          <FluentIcon v-if="stats.monthCostMissingLines" name="error-circle" :size="13" class="sd-chip-icon" />
        </template>
      </StatBarItem>
      <StatBarItem
        v-if="stats.debtAttentionCount > 0"
        v-tooltip.bottom="attentionTooltip"
        label="欠款需人工处理"
        :value="stats.debtAttentionCount"
        unit="张"
        tone="danger"
        clickable
        @click="jumpAttention"
      />

      <template #actions>
        <Button size="small" severity="secondary" outlined @click="trackVisible = true">
          <FluentIcon name="clipboard-list" :size="14" />
          <span>调货追踪助手</span>
        </Button>
        <SplitButton
          size="small" :model="createMenuItems"
          :menu-button-props="{ 'aria-label': '新建其他单据', title: '新建销售退货单' }"
          @click="router.push('/sales-orders/new')"
        >
          <FluentIcon name="add" :size="14" />
          <span>新建销售单</span>
        </SplitButton>
      </template>

      <template #tabs>
        <PageTabs v-model="tab" :tabs="docTabs" aria-label="销售单据类型" />
      </template>
    </PageStatBar>

    <!-- 未付款 / 未记账的单不能一直挂着：处理完才消失，不给关闭 -->
    <div v-if="pendingBanner.length" class="sd-pending" role="alert">
      <FluentIcon name="warning" :size="16" class="sd-pending-icon" />
      <div class="sd-pending-text">
        <strong>有单据还没收钱、也没记账，请及时处理</strong>
        <span>
          <template v-for="(item, index) in pendingBanner" :key="item.tab">
            <template v-if="index">；</template>
            <button type="button" class="sd-pending-link" @click="jumpPending(item.tab)">{{ item.count }} {{ item.text }}</button>
          </template>
          。请及时到「单据页面」→「收银台」处理。
        </span>
      </div>
    </div>

    <!-- 调货入库满天数还没对上销售单：处理（开单自动划掉，或在清单里忽略）完才消失 -->
    <div v-if="stats.trackOverdueCount > 0" class="sd-pending" role="alert">
      <FluentIcon name="warning" :size="16" class="sd-pending-icon" />
      <div class="sd-pending-text">
        <strong>有调货入库超过 {{ stats.trackDays }} 天还没开销售单</strong>
        <span>
          <button type="button" class="sd-pending-link" @click="trackVisible = true">{{ stats.trackOverdueCount }} 笔调货没找到对应的销售单</button>。
          货可能已经被客户拿走了，请核对后补开销售单；确认不用开的，在清单里忽略。
        </span>
      </div>
    </div>

    <!-- ── 2. 过滤栏 ── -->
    <FilterBar
      aria-label="搜索与筛选"
      :clearable="hasFilters"
      clear-title="重置筛选条件，回到默认（今天）"
      @clear="clearFilters"
    >
      <DateRangeFilter
        :presets="['today', 'yesterday', 'day-before-yesterday', '7d', 'month', 'last-month', '30d']"
        :from="filters.dateFrom" :to="filters.dateTo" @change="setDateRange"
      />
      <FilterTag v-if="filters.status" label="状态" :value="statusLabel ?? ''" @clear="setStatus(undefined)" />
      <FilterTag v-if="filters.debt" label="欠款" :value="debtLabel ?? ''" @clear="setDebt(undefined)" />
      <FilterTag v-if="filters.untracked" label="出货记录" value="含无出货记录" @clear="setUntracked(undefined)" />
      <FilterMenu :fields="filterFields" @pick="onPickFilter" />
      <template #search>
        <SearchBox
          v-model="filters.search" placeholder="搜索单号 / 客户 / 地址 / 收货人 / 电话 / 商品编号"
          :debounce="300" @search="applyFilters"
        />
      </template>
    </FilterBar>

    <!-- ── 3. 表格 ── -->
    <section class="sk-card" :aria-label="TAB_TITLE[tab]">
      <header class="sk-card-head">
        <h2 class="sk-card-title">{{ TAB_TITLE[tab] }}</h2>
        <span class="sk-count">
          第 <strong>{{ resultFrom }}–{{ resultTo }}</strong> 张 / 共 {{ total }} 张
        </span>
      </header>

      <div class="sk-scroll">
        <div v-if="loading" class="sk-empty">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载…</span>
        </div>

        <div v-else-if="orders.length === 0" class="sk-empty">
          <template v-if="hasFilters">
            <FluentIcon name="search" :size="32" class="sd-empty-icon" />
            <strong>没有符合条件的单据</strong>
            <button type="button" class="sk-clear" @click="clearFilters">清除筛选</button>
          </template>
          <!-- 只有默认的今天：今天没开过单，不代表一张都没有 -->
          <template v-else-if="filters.dateFrom || filters.dateTo">
            <FluentIcon :name="tab === 'out' ? 'document-invoice' : 'arrow-undo'" :size="32" class="sd-empty-icon" />
            <strong>今天没有{{ tab === 'out' ? '销售单' : '退货单' }}</strong>
            <button type="button" class="sk-clear" @click="showAllDates">查看全部日期</button>
          </template>
          <template v-else-if="tab === 'out'">
            <FluentIcon name="document-invoice" :size="32" class="sd-empty-icon" />
            <strong>暂无销售单</strong>
            <Button v-if="canCreateOutbound" size="small" @click="router.push('/sales-orders/new')">
              <FluentIcon name="add" :size="14" />
              <span>新建销售单</span>
            </Button>
          </template>
          <template v-else>
            <FluentIcon name="arrow-undo" :size="32" class="sd-empty-icon" />
            <strong>暂无退货单</strong>
            <Button v-if="canCreateOutbound" size="small" @click="router.push('/sales-orders/returns/new')">
              <FluentIcon name="add" :size="14" />
              <span>新建销售退货单</span>
            </Button>
          </template>
        </div>

        <!-- 销售出库单（含红冲单） -->
        <table v-else-if="tab === 'out'" class="sk-table sd-table is-out">
          <colgroup>
            <!-- 全部定宽：「客户 / 送货地址」不再吃掉所有剩余宽度，宽屏时多出来的按比例分给各列 -->
            <col style="width: 56px"><col style="width: 104px"><col style="width: 180px"><col style="width: 280px"><col style="width: 116px"><col style="width: 232px">
            <col style="width: 140px"><col style="width: 88px"><col style="width: 88px"><col style="width: 92px">
          </colgroup>
          <thead>
            <tr>
              <th class="num">序号</th><th>日期</th><th>单号</th><th>送货地址 / 客户</th><th>联系电话</th><th>出库商品</th>
              <th class="num">金额</th><th>付款状态</th><th>单据状态</th><th>经手人</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(order, index) in orders" :key="order.id"
              tabindex="0"
              class="is-row"
              :class="{
                'is-muted': order.docType === 'REVERSAL' || order.status === 'VOID',
                'is-voided': order.status === 'VOID' || order.reversedById > 0,
              }"
              :title="order.docType === 'REVERSAL' ? `冲销 ${order.sourceOrderNo} · ${order.reason}` : undefined"
              @click="openOrder(order)"
              @keydown.enter="openOrder(order)"
            >
              <td class="num muted">{{ resultFrom + index }}</td>
              <td class="tnum muted">{{ order.date }}</td>
              <td class="tnum strong ellipsis" :title="order.orderNo || undefined">
                <span v-if="order.orderNo">{{ order.orderNo }}</span>
                <span v-else-if="order.status === 'DRAFT'" class="no-number" title="草稿不占单号，过账时才分配">草稿 · 未分配</span>
                <span v-else class="no-number">—</span>
              </td>
              <!-- 送货地址为主视觉重点居左加粗，客户/散客弱化放右侧；无地址时客户兜底 -->
              <td :title="partyTitle(order)">
                <span class="party-cell">
                  <template v-if="order.address">
                    <span class="party-addr">{{ order.address }}</span>
                    <span v-if="order.isWalkIn || order.customerName" class="party-who">
                      <template v-if="order.isWalkIn">
                        <SalesWalkInTag compact />
                        <span class="party-who-name" :class="{ 'is-empty': !order.recipient }">{{ order.recipient || '未留称呼' }}</span>
                      </template>
                      <span v-else class="party-who-name">{{ order.customerName }}</span>
                    </span>
                  </template>
                  <template v-else-if="order.isWalkIn">
                    <SalesWalkInTag compact />
                    <span class="party-addr" :class="{ 'no-number': !order.recipient }">{{ order.recipient || '未留称呼' }}</span>
                    <span class="party-who is-empty">未填地址</span>
                  </template>
                  <template v-else-if="order.customerName">
                    <span class="party-addr">{{ order.customerName }}</span>
                    <span class="party-who is-empty">未填地址</span>
                  </template>
                  <span v-else class="no-number">—</span>
                </span>
              </td>
              <td class="tnum ellipsis" :title="order.recipientPhone || undefined">{{ order.recipientPhone || '—' }}</td>
              <td :title="itemSummary(order).title || undefined">
                <span v-if="itemSummary(order).countText" class="goods-cell">
                  <span v-if="itemSummary(order).codes" class="goods-codes tnum">{{ itemSummary(order).codes }}</span>
                  <span class="goods-count tnum" :class="{ 'is-gap': itemSummary(order).codes && !itemSummary(order).truncated }">{{ itemSummary(order).countText }}</span>
                </span>
                <span v-else class="no-number">—</span>
              </td>
              <td v-if="order.docType === 'REVERSAL'" class="num" title="红冲单不计入销售统计"><SalesFeeIndicator :order="order" />(¥{{ formatMoney(saleCents(order) / 100) }})</td>
              <td v-else-if="order.reversedById > 0" class="num muted"><SalesFeeIndicator :order="order" /><s>¥{{ formatMoney(saleCents(order) / 100) }}</s></td>
              <td v-else class="num strong" :title="depositTitle(order)"><SalesFeeIndicator :order="order" />¥{{ formatMoney(saleCents(order) / 100) }}</td>
              <td class="ellipsis"><SalesDebtBadge :order="order" chip /></td>
              <td class="ellipsis"><SalesStatusDot :order="order" chip /></td>
              <td class="muted ellipsis" :title="order.createdByName || undefined">{{ order.createdByName || '—' }}</td>
            </tr>
          </tbody>
        </table>

        <!-- 销售退货单（含冲退货单的红冲单） -->
        <table v-else class="sk-table sd-table is-return">
          <colgroup>
            <col style="width: 56px"><col style="width: 104px"><col style="width: 180px"><col><col style="width: 116px"><col style="width: 96px"><col style="width: 184px">
            <col style="width: 232px"><col style="width: 140px"><col style="width: 88px">
            <col style="width: 88px"><col style="width: 92px">
          </colgroup>
          <thead>
            <tr>
              <th class="num">序号</th><th>日期</th><th>单号</th><th>送货地址 / 客户</th><th>联系电话</th><th>原因</th><th>来源原单</th><th>退货商品</th>
              <th class="num">退款金额</th><th>退款状态</th><th>单据状态</th><th>经手人</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(order, index) in orders" :key="order.id"
              tabindex="0"
              class="is-row"
              :class="{
                'is-muted': order.docType === 'REVERSAL' || order.status === 'VOID',
                'is-voided': order.status === 'VOID' || order.reversedById > 0,
              }"
              :title="order.docType === 'REVERSAL' ? `冲销 ${order.sourceOrderNo} · ${order.reason}` : undefined"
              @click="openOrder(order)"
              @keydown.enter="openOrder(order)"
            >
              <td class="num muted">{{ resultFrom + index }}</td>
              <td class="tnum muted">{{ order.date }}</td>
              <td class="tnum strong ellipsis" :title="order.orderNo || undefined">
                <span v-if="order.orderNo">{{ order.orderNo }}</span>
                <span v-else-if="order.status === 'DRAFT'" class="no-number" title="草稿不占单号，过账时才分配">草稿 · 未分配</span>
                <span v-else class="no-number">—</span>
              </td>
              <!-- 送货地址为主视觉重点居左加粗，客户/散客弱化放右侧；无地址时客户兜底 -->
              <td :title="partyTitle(order)">
                <span class="party-cell">
                  <template v-if="order.address">
                    <span class="party-addr">{{ order.address }}</span>
                    <span v-if="order.isWalkIn || order.customerName" class="party-who">
                      <template v-if="order.isWalkIn">
                        <SalesWalkInTag compact />
                        <span class="party-who-name" :class="{ 'is-empty': !order.recipient }">{{ order.recipient || '未留称呼' }}</span>
                      </template>
                      <span v-else class="party-who-name">{{ order.customerName }}</span>
                    </span>
                  </template>
                  <template v-else-if="order.isWalkIn">
                    <SalesWalkInTag compact />
                    <span class="party-addr" :class="{ 'no-number': !order.recipient }">{{ order.recipient || '未留称呼' }}</span>
                    <span class="party-who is-empty">未填地址</span>
                  </template>
                  <template v-else-if="order.customerName">
                    <span class="party-addr">{{ order.customerName }}</span>
                    <span class="party-who is-empty">未填地址</span>
                  </template>
                  <span v-else class="no-number">—</span>
                </span>
              </td>
              <td class="tnum ellipsis" :title="order.recipientPhone || undefined">{{ order.recipientPhone || '—' }}</td>
              <td class="ellipsis" :title="order.reason || undefined">{{ order.reason || '—' }}</td>
              <!-- 来源原单跨多张时只列第一张，其余折成「等 N 张」，悬停看全部 -->
              <!-- 红冲单的来源原单就是被冲的那张退货单 -->
              <td v-if="order.docType === 'REVERSAL'" class="tnum ellipsis" :title="order.sourceOrderNo || undefined">{{ order.sourceOrderNo || '—' }}</td>
              <td v-else class="tnum ellipsis" :title="order.returnSourceNos.join('、') || undefined">
                {{ order.returnSourceNos[0] || '—' }}<span v-if="order.returnSourceNos.length > 1" class="muted"> 等 {{ order.returnSourceNos.length }} 张</span>
              </td>
              <td :title="itemSummary(order).title || undefined">
                <span v-if="itemSummary(order).countText" class="goods-cell">
                  <span v-if="itemSummary(order).codes" class="goods-codes tnum">{{ itemSummary(order).codes }}</span>
                  <span class="goods-count tnum" :class="{ 'is-gap': itemSummary(order).codes && !itemSummary(order).truncated }">{{ itemSummary(order).countText }}</span>
                </span>
                <span v-else class="no-number">—</span>
              </td>
              <td v-if="order.docType === 'REVERSAL'" class="num" title="红冲单不计入销售统计"><SalesFeeIndicator :order="order" />(¥{{ formatMoney(order.totalCents / 100) }})</td>
              <td v-else-if="order.reversedById > 0" class="num muted"><SalesFeeIndicator :order="order" /><s>−¥{{ formatMoney(order.totalCents / 100) }}</s></td>
              <td v-else class="num strong"><SalesFeeIndicator :order="order" />−¥{{ formatMoney(order.totalCents / 100) }}</td>
              <td class="ellipsis"><SalesDebtBadge :order="order" chip /></td>
              <td class="ellipsis"><SalesStatusDot :order="order" chip /></td>
              <td class="muted ellipsis" :title="order.createdByName || undefined">{{ order.createdByName || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 本页合计：单独一条，固定在卡片底部（分页栏上面），行少时也不会悬在表格中间 -->
      <div v-if="!loading && orders.length" class="sd-sum" role="status" aria-label="本页合计">
        <span class="sd-sum-title">本页合计</span>
        <span>{{ pageTotals.count }} 张</span>
        <span class="sd-sum-sep" />
        <span>{{ tab === 'out' ? '出库量' : '退货数' }}</span>
        <strong class="tnum" :class="{ 'is-back': tab === 'return' }">{{ tab === 'return' ? '+' : '' }}{{ pageTotals.qty.toLocaleString() }}</strong>
        <span class="sd-sum-sep" />
        <span>{{ tab === 'out' ? '金额' : '退款金额' }}</span>
        <strong v-tooltip.top="pageAmountTooltip" class="tnum sd-sum-amount">{{ tab === 'return' ? '−' : '' }}¥{{ formatMoney(pageTotals.cents / 100) }}</strong>
        <span v-if="pageTotals.skipped" class="foot-note">另有 {{ pageTotals.skipped }} 张草稿、作废、红冲的不计入</span>
      </div>

      <Pagination
        class="sd-pagination"
        :total="total" :page="page" :page-size="pageSize"
        @change="onPageChange" @update:page-size="onPageSizeChange"
      />
    </section>

    <SalesTrackDialog :visible="trackVisible" @close="trackVisible = false" @changed="refreshStats" />
  </div>
</template>

<style scoped src="../components/stock/stock-page.css"></style>
<style scoped>
/* 本页独有的几处：指标条警告图标，列表行的固定列宽、省略、已红冲降灰 */
.sd-chip-icon { align-self: center; color: var(--fui-warning-fg); }
.sd-sum-amount { cursor: help; text-decoration: underline dotted var(--fui-stroke-2); text-underline-offset: 3px; }
/* 图标和文字间距同单据页按钮 */
.sk-empty :deep(.p-button) { gap: 6px; }
.sd-empty-icon { color: var(--fui-text-disabled); }

.sd-table { table-layout: fixed; }
/* 首末列与卡片头、合计条、分页栏对齐到 16px */
.sd-table thead th:first-child,
.sd-table tbody td:first-child { padding-left: 16px; }
.sd-table thead th:last-child,
.sd-table tbody td:last-child { padding-right: 16px; }
/* 出库单列全部定宽，最小宽度 = 各列之和，窄屏时横向滚动而不是挤压某一列 */
.sd-table.is-out { min-width: 1376px; }
/* 退货单多「原因」「来源原单」两列：定宽列共 1376px，给弹性列「送货地址 / 客户」留足 240px 最小宽 */
.sd-table.is-return { min-width: 1616px; }
.sd-table tbody td { height: 40px; overflow: hidden; white-space: nowrap; }
.sd-table tbody tr:last-child td { border-bottom: none; }
.sd-table tbody tr.is-muted td { color: var(--fui-text-3); }
.sd-table tbody tr.is-muted .strong { color: var(--fui-text-2); font-weight: 500; }
.sd-table tbody tr.is-muted .party-addr { color: var(--fui-text-3); font-weight: 400; }
.sd-table tbody tr.is-voided .party-addr { color: var(--fui-text-3); font-weight: 400; text-decoration: line-through; }
/* 本页合计条：在滚动区和分页栏之间，flex-shrink: 0 让它始终贴在卡片底部 */
.sd-sum {
  flex-shrink: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 8px 16px;
  border-top: 1px solid var(--fui-stroke-2); background: var(--fui-table-footer-bg);
  font-size: var(--fui-fs-sm); color: var(--fui-text-2);
}
.sd-sum-title { font-weight: 600; color: var(--fui-text-1); white-space: nowrap; }
.sd-sum strong { font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); white-space: nowrap; }
.sd-sum strong.is-back { color: var(--fui-success-fg); }
.sd-sum-sep { width: 1px; height: 12px; background: var(--fui-stroke-2); }
.foot-note { margin-left: 4px; color: var(--fui-text-3); }
.sk-card > .sd-pagination { padding: 6px 16px; }
/* 未付款 / 未记账横幅 */
.sd-pending {
  flex: none; display: flex; align-items: flex-start; gap: 8px; padding: 8px 12px;
  border: 1px solid var(--fui-warning-stroke); border-radius: var(--fui-radius-md);
  background: var(--fui-warning-bg); font-size: var(--fui-fs-sm); line-height: 1.6; color: var(--fui-text-2);
}
.sd-pending-icon { flex: none; margin-top: 2px; color: var(--fui-warning-fg); }
.sd-pending-text { display: flex; flex-wrap: wrap; gap: 2px 12px; min-width: 0; }
.sd-pending-text strong { color: var(--fui-text-1); font-weight: 600; }
.sd-pending-link {
  padding: 0; border: 0; background: none; font: inherit; font-weight: 600;
  color: var(--fui-warning-fg); text-decoration: underline; text-underline-offset: 3px; cursor: pointer;
}
.sd-pending-link:hover { color: var(--fui-text-1); }
.ellipsis { overflow: hidden; text-overflow: ellipsis; }
.is-back { color: var(--fui-success-fg); }
.party-cell { display: flex; align-items: center; gap: 8px; min-width: 0; }
.party-addr {
  flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-weight: 500; color: var(--fui-text-1);
}
.party-addr.no-number { font-weight: 400; color: var(--fui-text-3); }
.party-who {
  flex: 0 0 auto; max-width: 38%; min-width: 0;
  display: inline-flex; align-items: center; gap: 4px;
  font-size: var(--fui-fs-sm); color: var(--fui-text-3);
}
.party-who-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.party-who.is-empty,
.party-who-name.is-empty { color: var(--fui-text-disabled); }
.no-number { color: var(--fui-text-3); font-weight: 400; }
.goods-cell { display: flex; align-items: baseline; min-width: 0; }
.goods-codes { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.goods-count { flex: 0 0 auto; white-space: nowrap; color: var(--fui-text-3); }
.goods-count.is-gap { margin-left: 4px; }
</style>
