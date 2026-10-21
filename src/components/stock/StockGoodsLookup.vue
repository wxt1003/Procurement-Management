<script setup lang="ts">
/**
 * 按编号选定一件商品。编号框 + 「选择商品」弹窗：
 * · 编号框回车：编号完全相同的只有一件就直接选中；否则打开弹窗，把输入带进去当搜索词。
 * · 弹窗里是分页的表格，可按编号模糊查、按供货商缩小。模糊查常常一下出来二三十个编号，
 *   下拉挤在一小块里没法慢慢挑，所以用弹窗（2026-09-27 用户要求）。
 * · 编号会在不同供货商之间重名，每一行都带供货商，靠它挑对那一件。
 *
 * 选中发出 select；清空编号框后回车 / 点 × 发出 clear。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import Pagination from '../layout/Pagination.vue'
import { getGoodsPaged, searchByCode } from '../../services/goodsService'
import { getSuppliers } from '../../services/supplierService'
import type { Goods, Supplier } from '../../types'

const props = defineProps<{
  /** 当前选定商品的编号，用来回显 */
  code: string
  /** 当前选定商品的供货商，显示在编号框右侧 */
  supplierName?: string
}>()

const emit = defineEmits<{ select: [goods: Goods]; clear: [] }>()

/** 弹窗一页多少件，默认 25（分页器的可选值是 25/50/100/200）；分页器里可以改 */
const pageSize = ref(25)

const text = ref(props.code)
watch(() => props.code, code => { text.value = code })

/* ── 编号框 ── */
const resolving = ref(false)

async function onEnter() {
  const value = text.value.trim()
  if (!value) {
    if (props.code) emit('clear')
    return
  }
  if (value === props.code) return
  resolving.value = true
  try {
    // 编号完全相同的只有一件：不用弹窗，直接选中
    const exact = (await searchByCode(value, 5)).filter(g => g.code.toLowerCase() === value.toLowerCase())
    if (exact.length === 1) {
      emit('select', exact[0])
      return
    }
  } finally {
    resolving.value = false
  }
  openDialog(value)
}

function onBlur() {
  // 输了没回车：还原成当前选定的编号，免得看着像已经换了
  if (!visible.value && !resolving.value) text.value = props.code
}

function clearSelection() {
  text.value = ''
  emit('clear')
}

/* ── 弹窗 ── */
const visible = ref(false)
const keyword = ref('')
const supplierId = ref<number | undefined>(undefined)
const suppliers = ref<Supplier[]>([])
const rows = ref<Goods[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const active = ref(0)
const searchInput = ref<HTMLInputElement | null>(null)
let seq = 0
let timer: ReturnType<typeof setTimeout> | undefined

const supplierOptions = computed(() => [
  { label: '全部供货商', value: undefined as number | undefined },
  ...suppliers.value.map(s => ({ label: s.name, value: s.id })),
])

async function openDialog(initial = text.value.trim()) {
  keyword.value = initial
  supplierId.value = undefined
  page.value = 1
  visible.value = true
  if (suppliers.value.length === 0) {
    suppliers.value = await getSuppliers()
  }
  void load()
}

/**
 * 弹窗显示后 PrimeVue 会把焦点给带 autofocus 的元素（没有就给右上角的关闭按钮），
 * 所以搜索框带 autofocus；全选文字要排在它聚焦之后，方便直接改搜索词。
 */
function focusSearch() {
  setTimeout(() => {
    searchInput.value?.focus()
    searchInput.value?.select()
  }, 0)
}

async function load() {
  const mine = ++seq
  loading.value = true
  try {
    const result = await getGoodsPaged({
      code: keyword.value.trim() || undefined,
      supplierId: supplierId.value,
      page: page.value,
      pageSize: pageSize.value,
    })
    if (mine !== seq) return // 输入快时，丢掉过期的结果
    rows.value = result.rows
    total.value = result.total
    active.value = 0
  } finally {
    if (mine === seq) loading.value = false
  }
}

function onKeywordInput() {
  clearTimeout(timer)
  page.value = 1
  timer = setTimeout(() => { void load() }, 250)
}

function onSupplierChange() {
  page.value = 1
  void load()
}

function onPageChange(next: number) {
  page.value = next
  void load()
}

function onPageSizeChange(size: number) {
  pageSize.value = size
  page.value = 1
  void load()
}

function move(step: number) {
  if (rows.value.length === 0) return
  active.value = (active.value + step + rows.value.length) % rows.value.length
}

function choose(goods: Goods) {
  visible.value = false
  text.value = goods.code
  emit('select', goods)
}

function onSearchEnter() {
  clearTimeout(timer)
  if (loading.value) return
  const goods = rows.value[active.value]
  if (goods) choose(goods)
}

function onUpdateVisible(value: boolean) {
  visible.value = value
  if (!value) text.value = props.code
}
</script>

<template>
  <div class="gl-box">
    <input
      v-model="text"
      class="gl-input"
      placeholder="输入编号查询"
      @keydown.enter.prevent="onEnter"
      @blur="onBlur"
    />
    <span v-if="code && supplierName" class="gl-supplier" :title="supplierName">{{ supplierName }}</span>
    <button v-if="code" type="button" class="gl-icon" title="清除编号，看全部流水" @mousedown.prevent @click="clearSelection">
      <FluentIcon name="dismiss" :size="12" />
    </button>
    <!-- mousedown.prevent：不让编号框先失焦把刚输的内容还原掉 -->
    <button type="button" class="gl-icon" title="选择商品" :disabled="resolving" @mousedown.prevent @click="openDialog()">
      <FluentIcon :name="resolving ? 'sync' : 'search'" :size="13" :class="{ spin: resolving }" />
    </button>
  </div>

  <Dialog
    :visible="visible"
    modal
    :style="{ width: '760px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    @update:visible="onUpdateVisible"
    @show="focusSearch"
  >
    <template #header>
      <div class="fb-dialog-header-text">
        <div class="fb-dialog-title">选择商品</div>
        <div class="fb-dialog-desc">编号会在不同供货商之间重名，按供货商认准是哪一件</div>
      </div>
    </template>

    <div class="gd-body">
      <div class="gd-filters">
        <div class="gd-search">
          <FluentIcon name="search" :size="14" class="gd-muted" />
          <input
            ref="searchInput"
            v-model="keyword"
            autofocus
            class="gd-search-input"
            placeholder="编号，可只输一部分；↑↓ 选择，回车确定"
            @input="onKeywordInput"
            @keydown.enter.prevent="onSearchEnter"
            @keydown.down.prevent="move(1)"
            @keydown.up.prevent="move(-1)"
          />
          <FluentIcon v-if="loading" name="sync" :size="13" class="spin gd-muted" />
        </div>
        <Select
          v-model="supplierId"
          :options="supplierOptions" option-label="label" option-value="value"
          placeholder="全部供货商" filter class="gd-supplier-select"
          @change="onSupplierChange"
        />
      </div>

      <div class="gd-scroll">
        <table v-if="rows.length" class="gd-table">
          <thead>
            <tr>
              <th style="width: 120px">编号</th>
              <th style="width: 170px">供货商</th>
              <th>品牌 · 规格</th>
              <th style="width: 60px">单位</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(goods, index) in rows"
              :key="goods.id"
              :class="{ 'is-active': index === active }"
              @click="choose(goods)"
              @mouseenter="active = index"
            >
              <td class="gd-code">{{ goods.code }}</td>
              <td class="gd-ellipsis" :class="{ 'gd-muted': !goods.supplierName }" :title="goods.supplierName">{{ goods.supplierName || '未绑供货商' }}</td>
              <td class="gd-ellipsis gd-muted">{{ [goods.brand, goods.spec].filter(Boolean).join(' · ') || '—' }}</td>
              <td class="gd-muted">{{ goods.unit }}</td>
            </tr>
          </tbody>
        </table>
        <div v-else-if="!loading" class="gd-empty">
          {{ keyword.trim() || supplierId ? '没有匹配的商品，换个编号或供货商试试' : '商品档案是空的' }}
        </div>
      </div>
    </div>

    <template #footer>
      <div class="gd-footer">
        <span class="gd-muted">共 {{ total }} 件 · 点一行选中</span>
        <Pagination
          v-if="total > 0"
          :total="total" :page="page" :page-size="pageSize" compact
          @change="onPageChange"
          @update:page-size="onPageSizeChange"
        />
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* 定宽：选定商品后框里会多出供货商和 ×，不定宽的话整排筛选控件会跟着挪 */
.gl-box {
  display: inline-flex; align-items: center; gap: 2px; width: 400px; max-width: 100%; height: 32px; padding: 0 4px 0 0;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1);
}
.gl-box:focus-within { border-color: var(--fui-stroke-focus-1); }
.gl-input {
  flex: 1; min-width: 0; height: 100%; padding: 0 10px; border: none; outline: none; background: transparent;
  color: var(--fui-text-1); font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-size: var(--fui-fs-base);
}
.gl-supplier { flex: none; max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fui-fs-sm); color: var(--fui-text-3); margin-right: 2px; }
.gl-icon {
  width: 24px; height: 24px; flex: none; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: var(--fui-radius-sm); background: transparent; color: var(--fui-text-3); cursor: pointer;
}
.gl-icon:hover:not(:disabled) { background: var(--fui-neutral-hover); color: var(--fui-text-1); }

.gd-body { display: flex; flex-direction: column; gap: 10px; }
.gd-filters { display: flex; gap: 8px; }
.gd-search {
  flex: 1; display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1);
}
.gd-search:focus-within { border-color: var(--fui-stroke-focus-1); }
.gd-search-input { flex: 1; min-width: 0; border: none; outline: none; background: transparent; color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-base); }
.gd-supplier-select { width: 190px; }

.gd-scroll { height: 420px; overflow: auto; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); }
.gd-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: var(--fui-fs-base); }
.gd-table thead th {
  position: sticky; top: 0; z-index: 1;
  padding: 6px 12px; text-align: left; font-size: var(--fui-fs-xs); font-weight: 600; color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
}
.gd-table tbody td { padding: 8px 12px; border-bottom: 1px solid var(--fui-stroke-subtle); cursor: pointer; }
.gd-table tbody tr.is-active td { background: var(--fui-neutral-hover); }
.gd-code { font-weight: 600; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.gd-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gd-muted { color: var(--fui-text-3); }
.gd-empty { padding: 32px 12px; text-align: center; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.gd-footer { display: flex; align-items: center; justify-content: space-between; width: 100%; font-size: var(--fui-fs-sm); }
</style>
