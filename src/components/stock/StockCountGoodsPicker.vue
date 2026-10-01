<script setup lang="ts">
/**
 * 盘点单「添加商品」弹窗（原型 m1-stock.html v3 场景④，2026-09-25 加了搜索）。
 *
 * 两段列表：
 * · **本仓库的格子**：结存表里这个仓库的 (编号 × 色号)，含零结存。日常盘点基本都从这里挑。
 *   后端分页，一次 CELL_PAGE 格，「再显示」往下接——编号上千时打开弹窗不能先把整仓拉下来。
 * · **商品档案**：输入关键字后按编号搜档案，填色号（留空 = DF）加入。给「这个仓库还没有记录」
 *   的编号 / 色号用——期初建账时仓库是空的，只能从这里加。同样只取前 GOODS_LIMIT 条。
 *
 * 账面数：格子直接用当前结存；档案行走 import-preview 取，与导入、带出在库同一口径。
 * 已在单里的 (编号, 色号) 不能重复加入（后端有唯一约束）。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { getStockBalancesPaged } from '../../services/stockService'
import { previewStockCountImport } from '../../services/stockCountService'
import { searchByCode } from '../../services/goodsService'
import { useAppToast } from '../../composables/useAppToast'
import type { Goods, PickedCountLine, StockBalance } from '../../types'
import { DF_CODE, useColorLabel } from '../../composables/useColorLabel'

const { colorLabel, toColorCode, dfLabel } = useColorLabel()

const props = defineProps<{
  visible: boolean
  warehouseId: number
  warehouseName: string
  /** 单里已有的 `${goodsId}|${colorCode}` */
  existingKeys: string[]
}>()

const emit = defineEmits<{ add: [line: PickedCountLine]; close: [] }>()

const appToast = useAppToast()

/** 格子每次取多少。再多靠搜索缩小，或点「再显示」 */
const CELL_PAGE = 50
/** 商品档案最多列多少条。输入越完整越准，列太多反而没法挑 */
const GOODS_LIMIT = 30

const keyword = ref('')
const cells = ref<StockBalance[]>([])
const cellTotal = ref(0)
const cellPage = ref(1)
const loadingMore = ref(false)
const goodsHits = ref<Goods[]>([])
const loading = ref(false)
const addingId = ref('')
const addedCount = ref(0)
const colorDraft = ref<Record<number, string>>({})

const existing = computed(() => new Set(props.existingKeys))
const hasMoreCells = computed(() => cells.value.length < cellTotal.value)

let searchSeq = 0
let debounceTimer: ReturnType<typeof setTimeout> | undefined

async function search() {
  clearTimeout(debounceTimer)
  const seq = ++searchSeq
  const text = keyword.value.trim()
  loading.value = true
  try {
    const [cellResult, goodsRows] = await Promise.all([
      fetchCells(text, 1),
      text ? searchByCode(text, GOODS_LIMIT) : Promise.resolve([] as Goods[]),
    ])
    if (seq !== searchSeq) return // 输入快时，丢掉过期的结果
    cells.value = cellResult.rows
    cellTotal.value = cellResult.total
    cellPage.value = 1
    goodsHits.value = goodsRows
  } finally {
    if (seq === searchSeq) loading.value = false
  }
}

function fetchCells(text: string, page: number) {
  return getStockBalancesPaged({
    warehouseId: props.warehouseId, search: text || undefined, onlyNonZero: false, page, pageSize: CELL_PAGE,
  })
}

async function loadMoreCells() {
  if (loadingMore.value || !hasMoreCells.value) return
  const seq = searchSeq
  loadingMore.value = true
  try {
    const next = cellPage.value + 1
    const result = await fetchCells(keyword.value.trim(), next)
    if (seq !== searchSeq) return // 这期间又搜了别的，结果作废
    cells.value = [...cells.value, ...result.rows]
    cellTotal.value = result.total
    cellPage.value = next
  } finally {
    loadingMore.value = false
  }
}

function onKeywordInput() {
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => { void search() }, 250)
}

watch(() => props.visible, (open) => {
  if (!open) return
  keyword.value = ''
  cells.value = []
  cellTotal.value = 0
  goodsHits.value = []
  colorDraft.value = {}
  addedCount.value = 0
  void search()
})

function keyOf(goodsId: number, colorCode: string) {
  return `${goodsId}|${colorCode}`
}

function addCell(cell: StockBalance) {
  if (existing.value.has(keyOf(cell.goodsId, cell.colorCode))) return
  emit('add', {
    goodsId: cell.goodsId,
    code: cell.code,
    supplierName: cell.supplierName,
    spec: cell.spec,
    colorCode: cell.colorCode,
    unit: cell.unit,
    bookQty: cell.qty,
  })
  addedCount.value += 1
}

async function addGoods(goods: Goods) {
  const colorCode = toColorCode(colorDraft.value[goods.id]) || DF_CODE
  if (existing.value.has(keyOf(goods.id, colorCode))) {
    appToast.info('已在单里', `${goods.code} / 色号 ${colorLabel(colorCode)}`, 2000)
    return
  }
  addingId.value = String(goods.id)
  try {
    const result = await previewStockCountImport(
      [{ goodsId: goods.id, code: goods.code, colorCode, actualQty: '0' }],
      props.warehouseId,
    )
    const matched = result.matched.find(row => row.goodsId === goods.id)
    emit('add', {
      goodsId: goods.id,
      code: goods.code,
      supplierName: goods.supplierName,
      spec: goods.spec,
      colorCode: matched?.colorCode ?? colorCode,
      unit: goods.unit,
      bookQty: matched?.bookQty ?? 0,
    })
    addedCount.value += 1
    colorDraft.value = { ...colorDraft.value, [goods.id]: '' }
  } catch (err) {
    appToast.error('加入失败', err)
  } finally {
    addingId.value = ''
  }
}

function onUpdateVisible(value: boolean) {
  if (!value) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '860px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
  >
    <template #header>
      <div class="fb-dialog-header-text">
        <div class="fb-dialog-title">选择盘点商品 · {{ warehouseName }}</div>
        <div class="fb-dialog-desc">账面数取加入这一刻的结存；实盘默认等于账面，加入后在明细里改</div>
      </div>
    </template>

    <div class="gp-body">
      <div class="gp-search">
        <FluentIcon name="search" :size="14" class="gp-search-icon" />
        <input
          v-model="keyword"
          autofocus
          class="gp-search-input"
          placeholder="搜索编号 / 供货商 / 品牌 / 规格 / 色号，回车立即搜索"
          @input="onKeywordInput"
          @keydown.enter.prevent="search"
        />
        <FluentIcon v-if="loading" name="sync" :size="13" class="spin gp-search-icon" />
      </div>

      <div class="gp-scroll">
        <div class="gp-group">
          本仓库的格子
          <span class="gp-group-sub">
            {{ hasMoreCells ? `共 ${cellTotal} 格，已显示 ${cells.length} 格，输入关键字缩小范围` : `${cellTotal} 格` }}
          </span>
        </div>
        <table v-if="cells.length" class="gp-table">
          <thead>
            <tr>
              <th style="width: 100px">编号</th>
              <th style="width: 130px">供货商</th>
              <th>规格 · 品牌</th>
              <th class="ctr" style="width: 86px">色号</th>
              <th style="width: 80px">库位</th>
              <th class="num" style="width: 110px">当前结存</th>
              <th class="ctr" style="width: 90px"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="cell in cells" :key="keyOf(cell.goodsId, cell.colorCode)">
              <td class="strong">{{ cell.code }}</td>
              <td class="gp-supplier" :class="{ muted: !cell.supplierName }" :title="cell.supplierName">{{ cell.supplierName || '—' }}</td>
              <td class="muted nowrap">{{ [cell.spec, cell.brand].filter(Boolean).join(' · ') || '—' }}</td>
              <td class="ctr">
                <span class="batch" :class="{ 'batch--df': cell.colorCode === 'DF' }">{{ colorLabel(cell.colorCode) }}</span>
              </td>
              <td class="muted">{{ cell.location || '—' }}</td>
              <td class="num" :class="{ 'is-danger': cell.qty < 0, muted: cell.qty === 0 }">
                {{ cell.qty.toLocaleString() }} <span class="muted">{{ cell.unit }}</span>
              </td>
              <td class="ctr">
                <span v-if="existing.has(keyOf(cell.goodsId, cell.colorCode))" class="gp-done">已在单里</span>
                <Button v-else size="small" severity="secondary" outlined class="gp-add" @click="addCell(cell)">加入</Button>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="cells.length && hasMoreCells" class="gp-more">
          <Button size="small" severity="secondary" text :disabled="loadingMore" @click="loadMoreCells">
            <FluentIcon :name="loadingMore ? 'sync' : 'chevron-down'" :size="13" :class="{ spin: loadingMore }" />
            <span>再显示 {{ Math.min(CELL_PAGE, cellTotal - cells.length) }} 格</span>
          </Button>
        </div>
        <div v-else-if="!cells.length && !loading" class="gp-empty">
          {{ keyword.trim() ? '这个仓库没有匹配的格子' : '这个仓库还没有任何库存记录（期初建账从下面的商品档案加）' }}
        </div>

        <div class="gp-group">
          从商品档案添加
          <span class="gp-group-sub">这个仓库还没有的编号或色号从这里加；色号留空 = {{ dfLabel }}</span>
        </div>
        <div v-if="!keyword.trim()" class="gp-empty">输入编号后显示匹配的商品档案</div>
        <div v-else-if="!loading && goodsHits.length === 0" class="gp-empty">
          商品档案里没有匹配「{{ keyword.trim() }}」的编号。盘点只能盘已建档的商品，请先到商品资料库建档
        </div>
        <div v-else-if="goodsHits.length >= GOODS_LIMIT" class="gp-hint">只列出前 {{ GOODS_LIMIT }} 条，输入更完整的编号可以找得更准</div>
        <table v-if="keyword.trim() && goodsHits.length" class="gp-table">
          <tbody>
            <tr v-for="goods in goodsHits" :key="goods.id">
              <td class="strong" style="width: 100px">{{ goods.code }}</td>
              <td class="gp-supplier" style="width: 130px" :class="{ muted: !goods.supplierName }" :title="goods.supplierName">{{ goods.supplierName || '—' }}</td>
              <td class="muted nowrap">{{ [goods.brand, goods.spec].filter(Boolean).join(' · ') || '—' }}</td>
              <td style="width: 56px" class="muted">{{ goods.unit }}</td>
              <td style="width: 130px">
                <input
                  v-model="colorDraft[goods.id]"
                  class="gp-color-input"
                  :placeholder="`色号（空 = ${dfLabel}）`"
                  @keydown.enter.prevent="addGoods(goods)"
                />
              </td>
              <td class="ctr" style="width: 90px">
                <Button
                  size="small" severity="secondary" outlined class="gp-add"
                  :disabled="addingId === String(goods.id)"
                  @click="addGoods(goods)"
                >加入</Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <template #footer>
      <div class="gp-footer">
        <span class="gp-added">{{ addedCount > 0 ? `本次已加入 ${addedCount} 行` : '' }}</span>
        <Button size="small" class="fui-btn-primary" @click="emit('close')">完成</Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.gp-body { display: flex; flex-direction: column; gap: 10px; }
.gp-search {
  display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1);
}
.gp-search:focus-within { border-color: var(--fui-stroke-focus-1); }
.gp-search-icon { color: var(--fui-text-3); flex-shrink: 0; }
.gp-search-input { flex: 1; min-width: 0; border: none; outline: none; background: transparent; color: var(--fui-text-1); font: inherit; font-size: 13px; }

.gp-scroll { max-height: 440px; overflow: auto; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); }
.gp-group {
  position: sticky; top: 0; z-index: 2;
  display: flex; align-items: baseline; gap: 8px;
  padding: 6px 12px; background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
  font-size: 12px; font-weight: 600; color: var(--fui-text-2);
}
.gp-group-sub { font-size: 11px; font-weight: 400; color: var(--fui-text-3); }

.gp-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.gp-table thead th {
  padding: 5px 10px; text-align: left; font-size: 11px; font-weight: 600; color: var(--fui-text-3);
  border-bottom: 1px solid var(--fui-stroke-subtle); white-space: nowrap;
}
.gp-table tbody td { padding: 5px 10px; border-bottom: 1px solid var(--fui-stroke-subtle); vertical-align: middle; }
.gp-table tbody tr:hover { background: var(--fui-neutral-hover); }
.gp-table .num, .gp-table th.num { text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; white-space: nowrap; }
.gp-table .ctr, .gp-table th.ctr { text-align: center; }
.gp-table .muted { color: var(--fui-text-3); }
.gp-table .strong { font-weight: 600; color: var(--fui-text-1); }
.gp-table .nowrap { white-space: nowrap; }
/* 编号会重名，供货商是区分它们的主要依据，用正文色；太长截断、悬停看全称 */
.gp-supplier { max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fui-text-1); }
.is-danger { color: var(--fui-danger-fg) !important; }

.gp-add { height: 26px; padding: 0 10px; font-size: 12px; }
.gp-done { font-size: 12px; color: var(--fui-text-3); }
.gp-more { display: flex; justify-content: center; padding: 4px 0; border-bottom: 1px solid var(--fui-stroke-subtle); }
.gp-hint { padding: 5px 12px; font-size: 11px; color: var(--fui-text-3); border-bottom: 1px solid var(--fui-stroke-subtle); }
.gp-empty { padding: 18px 12px; text-align: center; font-size: 12px; color: var(--fui-text-3); }
.gp-color-input {
  width: 100%; height: 26px; padding: 0 7px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font: inherit; font-size: 12px; outline: none;
}
.gp-color-input:focus { border-color: var(--fui-stroke-focus-1); }

.batch {
  display: inline-flex; align-items: center; height: 19px; padding: 0 7px;
  border-radius: var(--fui-radius-md); font-family: var(--fui-font-number); font-size: 11px; font-weight: 600;
  border: 1px solid var(--fui-brand-border); background-color: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background-color: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.gp-footer { display: flex; align-items: center; justify-content: space-between; width: 100%; }
.gp-added { font-size: 12px; color: var(--fui-success-fg); }
</style>
