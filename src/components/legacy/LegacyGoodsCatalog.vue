<script setup lang="ts">
/**
 * 「老系统单据 → 商品」页签：老系统（lk361）的商品档案查询，只读（2026-10-24）。
 * 照 lk361/lk361_viewer.py 的商品页做，只留查询用的列和筛选；清洗用的（候选供货商、origin 原值、
 * 新系统对照、待清理、导入范围）不搬过来。
 *
 * · 过滤栏：结存分段 + 「＋ 添加筛选」（分类、单据）+ 搜索；默认按最近有业务的排在前面。
 * · 「最近销售」只在详情里有：列表放了「最近业务」，两列几乎一样，挤掉别的列不划算。
 * · 点「单据」「lk 结存」表头排序：结存 多→少 → 少→多 → 恢复默认；单据 多→少 → 恢复默认。
 * · 点一行在右侧看详情（档案、色号、最近明细）；详情里点明细，同一块面板换成那张单，「返回商品」回来。
 * · 老单据库是旧版导出的、没带商品档案时，提示重新运行 lk361_history_export.py。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import FilterBar from '../common/FilterBar.vue'
import SegFilter from '../common/SegFilter.vue'
import SearchBox from '../common/SearchBox.vue'
import FilterMenu, { type FilterMenuField } from '../common/FilterMenu.vue'
import FilterTag from '../common/FilterTag.vue'
import Pagination from '../layout/Pagination.vue'
import LegacyGoodsDetail from './LegacyGoodsDetail.vue'
import LegacyBillDetail from './LegacyBillDetail.vue'
import { listLegacyGoodsCatalog, type LegacyGoodsPage, type LegacyGoodsRow } from '../../services/legacyService'
import { errMsg } from '../../utils/errors'
import { legacyMoney, legacyQty } from './legacyFormat'

type GoodsSort = '' | 'bills' | 'stock_desc' | 'stock_asc'

const filters = reactive({ stock: '', category: '', used: '', search: '', sort: '' as GoodsSort })
const page = ref(1)
const pageSize = ref(50)
const result = ref<LegacyGoodsPage | null>(null)
const loading = ref(false)
const loadError = ref('')
const selectedGid = ref<number | null>(null)
/** 详情里点了明细：面板换成这张单 */
const openedBillId = ref<number | null>(null)

const STOCK_OPTIONS = [
  { label: '全部', value: '' },
  { label: '有结存', value: 'nonzero', title: 'lk361 结存不为 0' },
  { label: '结存为负', value: 'negative' },
  { label: '结存为 0', value: 'zero' },
]
const USED_OPTIONS = [
  { label: '有单据', value: '1' },
  { label: '没有单据', value: '0' },
]

const rows = computed<LegacyGoodsRow[]>(() => result.value?.rows ?? [])
const total = computed(() => result.value?.total ?? 0)
const showCost = computed(() => result.value?.canViewCost === true)
const hasFilters = computed(() => Boolean(filters.stock || filters.category || filters.used || filters.search))

const filterFields = computed<FilterMenuField[]>(() => [
  {
    key: 'category', label: '分类', value: filters.category || undefined,
    options: (result.value?.categories ?? []).map(c => ({ label: `${c.name} · ${c.count.toLocaleString()}`, value: c.name })),
  },
  { key: 'used', label: '单据', value: filters.used || undefined, options: USED_OPTIONS },
])
const usedLabel = computed(() => USED_OPTIONS.find(option => option.value === filters.used)?.label ?? '')

function onPickFilter(key: string, value: string) {
  if (key === 'category') filters.category = value
  else if (key === 'used') filters.used = value
}

let requestSeq = 0
async function load() {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    const data = await listLegacyGoodsCatalog({ ...filters, page: page.value, pageSize: pageSize.value })
    if (seq === requestSeq) result.value = data
  } catch (err) {
    if (seq === requestSeq) loadError.value = errMsg(err, '老商品读取失败')
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}
function reload() {
  page.value = 1
  void load()
}
watch(() => [filters.stock, filters.category, filters.used, filters.sort], reload)

function clearFilters() {
  Object.assign(filters, { stock: '', category: '', used: '', search: '' })
  reload()
}
function onPageChange(next: number) {
  page.value = next
  void load()
}
function onPageSizeChange(size: number) {
  pageSize.value = size
  reload()
}

/* ── 表头排序 ── */
function toggleStockSort() {
  filters.sort = filters.sort === 'stock_desc' ? 'stock_asc' : filters.sort === 'stock_asc' ? '' : 'stock_desc'
}
function toggleBillsSort() {
  filters.sort = filters.sort === 'bills' ? '' : 'bills'
}
const stockArrow = computed(() => (filters.sort === 'stock_desc' ? '↓' : filters.sort === 'stock_asc' ? '↑' : '↓'))
const stockSortTitle = computed(() => {
  if (filters.sort === 'stock_desc') return '按 lk 结存从多到少（点一下改为从少到多）'
  if (filters.sort === 'stock_asc') return '按 lk 结存从少到多（点一下恢复默认排序）'
  return '点一下按 lk 结存从多到少排序'
})

/* ── 详情 ── */
function toggleRow(row: LegacyGoodsRow) {
  openedBillId.value = null
  selectedGid.value = selectedGid.value === row.gid ? null : row.gid
}
function closeDetail() {
  selectedGid.value = null
  openedBillId.value = null
}

/** 色号最多列 4 个，其余折成 +N */
const COLOR_LIMIT = 4

onMounted(load)
</script>

<template>
  <div class="lgc">
    <FilterBar aria-label="筛选老商品" :clearable="hasFilters" @clear="clearFilters">
      <SegFilter v-model="filters.stock" :options="STOCK_OPTIONS" label="lk 结存" />
      <FilterTag v-if="filters.category" label="分类" :value="filters.category" @clear="filters.category = ''" />
      <FilterTag v-if="filters.used" label="单据" :value="usedLabel" @clear="filters.used = ''" />
      <FilterMenu :fields="filterFields" @pick="onPickFilter" />
      <template #search>
        <SearchBox v-model="filters.search" placeholder="编号 / 货号 / 规格 / 品牌 / 库位 / 色号" :debounce="300" @search="reload" />
      </template>
    </FilterBar>

    <section class="sk-card" aria-label="老商品列表">
      <header class="sk-card-head">
        <div>
          <h2 class="sk-card-title">商品</h2>
          <p class="sk-card-sub">{{ filters.sort ? '' : '最近有业务的在前 · ' }}点一行在右侧看色号和单据明细</p>
        </div>
        <span class="sk-count">共 <strong>{{ total.toLocaleString() }}</strong> 个</span>
      </header>

      <div class="lgc-body" :class="{ 'has-detail': selectedGid }">
        <div class="sk-scroll">
          <div v-if="loadError" class="sk-empty"><strong>{{ loadError }}</strong></div>
          <div v-else-if="loading && !result" class="sk-empty"><span>正在读取…</span></div>
          <div v-else-if="result && !result.catalogReady" class="sk-empty">
            <strong>老单据库里还没有商品档案</strong>
            <span>重新运行 lk361/lk361_history_export.py 导出一次，再刷新这一页</span>
          </div>
          <div v-else-if="!rows.length" class="sk-empty">
            <strong>没有符合条件的老商品</strong>
            <button v-if="hasFilters" type="button" class="sk-clear" @click="clearFilters">清除筛选</button>
          </div>
          <table v-else class="sk-table lgc-table">
            <thead>
              <tr>
                <th class="c-code">编号</th>
                <th class="c-gcode c-side">货号</th>
                <th class="c-spec">规格</th>
                <th class="c-unit c-side">单位</th>
                <th
                  class="num c-qty"
                  :aria-sort="filters.sort === 'stock_desc' ? 'descending' : filters.sort === 'stock_asc' ? 'ascending' : 'none'"
                >
                  <button type="button" class="sk-sort" :class="{ 'is-sorted': filters.sort.startsWith('stock') }" :title="stockSortTitle" @click="toggleStockSort">
                    lk 结存<span class="sk-sort-icon" aria-hidden="true">{{ stockArrow }}</span>
                  </button>
                </th>
                <th class="num c-price">最近售价</th>
                <th v-if="showCost" class="num c-price c-side">最近进价</th>
                <th class="c-pack c-side">包装</th>
                <th class="c-loc c-side">库位</th>
                <th class="c-brand c-side">品牌</th>
                <th class="c-colors c-side" title="单据明细里出现过的色号">色号</th>
                <th class="c-cat c-side">分类</th>
                <th class="num c-qty c-side" title="出库 − 退货">净销量</th>
                <th class="num c-bills c-side" :aria-sort="filters.sort === 'bills' ? 'descending' : 'none'">
                  <button type="button" class="sk-sort" :class="{ 'is-sorted': filters.sort === 'bills' }" :title="filters.sort === 'bills' ? '按单据数从多到少（点一下恢复默认排序）' : '点一下按单据数从多到少排序'" @click="toggleBillsSort">
                    单据<span class="sk-sort-icon" aria-hidden="true">↓</span>
                  </button>
                </th>
                <th class="c-date">最近业务</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in rows" :key="row.gid" class="is-row"
                :class="{ 'is-selected': selectedGid === row.gid, 'is-stopped': row.stopped }"
                tabindex="0" @click="toggleRow(row)" @keydown.enter="toggleRow(row)"
              >
                <td>
                  <div class="lgc-clip">
                    <strong>{{ row.name }}</strong>
                    <span v-if="row.stopped" class="lgc-tag">停用</span>
                  </div>
                  <div v-if="row.brief" class="lgc-clip lgc-sub" :title="row.brief">{{ row.brief }}</div>
                </td>
                <td class="tnum muted c-side">{{ row.gcode || '—' }}</td>
                <td class="tnum">{{ row.spec || '—' }}</td>
                <td class="muted c-side">{{ row.unit || '—' }}</td>
                <td class="num" :class="{ 'lg-neg': (row.stockQty ?? 0) < 0, muted: !row.stockQty }">{{ row.stockQty ? legacyQty(row.stockQty) : '—' }}</td>
                <td class="num" :class="{ muted: row.lastSalePrice == null }">{{ row.lastSalePrice != null ? legacyMoney(row.lastSalePrice) : '—' }}</td>
                <td v-if="showCost" class="num c-side" :class="{ muted: row.lastInPrice == null }">{{ row.lastInPrice != null ? legacyMoney(row.lastInPrice) : '—' }}</td>
                <td class="muted c-side">{{ row.packText || '—' }}</td>
                <td class="c-side">{{ row.location || '—' }}</td>
                <td class="c-side"><div class="lgc-clip" :title="row.brand">{{ row.brand || '—' }}</div></td>
                <td class="c-side">
                  <div class="lgc-colors">
                    <span v-for="color in row.colors.slice(0, COLOR_LIMIT)" :key="color" class="batch">{{ color }}</span>
                    <span v-if="row.colors.length > COLOR_LIMIT" class="muted" :title="row.colors.join('、')">+{{ row.colors.length - COLOR_LIMIT }}</span>
                    <span v-if="!row.colors.length" class="muted">—</span>
                  </div>
                </td>
                <td class="muted c-side"><div class="lgc-clip" :title="row.category">{{ row.category || '—' }}</div></td>
                <td class="num c-side">{{ row.saleQty ? legacyQty(row.saleQty) : '—' }}</td>
                <td class="num c-side">{{ row.billCount || '—' }}</td>
                <td class="tnum muted">{{ row.lastBillDate || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <aside v-if="selectedGid" class="lgc-detail" aria-label="商品详情">
          <template v-if="openedBillId">
            <div class="lgc-back-bar">
              <button type="button" class="lgc-back" @click="openedBillId = null">
                <FluentIcon name="arrow-left" :size="14" />
                <span>返回商品</span>
              </button>
            </div>
            <LegacyBillDetail :bill-id="openedBillId" @close="closeDetail" />
          </template>
          <LegacyGoodsDetail v-else :gid="selectedGid" @close="closeDetail" @open-bill="openedBillId = $event" />
        </aside>
      </div>

      <footer class="sk-foot">
        <span>老系统的商品只能查看 · lk 结存是档案拉取时的数</span>
        <Pagination :total="total" :page="page" :page-size="pageSize" @change="onPageChange" @update:page-size="onPageSizeChange" />
      </footer>
    </section>
  </div>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./legacy.css"></style>
<style scoped>
.lgc { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.lgc-body { flex: 1; min-height: 0; display: flex; }
.lgc-body > .sk-scroll { flex: 1; min-width: 0; }
.lgc-detail { width: 52%; flex-shrink: 0; overflow: auto; border-left: 1px solid var(--fui-stroke-2); }
.lgc-table { table-layout: fixed; min-width: 1200px; }
.has-detail .lgc-table { min-width: 0; }
/* 右侧开着详情时，列表只留编号、规格、售价、结存、最近业务 */
.has-detail .c-side { display: none; }
.lgc-table .c-code { width: 140px; }
.lgc-table .c-gcode { width: 100px; }
.lgc-table .c-spec { width: 100px; }
.lgc-table .c-unit { width: 56px; }
.lgc-table .c-pack { width: 80px; }
.lgc-table .c-loc { width: 64px; }
.lgc-table .c-brand { width: 96px; }
.lgc-table .c-colors { width: 120px; }
.lgc-table .c-cat { width: 88px; }
.lgc-table .c-price { width: 80px; }
.lgc-table .c-date { width: 96px; }
.lgc-table .c-qty { width: 80px; }
.lgc-table .c-bills { width: 64px; }
.lgc-clip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lgc-sub { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.lgc-tag {
  display: inline-flex; align-items: center; height: 18px; margin-left: 4px; padding: 0 6px; vertical-align: middle;
  border-radius: var(--fui-radius-sm); background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: var(--fui-fs-xs); font-weight: 500;
}
.lgc-colors { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.sk-table tbody tr.is-selected td { background: var(--fui-brand-subtle); }
/* 停用的商品整行灰显 */
.sk-table tbody tr.is-stopped td { color: var(--fui-text-3); }

.lgc-back-bar { padding: 12px 20px 0; }
.lgc-back {
  display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
}
.lgc-back:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
</style>
