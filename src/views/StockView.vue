<script setup lang="ts">
/**
 * 库存管理：「库存台账」+「盘点单」两个页签。
 *
 * 库存台账：结存按 (编号 × 色号 × 仓库) 一行，双击下钻该格子的全部流水。
 *
 * 两个刻意的默认值：
 * · **默认只看有结存的**。3161 条商品档案里仅 344 条有过进货记录，
 *   全量展示打开就是三千行零，真正在库的反而被淹掉。
 * · **负库存用红字常驻显示，不隐藏**。藏起来只会让账实差异沉底。
 *
 * 2026-09-24 原独立的「盘点单」页并入这里（StockCountPanel），左侧导航名改为「库存管理」。
 * 盘点是改结存的唯一手工入口，和结存放在一处，盘完切回台账就能看到结果。
 * 旧地址 /stock-counts 重定向到 ?tab=counts。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SearchBox from '../components/common/SearchBox.vue'
import Pagination from '../components/layout/Pagination.vue'
import StockMovementDrawer from '../components/stock/StockMovementDrawer.vue'
import StockCountPanel from '../components/stock/StockCountPanel.vue'
import { getStockBalances, getStockBalancesPaged, getStockStats, getWarehouses } from '../services/stockService'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { downloadExcel as downloadExcelFile } from '../utils/excel'
import { useAppToast } from '../composables/useAppToast'
import type { StockBalance, StockBalanceFilters, StockStats, Warehouse } from '../types'

const appToast = useAppToast()
const route = useRoute()
const router = useRouter()
const { canViewCost } = usePermissions()

/* ── 页签：盘点单第一次切过去才挂载、才请求，之后 v-show 保住分页和筛选 ── */
const tab = ref<'balances' | 'counts'>('balances')
const countsMounted = ref(false)
watch(tab, value => { if (value === 'counts') countsMounted.value = true })
const countPanel = ref<InstanceType<typeof StockCountPanel> | null>(null)
const countStats = ref({ draft: 0, loss: 0 })

/** 库存台账空状态「去盘点建账」：切到盘点单页签并直接打开新建 */
async function startCount() {
  tab.value = 'counts'
  await nextTick()
  countPanel.value?.openCreate()
}

/**
 * 带 ?tab=counts 过来时切到盘点单（旧地址 /stock-counts 就是这么重定向的）。
 * 本页 keepAlive，第二次带参数过来不会再走 onMounted，所以要盯着 query 变化。
 */
function consumeQuery() {
  if (route.path !== '/stock') return
  const value = route.query.tab
  if (value === undefined) return
  if (value === 'counts') tab.value = 'counts'
  else if (value === 'balances') tab.value = 'balances'
  void router.replace({ query: { ...route.query, tab: undefined } })
}
watch(() => route.query, consumeQuery)

const warehouses = ref<Warehouse[]>([])
const stats = ref<StockStats>({
  activeGoodsCount: 0, activeBalanceRows: 0, totalQty: 0, dfQty: 0, dfRatio: 0, negativeRows: 0,
})
const exporting = ref(false)

const drawerVisible = ref(false)
const drawerTarget = ref<StockBalance | null>(null)

const {
  rows: balances,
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
} = usePagedList<StockBalance, StockBalanceFilters>({
  defaultFilters: () => ({ code: '', colorScope: undefined, warehouseId: undefined, onlyNonZero: true }),
  defaultPageSize: 50,
  load: params => getStockBalancesPaged(params),
})

const warehouseOptions = computed(() => [
  { label: '全部仓库', value: undefined as number | undefined },
  ...warehouses.value.map(w => ({ label: w.name, value: w.id })),
])

const colorScopeOptions = [
  { label: '全部色号', value: undefined as 'df' | 'batch' | undefined },
  { label: '仅 DF 混池', value: 'df' as const },
  { label: '仅实际批次', value: 'batch' as const },
]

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

function openDrawer(row: StockBalance) {
  drawerTarget.value = row
  drawerVisible.value = true
}

async function loadStats() {
  stats.value = await getStockStats(filters.value.warehouseId)
}

async function loadAll(silent = false) {
  await Promise.all([reload({ silent }), loadStats()])
}

function onFilterChange() {
  applyFilters()
  void loadStats()
}

async function exportExcel() {
  if (exporting.value) return
  exporting.value = true
  try {
    // 导出走「当前筛选的全量」而不是当前页——用户要的是这批数据，不是这一屏
    const rows = await getStockBalances({ ...filters.value })
    if (rows.length === 0) {
      appToast.warn('没有可导出的库存数据', undefined, 2000)
      return
    }
    downloadExcelFile({
      filename: `stock-${new Date().toISOString().slice(0, 10)}.xls`,
      headers: ['编号', '品牌', '规格', '色号', '仓库', '结存', '单位', '最后变动'],
      rows,
      mapRow: row => [
        row.code, row.brand, row.spec, row.colorCode, row.warehouseName,
        String(row.qty), row.unit, row.updatedAt,
      ],
    })
    appToast.success('导出成功', `${rows.length} 条`, 2000)
  } finally {
    exporting.value = false
  }
}

onMounted(async () => {
  consumeQuery()
  warehouses.value = await getWarehouses()
  await loadAll()
})

useDataSyncRefresh(['stock', 'goods'], async () => {
  await loadAll(true)
})
</script>

<template>
  <div class="fui-stock-workspace">
    <!-- ── 1. 标题与指标条 ── -->
    <header class="page-bar" role="region" aria-label="库存指标概览">
      <div class="page-heading">
        <h1>库存管理</h1>
        <p v-if="tab === 'balances'" class="heading-desc">按编号与色号查看结存，双击行可下钻出入库流水</p>
        <p v-else class="heading-desc">期初建账与日常盘盈盘亏 · 过账后直接影响库存</p>
      </div>

      <div v-if="tab === 'counts'" class="stat-chips">
        <div class="stat-chip">
          <span class="stat-label">本页草稿</span>
          <span class="stat-value tnum">{{ countStats.draft }}</span>
        </div>
        <div class="stat-chip">
          <span class="stat-label">本页盘亏</span>
          <span class="stat-value tnum" :class="{ 'is-danger': countStats.loss < 0 }">{{ countStats.loss }}</span>
        </div>
      </div>
      <div v-else class="stat-chips">
        <div class="stat-chip">
          <span class="stat-label">在库编号</span>
          <span class="stat-value tnum">{{ stats.activeGoodsCount }}</span>
          <span class="stat-label">个</span>
        </div>
        <div class="stat-chip">
          <span class="stat-label">结存总量</span>
          <span class="stat-value tnum">{{ stats.totalQty.toLocaleString() }}</span>
        </div>
        <div
          class="stat-chip is-hoverable"
          v-tooltip.bottom="'DF 是「未指定色号」的混池。占比持续走高意味着入库时在图快，批次管理会名存实亡——这是运营纪律问题，系统只能提供可见性'"
        >
          <span class="stat-label">DF 池占比</span>
          <span class="stat-value tnum" :class="dfLevel">{{ dfPercent }}%</span>
          <span class="bar-mini" aria-hidden="true">
            <i :class="dfLevel" :style="{ width: `${Math.min(100, stats.dfRatio * 100)}%` }"></i>
          </span>
        </div>
        <div v-if="stats.negativeRows > 0" class="stat-chip">
          <span class="stat-label">负库存</span>
          <span class="stat-value tnum is-danger">{{ stats.negativeRows }}</span>
          <span class="stat-label">项</span>
        </div>
      </div>
    </header>

    <!-- ── 库存台账 ── -->
    <div v-show="tab === 'balances'" class="tab-pane">
      <!-- ── 2. 工具栏 ── -->
      <div class="fui-toolbar-row">
        <section class="fui-filter-card" aria-label="搜索与筛选">
          <div class="seg" role="tablist">
            <button type="button" role="tab" class="on">库存台账</button>
            <button type="button" role="tab" @click="tab = 'counts'">盘点单</button>
          </div>
          <SearchBox
            v-model="filters.code"
            placeholder="按编号搜索..."
            :debounce="300"
            @search="onFilterChange"
          />
          <Select
            v-model="filters.warehouseId"
            :options="warehouseOptions"
            option-label="label"
            option-value="value"
            placeholder="全部仓库"
            class="fui-narrow-select"
            @change="onFilterChange"
          />
          <Select
            v-model="filters.colorScope"
            :options="colorScopeOptions"
            option-label="label"
            option-value="value"
            placeholder="全部色号"
            class="fui-narrow-select"
            @change="onFilterChange"
          />
          <label class="fui-inline-check">
            <input type="checkbox" v-model="filters.onlyNonZero" @change="onFilterChange" />
            <span>仅显示有结存</span>
          </label>
          <label class="fui-inline-check">
            <input type="checkbox" v-model="filters.onlyNegative" @change="onFilterChange" />
            <span>仅看负库存</span>
          </label>
          <button
            v-if="hasFilters"
            type="button"
            class="clear-filter-btn"
            title="重置所有筛选条件"
            @click="resetFilters(); loadStats()"
          >
            <FluentIcon name="filter-dismiss" :size="13" />
            <span>重置筛选</span>
          </button>
        </section>

        <section class="fui-action-card" aria-label="操作指令栏">
          <Button size="small" severity="secondary" outlined :disabled="exporting || total === 0" @click="exportExcel">
            <FluentIcon :name="exporting ? 'sync' : 'arrow-upload'" :size="14" :class="{ spin: exporting }" />
            <span>导出 Excel</span>
          </Button>
        </section>
      </div>

      <!-- ── 3. 结存列表 ── -->
      <section class="fui-list-card" aria-label="库存结存列表">
        <header class="fui-list-header">
          <div>
            <h2 class="fui-header-title">结存明细</h2>
            <p class="fui-header-subtitle">一行 = 一个「编号 × 色号 × 仓库」· 双击查看流水</p>
          </div>
          <span class="fui-count-display">
            显示 <strong>{{ resultFrom }} - {{ resultTo }}</strong> / {{ total }} 项
          </span>
        </header>

        <div class="fui-table-scroll">
          <div v-if="loading" class="fui-empty-state">
            <FluentIcon name="sync" :size="24" class="spin" />
            <span>正在加载库存数据...</span>
          </div>

          <div v-else-if="balances.length === 0" class="fui-empty-state">
            <FluentIcon name="box" :size="32" />
            <strong>暂无库存记录</strong>
            <span>
              {{ hasFilters ? '请调整筛选条件或重置后重试' : '库存来自盘点建账与采购入库，先去开一张盘点单' }}
            </span>
            <Button v-if="!hasFilters" size="small" class="fui-btn-primary mt-2" @click="startCount">
              <FluentIcon name="add" :size="14" />
              <span>去盘点建账</span>
            </Button>
          </div>

          <table v-else class="fui-stock-table">
            <thead>
              <tr>
                <th style="width: 120px">编号</th>
                <th style="width: 110px">品牌</th>
                <th style="width: 100px">规格</th>
                <th style="width: 90px" class="ctr">色号</th>
                <th style="width: 110px">仓库</th>
                <th style="width: 100px" title="最近一次入库时指定的库位">库位</th>
                <th style="width: 110px" class="num">结存</th>
                <th style="width: 60px" class="ctr">单位</th>
                <!-- 无 view.cost 权限时整列隐藏。后端已把成本字段置 null，
                     这里同步藏掉，免得留一列永远是空的 -->
                <th v-if="canViewCost" style="width: 110px" class="num">最近进价</th>
                <th style="width: 150px">最后变动</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in balances"
                :key="`${row.goodsId}-${row.colorCode}-${row.warehouseId}`"
                tabindex="0"
                :class="{ 'is-negative': row.qty < 0 }"
                @dblclick="openDrawer(row)"
                @keydown.enter="openDrawer(row)"
              >
                <td class="strong">{{ row.code }}</td>
                <td :class="{ muted: !row.brand }">{{ row.brand || '—' }}</td>
                <td>{{ row.spec }}</td>
                <td class="ctr">
                  <span class="batch" :class="{ 'batch--df': row.colorCode === 'DF' }">{{ row.colorCode }}</span>
                </td>
                <td class="muted">{{ row.warehouseName }}</td>
                <td :class="{ muted: !row.location }">{{ row.location || '—' }}</td>
                <td class="num strong" :class="{ 'is-danger': row.qty < 0 }">{{ row.qty.toLocaleString() }}</td>
                <td class="ctr muted">{{ row.unit }}</td>
                <td v-if="canViewCost" class="num" :class="{ muted: row.lastCostCents == null }">
                  {{ row.lastCostCents == null ? '—' : `¥${(row.lastCostCents / 100).toFixed(2)}` }}
                </td>
                <td class="muted tnum">{{ row.updatedAt }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <footer class="fui-pagination-wrap">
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
      ref="countPanel"
      @stats="countStats = $event"
    >
      <template #tabs>
        <div class="seg" role="tablist">
          <button type="button" role="tab" @click="tab = 'balances'">库存台账</button>
          <button type="button" role="tab" class="on">盘点单</button>
        </div>
      </template>
    </StockCountPanel>
  </div>

  <StockMovementDrawer
    :visible="drawerVisible"
    :target="drawerTarget"
    @close="drawerVisible = false"
  />
</template>

<style scoped>
.fui-stock-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 20px 24px;
  overflow: hidden;
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

/* ── 通栏标题与指标条（与 SupplierView 同结构） ── */
.page-bar {
  min-height: 52px;
  margin: 0 -20px;
  padding: 0 20px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 0 0 auto;
}

.page-heading { display: flex; flex-direction: column; justify-content: center; gap: 2px; min-width: 0; }
.page-heading h1 {
  margin: 0; font-size: 16px; font-weight: 600; color: var(--fui-text-1);
  line-height: 1.25; letter-spacing: -0.2px; white-space: nowrap;
}
.heading-desc { margin: 0; font-size: 11.5px; color: var(--fui-text-3); line-height: 1.2; white-space: nowrap; }

.stat-chips {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 18px;
  padding-left: 20px;
  margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: 12.5px;
  overflow: hidden;
  min-width: 0;
}

.stat-chip { display: flex; align-items: baseline; gap: 4px; white-space: nowrap; }
.stat-chip.is-hoverable { cursor: default; border-bottom: 1px dashed var(--fui-stroke-1); padding-bottom: 1px; }
.stat-label { font-size: 11.5px; font-weight: 500; color: var(--fui-text-3); white-space: nowrap; }
.stat-value {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: 13px; font-weight: 700; color: var(--fui-text-1); white-space: nowrap;
}
.stat-value.is-warn { color: var(--fui-warning-fg); }
.stat-value.is-danger { color: var(--fui-danger-fg); }

.bar-mini {
  display: inline-block;
  width: 56px; height: 5px;
  margin-left: 2px;
  border-radius: 3px;
  background-color: var(--fui-neutral-bg-4);
  overflow: hidden;
  align-self: center;
}
.bar-mini > i { display: block; height: 100%; background-color: var(--fui-brand); }
.bar-mini > i.is-warn { background-color: var(--fui-warning-fg); }
.bar-mini > i.is-danger { background-color: var(--fui-danger-fg); }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }

/* 一个页签的内容：工具栏 + 列表，高度撑满 */
.tab-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 14px; }

/* ── 页签（与「采购入库」页同一套样式）── */
.seg {
  display: inline-flex; gap: 2px; padding: 3px; flex-shrink: 0;
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2); border-radius: 6px;
}
.seg button {
  height: 26px; padding: 0 12px; border: none; border-radius: 4px;
  background: transparent; color: var(--fui-text-2);
  font-family: inherit; font-size: 12.5px; cursor: pointer;
  transition: background-color .12s ease, color .12s ease;
}
.seg button:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.seg button.on { background: var(--fui-neutral-bg-1); color: var(--fui-brand); font-weight: 600; box-shadow: var(--fui-shadow-subtle); cursor: default; }

/* ── 工具栏：不做成卡片，控件直接落在画布上 ── */
.fui-toolbar-row { display: flex; align-items: center; gap: 12px; flex-shrink: 0; }
.fui-filter-card { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.fui-action-card { flex-shrink: 0; display: flex; align-items: center; gap: 8px; }
.fui-narrow-select { width: 140px; flex-shrink: 0; }

.fui-inline-check {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; color: var(--fui-text-2); cursor: pointer; white-space: nowrap;
}
.fui-inline-check input { width: 14px; height: 14px; accent-color: var(--fui-brand); margin: 0; }

.clear-filter-btn {
  display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0;
  border: none; background: transparent;
  padding: 4px 8px; border-radius: var(--fui-radius-md);
  font-family: inherit; font-size: 12px; color: var(--fui-brand);
  cursor: pointer; white-space: nowrap;
}
.clear-filter-btn:hover { background-color: var(--fui-brand-subtle); }

/* ── 列表卡片 ── */
.fui-list-card {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-subtle);
}

.fui-list-header {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  flex-shrink: 0;
}
.fui-header-title { margin: 0; color: var(--fui-text-1); font-size: 13px; font-weight: 600; line-height: 18px; }
.fui-header-subtitle { margin: 0; color: var(--fui-text-3); font-size: 11px; line-height: 14px; }
.fui-count-display {
  color: var(--fui-text-3); font-size: 12px;
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.fui-count-display strong { color: var(--fui-text-1); font-weight: 600; }

.fui-table-scroll { flex: 1; min-height: 0; overflow: auto; }

.fui-stock-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.fui-stock-table thead th {
  position: sticky; top: 0; z-index: 2;
  padding: 7px 12px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-size: 11px; font-weight: 600; text-align: left; white-space: nowrap;
}
.fui-stock-table tbody td {
  padding: 7px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: middle;
}
.fui-stock-table tbody tr { cursor: pointer; transition: background-color 0.12s ease; }
.fui-stock-table tbody tr:hover { background-color: var(--fui-neutral-hover); }
.fui-stock-table tbody tr:focus-visible { outline: 1px solid var(--fui-stroke-focus-1); outline-offset: -1px; }
.fui-stock-table tbody tr.is-negative { background-color: var(--fui-danger-bg); }

/* 金额与数量强制等宽右对齐（宪法 §IV） */
.fui-stock-table .num,
.fui-stock-table th.num {
  text-align: right;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}
.fui-stock-table .ctr, .fui-stock-table th.ctr { text-align: center; }
.fui-stock-table .muted { color: var(--fui-text-3); }
.fui-stock-table .strong { font-weight: 600; color: var(--fui-text-1); }
.fui-stock-table .is-danger { color: var(--fui-danger-fg); }

/* 色号徽标：DF 用中性色，真实批次用品牌色——一眼区分混池与实批次 */
.batch {
  display: inline-flex; align-items: center;
  height: 19px; padding: 0 7px;
  border-radius: var(--fui-radius-md);
  font-family: var(--fui-font-number);
  font-size: 11px; font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}
.batch--df {
  border-color: var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
}

.fui-empty-state {
  min-height: 260px;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 8px; color: var(--fui-text-3); font-size: 13px;
}
.fui-empty-state strong { color: var(--fui-text-1); font-size: 14px; }

.fui-pagination-wrap {
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  padding: 6px 12px;
  display: flex; justify-content: flex-end;
}

/* ── 暗色 ── */
.dark .page-bar,
.dark .fui-list-card,
.dark .fui-list-header,
.dark .fui-pagination-wrap {
  background-color: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-2);
}
.dark .fui-stock-table thead th { background-color: var(--fui-neutral-bg-2); }

@media (max-width: 1050px) {
  .fui-stock-workspace { overflow-y: auto; }
  .stat-chips { display: none; }
  .fui-list-card { min-height: 520px; }
}

@media (max-width: 760px) {
  .fui-stock-workspace { padding: 0 10px 10px; }
  .page-bar { margin: 0 -10px; padding: 0 10px; }
  .fui-toolbar-row { flex-direction: column; align-items: stretch; }
}
</style>
