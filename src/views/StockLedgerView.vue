<script setup lang="ts">
/**
 * 出入库流水（/stock/ledger）。原型见 specs/002-inventory/prototypes/m1-stock.html（v3）场景②。
 * 2026-09-25 替换原来的流水抽屉。
 *
 * · **筛选条件全在地址栏**：从台账点进来带着 goodsId / colorCode / warehouseId，
 *   改筛选用 router.replace，浏览器后退直接回台账（台账页 keepAlive，筛选和页码都还在）。
 * · 按时间**正序**，「结存」列是该格子过完这一笔后的结存（后端按格子全部流水累计，
 *   不受日期 / 类型筛选影响）。
 * · 编号框只能**选定一件商品**（goodsId），不做模糊查询：编号会在不同供货商之间重名，
 *   模糊查出来的是好几件货混在一起，色号、汇总、对账都没法做。不选编号 = 看全部流水。
 * · 选定了编号（goodsId）才汇总数量：不同编号单位不同，加起来没有意义。
 *   选定编号且没按类型筛时，首行是起始日之前的结存，汇总条校验「期初 + 入 − 出 = 期末」
 *   与台账当前结存是否一致——结存只是流水的冗余，冗余就会漂，把校验摆在用户眼前。
 *
 * 2026-10-03 筛选栏照销售业务列表重做：左边日期范围（DateRangeFilter，默认本月）+ 已生效的标签 +「＋ 添加筛选」
 * （仓库 / 类型，选定编号后多一项色号）+「清除筛选」；右边是编号框（选定一件商品，不做模糊查询，原因见上）。
 * 日期清掉 = 不限（地址栏里写成空串）；「清除筛选」回到默认（本月、不限编号）。
 *
 * 2026-10-24 按「编号 · 色号 · 库位」分开显示（以前按编号 · 色号）：数据取按库位的流水
 * （/api/stock/location-movements），一笔从两处扣的出库是两行，台账上手工挪库位记成「库位调整」两行；
 * 结存按库位各自累计。选定编号后多一项「库位」筛选（含已出完的库位，未指定库位的货单独一项）。
 */
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import Button from 'primevue/button'
import FilterBar from '../components/common/FilterBar.vue'
import FilterMenu, { type FilterMenuField } from '../components/common/FilterMenu.vue'
import FilterTag from '../components/common/FilterTag.vue'
import DateRangeFilter from '../components/common/DateRangeFilter.vue'
import Pagination from '../components/layout/Pagination.vue'
import StockGoodsLookup from '../components/stock/StockGoodsLookup.vue'
import { getStockBalances, getStockLocationMovementsPaged } from '../services/stockService'
import { useCurrentWarehouse } from '../composables/useCurrentWarehouse'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { useSpecProfiles } from '../composables/useSpecProfiles'
import { NO_LOCATION_FILTER, type Goods, type StockBalance, type StockLedgerType, type StockLocationMovement, type StockMovementSummary } from '../types'
import { useColorLabel } from '../composables/useColorLabel'

const { colorLabel } = useColorLabel()

const route = useRoute()
const router = useRouter()
const { describeRow } = useSpecProfiles()

const MOVEMENT_LABELS: Record<StockLedgerType, string> = {
  OPENING: '期初建账',
  PURCHASE_IN: '采购入库',
  SALES_OUT: '销售出库',
  SALES_RETURN_IN: '销售退货',
  PURCHASE_RETURN_OUT: '采购退货',
  COUNT_ADJUST: '盘点调整',
  MANUAL_ADJUST: '手工调整',
  MERGE_OUT: '合并调出',
  MERGE_IN: '合并调入',
  LOCATION_MOVE: '库位调整',
}

const MOVEMENT_TONE: Record<StockLedgerType, string> = {
  OPENING: 'draft',
  PURCHASE_IN: 'done',
  SALES_OUT: 'info',
  SALES_RETURN_IN: 'done',
  PURCHASE_RETURN_OUT: 'info',
  COUNT_ADJUST: 'pending',
  MANUAL_ADJUST: 'pending',
  MERGE_OUT: 'draft',
  MERGE_IN: 'draft',
  LOCATION_MOVE: 'pending',
}

const COUNT_SOURCE_TYPE = 'stock_count_item'

const typeOptions = (Object.keys(MOVEMENT_LABELS) as StockLedgerType[]).map(value => ({ label: MOVEMENT_LABELS[value], value: String(value) }))

function localDate(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
const today = localDate()
const monthStart = `${today.slice(0, 8)}01`

/* ── 地址栏 ⇄ 筛选 ── */
interface LedgerState {
  goodsId: number | undefined
  code: string
  colorCode: string
  /** 库位：空串 = 不限，NO_LOCATION_FILTER = 未指定库位的货 */
  location: string
  warehouseId: number | undefined
  type: StockLedgerType | ''
  /** 地址栏没带时用默认值；带了空串表示「不限」 */
  dateFrom: string
  dateTo: string
  page: number
  pageSize: number
}

function readString(key: string, fallback = '') {
  const value = route.query[key]
  if (value === undefined) return fallback
  return String(Array.isArray(value) ? value[0] ?? '' : value ?? '')
}

function readId(key: string) {
  const value = Number(readString(key))
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function readQuery(): LedgerState {
  const goodsId = readId('goodsId')
  return {
    goodsId,
    // code 只是选定商品的编号回显；没有 goodsId 时不再拿它做模糊查询（旧链接带着也忽略）
    code: goodsId ? readString('code') : '',
    colorCode: readString('colorCode'),
    // 库位跟着编号，没选定编号时不筛
    location: goodsId ? readString('location') : '',
    // 仓库固定为顶栏的当前仓库，地址栏里的 warehouseId（旧链接带着）一律忽略
    warehouseId: currentWarehouseId.value || undefined,
    type: readString('type') as StockLedgerType | '',
    dateFrom: readString('dateFrom', monthStart),
    dateTo: readString('dateTo', today),
    page: Math.max(1, Number(readString('page', '1')) || 1),
    pageSize: Math.max(1, Number(readString('pageSize', '50')) || 50),
  }
}

const { warehouses, currentWarehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()
const state = reactive<LedgerState>(readQuery())

function applyQuery(patch: Partial<LedgerState>, keepPage = false) {
  const next = { ...state, ...patch }
  if (!keepPage) next.page = 1
  const query: LocationQueryRaw = {
    goodsId: next.goodsId ? String(next.goodsId) : undefined,
    code: next.code || undefined,
    colorCode: next.colorCode || undefined,
    location: next.location || undefined,
    type: next.type || undefined,
    dateFrom: next.dateFrom,
    dateTo: next.dateTo,
    page: next.page > 1 ? String(next.page) : undefined,
    pageSize: next.pageSize !== 50 ? String(next.pageSize) : undefined,
  }
  void router.replace({ path: '/stock/ledger', query })
}

function resetFilters() {
  void router.replace({ path: '/stock/ledger' })
}

/* ── 数据 ── */
const rows = ref<StockLocationMovement[]>([])
const total = ref(0)
const summary = ref<StockMovementSummary | null>(null)
/** 选定编号时，这个范围（编号、色号）里出现过的库位，含已出完的；空串 = 未指定 */
const ledgerLocations = ref<string[]>([])
const loading = ref(false)
/** 选定编号时，该编号所有格子的当前结存（色号下拉、单位、换算、对账都用它） */
const goodsCells = ref<StockBalance[]>([])
let cellsGoodsId: number | undefined

const colorOptions = computed(() =>
  [...new Set(goodsCells.value.map(c => c.colorCode))].sort().map(value => ({ label: colorLabel(value), value })))

function locationLabel(location: string) {
  return location || '未指定'
}
/** 地址栏里的库位筛选值 → 库位名（空串 = 未指定） */
const filterLocation = computed(() => (state.location === NO_LOCATION_FILTER ? '' : state.location))
const locationOptions = computed(() =>
  ledgerLocations.value.map(location => ({ label: locationLabel(location), value: location || NO_LOCATION_FILTER })))

/* 「＋ 添加筛选」：类型；色号、库位跟着编号，选定了商品才有。仓库在顶栏固定选择，不在这里 */
const filterFields = computed<FilterMenuField[]>(() => [
  ...(state.goodsId ? [{ key: 'color', label: '色号', options: colorOptions.value, value: state.colorCode || undefined }] : []),
  ...(state.goodsId ? [{ key: 'location', label: '库位', options: locationOptions.value, value: state.location || undefined }] : []),
  { key: 'type', label: '类型', options: typeOptions, value: state.type || undefined },
])
function onPickFilter(key: string, value: string) {
  // 换了色号，原来选的库位不一定还有
  if (key === 'color') applyQuery({ colorCode: value, location: '' })
  else if (key === 'location') applyQuery({ location: value })
  else applyQuery({ type: value as StockLedgerType })
}
function setDateRange(range: { from?: string; to?: string }) {
  // 清掉 = 不限：地址栏里要显式写成空串，不然读回来又是默认的本月
  applyQuery({ dateFrom: range.from ?? '', dateTo: range.to ?? '' })
}

/** 刚在编号框选中的商品。这件商品还没有结存格子时，供货商 / 规格靠它显示 */
const pickedGoods = ref<Goods | null>(null)

async function load() {
  loading.value = true
  try {
    await ensureCurrentWarehouse()
    state.warehouseId = currentWarehouseId.value || undefined
    if (state.goodsId !== cellsGoodsId) {
      cellsGoodsId = state.goodsId
      // soldOut: 'all'：已出完的色号也要进色号下拉——从台账点已出完的那一格进来，下拉里得有它。
      // 只取当前仓库的格子：色号下拉、对账都只看这个仓库
      goodsCells.value = state.goodsId
        ? await getStockBalances({ goodsId: state.goodsId, warehouseId: state.warehouseId, soldOut: 'all' })
        : []
    }
    const result = await getStockLocationMovementsPaged({
      goodsId: state.goodsId,
      colorCode: state.colorCode || undefined,
      location: state.location || undefined,
      warehouseId: state.warehouseId,
      type: state.type || undefined,
      dateFrom: state.dateFrom || undefined,
      dateTo: state.dateTo || undefined,
      order: 'asc',
      withSummary: true,
      page: state.page,
      pageSize: state.pageSize,
    })
    rows.value = result.rows
    total.value = result.total
    summary.value = result.summary ?? null
    ledgerLocations.value = result.locations ?? []
  } finally {
    loading.value = false
  }
}

watch(
  () => route.fullPath,
  () => {
    if (route.path !== '/stock/ledger') return
    Object.assign(state, readQuery())
    void load()
  },
  { immediate: true },
)

// 顶栏切换了当前仓库：回到第一页重取
watch(currentWarehouseId, () => {
  if (route.path !== '/stock/ledger') return
  state.page = 1
  cellsGoodsId = -1 // 格子按仓库取的，要重取
  void load()
})

useDataSyncRefresh(['stock'], async () => {
  cellsGoodsId = -1
  await load()
})

function onGoodsSelect(goods: Goods) {
  pickedGoods.value = goods
  if (goods.id === state.goodsId) return
  // 换了商品，原来选的色号、库位不一定还有
  applyQuery({ goodsId: goods.id, code: goods.code, colorCode: '', location: '' })
}

function onGoodsClear() {
  pickedGoods.value = null
  applyQuery({ goodsId: undefined, code: '', colorCode: '', location: '' })
}

/* ── 汇总与展示 ── */
const unit = computed(() => goodsCells.value[0]?.unit ?? rows.value[0]?.unit ?? '')
const scoped = computed(() => Boolean(state.goodsId))
const showOpeningRow = computed(() => scoped.value && !state.type && state.page === 1 && Boolean(state.dateFrom))

const closingQty = computed(() => {
  if (!summary.value) return 0
  return round(summary.value.openingQty + summary.value.inQty - summary.value.outQty)
})

/** 台账当前结存（同一范围，筛了库位就是那一处的数量）。截止日到今天且没按类型筛时，期末应与它相等 */
const currentQty = computed(() => round(goodsCells.value
  .filter(c => (!state.colorCode || c.colorCode === state.colorCode) && (!state.warehouseId || c.warehouseId === state.warehouseId))
  .reduce((sum, c) => sum + (state.location
    ? c.locations.filter(split => split.location === filterLocation.value).reduce((n, split) => n + split.qty, 0)
    : c.qty), 0)))

const consistency = computed<'ok' | 'drift' | null>(() => {
  if (!scoped.value || state.type || !summary.value) return null
  if (state.dateTo && state.dateTo < today) return null
  return closingQty.value === currentQty.value ? 'ok' : 'drift'
})

const closingPack = computed(() => {
  const cell = goodsCells.value[0]
  if (!cell || closingQty.value === 0) return ''
  const display = describeRow({ spec: cell.spec, unit: cell.unit, specId: cell.specId, qty: Math.abs(closingQty.value) })
  if (!display) return ''
  return closingQty.value < 0 ? `−${display.boxText}` : display.boxText
})

const titleCode = computed(() => (state.goodsId ? state.code || rows.value[0]?.code || '' : ''))
/** 选中的那件商品（结存格子优先，没有格子时退回编号框里选中的商品） */
const pickedForState = computed(() => (pickedGoods.value?.id === state.goodsId ? pickedGoods.value : null))
/** 编号会重名，带着供货商才知道看的是哪一件 */
const titleSupplier = computed(() => (state.goodsId ? goodsCells.value[0]?.supplierName || pickedForState.value?.supplierName || '' : ''))
/** 规格连同单位（如「600×1200 mm」）；规格和单位取自同一来源，不拼两件货的 */
const titleSpec = computed(() => {
  if (!state.goodsId) return ''
  const source = goodsCells.value[0]?.spec ? goodsCells.value[0] : pickedForState.value
  if (!source?.spec) return ''
  return source.specUnit ? `${source.spec} ${source.specUnit}` : source.spec
})
const titleWarehouse = computed(() => warehouses.value.find(w => w.id === state.warehouseId)?.name ?? '')
const typeLabel = computed(() => (state.type ? MOVEMENT_LABELS[state.type] ?? state.type : ''))
const hasFilters = computed(() => Boolean(
  state.goodsId || state.code || state.colorCode || state.location || state.type
  || state.dateFrom !== monthStart || state.dateTo !== today,
))

function round(value: number) {
  return Math.round(value * 10000) / 10000
}

function signed(value: number) {
  const text = Math.abs(value).toLocaleString()
  return value > 0 ? `+${text}` : value < 0 ? `−${text}` : '0'
}

function openSource(row: StockLocationMovement) {
  if ([COUNT_SOURCE_TYPE, 'stock_count_reversal'].includes(row.sourceType) && row.sourceOrderId > 0) {
    void router.push(`/stock/counts/${row.sourceOrderId}`)
  }
}

/** 编号合并：跳到另一头编号的流水（被合并编号档案已删，流水还在） */
function openMergeOther(row: StockLocationMovement) {
  applyQuery({ goodsId: row.mergeOtherGoodsId, code: row.mergeOtherCode, colorCode: row.mergeOtherColor, location: '' })
}

function goBack() {
  if (window.history.state?.back) router.back()
  else void router.push('/stock')
}
</script>

<template>
  <div class="sk-page">
    <header class="sk-bar" role="region" aria-label="出入库流水">
      <div class="sk-heading">
        <div class="sk-title">
          <h1>出入库流水</h1>
        </div>
        <p class="sk-desc">按时间正序 · 一笔从几个库位出入就分几行 · 「结存」为该编号、色号、库位过完这一行后的结存</p>
      </div>
      <span class="sk-spacer"></span>
      <div class="sk-actions">
        <Button size="small" severity="secondary" outlined @click="goBack">
          <FluentIcon name="chevron-left" :size="14" />
          <span>返回库存台账</span>
        </Button>
      </div>
    </header>

    <FilterBar class="ledger-fbar" aria-label="搜索与筛选" :clearable="hasFilters" @clear="resetFilters">
      <DateRangeFilter label="流水日期" :from="state.dateFrom || undefined" :to="state.dateTo || undefined" @change="setDateRange" />
      <FilterTag v-if="state.colorCode" label="色号" :value="colorLabel(state.colorCode)" @clear="applyQuery({ colorCode: '' })" />
      <FilterTag v-if="state.location" label="库位" :value="locationLabel(filterLocation)" @clear="applyQuery({ location: '' })" />
      <FilterTag v-if="state.type" label="类型" :value="typeLabel" @clear="applyQuery({ type: '' })" />
      <FilterMenu :fields="filterFields" @pick="onPickFilter" />
      <template #search>
        <StockGoodsLookup
          :code="state.code"
          :supplier-name="titleSupplier"
          @select="onGoodsSelect"
          @clear="onGoodsClear"
        />
      </template>
    </FilterBar>

    <div class="sk-summary" aria-label="汇总">
      <!-- 选定商品后，看的是哪一件摆在汇总卡片最前面，统计数字跟在后面 -->
      <div v-if="titleCode" class="sk-scope">
        <span>型号<b class="tnum">{{ titleCode }}</b></span>
        <span v-if="titleSupplier">供货商<b>{{ titleSupplier }}</b></span>
        <span v-if="titleSpec">规格<b>{{ titleSpec }}</b></span>
        <span v-if="state.colorCode">
          色号<span class="batch" :class="{ 'batch--df': state.colorCode === 'DF' }">{{ colorLabel(state.colorCode) }}</span>
        </span>
        <span v-if="state.location">库位<b>{{ locationLabel(filterLocation) }}</b></span>
        <span v-if="titleWarehouse">仓库<b>{{ titleWarehouse }}</b></span>
      </div>
      <template v-if="scoped && summary">
        <span>期初<b>{{ summary.openingQty.toLocaleString() }}</b></span>
        <span>本期入库<b class="is-in">{{ summary.inQty.toLocaleString() }}</b></span>
        <span>本期出库<b class="is-danger">{{ summary.outQty.toLocaleString() }}</b></span>
        <template v-if="!state.type">
          <span>期末<b :class="{ 'is-danger': closingQty < 0 }">{{ closingQty.toLocaleString() }}</b> {{ unit }}</span>
          <span v-if="closingPack">折合<b>{{ closingPack }}</b></span>
        </template>
        <span v-if="consistency === 'ok'" class="sk-ok">
          <FluentIcon name="checkmark" :size="13" /> 与台账结存一致
        </span>
        <span v-else-if="consistency === 'drift'" class="is-danger sk-drift">
          <FluentIcon name="warning" :size="13" />
          与台账结存（{{ currentQty.toLocaleString() }}）不一致，请联系管理员对账
        </span>
      </template>
      <template v-else>
        <span>本期流水<b>{{ total.toLocaleString() }}</b> 笔</span>
        <span class="muted">选定编号后显示期初 / 入 / 出 / 期末（不同编号单位不同，不做数量合计）</span>
      </template>
    </div>

    <section class="sk-card" aria-label="流水明细">
      <div class="sk-scroll">
        <div v-if="loading && rows.length === 0" class="sk-empty">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载流水...</span>
        </div>

        <div v-else-if="rows.length === 0 && !showOpeningRow" class="sk-empty">
          <FluentIcon name="history" :size="32" />
          <strong>这个范围内没有流水</strong>
          <span>调整日期或筛选条件试试</span>
        </div>

        <table v-else class="sk-table">
          <thead>
            <tr>
              <th style="width: 100px">日期</th>
              <th style="width: 110px">类型</th>
              <th style="width: 180px">来源单号</th>
              <th style="width: 240px">编号 · 色号 · 库位</th>
              <th style="width: 100px">仓库</th>
              <th class="num" style="width: 90px">入库</th>
              <th class="num" style="width: 90px">出库</th>
              <th class="num" style="width: 100px">结存</th>
              <th style="width: 50px">单位</th>
              <th style="width: 120px">经办人</th>
              <th>备注</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="showOpeningRow && summary" class="is-opening">
              <td class="tnum nowrap">{{ state.dateFrom }} 前</td>
              <td><span class="pill pill--draft pill--plain">期初</span></td>
              <td>—</td>
              <td class="nowrap">
                {{ titleCode }}<template v-if="state.colorCode"> · <span class="batch" :class="{ 'batch--df': state.colorCode === 'DF' }">{{ colorLabel(state.colorCode) }}</span></template>
                <template v-if="state.location"> · <span class="loc-chip" :class="{ 'loc-chip--empty': !filterLocation }">{{ locationLabel(filterLocation) }}</span></template>
              </td>
              <td>{{ titleWarehouse || '—' }}</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num strong" :class="{ 'is-danger': summary.openingQty < 0 }">{{ summary.openingQty.toLocaleString() }}</td>
              <td>{{ unit }}</td>
              <td></td>
              <td>起始日之前的结存</td>
            </tr>
            <tr v-for="row in rows" :key="row.id" :class="{ 'is-negative': row.balanceAfter < 0 }">
              <td class="tnum muted nowrap">{{ row.date }}</td>
              <td>
                <span class="pill" :class="`pill--${MOVEMENT_TONE[row.type] ?? 'draft'}`">{{ MOVEMENT_LABELS[row.type] ?? row.type }}</span>
              </td>
              <td class="nowrap">
                <button
                  v-if="[COUNT_SOURCE_TYPE, 'stock_count_reversal'].includes(row.sourceType) && row.sourceOrderId > 0"
                  type="button" class="sk-link tnum" title="打开盘点单"
                  @click="openSource(row)"
                >{{ row.sourceOrderNo }}</button>
                <button
                  v-else-if="row.mergeOtherGoodsId > 0"
                  type="button" class="sk-link tnum"
                  :title="row.type === 'MERGE_IN' ? '查看被合并编号的流水' : '查看合并后编号的流水'"
                  @click="openMergeOther(row)"
                >{{ row.type === 'MERGE_IN' ? '来自' : '并入' }} {{ row.mergeOtherCode }}</button>
                <span v-else-if="row.sourceOrderNo" class="tnum">{{ row.sourceOrderNo }}</span>
                <span v-else class="muted">—</span>
              </td>
              <td class="nowrap">
                {{ row.code }} ·
                <span class="batch" :class="{ 'batch--df': row.colorCode === 'DF' }">{{ colorLabel(row.colorCode) }}</span>
                · <span class="loc-chip" :class="{ 'loc-chip--empty': !row.location }">{{ locationLabel(row.location) }}</span>
              </td>
              <td class="muted">{{ row.warehouseName }}</td>
              <td class="num" :class="row.qty > 0 ? 'is-in strong' : 'muted'">{{ row.qty > 0 ? signed(row.qty) : '—' }}</td>
              <td class="num" :class="row.qty < 0 ? 'is-danger strong' : 'muted'">{{ row.qty < 0 ? signed(row.qty) : '—' }}</td>
              <td class="num strong" :class="{ 'is-danger': row.balanceAfter < 0 }">{{ row.balanceAfter.toLocaleString() }}</td>
              <td class="muted">{{ row.unit }}</td>
              <td class="muted">{{ row.operatorName || '—' }}</td>
              <td class="muted sk-remark" :title="row.remark">{{ row.remark || '—' }}</td>
            </tr>
          </tbody>
          <tfoot v-if="scoped && summary">
            <tr>
              <td colspan="5">
                合计
                <span class="muted" style="font-weight: 400">
                  <template v-if="state.type">（已按类型筛选，只合计该类型）</template>
                  <template v-else>
                    期初 {{ summary.openingQty.toLocaleString() }} + 入 {{ summary.inQty.toLocaleString() }}
                    − 出 {{ summary.outQty.toLocaleString() }} = 期末 {{ closingQty.toLocaleString() }} {{ unit }}
                  </template>
                </span>
              </td>
              <td class="num is-in">{{ summary.inQty ? `+${summary.inQty.toLocaleString()}` : '—' }}</td>
              <td class="num is-danger">{{ summary.outQty ? `−${summary.outQty.toLocaleString()}` : '—' }}</td>
              <td class="num">{{ state.type ? '' : closingQty.toLocaleString() }}</td>
              <td colspan="3"></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <footer class="sk-foot">
        <span>共 {{ total.toLocaleString() }} 笔 · 流水只读，错了在原单据上处理</span>
        <Pagination
          :total="total"
          :page="state.page"
          :page-size="state.pageSize"
          @change="applyQuery({ page: $event }, true)"
          @update:page-size="applyQuery({ pageSize: $event })"
        />
      </footer>
    </section>
  </div>
</template>

<style scoped src="../components/stock/stock-page.css"></style>
<style scoped>
/* 编号框比普通搜索框宽：选定商品后里面还要放供货商名和 × */
.ledger-fbar :deep(.fbar-search) { flex-basis: 440px; }
.sk-scope {
  display: inline-flex; align-items: center; gap: 16px; white-space: nowrap;
  padding-right: 20px; margin-right: 16px;
  border-right: 1px solid var(--fui-stroke-2);
}
.sk-scope b:not(.tnum) { font-family: inherit; }
.sk-scope .batch { margin-left: 4px; }

.sk-summary {
  flex-shrink: 0;
  display: flex; align-items: center; gap: 24px; flex-wrap: wrap;
  padding: 8px 16px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  font-size: var(--fui-fs-sm); color: var(--fui-text-3);
}
.sk-summary b {
  margin-left: 4px; color: var(--fui-text-1); font-size: var(--fui-fs-base);
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.sk-summary b.is-in { color: var(--fui-success-fg); }
.sk-summary .muted { color: var(--fui-text-3); }
.sk-ok, .sk-drift { display: inline-flex; align-items: center; gap: 4px; font-weight: 600; }
.sk-ok { color: var(--fui-success-fg); }
.sk-table .pill,
.sk-table .batch,
.sk-scope .batch { border: none; }
.loc-chip {
  display: inline-flex; align-items: center; white-space: nowrap;
  height: 19px; padding: 0 6px; border: none; border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-3); color: var(--fui-text-2);
  font-size: var(--fui-fs-xs); font-weight: 500;
}
.loc-chip--empty { color: var(--fui-text-3); font-weight: 400; }
.sk-remark { max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
