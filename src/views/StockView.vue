<script setup lang="ts">
/**
 * 库存管理：「库存台账」+「盘点单」+「进销存汇总」+「库存预警」+「合并记录」（仅管理员）五个页签。原型见 specs/002-inventory/prototypes/m1-stock.html（v3），
 * 进销存汇总见 m6-reports.html，库存预警见 stock-alerts.html。
 *
 * 库存台账：结存按 (编号 × 色号 × 仓库) 一格，**按编号分组、按编号分页**——
 * 有多个格子的编号显示一行汇总，**默认收起**、点箭头展开各格子；同一编号的格子不会被切到两页。
 * 点编号 / 结存数（或双击行、回车）进出入库流水页 /stock/ledger。
 *
 * 几个刻意的默认值：
 * · **默认只看有结存的**。3161 条商品档案里仅 344 条有过进货记录，
 *   全量展示打开就是三千行零，真正在库的反而被淹掉。
 * · **负库存用红底红字常驻显示，不隐藏**。藏起来只会让账实差异沉底。
 * · 数量不做跨单位合计；金额按批次加权平均入库成本算，负库存以负金额参与筛选合计。
 *
 * 本页进了 keepAlive：从流水页 / 盘点单页返回时，筛选、页码、滚动位置都还在。
 *
 * 筛选栏与销售业务列表同一套：左边已生效的标签 +「＋ 添加筛选」（仓库 / 色号 / 结存），右边搜索。
 * 「结存」一项：在库（默认）/ 含已出完 / 仅负库存 / 仅呆滞；默认值不出标签。
 * 点「结存」表头按编号的结存合计排序（2026-10-24）：从多到少 → 从少到多 → 回到按编号。排序不算筛选，清除筛选不动它。
 *
 * 预警（M6）：「库存预警」页签集中看负库存、呆滞、DF 混池、低库存，规则也在那里改（2026-10-01 用户定）；
 * 台账顶部的「负库存」「呆滞」两项提示保留，点一下在台账里筛——日常看库存顺带就看到。
 * 呆滞 = 结存为正、超过设定天数（预警规则，默认 90）没有销售出库；筛呆滞时多一列「停滞」天数。
 * 预警数据由本页统一取（页签角标在没切过去时也要有数），StockAlertPanel 只负责展示和改规则。
 *
 * 已出完的色号（结存归零）也要列出来，否则回查它的流水就没了入口（2026-10-04 用户定）：
 * · 结存表不留零行（stock.ts 的 refreshStockBalance），零结存格子由后端按流水补出来（soldOut 参数）；
 * · 默认「在库」只列结存不为 0 的格子，编号下已出完的色号不跟着出来（2026-10-04 改：之前会连带显示，被当成 BUG）；
 * · 「结存：含已出完」才列出已出完的色号和整个编号都出完的（灰显）——台账仍以在库的货为主。
 *
 * 禁用批次（2026-10-04 用户定）：「这批不会再到货了」。按 编号 × 色号 × 仓库 一格，只有结存为 0 才能禁用；
 * 台账照常显示、标「已禁用」，采购入库时不再列出，撞上了拦下。和改库位一样归「审核采购入库」权限。
 *
 * 新增色号（2026-10-25 用户定）：页头「新增色号」给现有编号登记一个库存为 0 的色号（StockNewBatchDialog），
 * 入库、开单、退货、盘点都能选到。和已出完的一样默认不显示，「含已出完」里标「新色号」；
 * 还没有任何进出时可以修改（库位、参考进价）或删掉。归「库存调整」权限。
 *
 * 行尾「操作」列（2026-10-25 用户定）：每行一个「⋯」按钮，行内操作全收在弹出菜单里，以后新加的操作也放进来。
 * 商品行（汇总行，或只有一格的行）有「新增色号」；色号格子有「修改新色号」「禁用 / 启用批次」；只有一格的行两类都有。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import FilterBar from '../components/common/FilterBar.vue'
import SearchBox from '../components/common/SearchBox.vue'
import FilterMenu, { type FilterMenuField } from '../components/common/FilterMenu.vue'
import FilterTag from '../components/common/FilterTag.vue'
import Pagination from '../components/layout/Pagination.vue'
import StockCountPanel from '../components/stock/StockCountPanel.vue'
import StockReportPanel from '../components/stock/StockReportPanel.vue'
import StockAlertPanel from '../components/stock/StockAlertPanel.vue'
import StockLocationCell from '../components/stock/StockLocationCell.vue'
import StockValueCell from '../components/stock/StockValueCell.vue'
import GoodsMergeDialog from '../components/stock/GoodsMergeDialog.vue'
import GoodsMergeHistoryPanel from '../components/stock/GoodsMergeHistoryPanel.vue'
import StockNewBatchDialog, { type NewBatchGoods } from '../components/stock/StockNewBatchDialog.vue'
import type { IconMenuItem, IconName } from '../components/common/icons'
import { isSystemAdmin } from '../services/authSession'
import PageTabs, { type PageTab } from '../components/layout/PageTabs.vue'
import { getStockAlerts, getStockBalances, getStockBalancesPaged, getStockStats, setBatchDisabled } from '../services/stockService'
import { useCurrentWarehouse } from '../composables/useCurrentWarehouse'
import { getStockCountOrdersPaged } from '../services/stockCountService'
import { getStorageLocations } from '../services/settingsService'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useSpecProfiles } from '../composables/useSpecProfiles'
import { useRouteTab } from '../composables/useRouteTab'
import { downloadExcel as downloadExcelFile } from '../utils/excel'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { NO_LOCATION_FILTER, type GoodsMergeHistorySummary, type StockAlerts, type StockBalance, type StockBalanceFilters, type StockBalancePage, type StockStats, type StockSummaryFigures, type StockValueSummary } from '../types'
import { useColorLabel } from '../composables/useColorLabel'
import { splitStockByLocation, summarizeStockValues } from '../domain/stockValuation'
import { todayIso } from '../utils/date'
import { errMsg } from '../utils/errors'

const { colorLabel, toColorCode, dfLabel } = useColorLabel()
/** 本页所有页签只看顶栏选定的「当前仓库」，不再有仓库筛选 */
const { currentWarehouseId, currentWarehouseName, ensureCurrentWarehouse } = useCurrentWarehouse()

const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()
const router = useRouter()
const { canViewCost, canApproveInbound, canAdjustStock } = usePermissions()
/** 行尾「操作」列：菜单里的操作分别要「库存调整」「审核采购入库」，两个都没有就不出这一列 */
const showActions = computed(() => canApproveInbound.value || canAdjustStock.value)
const { describeRow } = useSpecProfiles()

/*
 * 页签在页头标题下方（PageTabs），状态写进地址栏 ?tab=counts——旧地址 /stock-counts、
 * 盘点单页的「返回列表」都靠它回到盘点单页签。
 * 盘点单第一次切过去才挂载、才请求，之后 v-show 保住分页和筛选。
 */
type StockTab = 'balances' | 'counts' | 'report' | 'alerts' | 'merges'
const tab = useRouteTab('/stock', ['balances', 'counts', 'report', 'alerts', 'merges'] as const, 'balances')
const countsMounted = ref(tab.value === 'counts')
const reportMounted = ref(tab.value === 'report')
watch(tab, value => {
  if (value === 'counts') countsMounted.value = true
  if (value === 'report') reportMounted.value = true
})
const countLoss = ref(0)
/** 全部草稿数（不是本页）：页签徽标与盘点单页签的指标都用它 */
const draftCount = ref(0)
/** 「合并记录」页签的顶部统计汇总（随搜索条件同步） */
const mergeSummary = ref<GoodsMergeHistorySummary>({ mergedGoodsCount: 0, affectedGoodsCount: 0, movedBatchCount: 0 })

const tabs = computed<PageTab<StockTab>[]>(() => [
  { value: 'balances', label: '库存台账' },
  { value: 'counts', label: '盘点单', count: draftCount.value, tone: 'warn' },
  { value: 'report', label: '进销存汇总' },
  { value: 'alerts', label: '库存预警', count: alerts.value?.badgeCount ?? 0, tone: 'warn' },
  /* 合并记录（2026-10-15）：和编号合并工具一样只给管理员 */
  ...(isAdmin ? [{ value: 'merges' as const, label: '合并记录' }] : []),
])

/* ── 库存预警：数据在这里取，页签角标和页头指标都用它 ── */
const alerts = ref<StockAlerts | null>(null)
const alertsLoading = ref(false)
const alertsError = ref('')
const alertPanel = ref<InstanceType<typeof StockAlertPanel> | null>(null)
const reportPanel = ref<InstanceType<typeof StockReportPanel> | null>(null)

async function loadAlerts() {
  alertsLoading.value = true
  try {
    alerts.value = await getStockAlerts(currentWarehouseId.value || undefined)
    alertsError.value = ''
  } catch (err) {
    alertsError.value = err instanceof Error ? err.message : String(err)
  } finally {
    alertsLoading.value = false
  }
}

function onAlertRulesSaved() {
  void loadAlerts()
  void loadStats()
}

/** 呆滞卡片的「在台账中查看」：回到台账页签，筛「仅呆滞」 */
function showStaleInLedger() {
  tab.value = 'balances'
  showStale()
}

const alertStaleValueText = computed(() => {
  const cents = alerts.value?.stale.valueCents
  return cents == null ? '' : `¥${(cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`
})

function newCount() {
  void router.push('/stock/counts/new')
}

/* 编号合并工具（2026-10-15）：同一个货录成了几个编号时合成一个，只有管理员能用（后端同样拦） */
const isAdmin = isSystemAdmin()
const mergeVisible = ref(false)
const historyPanel = ref<InstanceType<typeof GoodsMergeHistoryPanel> | null>(null)
function onGoodsMerged() {
  void loadAll(true)
  void historyPanel.value?.reload({ silent: true })
}
/* 非管理员拿到 ?tab=merges 的地址：退回库存台账 */
if (!isAdmin && tab.value === 'merges') tab.value = 'balances'

/* ── 进销存汇总页签的页头指标：数据归 StockReportPanel，这里只显示它报上来的合计 ── */
const reportTotals = ref<StockSummaryFigures | null>(null)
const reportInQty = computed(() => {
  const t = reportTotals.value
  if (!t) return 0
  return t.buildQty + t.purchaseInQty + t.salesReturnQty + Math.max(0, t.adjustQty) + Math.max(0, t.reversalQty)
})
const reportOutQty = computed(() => {
  const t = reportTotals.value
  if (!t) return 0
  return t.purchaseReturnQty + t.salesOutQty + Math.max(0, -t.adjustQty) + Math.max(0, -t.reversalQty)
})
/** 毛利（含盘盈亏）：盘亏必须落到毛利上，否则库存损耗会永远藏在账外 */
const netProfitCents = computed(() =>
  (reportTotals.value?.grossProfitCents ?? 0) + (reportTotals.value?.adjustValueCents ?? 0))

function formatQty(value: number) {
  return roundQty(value).toLocaleString('zh-CN')
}
function formatYuan(cents: number, maximumFractionDigits = 2) {
  const text = (Math.abs(cents) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits })
  return `${cents < 0 ? '−' : ''}¥${text}`
}

/** 库位字典：台账上改库位的下拉用 */
const locations = ref<string[]>([])
const stats = ref<StockStats>({
  activeGoodsCount: 0, activeBalanceRows: 0, totalQty: 0, dfQty: 0, dfRatio: 0, negativeRows: 0,
  staleEnabled: true, staleDays: 90, staleRows: 0, staleQty: 0, staleValueCents: null, staleCostMissingRows: 0,
  positiveValueCents: null, positiveCostedRows: 0, positiveCostMissingRows: 0,
  todayDate: '', todayInCount: 0, todayOutCount: 0,
  todayPurchaseInCount: 0, todaySalesOutCount: 0, todayReturnCount: 0, todayAdjustCount: 0,
  lowCoverDays: 7, lowCoverRows: 0, lowCoverPreview: [],
  remnantQty: 5, remnantRows: 0, remnantPreview: [],
})
const exporting = ref(false)
const cellTotal = ref(0)

/* ── 按结存排序：比的是整个编号的合计（汇总行上的数），后端排好再分页 ── */
type QtySort = 'qty_desc' | 'qty_asc' | undefined
const qtySort = ref<QtySort>(undefined)
const QTY_SORT_NEXT: Record<string, QtySort> = { none: 'qty_desc', qty_desc: 'qty_asc', qty_asc: undefined }
const qtySortTitle = computed(() => {
  if (qtySort.value === 'qty_desc') return '按结存从多到少（点一下改为从少到多）'
  if (qtySort.value === 'qty_asc') return '按结存从少到多（点一下恢复按编号）'
  return '点一下按结存从多到少排序'
})
function toggleQtySort() {
  qtySort.value = QTY_SORT_NEXT[qtySort.value ?? 'none']
  void applyFilters()
}

type BalanceFilters = StockBalanceFilters & {
  search: string; onlyNonZero: boolean; onlyNegative: boolean; onlyStale: boolean
  onlyLowCover: boolean; onlyRemnant: boolean
  /** 「结存：含已出完」：整个编号都出完的也显示 */
  includeSoldOut: boolean
}

/** 只有「含已出完」才补零结存的格子；「在库」/ 负库存 / 呆滞 / 快断货 / 零头都只看结存不为 0 的格子 */
function soldOutParam(f: BalanceFilters): StockBalanceFilters['soldOut'] {
  if (f.onlyNegative || f.onlyStale || f.onlyLowCover || f.onlyRemnant) return undefined
  return f.includeSoldOut ? 'all' : undefined
}

const {
  rows: balances,
  total,
  page,
  pageSize,
  loading,
  error: balanceLoadError,
  filters,
  resultFrom,
  resultTo,
  reload,
  applyFilters,
  resetFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<StockBalance, BalanceFilters, StockBalancePage>({
  defaultFilters: () => ({
    search: '', colorScope: undefined, warehouseId: currentWarehouseId.value || undefined,
    onlyNonZero: true, onlyNegative: false, onlyStale: false, onlyLowCover: false, onlyRemnant: false,
    includeSoldOut: false,
  }),
  defaultPageSize: 25,
  load: async params => {
    const { includeSoldOut: _, ...query } = params
    return await getStockBalancesPaged({
      ...query, includeValue: true, search: toColorCode(params.search), groupBy: 'goods', soldOut: soldOutParam(params), sort: qtySort.value,
    })
  },
  onLoaded: result => {
    cellTotal.value = result.cellTotal ?? result.rows.length
  },
  onError: () => {
    cellTotal.value = 0
  },
})

const balanceErrorText = computed(() => errMsg(balanceLoadError.value, '加载库存数据失败'))
const amountTooltip = '结存 × 批次加权平均入库成本；负库存按负金额显示'
const unitCostTooltip = '批次加权平均入库单位成本。编号汇总按各批次结存加权；缺成本、结存为零或含正负结存的汇总显示「—」'

/** 「仅显示有结存」默认勾着、仓库固定为当前仓库，都不算用户加的筛选 */
const hasFilters = computed(() => {
  const f = filters.value
  return Boolean(f.search || f.colorScope || !f.onlyNonZero || f.onlyNegative || f.onlyStale || f.onlyLowCover || f.onlyRemnant || f.includeSoldOut)
})

/* ── 筛选：「＋ 添加筛选」的两个字段（仓库在顶栏固定选择，不在这里） ── */
const colorScopeOptions = computed(() => [
  { label: `仅 ${dfLabel.value}（未指定色号）`, value: 'df' },
  { label: '仅实际色号', value: 'batch' },
])
type StockScope = 'nonzero' | 'all' | 'lowCover' | 'remnant' | 'negative' | 'stale'
const STOCK_SCOPE_OPTIONS: Array<{ label: string; value: StockScope }> = [
  { label: '在库（结存>0）', value: 'nonzero' },
  { label: '含已出完（结存=0）', value: 'all' },
  { label: '仅快断货', value: 'lowCover' },
  { label: '仅零头色号', value: 'remnant' },
  { label: '仅负库存', value: 'negative' },
  { label: '仅呆滞', value: 'stale' },
]
const stockScope = computed<StockScope>(() => {
  if (filters.value.onlyStale) return 'stale'
  if (filters.value.onlyLowCover) return 'lowCover'
  if (filters.value.onlyRemnant) return 'remnant'
  if (filters.value.onlyNegative) return 'negative'
  return filters.value.includeSoldOut ? 'all' : 'nonzero'
})
/** 筛呆滞时才显示「停滞」天数列；平时它只是噪音 */
const showIdle = computed(() => stockScope.value === 'stale')

const filterFields = computed<FilterMenuField[]>(() => [
  { key: 'color', label: '色号', options: colorScopeOptions.value, value: filters.value.colorScope },
  { key: 'stock', label: '结存', options: STOCK_SCOPE_OPTIONS, value: stockScope.value },
])
const colorScopeLabel = computed(() => colorScopeOptions.value.find(o => o.value === filters.value.colorScope)?.label ?? '')
const stockScopeLabel = computed(() => STOCK_SCOPE_OPTIONS.find(o => o.value === stockScope.value)?.label ?? '')

function setColorScope(scope?: 'df' | 'batch') {
  filters.value.colorScope = scope
  onFilterChange()
}
function setStockScope(scope: StockScope) {
  filters.value.onlyNegative = scope === 'negative'
  filters.value.onlyStale = scope === 'stale'
  filters.value.onlyLowCover = scope === 'lowCover'
  filters.value.onlyRemnant = scope === 'remnant'
  filters.value.includeSoldOut = scope === 'all'
  filters.value.onlyNonZero = true
  onFilterChange()
}
function onPickFilter(key: string, value: string) {
  if (key === 'color') setColorScope(value as 'df' | 'batch')
  else setStockScope(value as StockScope)
}

/*
 * ── 按库位拆行 ──
 * 同一批货分放几处时一处一行（2026-10-23）：和一个编号有几个色号一样，编号前面出箭头，展开后按库位逐行显示。
 * 每行的数量是那一处的数量，location 是那一处的库位名（空串 = 未指定库位）。
 */
const splitByLocation = splitStockByLocation
const locationRows = computed(() => splitByLocation(balances.value))

/* ── 按编号分组 ── */
interface BalanceGroup {
  goodsId: number
  first: StockBalance
  cells: StockBalance[]
  qty: number
  colorCount: number
  /** 还有结存的色号；只有一个时汇总行直接显示它，已出完的折成「+N」 */
  activeColors: string[]
  /** 各仓库都出完了的色号数 */
  soldOutColorCount: number
  warehouseCount: number
  /** 各行的库位（去重，含「未指定」的空串）；汇总行只有一处时直接显示它 */
  locationNames: string[]
  hasNegative: boolean
  /** 各格子里停得最久的天数 */
  idleDays: number | null
  updatedAt: string
  value: StockValueSummary
  averageUnitCostCents: number | null
}

function averageGroupUnitCost(cells: StockBalance[], qty: number): number | null {
  if (qty === 0) return null
  let weightedCost = 0
  for (const cell of cells) {
    if (cell.qty === 0) continue
    if (cell.averageUnitCostCents == null || Math.sign(cell.qty) !== Math.sign(qty)) return null
    weightedCost += cell.qty * cell.averageUnitCostCents
  }
  return weightedCost / qty
}

const groups = computed<BalanceGroup[]>(() => {
  const map = new Map<number, StockBalance[]>()
  for (const row of locationRows.value) {
    const list = map.get(row.goodsId)
    if (list) list.push(row)
    else map.set(row.goodsId, [row])
  }
  return [...map.entries()].map(([goodsId, cells]) => {
    const colorCount = new Set(cells.map(c => c.colorCode)).size
    const activeColors = [...new Set(cells.filter(c => c.qty !== 0).map(c => c.colorCode))]
    const qty = roundQty(cells.reduce((sum, c) => sum + c.qty, 0))
    return {
      goodsId,
      first: cells[0],
      cells,
      qty,
      colorCount,
      activeColors,
      soldOutColorCount: colorCount - activeColors.length,
      warehouseCount: new Set(cells.map(c => c.warehouseId)).size,
      locationNames: [...new Set(cells.map(c => c.location))],
      hasNegative: cells.some(c => c.qty < 0),
      idleDays: cells.reduce<number | null>(
        (max, c) => (c.idleDays != null && (max == null || c.idleDays > max) ? c.idleDays : max),
        null,
      ),
      updatedAt: cells.reduce((max, c) => (c.updatedAt > max ? c.updatedAt : max), ''),
      value: summarizeStockValues(cells),
      averageUnitCostCents: averageGroupUnitCost(cells, qty),
    }
  })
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

function unitCostText(cents: number | null | undefined) {
  return cents == null ? '—' : formatYuan(cents, 4)
}

/* ── 禁用 / 启用批次 ── */
const togglingKey = ref('')
const cellKey = (row: StockBalance) => `${row.goodsId}|${row.colorCode}|${row.warehouseId}`

async function saveDisabled(row: StockBalance, disabled: boolean) {
  togglingKey.value = cellKey(row)
  try {
    row.disabled = await setBatchDisabled({ goodsId: row.goodsId, colorCode: row.colorCode, warehouseId: row.warehouseId, disabled })
    appToast.success(disabled ? '批次已禁用' : '批次已启用', `${row.code} · ${colorLabel(row.colorCode)} · ${row.warehouseName}`, 2000)
  } catch (err) {
    appToast.error(disabled ? '禁用失败' : '启用失败', err)
  } finally {
    togglingKey.value = ''
  }
}

function toggleDisabled(row: StockBalance) {
  if (row.disabled) {
    void saveDisabled(row, false)
    return
  }
  confirmDanger({
    header: '禁用批次',
    message: `禁用 ${row.code} 的色号 ${colorLabel(row.colorCode)} 以后，该色号无法接收新的入库，除非你再次启用，是否禁用？`,
    acceptLabel: '禁用',
    onAccept: () => saveDisabled(row, true),
  })
}

/* ── 新增色号（库存 0） ── */
const newBatchVisible = ref(false)
const newBatchGoods = ref<NewBatchGoods | null>(null)
const editingBatch = ref<StockBalance | null>(null)
function openNewBatch(row: StockBalance) {
  editingBatch.value = null
  newBatchGoods.value = { goodsId: row.goodsId, code: row.code, spec: row.spec, brand: row.brand, supplierName: row.supplierName }
  newBatchVisible.value = true
}
function editNewBatch(row: StockBalance) {
  editingBatch.value = row
  newBatchVisible.value = true
}
/** 新增完：新色号库存 0，默认「在库」看不到，切到「含已出完」并搜这个编号、展开，让人看到刚加的那一行 */
function onNewBatchSaved(batch: { goodsId: number; code: string }) {
  const adding = !editingBatch.value
  newBatchVisible.value = false
  if (!adding) {
    void reload({ silent: true })
    return
  }
  filters.value.search = batch.code
  expanded.value = new Set([...expanded.value, batch.goodsId])
  setStockScope('all')
}
function onNewBatchDeleted() {
  newBatchVisible.value = false
  void reload({ silent: true })
}

/* ── 行尾「操作」菜单：所有行内操作都收在这里，以后新加的也放进来 ── */
/** goods = 商品行（给这个编号的操作），cell = 色号格子（给这一格的操作）；只有一格的行两个都传 */
interface RowMenuTarget { goods?: StockBalance; cell?: StockBalance }
const rowMenu = ref<InstanceType<typeof Menu> | null>(null)
const menuTarget = ref<RowMenuTarget>({})
function rowMenuItems(target: RowMenuTarget): IconMenuItem[] {
  const { goods, cell } = target
  const goodsItems: IconMenuItem[] = []
  const cellItems: IconMenuItem[] = []
  if (goods && canAdjustStock.value) {
    goodsItems.push({ label: '新增色号', icon: 'add', command: () => openNewBatch(goods) })
  }
  if (cell?.isNew && canAdjustStock.value) {
    cellItems.push({ label: '修改新色号', icon: 'edit', command: () => editNewBatch(cell) })
  }
  // 只有结存为 0 的批次能禁用；已禁用的随时能启用
  if (cell && canApproveInbound.value && (cell.disabled || cell.qty === 0)) {
    cellItems.push({
      label: cell.disabled ? '启用批次' : '禁用批次', icon: cell.disabled ? 'lock-open' : 'lock',
      disabled: togglingKey.value === cellKey(cell), command: () => toggleDisabled(cell),
    })
  }
  return goodsItems.length && cellItems.length ? [...goodsItems, { separator: true }, ...cellItems] : [...goodsItems, ...cellItems]
}
const menuItems = computed(() => rowMenuItems(menuTarget.value))
function openRowMenu(event: MouseEvent, target: RowMenuTarget) {
  menuTarget.value = target
  rowMenu.value?.toggle(event)
}

/* ── 下钻到出入库流水 ── */
function openLedger(row: StockBalance, cell = true) {
  void router.push({
    path: '/stock/ledger',
    query: {
      goodsId: String(row.goodsId),
      code: row.code,
      // 台账按库位一处一行，点哪一行就看那一处的流水（未指定库位的货也是单独一处）
      ...(cell ? { colorCode: row.colorCode, warehouseId: String(row.warehouseId), location: row.location || NO_LOCATION_FILTER } : {}),
    },
  })
}

/* ── 台账顶部指标（在库货值 / 今日变动 / 快断货 / 零头色号 / 负库存） ── */
const positiveValueText = computed(() => {
  const s = stats.value
  if (s.positiveValueCents == null) {
    return s.positiveCostMissingRows > 0 ? '暂无法计算' : '—'
  }
  return formatYuan(s.positiveValueCents)
})

const positiveValueTooltip = computed(() => {
  const s = stats.value
  const lines = ['当前仓库全部正库存按批次加权平均入库成本合计（不含负库存抵减）。']
  if (s.positiveCostMissingRows > 0) {
    lines.push(`另有 ${s.positiveCostMissingRows} 个在库批次缺少入库成本，未计入货值。`)
  }
  if (s.staleEnabled && s.staleRows > 0 && s.staleValueCents != null) {
    const staleYuan = formatYuan(s.staleValueCents, 0)
    const pct = s.positiveValueCents && s.positiveValueCents > 0
      ? `（占 ${Math.min(100, Math.round((s.staleValueCents / s.positiveValueCents) * 100))}%）`
      : ''
    lines.push(`其中呆滞库存 ${s.staleRows} 项，占用 ${staleYuan}${pct}。`)
  }
  return lines.join('\n')
})

const todayMovementTotal = computed(() => stats.value.todayInCount + stats.value.todayOutCount)
const todayMovementTooltip = computed(() => {
  const s = stats.value
  const day = s.todayDate || todayIso()
  if (todayMovementTotal.value === 0) {
    return `${day} 暂无已过账库存流水。点击查看全部流水`
  }
  const parts = [
    s.todayPurchaseInCount ? `采购入库 ${s.todayPurchaseInCount}` : '',
    s.todaySalesOutCount ? `销售出库 ${s.todaySalesOutCount}` : '',
    s.todayReturnCount ? `退货 ${s.todayReturnCount}` : '',
    s.todayAdjustCount ? `盘点/调整 ${s.todayAdjustCount}` : '',
  ].filter(Boolean)
  return [
    `${day} 已过账库存流水共 ${todayMovementTotal.value} 笔（增加 ${s.todayInCount} · 减少 ${s.todayOutCount}）`,
    parts.length ? parts.join(' · ') : '',
    '点击跳转到今日流水明细',
  ].filter(Boolean).join('\n')
})

function openTodayLedger() {
  const day = stats.value.todayDate || todayIso()
  void router.push({ path: '/stock/ledger', query: { dateFrom: day, dateTo: day } })
}

const lowCoverTooltip = computed(() => {
  const s = stats.value
  if (s.lowCoverRows === 0) {
    return `按近 30 天日均净出库估算，当前没有可售不足 ${s.lowCoverDays} 天的非零头批次`
  }
  const preview = s.lowCoverPreview.map(
    (item, idx) => `${idx + 1}. ${item.code} · ${colorLabel(item.colorCode)}：剩 ${item.qty}${item.unit}（约 ${item.coverDays} 天）`,
  )
  return [
    `按近 30 天日均净出库估算，可售不足 ${s.lowCoverDays} 天的非零头批次共 ${s.lowCoverRows} 格：`,
    ...preview,
    '点击在台账中直接筛选',
  ].join('\n')
})

const remnantTooltip = computed(() => {
  const s = stats.value
  if (s.remnantRows === 0) {
    return `同编号仍有大货色号（≥${s.remnantQty}）在库、但某旧色号不足 ${s.remnantQty} 的尾货当前为 0`
  }
  const preview = s.remnantPreview.map(
    (item, idx) => `${idx + 1}. ${item.code} · ${colorLabel(item.colorCode)}：剩 ${item.qty}${item.unit}`,
  )
  return [
    `同编号还有大货色号（≥${s.remnantQty}）在库，以下色号仅剩尾货（<${s.remnantQty}），共 ${s.remnantRows} 格：`,
    ...preview,
    '点击在台账中直接筛选',
  ].join('\n')
})

function toggleLowCover() {
  setStockScope(stockScope.value === 'lowCover' ? 'nonzero' : 'lowCover')
}

function toggleRemnant() {
  setStockScope(stockScope.value === 'remnant' ? 'nonzero' : 'remnant')
}

function toggleNegative() {
  setStockScope(stockScope.value === 'negative' ? 'nonzero' : 'negative')
}

function showStale() {
  setStockScope('stale')
}

function idleText(days: number | null) {
  return days == null ? '—' : `${days} 天`
}

async function loadStats() {
  stats.value = await getStockStats(filters.value.warehouseId)
}

async function loadDraftCount() {
  draftCount.value = (await getStockCountOrdersPaged({
    status: 'DRAFT', warehouseId: currentWarehouseId.value || undefined, page: 1, pageSize: 1,
  })).total
}

async function loadAll(silent = false) {
  await Promise.all([reload({ silent }), loadStats(), loadDraftCount(), loadAlerts()])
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
    const { search, warehouseId, colorScope, onlyNonZero, onlyNegative, onlyStale, onlyLowCover, onlyRemnant } = filters.value
    const rows = await getStockBalances({
      includeValue: true, search: toColorCode(search), warehouseId, colorScope, onlyNonZero, onlyNegative, onlyStale, onlyLowCover, onlyRemnant,
      soldOut: soldOutParam(filters.value), sort: qtySort.value,
    })
    if (rows.length === 0) {
      appToast.warn('没有可导出的库存数据', undefined, 2000)
      return
    }
    downloadExcelFile({
      filename: `stock-${new Date().toISOString().slice(0, 10)}.xls`,
      headers: [
        '编号', '供货商', '品牌', '规格', '色号', '仓库', '库位', '结存', '单位', '折合', '最后变动',
        ...(onlyStale ? ['停滞天数'] : []),
        ...(canViewCost.value ? ['库存金额（元）', '金额说明'] : []),
      ],
      // 和台账一样按库位拆行：同一批货分放几处时每处一行
      rows: splitByLocation(rows),
      cellClass: (_cell, index, row) => canViewCost.value && index === (onlyStale ? 12 : 11) && row.valueCents != null ? 'num' : 'text',
      mapRow: row => [
        row.code, row.supplierName, row.brand, row.spec, colorLabel(row.colorCode), row.warehouseName, row.location,
        String(row.qty), row.unit, packText(row, row.qty), row.updatedAt,
        ...(onlyStale ? [row.idleDays == null ? '' : String(row.idleDays)] : []),
        ...(canViewCost.value ? [
          row.valueCents == null ? '' : (row.valueCents / 100).toFixed(2),
          row.qty !== 0 && row.valueCents == null ? '缺少成本，未计入金额合计' : row.qty < 0 ? '负库存抵减' : '',
        ] : []),
      ],
    })
    appToast.success('导出成功', `${splitByLocation(rows).length} 条`, 2000)
  } catch (error) {
    appToast.error('导出库存失败', error)
  } finally {
    exporting.value = false
  }
}

onMounted(async () => {
  ;[locations.value] = await Promise.all([getStorageLocations(), ensureCurrentWarehouse()])
  filters.value.warehouseId = currentWarehouseId.value || undefined
  await loadAll()
})

// 顶栏切换了当前仓库：台账、指标、预警都重取，回到第一页
watch(currentWarehouseId, id => {
  filters.value.warehouseId = id || undefined
  void Promise.all([applyFilters(), loadStats(), loadAlerts(), loadDraftCount()])
})

// 改库位的接口会触发 stock 同步刷新；库位字典改动也归在 stock 下
useDataSyncRefresh(['stock', 'goods'], async () => {
  ;[locations.value] = await Promise.all([getStorageLocations(), loadAll(true)])
})
</script>

<template>
  <div class="sk-page">
    <!-- ── 1. 指标、动作，下面是页签 ── -->
    <header class="sk-bar has-tabs" role="region" aria-label="库存管理">
      <div class="sk-bar-row">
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
        <div v-else-if="tab === 'alerts'" class="sk-chips">
          <template v-if="alerts">
            <div class="sk-chip">
              <span class="sk-chip-label">负库存</span>
              <span class="sk-chip-value" :class="alerts.negative.length ? 'is-danger' : 'is-success'">{{ alerts.negative.length }}</span>
              <span class="sk-chip-label">项</span>
            </div>
            <div v-if="alerts.rules.staleEnabled" class="sk-chip">
              <span class="sk-chip-label">呆滞</span>
              <span class="sk-chip-value" :class="alerts.stale.rows.length ? 'is-warn' : 'is-success'">{{ alerts.stale.rows.length }}</span>
              <span class="sk-chip-label">项<template v-if="alertStaleValueText && alerts.stale.rows.length"> · {{ alertStaleValueText }}</template></span>
            </div>
            <div v-if="alerts.rules.dfEnabled" class="sk-chip">
              <span class="sk-chip-label">{{ dfLabel }} 占比</span>
              <span class="sk-chip-value" :class="{ 'is-warn': alerts.df.over }">{{ (alerts.df.ratio * 100).toFixed(1) }}%</span>
              <span class="sk-chip-label">阈值 {{ alerts.rules.dfThresholdPct }}%</span>
            </div>
            <div v-if="alerts.rules.lowStockEnabled" class="sk-chip">
              <span class="sk-chip-label">低库存</span>
              <span class="sk-chip-value" :class="alerts.lowStock.length ? 'is-warn' : 'is-success'">{{ alerts.lowStock.length }}</span>
              <span class="sk-chip-label">个编号</span>
            </div>
          </template>
        </div>
        <div v-else-if="tab === 'report'" class="sk-chips">
          <template v-if="reportTotals">
            <div class="sk-chip" v-tooltip.bottom="'跨编号相加只是个体量感：不同规格的「片」大小不同'">
              <span class="sk-chip-label">期初</span>
              <span class="sk-chip-value">{{ formatQty(reportTotals.openingQty) }}</span>
            </div>
            <div class="sk-chip">
              <span class="sk-chip-label">入</span>
              <span class="sk-chip-value is-success">+{{ formatQty(reportInQty) }}</span>
            </div>
            <div class="sk-chip">
              <span class="sk-chip-label">出</span>
              <span class="sk-chip-value is-danger">−{{ formatQty(reportOutQty) }}</span>
            </div>
            <div class="sk-chip">
              <span class="sk-chip-label">期末</span>
              <span class="sk-chip-value">{{ formatQty(reportTotals.closingQty) }}</span>
            </div>
            <div class="sk-chip" v-tooltip.bottom="'出库货款 − 退货货款，不含单据费用；被红冲的单不计'">
              <span class="sk-chip-label">销售额</span>
              <span class="sk-chip-value">{{ formatYuan(reportTotals.salesCents) }}</span>
            </div>
            <div
              v-if="reportTotals.grossProfitCents != null"
              v-tooltip.bottom="'销售毛利 + 盘盈亏金额。盘亏的损耗计进来，否则会永远藏在账外'"
              class="sk-chip"
            >
              <span class="sk-chip-label">毛利（含盘盈亏）</span>
              <span class="sk-chip-value" :class="{ 'is-danger': netProfitCents < 0 }">{{ formatYuan(netProfitCents) }}</span>
            </div>
          </template>
        </div>
        <div v-else-if="tab === 'balances'" class="sk-chips">
          <div
            v-if="canViewCost"
            v-tooltip.bottom="positiveValueTooltip"
            class="sk-chip is-hoverable"
          >
            <span class="sk-chip-label">在库货值</span>
            <span class="sk-chip-value">{{ positiveValueText }}</span>
            <FluentIcon v-if="stats.positiveCostMissingRows > 0" name="error-circle" :size="13" class="sk-chip-icon" />
          </div>
          <button
            v-tooltip.bottom="todayMovementTooltip"
            type="button"
            class="sk-chip is-link"
            @click="openTodayLedger"
          >
            <span class="sk-chip-label">今日变动</span>
            <template v-if="todayMovementTotal > 0">
              <span class="sk-chip-value" :class="{ 'is-success': stats.todayInCount > 0 }">入 {{ stats.todayInCount }}</span>
              <span class="sk-chip-label">·</span>
              <span class="sk-chip-value">出 {{ stats.todayOutCount }}</span>
            </template>
            <template v-else>
              <span class="sk-chip-value">0</span>
              <span class="sk-chip-label">笔</span>
            </template>
          </button>
          <button
            v-tooltip.bottom="lowCoverTooltip"
            type="button"
            class="sk-chip is-link"
            :class="{
              'is-active': stockScope === 'lowCover',
              'is-zero': stats.lowCoverRows === 0 && stockScope !== 'lowCover',
            }"
            :aria-pressed="stockScope === 'lowCover'"
            :disabled="stats.lowCoverRows === 0 && stockScope !== 'lowCover'"
            @click="toggleLowCover"
          >
            <span class="sk-chip-label">快断货</span>
            <span class="sk-chip-value" :class="{ 'is-warn': stats.lowCoverRows > 0 }">{{ stats.lowCoverRows }}</span>
            <span class="sk-chip-label">格</span>
          </button>
          <button
            v-tooltip.bottom="remnantTooltip"
            type="button"
            class="sk-chip is-link"
            :class="{
              'is-active': stockScope === 'remnant',
              'is-zero': stats.remnantRows === 0 && stockScope !== 'remnant',
            }"
            :aria-pressed="stockScope === 'remnant'"
            :disabled="stats.remnantRows === 0 && stockScope !== 'remnant'"
            @click="toggleRemnant"
          >
            <span class="sk-chip-label">零头色号</span>
            <span class="sk-chip-value" :class="{ 'is-warn': stats.remnantRows > 0 }">{{ stats.remnantRows }}</span>
            <span class="sk-chip-label">格</span>
          </button>
          <button
            v-if="stats.negativeRows > 0 || stockScope === 'negative'"
            type="button"
            class="sk-chip is-link"
            :class="{ 'is-active': stockScope === 'negative' }"
            :aria-pressed="stockScope === 'negative'"
            title="只看负库存"
            @click="toggleNegative"
          >
            <span class="sk-chip-label">负库存</span>
            <span class="sk-chip-value is-danger">{{ stats.negativeRows }}</span>
            <span class="sk-chip-label">项</span>
          </button>
        </div>
        <div v-else-if="tab === 'merges'" class="sk-chips">
          <div class="sk-chip" title="累计被合并掉的重复商品编号数">
            <span class="sk-chip-label">已合并编号数</span>
            <span class="sk-chip-value">{{ mergeSummary.mergedGoodsCount }}</span>
            <span class="sk-chip-label">个</span>
          </div>
          <div class="sk-chip" title="参与合并的不重复编号总数（含保留编号与被合并编号）">
            <span class="sk-chip-label">影响编号</span>
            <span class="sk-chip-value">{{ mergeSummary.affectedGoodsCount }}</span>
            <span class="sk-chip-label">个</span>
          </div>
          <div class="sk-chip" title="合并过程中转移的库存批次总数（色号 × 仓库）">
            <span class="sk-chip-label">共转移批次</span>
            <span class="sk-chip-value">{{ mergeSummary.movedBatchCount }}</span>
            <span class="sk-chip-label">个</span>
          </div>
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
            <Button
              v-if="isAdmin" size="small" severity="secondary" outlined
              title="同一个货录成了几个编号时，合并成一个（仅管理员）" @click="mergeVisible = true"
            >
              <FluentIcon name="arrow-swap" :size="14" />
              <span>编号合并工具</span>
            </Button>
          </template>
          <Button
            v-if="tab === 'alerts'" size="small" severity="secondary" outlined
            :disabled="!alerts" @click="alertPanel?.exportExcel()"
          >
            <FluentIcon name="arrow-upload" :size="14" />
            <span>导出 Excel</span>
          </Button>
          <Button
            v-if="tab === 'report'" size="small" severity="secondary" outlined
            :disabled="!reportPanel?.hasRows" @click="reportPanel?.exportExcel()"
          >
            <FluentIcon name="arrow-upload" :size="14" />
            <span>导出 Excel</span>
          </Button>
          <Button v-if="tab === 'balances' || tab === 'counts'" size="small" @click="newCount">
            <FluentIcon name="add" :size="14" />
            <span>新建盘点单</span>
          </Button>
        </div>
      </div>
      <PageTabs v-model="tab" :tabs="tabs" aria-label="库存管理页签" />
    </header>

    <!-- ── 库存台账 ── -->
    <div v-show="tab === 'balances'" class="sk-pane">
      <FilterBar aria-label="搜索与筛选" :clearable="hasFilters" @clear="onResetFilters">
        <FilterTag v-if="filters.colorScope" label="色号" :value="colorScopeLabel" @clear="setColorScope(undefined)" />
        <!-- 「在库」是默认值，不出标签；清掉其他结存范围就回到在库 -->
        <FilterTag v-if="stockScope !== 'nonzero'" label="结存" :value="stockScopeLabel" @clear="setStockScope('nonzero')" />
        <FilterMenu :fields="filterFields" @pick="onPickFilter" />
        <template #search>
          <SearchBox
            v-model="filters.search"
            placeholder="编号 / 供货商 / 品牌 / 规格 / 色号"
            :debounce="300"
            @search="onFilterChange"
          />
        </template>
      </FilterBar>

      <section class="sk-card" aria-label="库存结存列表">
        <header class="sk-card-head">
          <h2 class="sk-card-title">结存明细</h2>
          <span v-if="!balanceLoadError" class="sk-count">
            第 <strong>{{ resultFrom }}–{{ resultTo }}</strong> 个编号 / 共 {{ total }} 个 · {{ cellTotal }} 格
          </span>
        </header>

        <div class="sk-scroll" tabindex="0" role="region" aria-label="库存台账">
          <div v-if="loading" class="sk-empty">
            <FluentIcon name="sync" :size="24" class="spin" />
            <span>正在加载库存数据...</span>
          </div>

          <div v-else-if="balanceLoadError" class="sk-empty" role="alert">
            <FluentIcon name="warning" :size="28" class="sk-empty-icon" />
            <strong>库存数据加载失败</strong>
            <span>{{ balanceErrorText }}</span>
            <Button size="small" severity="secondary" outlined class="sk-empty-act" @click="reload()">重新加载</Button>
          </div>

          <div v-else-if="groups.length === 0" class="sk-empty">
            <FluentIcon :name="hasFilters ? 'search' : 'box'" :size="32" class="sk-empty-icon" />
            <strong>{{ hasFilters ? '没有符合条件的库存' : '暂无库存' }}</strong>
            <!-- 已出完的色号 / 整个编号默认不显示：搜不到时先提醒这一点，最常见的原因就是它 -->
            <template v-if="stockScope === 'nonzero' && filters.search">
              <span>已出完（结存为 0）的色号默认不显示</span>
              <Button size="small" severity="secondary" outlined class="sk-empty-act" @click="setStockScope('all')">在「含已出完」里找</Button>
            </template>
            <template v-else-if="hasFilters">
              <button type="button" class="sk-clear" @click="onResetFilters">清除筛选</button>
            </template>
            <template v-else>
              <Button size="small" class="sk-empty-act" @click="newCount">
                <FluentIcon name="add" :size="14" />
                <span>去盘点建账</span>
              </Button>
            </template>
          </div>

          <table v-else class="sk-table sk-balance-table">
            <thead>
              <tr>
                <th class="sk-code-col">编号</th>
                <th style="width: 140px" title="商品档案上绑定的供货商；编号会重名，靠它区分">供货商</th>
                <th style="width: 110px">品牌</th>
                <th style="width: 110px">规格</th>
                <th style="width: 124px" class="ctr">色号</th>
                <th style="width: 100px">仓库</th>
                <th style="width: 104px" :title="canApproveInbound ? '这批货放在哪；分放几处时一处一行。点一下可修改，改成同色号已有的库位会询问是否合并' : '这批货放在哪；分放几处时一处一行'">库位</th>
                <th
                  style="width: 100px" class="num"
                  :aria-sort="qtySort === 'qty_desc' ? 'descending' : qtySort === 'qty_asc' ? 'ascending' : 'none'"
                >
                  <button type="button" class="sk-sort" :class="{ 'is-sorted': qtySort }" :title="qtySortTitle" @click="toggleQtySort">
                    结存<span class="sk-sort-icon" aria-hidden="true">{{ qtySort === 'qty_asc' ? '↑' : '↓' }}</span>
                  </button>
                </th>
                <th style="width: 56px">单位</th>
                <th style="width: 100px" class="num" title="按规格换算规则折成包装单位">折合</th>
                <th v-if="showIdle" style="width: 80px" class="num" title="距最近一次销售出库；从没卖过的从第一次入库算">停滞</th>
                <!-- 无 view.cost 权限时整列隐藏。后端已把成本字段置 null，这里同步藏掉 -->
                <th v-if="canViewCost" style="width: 110px" class="num" title="最近一笔入库成本，仅供参考，不参与计算">
                  最近进价<span class="hint">参考</span>
                </th>
                <th v-if="canViewCost" scope="col" class="num nowrap" style="width: 110px" :title="unitCostTooltip">成本单价</th>
                <th v-if="canViewCost" class="num sk-value-col" :title="amountTooltip">库存金额</th>
                <th style="width: 150px">最后变动</th>
                <th v-if="showActions" style="width: 56px" class="ctr">操作</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="group in groups" :key="group.goodsId">
                <!-- 单格子的编号：普通一行 -->
                <tr
                  v-if="group.cells.length === 1"
                  class="is-row"
                  :class="{ 'is-negative': group.first.qty < 0, 'is-soldout': group.first.qty === 0 }"
                  tabindex="0"
                  @dblclick="openLedger(group.first)"
                  @keydown.enter="openLedger(group.first)"
                >
                  <td class="sk-code-col">
                    <!-- 占住箭头的位置，编号才和可折叠的行对齐 -->
                    <span class="sk-caret-gap" aria-hidden="true"></span>
                    <button type="button" class="sk-link strong" @click="openLedger(group.first, false)">{{ group.first.code }}</button>
                  </td>
                  <td class="sk-supplier" :class="{ muted: !group.first.supplierName }" :title="group.first.supplierName || undefined">{{ group.first.supplierName || '—' }}</td>
                  <td class="sk-clip" :class="{ muted: !group.first.brand }" :title="group.first.brand || undefined">{{ group.first.brand || '—' }}</td>
                  <td class="sk-clip" :title="group.first.spec || undefined">{{ group.first.spec }}</td>
                  <td class="ctr nowrap">
                    <span class="batch" :class="{ 'batch--df': group.first.colorCode === 'DF' }">{{ colorLabel(group.first.colorCode) }}</span>
                    <span v-if="group.first.isNew" class="sk-new-tag" title="登记的新色号，还没有任何进出">新色号</span>
                    <span v-if="group.first.disabled" class="sk-off-tag" title="这批不会再到货，采购入库时不再列出">已禁用</span>
                  </td>
                  <td class="muted">{{ group.first.warehouseName }}</td>
                  <td>
                    <StockLocationCell
                      :row="group.first" :locations="locations" :editable="canApproveInbound"
                      @saved="reload({ silent: true })"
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
                  <td v-if="showIdle" class="num tnum sk-idle">{{ idleText(group.first.idleDays) }}</td>
                  <td v-if="canViewCost" class="num" :class="{ muted: group.first.lastCostCents == null }">{{ costText(group.first) }}</td>
                  <td v-if="canViewCost" class="num nowrap" :class="{ muted: group.first.averageUnitCostCents == null }">{{ unitCostText(group.first.averageUnitCostCents) }}</td>
                  <td v-if="canViewCost" class="num sk-value-col">
                    <StockValueCell :value-cents="group.first.valueCents" :missing-rows="group.first.qty !== 0 && group.first.valueCents == null ? 1 : 0" />
                  </td>
                  <td class="muted tnum">{{ group.first.updatedAt }}</td>
                  <td v-if="showActions" class="ctr">
                    <button
                      v-if="rowMenuItems({ goods: group.first, cell: group.first }).length" type="button" class="sk-row-menu" title="操作" aria-label="操作"
                      @click.stop="openRowMenu($event, { goods: group.first, cell: group.first })" @dblclick.stop
                    >
                      <FluentIcon name="more-vertical" :size="14" />
                    </button>
                  </td>
                </tr>

                <!-- 多格子的编号：汇总行 + 可折叠的格子行 -->
                <template v-else>
                  <tr
                    class="is-row is-group"
                    :class="{ 'is-soldout': group.activeColors.length === 0 }"
                    tabindex="0"
                    @dblclick="openLedger(group.first, false)"
                    @keydown.enter="openLedger(group.first, false)"
                  >
                    <td class="sk-code-col">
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
                    <td class="sk-supplier" :class="{ muted: !group.first.supplierName }" :title="group.first.supplierName || undefined">{{ group.first.supplierName || '—' }}</td>
                    <td class="sk-clip" :class="{ muted: !group.first.brand }" :title="group.first.brand || undefined">{{ group.first.brand || '—' }}</td>
                    <td class="sk-clip" :title="group.first.spec || undefined">{{ group.first.spec }}</td>
                    <td class="ctr nowrap">
                      <span
                        v-if="group.colorCount === 1"
                        class="batch"
                        :class="{ 'batch--df': group.first.colorCode === 'DF' }"
                      >{{ colorLabel(group.first.colorCode) }}</span>
                      <!-- 在库只剩一个色号：照样直接显示它，已出完的折成 +N，展开再看 -->
                      <template v-else-if="group.activeColors.length === 1">
                        <span
                          class="batch"
                          :class="{ 'batch--df': group.activeColors[0] === 'DF' }"
                        >{{ colorLabel(group.activeColors[0]) }}</span>
                        <span class="sk-soldout-more" :title="`另有 ${group.soldOutColorCount} 个色号已出完，展开可查`">+{{ group.soldOutColorCount }}</span>
                      </template>
                      <span v-else class="sk-color-count">
                        {{ group.colorCount }} 个色号<template v-if="group.soldOutColorCount"> · {{ group.soldOutColorCount }} 已出完</template>
                      </span>
                    </td>
                    <td class="muted">{{ group.warehouseCount === 1 ? group.first.warehouseName : `${group.warehouseCount} 个仓库` }}</td>
                    <td class="muted">{{ group.locationNames.length === 1 ? (group.locationNames[0] || '—') : `${group.locationNames.length} 个库位` }}</td>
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
                    <td v-if="showIdle" class="num tnum sk-idle">{{ idleText(group.idleDays) }}</td>
                    <td v-if="canViewCost"></td>
                    <td v-if="canViewCost" class="num nowrap" :class="{ muted: group.averageUnitCostCents == null }">{{ unitCostText(group.averageUnitCostCents) }}</td>
                    <td v-if="canViewCost" class="num sk-value-col">
                      <StockValueCell :value-cents="group.value.valueCents" :missing-rows="group.value.costMissingRows" />
                    </td>
                    <td class="muted tnum">{{ group.updatedAt }}</td>
                    <td v-if="showActions" class="ctr">
                      <button
                        v-if="rowMenuItems({ goods: group.first }).length" type="button" class="sk-row-menu" title="操作" aria-label="操作"
                        @click.stop="openRowMenu($event, { goods: group.first })" @dblclick.stop
                      >
                        <FluentIcon name="more-vertical" :size="14" />
                      </button>
                    </td>
                  </tr>
                  <template v-if="expanded.has(group.goodsId)">
                    <tr
                      v-for="cell in group.cells"
                      :key="`${cell.colorCode}-${cell.warehouseId}-${cell.location}`"
                      class="is-row is-child"
                      :class="{ 'is-negative': cell.qty < 0, 'is-soldout': cell.qty === 0 }"
                      tabindex="0"
                      @dblclick="openLedger(cell)"
                      @keydown.enter="openLedger(cell)"
                    >
                      <td class="sk-code-col muted">{{ cell.code }}</td>
                      <td></td>
                      <td></td>
                      <td></td>
                      <td class="ctr nowrap">
                        <span class="batch" :class="{ 'batch--df': cell.colorCode === 'DF' }">{{ colorLabel(cell.colorCode) }}</span>
                        <span v-if="cell.isNew" class="sk-new-tag" title="登记的新色号，还没有任何进出">新色号</span>
                        <span v-if="cell.disabled" class="sk-off-tag" title="这批不会再到货，采购入库时不再列出">已禁用</span>
                      </td>
                      <td class="muted">{{ cell.warehouseName }}</td>
                      <td>
                        <StockLocationCell
                          :row="cell" :locations="locations" :editable="canApproveInbound"
                          @saved="reload({ silent: true })"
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
                      <td v-if="showIdle" class="num tnum sk-idle">{{ idleText(cell.idleDays) }}</td>
                      <td v-if="canViewCost" class="num" :class="{ muted: cell.lastCostCents == null }">{{ costText(cell) }}</td>
                      <td v-if="canViewCost" class="num nowrap" :class="{ muted: cell.averageUnitCostCents == null }">{{ unitCostText(cell.averageUnitCostCents) }}</td>
                      <td v-if="canViewCost" class="num sk-value-col">
                        <StockValueCell :value-cents="cell.valueCents" :missing-rows="cell.qty !== 0 && cell.valueCents == null ? 1 : 0" />
                      </td>
                      <td class="muted tnum">{{ cell.updatedAt }}</td>
                      <td v-if="showActions" class="ctr">
                        <button
                          v-if="rowMenuItems({ cell }).length" type="button" class="sk-row-menu" title="操作" aria-label="操作"
                          @click.stop="openRowMenu($event, { cell })" @dblclick.stop
                        >
                          <FluentIcon name="more-vertical" :size="14" />
                        </button>
                      </td>
                    </tr>
                  </template>
                </template>
              </template>
            </tbody>
          </table>
        </div>

        <Pagination
          class="sk-pagination"
          :total="total"
          :page="page"
          :page-size="pageSize"
          @change="onPageChange"
          @update:page-size="onPageSizeChange"
        />
      </section>
    </div>

    <!-- ── 盘点单 ── -->
    <StockCountPanel
      v-if="countsMounted" v-show="tab === 'counts'"
      @loss="countLoss = $event"
    />

    <!-- ── 进销存汇总 ── -->
    <StockReportPanel
      v-if="reportMounted" ref="reportPanel" v-show="tab === 'report'"
      @totals="reportTotals = $event"
    />

    <!-- ── 合并记录（仅管理员）── -->
    <GoodsMergeHistoryPanel v-if="isAdmin && tab === 'merges'" ref="historyPanel" @summary="mergeSummary = $event" />

    <GoodsMergeDialog :visible="mergeVisible" @close="mergeVisible = false" @merged="onGoodsMerged" />

    <StockNewBatchDialog
      :visible="newBatchVisible" :goods="newBatchGoods" :editing="editingBatch"
      :warehouse-id="currentWarehouseId" :warehouse-name="currentWarehouseName"
      :locations="locations" :can-view-cost="canViewCost"
      @close="newBatchVisible = false" @saved="onNewBatchSaved" @deleted="onNewBatchDeleted"
    />

    <!-- 行尾「操作」菜单：全表共用一个，点哪一行的「⋯」就换成那一行的操作 -->
    <Menu ref="rowMenu" :model="menuItems" popup class="sk-row-menu-pop">
      <template #item="{ item, props }">
        <a v-bind="props.action" class="p-menu-item-link">
          <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="14" class="p-menu-item-icon" />
          <span class="p-menu-item-label">{{ item.label }}</span>
        </a>
      </template>
    </Menu>

    <!-- ── 库存预警 ── -->
    <StockAlertPanel
      v-if="tab === 'alerts'"
      ref="alertPanel"
      :alerts="alerts"
      :loading="alertsLoading"
      :error-text="alertsError"
      @saved="onAlertRulesSaved"
      @show-stale="showStaleInLedger"
      @retry="loadAlerts"
    />
  </div>
</template>

<style scoped src="../components/stock/stock-page.css"></style>
<style scoped>
/* 抵消 stock-page.css 里 .is-link 底部 padding+border 带来的基线上移 */
.sk-chip.is-hoverable { cursor: help; }
.sk-chip.is-hoverable .sk-chip-label { text-decoration: underline dotted var(--fui-stroke-1); text-underline-offset: 4px; }
.sk-chip-icon { align-self: center; color: var(--fui-warning-fg); }
.sk-chip.is-link { margin-bottom: -2px; }
.sk-chip.is-link.is-zero { cursor: default; border-bottom-color: transparent; }
.sk-chip.is-link.is-zero:hover .sk-chip-label { color: var(--fui-text-3); }
.sk-chip.is-link.is-zero .sk-chip-value { color: var(--fui-text-3); }
.sk-chip.is-link.is-active {
  padding: 2px 8px;
  margin-bottom: 0;
  border-radius: var(--fui-radius-md);
  border-bottom-color: transparent;
  background-color: var(--fui-brand-subtle);
}
.sk-chip.is-link.is-active .sk-chip-label,
.sk-chip.is-link.is-active .sk-chip-value { color: var(--fui-brand); }
.sk-actions :deep(.p-button) { gap: 6px; }
.sk-empty-icon { color: var(--fui-text-disabled); }
.sk-empty-act { margin-top: 8px; gap: 6px; }

/* 一个页签的内容：工具栏 + 列表，高度撑满 */
.sk-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.sk-balance-table thead th:first-child,
.sk-balance-table tbody td:first-child { padding-left: 16px; }
.sk-balance-table thead th:last-child,
.sk-balance-table tbody td:last-child { padding-right: 16px; }
.sk-balance-table tbody td { white-space: nowrap; }
.sk-balance-table tbody tr:last-child td { border-bottom: none; }
/* 展开子行缩进随首列 16px 对齐 */
.sk-table.sk-balance-table tbody tr.is-child td:first-child { padding-left: calc(16px + var(--sk-caret-w, 18px) + 12px); }
.sk-table .sk-code-col { width: 210px; min-width: 210px; white-space: nowrap; }
.sk-table .sk-code-col .sk-link { white-space: nowrap; }
.sk-table .sk-value-col { width: 156px; min-width: 156px; }
.sk-card > .pg-bar.sk-pagination { padding: 6px 16px; }
/* 呆滞的停滞天数 */
.sk-idle { color: var(--fui-warning-fg); }
/* 供货商 / 品牌 / 规格名可能很长，截断后悬停看全称 */
.sk-supplier { max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sk-clip { max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 已出完（结存 0）：整行灰显，色号徽标淡化；结存数仍是品牌色链接——它就是回查流水的入口 */
.sk-table tbody tr.is-soldout td { color: var(--fui-text-3); }
.sk-table tbody tr.is-soldout .batch { opacity: .6; }
.sk-color-count { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sk-soldout-more { margin-left: 4px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); cursor: default; }
/* 已禁用：这批不会再到货。灰底小标签，跟在色号徽标后面 */
.sk-off-tag {
  display: inline-flex; align-items: center; height: 20px; margin-left: 4px; padding: 0 6px;
  border-radius: var(--fui-radius-sm); background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: var(--fui-fs-xs); font-weight: 500; white-space: nowrap; vertical-align: middle;
}
/* 登记的新色号（还没有任何进出）：品牌色浅底小标签，跟在色号徽标后面 */
.sk-new-tag {
  display: inline-flex; align-items: center; height: 20px; margin-left: 4px; padding: 0 6px;
  border-radius: var(--fui-radius-sm); background: var(--fui-brand-subtle); color: var(--fui-brand);
  font-size: var(--fui-fs-xs); font-weight: 500; white-space: nowrap; vertical-align: middle;
}
/* 行尾「操作」按钮：平时淡，悬停行时才显眼 */
.sk-row-menu {
  width: 24px; height: 24px; padding: 0; display: inline-flex; align-items: center; justify-content: center;
  border: 0; border-radius: var(--fui-radius-md); background: transparent; color: var(--fui-text-3);
  cursor: pointer; opacity: .7; vertical-align: middle;
}
.sk-table tbody tr:hover .sk-row-menu { opacity: 1; }
.sk-row-menu:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.sk-row-menu-pop { min-width: 140px; }
</style>
