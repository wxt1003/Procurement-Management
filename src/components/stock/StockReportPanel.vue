<script setup lang="ts">
/**
 * 进销存汇总（「库存管理」的「进销存汇总」页签，M6 · T6.1）。原型见 specs/002-inventory/prototypes/m6-reports.html。
 *
 * 唯一恒等式：期初 + 本期入 − 本期出 = 期末。数量全部由后端从出入库流水现算，不读结存冗余；
 * 本期按来源分列，**红冲单独一列**（冲销单记在红冲那天，可能和原单不在一期）。
 * 「建账」「红冲」「合并」三列在当前结果全为 0 时整列不显示——日常期间多半用不到，常驻只占宽度。
 * 「合并」是编号合并转移的库存（转入为正、转出为负，全店合计为 0），不算盘盈亏（2026-10-15）。
 *
 * 金额与销售业务页同一口径：被红冲的原单和冲销单都不计；单据费用分不到编号，不含。
 * 毛利、盘盈亏金额是成本信息，没有看成本权限时后端给 null，这里整列隐藏。
 * 盘亏的金额单列出来、并计进页头的「毛利（含盘盈亏）」——库存损耗不落到毛利上就会永远藏在账外。
 *
 * 页头、页签归父页面（StockView），这里只管筛选行 + 表格，合计通过 totals 事件报给页头。
 * 点一行进出入库流水页，带上同一期间。
 */
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import FilterToggle from '../common/FilterToggle.vue'
import FilterBar from '../common/FilterBar.vue'
import SearchBox from '../common/SearchBox.vue'
import FilterMenu, { type FilterMenuField } from '../common/FilterMenu.vue'
import FilterTag from '../common/FilterTag.vue'
import DateRangeFilter from '../common/DateRangeFilter.vue'
import Pagination from '../layout/Pagination.vue'
import { getStockSummaryReport } from '../../services/stockService'
import { dataSyncState } from '../../services/dataSync'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import { usePermissions } from '../../composables/usePermissions'
import { useAppToast } from '../../composables/useAppToast'
import { downloadExcel } from '../../utils/excel'
import { dateToIso } from '../../utils/date'
import type {
  StockSummaryFigures,
  StockSummaryGroupBy,
  StockSummaryReport,
  StockSummaryRow,
} from '../../types'
import { useColorLabel } from '../../composables/useColorLabel'
import { useCurrentWarehouse } from '../../composables/useCurrentWarehouse'

const { colorLabel, toColorCode } = useColorLabel()

/** 只汇总顶栏选定的「当前仓库」，没有仓库筛选 */
const { currentWarehouseId: warehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ totals: [totals: StockSummaryFigures | null] }>()

const router = useRouter()
const appToast = useAppToast()
const { canViewCost } = usePermissions()

function thisMonth() {
  const now = new Date()
  return { from: dateToIso(new Date(now.getFullYear(), now.getMonth(), 1)), to: dateToIso(now) }
}

const dateFrom = ref(thisMonth().from)
const dateTo = ref(thisMonth().to)
const groupBy = ref<StockSummaryGroupBy>('goods')
const search = ref('')
const appliedSearch = ref('')
const hideIdle = ref(false)
const page = ref(1)
const pageSize = ref(50)

const filters = computed(() => ({
  dateFrom: dateFrom.value,
  dateTo: dateTo.value,
  groupBy: groupBy.value,
  warehouseId: warehouseId.value,
  search: appliedSearch.value || undefined,
  hideIdle: hideIdle.value || undefined,
}))
const filterKey = computed(() => JSON.stringify(filters.value))
const pageKey = computed(() => JSON.stringify([filterKey.value, page.value, pageSize.value]))
const workspaceActive = ref(false)
const warehouseReady = ref(false)
const visible = computed(() => workspaceActive.value && props.active && warehouseReady.value)
const snapshot = shallowRef<{
  filterKey: string
  pageKey: string
  data: StockSummaryReport
  revision: number
  loadedAt: number
} | null>(null)
const report = computed(() => snapshot.value?.filterKey === filterKey.value ? snapshot.value.data : null)
const loading = ref(false)
const errorText = ref('')
const exporting = ref(false)
let pendingRequest: { key: string } | null = null
let dataRevision = 0
const OFFLINE_STALE_MS = 10_000

async function load() {
  if (!visible.value || pendingRequest?.key === pageKey.value) return
  const key = pageKey.value
  const scope = filterKey.value
  const request = { ...filters.value, page: page.value, pageSize: pageSize.value }
  const revision = dataRevision
  const pending = { key }
  pendingRequest = pending
  loading.value = true
  errorText.value = ''
  try {
    if (!request.warehouseId) {
      await ensureCurrentWarehouse()
      if (!warehouseId.value) throw new Error('无法获取当前仓库')
      return
    }
    const data = await getStockSummaryReport(request)
    if (pendingRequest !== pending || pageKey.value !== key) return
    page.value = data.page
    snapshot.value = { filterKey: scope, pageKey: pageKey.value, data, revision, loadedAt: Date.now() }
  } catch (err) {
    if (pendingRequest === pending && pageKey.value === key) {
      errorText.value = err instanceof Error ? err.message : String(err)
    }
  } finally {
    if (pendingRequest === pending) {
      pendingRequest = null
      loading.value = false
      if (revision !== dataRevision) sync.refreshIfNeeded(true)
    }
  }
}

watch(filterKey, () => { page.value = 1 }, { flush: 'sync' })
watch([visible, pageKey], ([show, key]) => {
  if (!show) return
  const cached = snapshot.value
  if (cached?.pageKey !== key || cached.revision !== dataRevision
    || (!dataSyncState.connected && Date.now() - cached.loadedAt >= OFFLINE_STALE_MS)) {
    void load()
  }
})

function applySearch(value?: string) {
  appliedSearch.value = toColorCode(value ?? '')
}

function changePageSize(size: number) {
  pageSize.value = size
  page.value = 1
}

/* ── 筛选 ── */
const GROUP_OPTIONS: Array<{ label: string; value: StockSummaryGroupBy }> = [
  { label: '按编号', value: 'goods' },
  { label: '按编号 × 色号', value: 'batch' },
]
const filterFields = computed<FilterMenuField[]>(() => [
  { key: 'group', label: '汇总方式', options: GROUP_OPTIONS, value: groupBy.value },
])
const groupLabel = computed(() => GROUP_OPTIONS.find(o => o.value === groupBy.value)?.label ?? '')
const byBatch = computed(() => groupBy.value === 'batch')

function onPickFilter(key: string, value: string) {
  if (key === 'group') groupBy.value = value as StockSummaryGroupBy
}

/**
 * 报表必须有完整的期间：清掉日期回到本月；只填了截止日，从那个月 1 号起；
 * 只填了起始日，截止到今天（起始日在今天之后就只看那一天）
 */
function setDateRange(range: { from?: string; to?: string }) {
  const month = thisMonth()
  if (!range.from && !range.to) {
    dateFrom.value = month.from
    dateTo.value = month.to
    return
  }
  const to = range.to ?? (range.from && range.from > month.to ? range.from : month.to)
  dateFrom.value = range.from ?? `${to.slice(0, 8)}01`
  dateTo.value = to
}

const hasFilters = computed(() => Boolean(
  search.value || byBatch.value || hideIdle.value
  || dateFrom.value !== thisMonth().from || dateTo.value !== thisMonth().to,
))
function resetFilters() {
  const month = thisMonth()
  dateFrom.value = month.from
  dateTo.value = month.to
  groupBy.value = 'goods'
  hideIdle.value = false
  search.value = ''
  appliedSearch.value = ''
}

/* ── 表格 ── */
const rows = computed(() => report.value?.rows ?? [])
const totals = computed(() => report.value?.totals ?? null)
const total = computed(() => report.value?.total ?? 0)
watch(totals, value => emit('totals', value), { immediate: true })
/** 建账 / 红冲两列：当前结果里全为 0 就不显示 */
const showBuild = computed(() => report.value?.columns.build)
const showReversal = computed(() => report.value?.columns.reversal)
const showMerge = computed(() => report.value?.columns.merge)
const showCost = computed(() => canViewCost.value && totals.value?.grossProfitCents != null)

function qty(value: number) {
  if (value === 0) return '0'
  const text = (Math.round(Math.abs(value) * 10000) / 10000).toLocaleString('zh-CN')
  return value < 0 ? `−${text}` : text
}
function signedQty(value: number) {
  return value > 0 ? `+${qty(value)}` : qty(value)
}
function yuan(cents: number | null) {
  if (cents == null) return '—'
  const text = (Math.abs(cents) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return cents < 0 ? `−${text}` : text
}
function signedYuan(cents: number | null) {
  if (cents == null) return '—'
  return cents > 0 ? `+${yuan(cents)}` : yuan(cents)
}
/** 数量格的颜色：0 置灰，入为绿、出为红，带符号的列按符号 */
function tone(value: number, kind: 'in' | 'out' | 'signed' = 'signed') {
  if (value === 0) return 'muted'
  if (kind === 'in') return 'is-in'
  if (kind === 'out') return 'is-out'
  return value > 0 ? 'is-in' : 'is-out'
}

function openLedger(row: StockSummaryRow) {
  void router.push({
    path: '/stock/ledger',
    query: {
      goodsId: String(row.goodsId),
      code: row.code,
      ...(row.colorCode ? { colorCode: row.colorCode } : {}),
      ...(warehouseId.value ? { warehouseId: String(warehouseId.value) } : {}),
      dateFrom: dateFrom.value,
      dateTo: dateTo.value,
    },
  })
}

const periodText = computed(() => {
  if (!report.value) return ''
  return report.value.dateFrom === report.value.dateTo
    ? report.value.dateFrom
    : `${report.value.dateFrom} ~ ${report.value.dateTo}`
})

/* ── 导出 ──
 * 按钮在页头（StockView），和库存预警页签的导出一样；过滤栏右边只放搜索框 */
const hasRows = computed(() => rows.value.length > 0)
defineExpose({ exportExcel, hasRows, exporting })
async function exportExcel() {
  if (exporting.value || !hasRows.value) return
  exporting.value = true
  try {
    const data = await getStockSummaryReport(filters.value)
    if (data.rows.length === 0) {
      appToast.warn('没有可导出的数据', undefined, 2000)
      return
    }
    downloadReport(data)
    appToast.success('导出成功', `${data.rows.length} 行`, 2000)
  } catch (error) {
    appToast.error('导出进销存汇总失败', error)
  } finally {
    exporting.value = false
  }
}

function downloadReport(data: StockSummaryReport) {
  const includeColor = data.groupBy === 'batch'
  const { build, reversal, merge } = data.columns
  const includeCost = canViewCost.value && data.totals.grossProfitCents != null
  const headers = [
    '编号', ...(includeColor ? ['色号'] : []), '供货商', '品牌', '规格', '单位',
    '期初', ...(build ? ['建账'] : []), '采购入', '采购退', '销售出', '销售退', '盘盈亏',
    ...(reversal ? ['红冲'] : []), ...(merge ? ['合并'] : []), '期末', '销售额',
    ...(includeCost ? ['毛利', '盘盈亏金额'] : []),
  ]
  const figures = (f: StockSummaryFigures) => [
    String(f.openingQty), ...(build ? [String(f.buildQty)] : []),
    String(f.purchaseInQty), String(f.purchaseReturnQty), String(f.salesOutQty), String(f.salesReturnQty),
    String(f.adjustQty), ...(reversal ? [String(f.reversalQty)] : []),
    ...(merge ? [String(f.mergeQty ?? 0)] : []), String(f.closingQty),
    (f.salesCents / 100).toFixed(2),
    ...(includeCost ? [((f.grossProfitCents ?? 0) / 100).toFixed(2), ((f.adjustValueCents ?? 0) / 100).toFixed(2)] : []),
  ]
  const totalRow = { ...data.totals, code: '合计', colorCode: '', supplierName: '', brand: '', spec: '', unit: '' }
  downloadExcel({
    filename: `进销存汇总-${data.dateFrom}~${data.dateTo}.xls`,
    headers,
    rows: [...data.rows, totalRow],
    mapRow: row => [
      row.code, ...(includeColor ? [colorLabel(row.colorCode)] : []), row.supplierName, row.brand, row.spec, row.unit,
      ...figures(row),
    ],
  })
}

onMounted(async () => {
  workspaceActive.value = true
  await ensureCurrentWarehouse()
  warehouseReady.value = true
})
onActivated(() => { workspaceActive.value = true })
onDeactivated(() => { workspaceActive.value = false })
onBeforeUnmount(() => { pendingRequest = null })

const sync = useDataSyncRefresh(['stock', 'goods'], load, {
  staleTime: OFFLINE_STALE_MS,
  // 同一客户端的出入库也会让报表过期，隐藏时只记录版本。
  includeOwnWrites: true,
  canRefresh: () => visible.value && !pendingRequest
    && (dataRevision !== snapshot.value?.revision || !dataSyncState.connected),
  onChange: () => { dataRevision += 1 },
})
</script>

<template>
  <div class="sk-pane">
    <FilterBar aria-label="期间与筛选" :clearable="hasFilters" clear-title="回到本月、按编号" @clear="resetFilters">
      <DateRangeFilter :from="dateFrom" :to="dateTo" @change="setDateRange" />
      <FilterToggle v-model="hideIdle" label="隐藏无变动" title="只有期初结存、本期一笔都没动过的不显示" />
      <FilterTag v-if="byBatch" label="汇总方式" :value="groupLabel" @clear="groupBy = 'goods'" />
      <FilterMenu :fields="filterFields" @pick="onPickFilter" />
      <template #search>
        <SearchBox
          v-model="search"
          :placeholder="byBatch ? '编号 / 供货商 / 品牌 / 规格 / 色号' : '编号 / 供货商 / 品牌 / 规格'"
          :debounce="300"
          @search="applySearch"
        />
      </template>
    </FilterBar>

    <section class="sk-card" aria-label="进销存汇总表">
      <header class="sk-card-head">
        <h2 class="sk-card-title">进销存汇总</h2>
        <span class="sk-count">
          <template v-if="periodText">{{ periodText }} · </template>共 <strong>{{ total }}</strong> {{ byBatch ? '个色号' : '个编号' }}
          <span v-if="loading && report"> · 正在更新</span>
        </span>
      </header>

      <div v-if="errorText && report" class="sk-foot sr-foot">
        <span role="status">更新失败，当前显示上次结果。{{ errorText }}</span>
        <Button size="small" severity="secondary" text @click="load()">重试</Button>
      </div>

      <div class="sk-scroll" :aria-busy="loading || !warehouseReady">
        <div v-if="!report && (loading || !warehouseReady)" class="sk-empty">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在汇总...</span>
        </div>

        <div v-else-if="!report && errorText" class="sk-empty">
          <FluentIcon name="warning" :size="28" class="sk-empty-icon" />
          <strong>汇总失败</strong>
          <span role="status">{{ errorText }}</span>
          <Button size="small" severity="secondary" outlined class="sk-empty-act" @click="load()">重试</Button>
        </div>

        <div v-else-if="rows.length === 0" class="sk-empty">
          <FluentIcon :name="hasFilters ? 'search' : 'chart'" :size="32" class="sk-empty-icon" />
          <strong>这个期间没有库存数据</strong>
          <button v-if="hasFilters" type="button" class="sk-clear" @click="resetFilters">清除筛选</button>
        </div>

        <table v-else class="sk-table sr-table">
          <thead>
            <tr>
              <th style="width: 120px">编号</th>
              <th v-if="byBatch" style="width: 76px" class="ctr">色号</th>
              <th style="width: 100px">品牌</th>
              <th style="width: 90px">规格</th>
              <th style="width: 44px">单位</th>
              <th class="num sr-sep" title="起始日之前的流水合计">期初</th>
              <th v-if="showBuild" class="num" title="期初建账盘点单">建账</th>
              <th class="num">采购入</th>
              <th class="num">采购退</th>
              <th class="num">销售出</th>
              <th class="num">销售退</th>
              <th class="num" title="日常盘点：盘盈为正、盘亏为负">盘盈亏</th>
              <th v-if="showReversal" class="num" title="本期发生的红冲。冲掉出库单为正（货回库），冲掉入库单为负">红冲</th>
              <th v-if="showMerge" class="num" title="编号合并转移的库存：合并后的编号转入为正、被合并的编号转出为负。不算盘盈亏">合并</th>
              <th class="num sr-sep" title="截止日的流水合计">期末</th>
              <th class="num sr-sep" title="出库货款 − 退货货款，不含单据费用；被红冲的单不计">销售额</th>
              <th v-if="showCost" class="num" title="按过账时的成本快照；缺成本的行不计入（带 * 的行）">毛利</th>
              <th v-if="showCost" class="num" title="盘点流水的数量 × 单位成本，盘亏为负">盘盈亏额</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in rows"
              :key="`${row.goodsId}-${row.colorCode}`"
              class="is-row"
              :class="{ 'is-negative': row.closingQty < 0 }"
              tabindex="0"
              @click="openLedger(row)"
              @keydown.enter="openLedger(row)"
            >
              <td class="strong" :title="row.supplierName ? `供货商：${row.supplierName}` : undefined">{{ row.code }}</td>
              <td v-if="byBatch" class="ctr">
                <span class="batch" :class="{ 'batch--df': row.colorCode === 'DF' }">{{ colorLabel(row.colorCode) }}</span>
              </td>
              <td class="sr-clip" :class="{ muted: !row.brand }" :title="row.brand || undefined">{{ row.brand || '—' }}</td>
              <td class="sr-clip" :title="row.spec || undefined">{{ row.spec }}</td>
              <td class="muted">{{ row.unit }}</td>
              <td class="num sr-sep" :class="{ muted: row.openingQty === 0, 'is-out': row.openingQty < 0 }">{{ qty(row.openingQty) }}</td>
              <td v-if="showBuild" class="num" :class="tone(row.buildQty, 'in')">{{ qty(row.buildQty) }}</td>
              <td class="num" :class="tone(row.purchaseInQty, 'in')">{{ qty(row.purchaseInQty) }}</td>
              <td class="num" :class="tone(row.purchaseReturnQty, 'out')">{{ qty(row.purchaseReturnQty) }}</td>
              <td class="num" :class="tone(row.salesOutQty, 'out')">{{ qty(row.salesOutQty) }}</td>
              <td class="num" :class="tone(row.salesReturnQty, 'in')">{{ qty(row.salesReturnQty) }}</td>
              <td class="num" :class="tone(row.adjustQty)">{{ signedQty(row.adjustQty) }}</td>
              <td v-if="showReversal" class="num" :class="tone(row.reversalQty)">{{ signedQty(row.reversalQty) }}</td>
              <td v-if="showMerge" class="num" :class="tone(row.mergeQty)">{{ signedQty(row.mergeQty) }}</td>
              <td class="num strong sr-sep" :class="{ 'is-out': row.closingQty < 0 }">{{ qty(row.closingQty) }}</td>
              <td class="num sr-sep" :class="{ muted: row.salesCents === 0 }">{{ row.salesCents === 0 ? '—' : yuan(row.salesCents) }}</td>
              <td
                v-if="showCost"
                class="num"
                :class="row.grossProfitCents ? tone(row.grossProfitCents) : 'muted'"
                :title="row.costMissingLines > 0 ? `${row.costMissingLines} 行销售找不到入库成本，没算进毛利` : undefined"
              >
                {{ row.grossProfitCents ? signedYuan(row.grossProfitCents) : '—' }}<span v-if="row.costMissingLines > 0" class="sr-star">*</span>
              </td>
              <td
                v-if="showCost"
                class="num"
                :class="row.adjustValueCents ? tone(row.adjustValueCents) : 'muted'"
                :title="row.adjustCostMissing > 0 ? `${row.adjustCostMissing} 笔盘点找不到入库成本，没算进金额` : undefined"
              >
                {{ row.adjustValueCents ? signedYuan(row.adjustValueCents) : '—' }}<span v-if="row.adjustCostMissing > 0" class="sr-star">*</span>
              </td>
            </tr>
          </tbody>
          <tfoot v-if="totals">
            <tr>
              <td :colspan="byBatch ? 5 : 4">合计</td>
              <td class="num sr-sep">{{ qty(totals.openingQty) }}</td>
              <td v-if="showBuild" class="num">{{ qty(totals.buildQty) }}</td>
              <td class="num">{{ qty(totals.purchaseInQty) }}</td>
              <td class="num">{{ qty(totals.purchaseReturnQty) }}</td>
              <td class="num">{{ qty(totals.salesOutQty) }}</td>
              <td class="num">{{ qty(totals.salesReturnQty) }}</td>
              <td class="num">{{ signedQty(totals.adjustQty) }}</td>
              <td v-if="showReversal" class="num">{{ signedQty(totals.reversalQty) }}</td>
              <td v-if="showMerge" class="num">{{ signedQty(totals.mergeQty) }}</td>
              <td class="num sr-sep">{{ qty(totals.closingQty) }}</td>
              <td class="num sr-sep">{{ yuan(totals.salesCents) }}</td>
              <td v-if="showCost" class="num" :class="{ 'is-out': (totals.grossProfitCents ?? 0) < 0 }">{{ signedYuan(totals.grossProfitCents) }}</td>
              <td v-if="showCost" class="num" :class="{ 'is-out': (totals.adjustValueCents ?? 0) < 0 }">{{ signedYuan(totals.adjustValueCents) }}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <nav v-if="report && total > 0" aria-label="进销存汇总分页">
        <Pagination
          :total="total" :page="report.page" :page-size="pageSize"
          @change="page = $event" @update:page-size="changePageSize"
        />
      </nav>

      <footer v-if="showCost && totals && (totals.costMissingLines > 0 || totals.adjustCostMissing > 0)" class="sk-foot sr-foot">
        <span>
          <span class="sr-star">*</span> 有 {{ totals.costMissingLines + totals.adjustCostMissing }} 行缺入库成本，未计入金额
        </span>
      </footer>
    </section>
  </div>
</template>

<style scoped src="./stock-page.css"></style>
<style scoped>
.sk-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.sk-empty-icon { color: var(--fui-text-disabled); }
.sk-empty-act { margin-top: 8px; gap: 6px; }
/* 列多，数量列不设固定宽度，让表格按内容分配；首尾分组之间用竖线隔开 */
.sr-table thead th:first-child,
.sr-table tbody td:first-child,
.sr-table tfoot td:first-child { padding-left: 16px; }
.sr-table thead th:last-child,
.sr-table tbody td:last-child,
.sr-table tfoot td:last-child { padding-right: 16px; }
.sr-table tbody td { white-space: nowrap; }
.sr-table tbody tr:last-child td { border-bottom: none; }
.sr-table td.num, .sr-table th.num { min-width: 64px; }
.sr-table .sr-sep { border-left: 1px solid var(--fui-stroke-2); }
.sr-table .is-in { color: var(--fui-success-fg); }
.sr-table .is-out { color: var(--fui-danger-fg); }
.sr-clip { max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sr-star { margin-left: 2px; color: var(--fui-warning-fg); font-weight: 600; }
.sr-table tfoot td { color: var(--fui-text-1); }
.sr-foot { padding: 8px 16px; }
</style>
