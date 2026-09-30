<script setup lang="ts">
/**
 * 库存管理：「库存台账」+「盘点单」两个页签。原型见 specs/002-inventory/prototypes/m1-stock.html（v3）。
 *
 * 库存台账：结存按 (编号 × 色号 × 仓库) 一格，**按编号分组、按编号分页**——
 * 有多个格子的编号显示一行汇总，**默认收起**、点箭头展开各格子；同一编号的格子不会被切到两页。
 * 点编号 / 结存数（或双击行、回车）进出入库流水页 /stock/ledger。
 *
 * 几个刻意的默认值：
 * · **默认只看有结存的**。3161 条商品档案里仅 344 条有过进货记录，
 *   全量展示打开就是三千行零，真正在库的反而被淹掉。
 * · **负库存用红底红字常驻显示，不隐藏**。藏起来只会让账实差异沉底。
 * · **没有表尾合计**：不同单位的数量不能相加，金额 M6 前不可信。
 *
 * 本页进了 keepAlive：从流水页 / 盘点单页返回时，筛选、页码、滚动位置都还在。
 *
 * 筛选栏与销售业务列表同一套：左边已生效的标签 +「＋ 添加筛选」（仓库 / 色号 / 结存），右边搜索。
 * 「结存」把原来的两个复选框合成一项：全部（默认）/ 仅负库存；默认值不出标签。
 * 没有「含零结存」：结存归零时后端直接删掉那一格（stock.ts 的 refreshBalance），零结存的格子本来就不存在。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import SearchBox from '../components/common/SearchBox.vue'
import FilterMenu, { type FilterMenuField } from '../components/common/FilterMenu.vue'
import FilterTag from '../components/common/FilterTag.vue'
import Pagination from '../components/layout/Pagination.vue'
import StockCountPanel from '../components/stock/StockCountPanel.vue'
import StockLocationCell from '../components/stock/StockLocationCell.vue'
import PageTabs, { type PageTab } from '../components/layout/PageTabs.vue'
import { getStockBalances, getStockBalancesPaged, getStockStats, getWarehouses } from '../services/stockService'
import { getStockCountOrdersPaged } from '../services/stockCountService'
import { getStorageLocations } from '../services/settingsService'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useSpecProfiles } from '../composables/useSpecProfiles'
import { useRouteTab } from '../composables/useRouteTab'
import { downloadExcel as downloadExcelFile } from '../utils/excel'
import { useAppToast } from '../composables/useAppToast'
import type { StockBalance, StockBalanceFilters, StockStats, Warehouse } from '../types'

const appToast = useAppToast()
const router = useRouter()
const { canViewCost, canApproveInbound } = usePermissions()
const { describeRow } = useSpecProfiles()

/*
 * 页签在页头标题下方（PageTabs），状态写进地址栏 ?tab=counts——旧地址 /stock-counts、
 * 盘点单页的「返回列表」都靠它回到盘点单页签。
 * 盘点单第一次切过去才挂载、才请求，之后 v-show 保住分页和筛选。
 */
const tab = useRouteTab('/stock', ['balances', 'counts'] as const, 'balances')
const countsMounted = ref(tab.value === 'counts')
watch(tab, value => { if (value === 'counts') countsMounted.value = true })
const countLoss = ref(0)
/** 全部草稿数（不是本页）：页签徽标与盘点单页签的指标都用它 */
const draftCount = ref(0)

const tabs = computed<PageTab<'balances' | 'counts'>[]>(() => [
  { value: 'balances', label: '库存台账' },
  { value: 'counts', label: '盘点单', count: draftCount.value, tone: 'warn' },
])

function newCount() {
  void router.push('/stock/counts/new')
}

const warehouses = ref<Warehouse[]>([])
/** 库位字典：台账上改库位的下拉用 */
const locations = ref<string[]>([])
const stats = ref<StockStats>({
  activeGoodsCount: 0, activeBalanceRows: 0, totalQty: 0, dfQty: 0, dfRatio: 0, negativeRows: 0,
})
const exporting = ref(false)
const cellTotal = ref(0)

type BalanceFilters = StockBalanceFilters & { search: string; onlyNonZero: boolean; onlyNegative: boolean }

const {
  rows: balances,
  total,
  page,
  pageSize,
  loading,
  filters,
  resultFrom,
  resultTo,
  reload,
  applyFilters,
  resetFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<StockBalance, BalanceFilters>({
  defaultFilters: () => ({
    search: '', colorScope: undefined, warehouseId: undefined, onlyNonZero: true, onlyNegative: false,
  }),
  defaultPageSize: 25,
  load: async params => {
    const result = await getStockBalancesPaged({ ...params, groupBy: 'goods' })
    cellTotal.value = result.cellTotal ?? result.rows.length
    return result
  },
})

/** 「仅显示有结存」默认勾着，不算用户加的筛选 */
const hasFilters = computed(() => {
  const f = filters.value
  return Boolean(f.search || f.warehouseId || f.colorScope || !f.onlyNonZero || f.onlyNegative)
})

/* ── 筛选：「＋ 添加筛选」的三个字段 ── */
const COLOR_SCOPE_OPTIONS = [
  { label: '仅 DF 混池', value: 'df' },
  { label: '仅实际色号', value: 'batch' },
]
type StockScope = 'nonzero' | 'negative'
const STOCK_SCOPE_OPTIONS: Array<{ label: string; value: StockScope }> = [
  { label: '全部', value: 'nonzero' },
  { label: '仅负库存', value: 'negative' },
]
const stockScope = computed<StockScope>(() => (filters.value.onlyNegative ? 'negative' : 'nonzero'))

const filterFields = computed<FilterMenuField[]>(() => [
  {
    key: 'warehouse', label: '仓库',
    options: warehouses.value.map(w => ({ label: w.name, value: String(w.id) })),
    value: filters.value.warehouseId ? String(filters.value.warehouseId) : undefined,
  },
  { key: 'color', label: '色号', options: COLOR_SCOPE_OPTIONS, value: filters.value.colorScope },
  { key: 'stock', label: '结存', options: STOCK_SCOPE_OPTIONS, value: stockScope.value },
])
const warehouseLabel = computed(() => warehouses.value.find(w => w.id === filters.value.warehouseId)?.name ?? '')
const colorScopeLabel = computed(() => COLOR_SCOPE_OPTIONS.find(o => o.value === filters.value.colorScope)?.label ?? '')
const stockScopeLabel = computed(() => STOCK_SCOPE_OPTIONS.find(o => o.value === stockScope.value)?.label ?? '')

function setWarehouse(id?: number) {
  filters.value.warehouseId = id
  onFilterChange()
}
function setColorScope(scope?: 'df' | 'batch') {
  filters.value.colorScope = scope
  onFilterChange()
}
function setStockScope(scope: StockScope) {
  filters.value.onlyNegative = scope === 'negative'
  filters.value.onlyNonZero = true
  onFilterChange()
}
function onPickFilter(key: string, value: string) {
  if (key === 'warehouse') setWarehouse(Number(value) || undefined)
  else if (key === 'color') setColorScope(value as 'df' | 'batch')
  else setStockScope(value as StockScope)
}

/* ── 按编号分组 ── */
interface BalanceGroup {
  goodsId: number
  first: StockBalance
  cells: StockBalance[]
  qty: number
  colorCount: number
  warehouseCount: number
  hasNegative: boolean
  updatedAt: string
}

const groups = computed<BalanceGroup[]>(() => {
  const map = new Map<number, StockBalance[]>()
  for (const row of balances.value) {
    const list = map.get(row.goodsId)
    if (list) list.push(row)
    else map.set(row.goodsId, [row])
  }
  return [...map.entries()].map(([goodsId, cells]) => ({
    goodsId,
    first: cells[0],
    cells,
    qty: roundQty(cells.reduce((sum, c) => sum + c.qty, 0)),
    colorCount: new Set(cells.map(c => c.colorCode)).size,
    warehouseCount: new Set(cells.map(c => c.warehouseId)).size,
    hasNegative: cells.some(c => c.qty < 0),
    updatedAt: cells.reduce((max, c) => (c.updatedAt > max ? c.updatedAt : max), ''),
  }))
})

/** 展开了的编号。默认全部收起：先看每个编号的合计，要看色号 / 仓库明细再点开 */
const expanded = ref(new Set<number>())
function toggleGroup(goodsId: number) {
  const next = new Set(expanded.value)
  if (next.has(goodsId)) next.delete(goodsId)
  else next.add(goodsId)
  expanded.value = next
}

function roundQty(value: number) {
  return Math.round(value * 10000) / 10000
}

/** 折合「X箱Y片」。负数按绝对值换算再补负号；没配换算规则的显示「—」 */
function packText(row: StockBalance, qty: number) {
  if (qty === 0) return '0'
  const display = describeRow({ spec: row.spec, unit: row.unit, specId: row.specId, qty: Math.abs(qty) })
  if (!display) return '—'
  return qty < 0 ? `−${display.boxText}` : display.boxText
}

function costText(row: StockBalance) {
  return row.lastCostCents == null ? '—' : `¥${(row.lastCostCents / 100).toFixed(2)}`
}

/* ── 下钻到出入库流水 ── */
function openLedger(row: StockBalance, cell = true) {
  void router.push({
    path: '/stock/ledger',
    query: {
      goodsId: String(row.goodsId),
      code: row.code,
      ...(cell ? { colorCode: row.colorCode, warehouseId: String(row.warehouseId) } : {}),
    },
  })
}

/* ── 指标 ── */
const dfPercent = computed(() => (stats.value.dfRatio * 100).toFixed(1))

/**
 * DF 占比是运营纪律指标，不是技术指标。DF 是为「确实没有色号」准备的兜底，
 * 不是为了省事——占比持续走高意味着入库时在图快，批次管理会名存实亡。
 */
const dfLevel = computed(() => {
  const ratio = stats.value.dfRatio
  if (ratio >= 0.4) return 'is-danger'
  if (ratio >= 0.25) return 'is-warn'
  return ''
})

function showNegative() {
  setStockScope('negative')
}

async function loadStats() {
  stats.value = await getStockStats(filters.value.warehouseId)
}

async function loadDraftCount() {
  draftCount.value = (await getStockCountOrdersPaged({ status: 'DRAFT', page: 1, pageSize: 1 })).total
}

async function loadAll(silent = false) {
  await Promise.all([reload({ silent }), loadStats(), loadDraftCount()])
}

function onFilterChange() {
  void applyFilters()
  void loadStats()
}

function onResetFilters() {
  void resetFilters()
  void loadStats()
}

async function exportExcel() {
  if (exporting.value) return
  exporting.value = true
  try {
    // 导出走「当前筛选的全量」而不是当前页——用户要的是这批数据，不是这一屏
    const { search, warehouseId, colorScope, onlyNonZero, onlyNegative } = filters.value
    const rows = await getStockBalances({ search, warehouseId, colorScope, onlyNonZero, onlyNegative })
    if (rows.length === 0) {
      appToast.warn('没有可导出的库存数据', undefined, 2000)
      return
    }
    downloadExcelFile({
      filename: `stock-${new Date().toISOString().slice(0, 10)}.xls`,
      headers: ['编号', '供货商', '品牌', '规格', '色号', '仓库', '库位', '结存', '单位', '折合', '最后变动'],
      rows,
      mapRow: row => [
        row.code, row.supplierName, row.brand, row.spec, row.colorCode, row.warehouseName, row.location,
        String(row.qty), row.unit, packText(row, row.qty), row.updatedAt,
      ],
    })
    appToast.success('导出成功', `${rows.length} 条`, 2000)
  } finally {
    exporting.value = false
  }
}

onMounted(async () => {
  ;[warehouses.value, locations.value] = await Promise.all([getWarehouses(), getStorageLocations()])
  await loadAll()
})

// 改库位的接口会触发 stock 同步刷新；库位字典改动也归在 stock 下
useDataSyncRefresh(['stock', 'goods'], async () => {
  ;[locations.value] = await Promise.all([getStorageLocations(), loadAll(true)])
})
</script>

<template>
  <div class="sk-page">
    <!-- ── 1. 标题、指标、动作 ── -->
    <header class="sk-bar has-tabs" role="region" aria-label="库存管理">
      <div class="sk-bar-row">
        <div class="sk-heading">
          <div class="sk-title"><h1>库存管理</h1></div>
          <p v-if="tab === 'balances'" class="sk-desc">点编号或结存数查看出入库流水</p>
          <p v-else class="sk-desc">期初建账与日常盘盈盘亏 · 过账后直接影响库存</p>
        </div>

        <div v-if="tab === 'counts'" class="sk-chips">
          <div class="sk-chip">
            <span class="sk-chip-label">草稿</span>
            <span class="sk-chip-value">{{ draftCount }}</span>
            <span class="sk-chip-label">张</span>
          </div>
          <div class="sk-chip">
            <span class="sk-chip-label">本页盘亏</span>
            <span class="sk-chip-value" :class="{ 'is-danger': countLoss < 0 }">{{ countLoss }}</span>
          </div>
        </div>
        <div v-else class="sk-chips">
          <div class="sk-chip">
            <span class="sk-chip-label">在库编号</span>
            <span class="sk-chip-value">{{ stats.activeGoodsCount }}</span>
          </div>
          <div class="sk-chip" v-tooltip.bottom="'有结存的「编号 × 色号 × 仓库」格子数'">
            <span class="sk-chip-label">在库色号</span>
            <span class="sk-chip-value">{{ stats.activeBalanceRows }}</span>
          </div>
          <div
            class="sk-chip"
            v-tooltip.bottom="'DF 是「未指定色号」的混池。占比持续走高意味着入库时在图快，批次管理会名存实亡——这是运营纪律问题，系统只能提供可见性'"
          >
            <span class="sk-chip-label">DF 占比</span>
            <span class="sk-chip-value" :class="dfLevel">{{ dfPercent }}%</span>
            <span class="sk-bar-mini" aria-hidden="true">
              <i :class="dfLevel" :style="{ width: `${Math.min(100, stats.dfRatio * 100)}%` }"></i>
            </span>
          </div>
          <button
            v-if="stats.negativeRows > 0"
            type="button"
            class="sk-chip is-link"
            title="只看负库存"
            @click="showNegative"
          >
            <span class="sk-chip-label">负库存</span>
            <span class="sk-chip-value is-danger">{{ stats.negativeRows }}</span>
            <span class="sk-chip-label">项</span>
          </button>
        </div>

        <div class="sk-actions">
          <template v-if="tab === 'balances'">
            <Button size="small" severity="secondary" outlined :disabled="exporting || total === 0" @click="exportExcel">
              <FluentIcon :name="exporting ? 'sync' : 'arrow-upload'" :size="14" :class="{ spin: exporting }" />
              <span>导出 Excel</span>
            </Button>
            <Button size="small" severity="secondary" outlined @click="router.push('/stock/ledger')">
              <FluentIcon name="history" :size="14" />
              <span>全部流水</span>
            </Button>
          </template>
          <Button size="small" class="fui-btn-primary" @click="newCount">
            <FluentIcon name="add" :size="14" />
            <span>新建盘点单</span>
          </Button>
        </div>
      </div>
      <PageTabs v-model="tab" :tabs="tabs" aria-label="库存管理页签" />
    </header>

    <!-- ── 库存台账 ── -->
    <div v-show="tab === 'balances'" class="sk-pane">
      <div class="sk-toolbar sk-fbar" aria-label="搜索与筛选">
        <div class="sk-fgroup">
          <FilterTag v-if="filters.warehouseId" label="仓库" :value="warehouseLabel" @clear="setWarehouse(undefined)" />
          <FilterTag v-if="filters.colorScope" label="色号" :value="colorScopeLabel" @clear="setColorScope(undefined)" />
          <!-- 「全部」是默认值，不出标签；清掉「仅负库存」就回到全部 -->
          <FilterTag v-if="stockScope !== 'nonzero'" label="结存" :value="stockScopeLabel" @clear="setStockScope('nonzero')" />
          <FilterMenu :fields="filterFields" @pick="onPickFilter" />
          <button v-if="hasFilters" type="button" class="sk-clear" title="重置所有筛选条件" @click="onResetFilters">
            <FluentIcon name="filter-dismiss" :size="13" />
            <span>清除筛选</span>
          </button>
        </div>
        <div class="sk-fgroup sk-fgroup-search">
          <SearchBox
            v-model="filters.search"
            placeholder="编号 / 供货商 / 品牌 / 规格 / 色号"
            :debounce="300"
            @search="onFilterChange"
          />
        </div>
      </div>

      <section class="sk-card" aria-label="库存结存列表">
        <header class="sk-card-head">
          <div>
            <h2 class="sk-card-title">结存明细</h2>
            <p class="sk-card-sub">一格 = 编号 × 色号 × 仓库 · 点编号或结存数查看流水</p>
          </div>
          <span class="sk-count">
            第 <strong>{{ resultFrom }}–{{ resultTo }}</strong> 个编号 / 共 {{ total }} 个 · {{ cellTotal }} 格
          </span>
        </header>

        <div class="sk-scroll">
          <div v-if="loading" class="sk-empty">
            <FluentIcon name="sync" :size="24" class="spin" />
            <span>正在加载库存数据...</span>
          </div>

          <div v-else-if="groups.length === 0" class="sk-empty">
            <FluentIcon name="box" :size="32" />
            <strong>没有符合条件的库存</strong>
            <template v-if="hasFilters">
              <span>调整筛选条件，或重置后重试</span>
              <Button size="small" severity="secondary" outlined class="mt-2" @click="onResetFilters">重置筛选</Button>
            </template>
            <template v-else>
              <span>库存来自盘点建账与采购入库，先去开一张盘点单</span>
              <Button size="small" class="fui-btn-primary mt-2" @click="newCount">
                <FluentIcon name="add" :size="14" />
                <span>去盘点建账</span>
              </Button>
            </template>
          </div>

          <table v-else class="sk-table">
            <thead>
              <tr>
                <th style="width: 140px">编号</th>
                <th style="width: 130px" title="商品档案上绑定的供货商；编号会重名，靠它区分">供货商</th>
                <th style="width: 110px">品牌</th>
                <th style="width: 100px">规格</th>
                <th style="width: 90px" class="ctr">色号</th>
                <th style="width: 100px">仓库</th>
                <th style="width: 100px" :title="canApproveInbound ? '这批货现在放在哪；点一下可修改' : '这批货现在放在哪'">库位</th>
                <th style="width: 100px" class="num">结存</th>
                <th style="width: 56px">单位</th>
                <th style="width: 100px" class="num" title="按规格换算规则折成包装单位">折合</th>
                <!-- 无 view.cost 权限时整列隐藏。后端已把成本字段置 null，这里同步藏掉 -->
                <th v-if="canViewCost" style="width: 110px" class="num" title="最近一笔入库成本，仅供参考，不参与计算">
                  最近进价<span class="hint">参考</span>
                </th>
                <th style="width: 150px">最后变动</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="group in groups" :key="group.goodsId">
                <!-- 单格子的编号：普通一行 -->
                <tr
                  v-if="group.cells.length === 1"
                  class="is-row"
                  :class="{ 'is-negative': group.first.qty < 0 }"
                  tabindex="0"
                  @dblclick="openLedger(group.first)"
                  @keydown.enter="openLedger(group.first)"
                >
                  <td>
                    <!-- 占住箭头的位置，编号才和可折叠的行对齐 -->
                    <span class="sk-caret-gap" aria-hidden="true"></span>
                    <button type="button" class="sk-link strong" @click="openLedger(group.first, false)">{{ group.first.code }}</button>
                  </td>
                  <td class="sk-supplier" :class="{ muted: !group.first.supplierName }" :title="group.first.supplierName">{{ group.first.supplierName || '—' }}</td>
                  <td :class="{ muted: !group.first.brand }">{{ group.first.brand || '—' }}</td>
                  <td>{{ group.first.spec }}</td>
                  <td class="ctr">
                    <span class="batch" :class="{ 'batch--df': group.first.colorCode === 'DF' }">{{ group.first.colorCode }}</span>
                  </td>
                  <td class="muted">{{ group.first.warehouseName }}</td>
                  <td>
                    <StockLocationCell
                      :row="group.first" :locations="locations" :editable="canApproveInbound"
                      @saved="group.first.location = $event"
                    />
                  </td>
                  <td class="num">
                    <button
                      type="button"
                      class="sk-link tnum strong"
                      :class="{ 'is-danger': group.first.qty < 0 }"
                      @click="openLedger(group.first)"
                    >{{ group.first.qty.toLocaleString() }}</button>
                  </td>
                  <td class="muted">{{ group.first.unit }}</td>
                  <td class="num muted">{{ packText(group.first, group.first.qty) }}</td>
                  <td v-if="canViewCost" class="num" :class="{ muted: group.first.lastCostCents == null }">{{ costText(group.first) }}</td>
                  <td class="muted tnum">{{ group.first.updatedAt }}</td>
                </tr>

                <!-- 多格子的编号：汇总行 + 可折叠的格子行 -->
                <template v-else>
                  <tr
                    class="is-row is-group"
                    tabindex="0"
                    @dblclick="openLedger(group.first, false)"
                    @keydown.enter="openLedger(group.first, false)"
                  >
                    <td>
                      <button
                        type="button"
                        class="sk-caret"
                        :class="{ 'is-open': expanded.has(group.goodsId) }"
                        :aria-label="expanded.has(group.goodsId) ? '收起' : '展开'"
                        @click.stop="toggleGroup(group.goodsId)"
                        @dblclick.stop
                      >
                        <FluentIcon name="chevron-right" :size="12" />
                      </button>
                      <button type="button" class="sk-link strong" @click="openLedger(group.first, false)">{{ group.first.code }}</button>
                    </td>
                    <td class="sk-supplier" :class="{ muted: !group.first.supplierName }" :title="group.first.supplierName">{{ group.first.supplierName || '—' }}</td>
                    <td :class="{ muted: !group.first.brand }">{{ group.first.brand || '—' }}</td>
                    <td>{{ group.first.spec }}</td>
                    <td class="ctr">
                      <span
                        v-if="group.colorCount === 1"
                        class="batch"
                        :class="{ 'batch--df': group.first.colorCode === 'DF' }"
                      >{{ group.first.colorCode }}</span>
                      <span v-else class="muted" style="font-size: 12px">{{ group.colorCount }} 个色号</span>
                    </td>
                    <td class="muted">{{ group.warehouseCount === 1 ? group.first.warehouseName : `${group.warehouseCount} 个仓库` }}</td>
                    <td></td>
                    <td class="num nowrap">
                      <button
                        type="button"
                        class="sk-link tnum strong"
                        :class="{ 'is-danger': group.qty < 0 }"
                        @click="openLedger(group.first, false)"
                      >{{ group.qty.toLocaleString() }}</button>
                      <span v-if="group.hasNegative" class="sk-neg-dot" title="含负库存的色号"></span>
                    </td>
                    <td class="muted">{{ group.first.unit }}</td>
                    <td class="num muted">{{ packText(group.first, group.qty) }}</td>
                    <td v-if="canViewCost"></td>
                    <td class="muted tnum">{{ group.updatedAt }}</td>
                  </tr>
                  <template v-if="expanded.has(group.goodsId)">
                    <tr
                      v-for="cell in group.cells"
                      :key="`${cell.colorCode}-${cell.warehouseId}`"
                      class="is-row is-child"
                      :class="{ 'is-negative': cell.qty < 0 }"
                      tabindex="0"
                      @dblclick="openLedger(cell)"
                      @keydown.enter="openLedger(cell)"
                    >
                      <td class="muted">{{ cell.code }}</td>
                      <td></td>
                      <td></td>
                      <td></td>
                      <td class="ctr">
                        <span class="batch" :class="{ 'batch--df': cell.colorCode === 'DF' }">{{ cell.colorCode }}</span>
                      </td>
                      <td class="muted">{{ cell.warehouseName }}</td>
                      <td>
                        <StockLocationCell
                          :row="cell" :locations="locations" :editable="canApproveInbound"
                          @saved="cell.location = $event"
                        />
                      </td>
                      <td class="num">
                        <button
                          type="button"
                          class="sk-link tnum strong"
                          :class="{ 'is-danger': cell.qty < 0 }"
                          @click="openLedger(cell)"
                        >{{ cell.qty.toLocaleString() }}</button>
                      </td>
                      <td class="muted">{{ cell.unit }}</td>
                      <td class="num muted">{{ packText(cell, cell.qty) }}</td>
                      <td v-if="canViewCost" class="num" :class="{ muted: cell.lastCostCents == null }">{{ costText(cell) }}</td>
                      <td class="muted tnum">{{ cell.updatedAt }}</td>
                    </tr>
                  </template>
                </template>
              </template>
            </tbody>
          </table>
        </div>

        <footer class="sk-foot">
          <span>结存来自出入库流水汇总 · 多个格子的编号点左侧箭头展开</span>
          <Pagination
            :total="total"
            :page="page"
            :page-size="pageSize"
            @change="onPageChange"
            @update:page-size="onPageSizeChange"
          />
        </footer>
      </section>
    </div>

    <!-- ── 盘点单 ── -->
    <StockCountPanel
      v-if="countsMounted" v-show="tab === 'counts'"
      @loss="countLoss = $event"
    />
  </div>
</template>

<style scoped src="../components/stock/stock-page.css"></style>
<style scoped>
/* 一个页签的内容：工具栏 + 列表，高度撑满 */
.sk-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
/* 供货商名可能很长，截断后悬停看全称 */
.sk-supplier { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
