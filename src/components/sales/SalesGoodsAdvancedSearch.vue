<script setup lang="ts">
/**
 * 出库明细的「高级搜索」：编号框弹出的候选列表尾部点进来。
 * 先按编号（含这段文字）搜，可只看有库存的批次；品牌 / 供货商 / 规格 / 色号四个下拉的候选项
 * 就是这次搜索结果去重后的值，选了之后在结果里继续收窄（取交集）。
 * 点结果行就加到明细并关闭弹窗。取价、库位、可用量和候选列表是同一套。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import { searchSalesGoodsAdvanced } from '../../services/salesService'
import { useAppToast } from '../../composables/useAppToast'
import { formatMoney } from '../../utils/money'
import { useColorLabel } from '../../composables/useColorLabel'
import type { SalesGoodsOption } from '../../types'

const props = defineProps<{
  visible: boolean
  customerId: number
  warehouseId: number
  /** 打开时带进编号框的内容 */
  initialCode?: string
}>()
const emit = defineEmits<{ close: []; pick: [option: SalesGoodsOption] }>()

const appToast = useAppToast()
const { colorLabel } = useColorLabel()

const emptyFilters = () => ({ code: '', brand: '', supplier: '', spec: '', colorCode: '', inStock: false })
const filters = ref(emptyFilters())
/** 编号 / 只看有库存 搜出来的全部结果；四个下拉的候选项从这里取，选中的值再在它上面过滤成 results */
const found = ref<SalesGoodsOption[]>([])
const results = computed(() => {
  const f = filters.value
  return found.value.filter(option =>
    (!f.brand || option.brand === f.brand)
    && (!f.supplier || option.supplierName === f.supplier)
    && (!f.spec || option.spec === f.spec)
    && (!f.colorCode || option.colorCode === f.colorCode))
})
const distinct = (values: Array<string | undefined>) =>
  [...new Set(values.filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b))
const brandOptions = computed(() => distinct(found.value.map(o => o.brand)))
const supplierOptions = computed(() => distinct(found.value.map(o => o.supplierName)))
const specOptions = computed(() => distinct(found.value.map(o => o.spec)))
const colorOptions = computed(() =>
  distinct(found.value.map(o => o.colorCode)).map(code => ({ label: colorLabel(code), value: code })))
const searched = ref(false)
const loading = ref(false)
const codeInput = ref<HTMLInputElement | null>(null)

async function search() {
  const { code, inStock } = filters.value
  if (!code.trim() && !inStock) {
    appToast.warn('请先输入编号', '品牌、供货商、规格、色号的候选项来自编号的搜索结果', 2000)
    return
  }
  loading.value = true
  try {
    found.value = await searchSalesGoodsAdvanced({ code, inStock }, props.customerId || undefined, props.warehouseId || undefined)
    // 新结果里没有的值不能留着，否则下拉显示选中、结果却是空的
    filters.value = { ...filters.value, brand: '', supplier: '', spec: '', colorCode: '' }
    searched.value = true
  } catch (err) {
    appToast.error('搜索失败', err)
  } finally {
    loading.value = false
  }
}

/** 勾选 / 取消后立刻按新条件重搜（已经搜过，或编号已填时）；否则看上去像没起作用 */
function onToggleInStock() {
  if (searched.value || filters.value.code.trim()) void search()
}

function reset() {
  filters.value = emptyFilters()
  found.value = []
  searched.value = false
}

/** 编号框尾部的 ×：清空编号连同四个下拉和结果（下拉的候选项本来就来自编号的搜索结果），「只看有库存」留着 */
function clearCode() {
  const inStock = filters.value.inStock
  reset()
  filters.value.inStock = inStock
  codeInput.value?.focus()
}

watch(() => props.visible, open => {
  if (!open) return
  reset()
  filters.value.code = props.initialCode?.trim() ?? ''
  if (filters.value.code) void search()
  setTimeout(() => codeInput.value?.focus(), 0)
})

function onUpdateVisible(value: boolean) {
  if (!value) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible" modal :draggable="false" :dismissable-mask="false"
    :style="{ width: '860px', maxWidth: 'calc(100vw - 32px)' }"
    @update:visible="onUpdateVisible"
  >
    <template #header>
      <div class="as-header">
        <div class="as-title">高级搜索</div>
        <p class="as-desc">先按编号搜索，再用品牌、供货商、规格、色号下拉收窄结果，点结果行加入明细</p>
      </div>
    </template>

    <div class="as-body" @keydown.enter.prevent="search">
      <div class="as-divider" role="separator"></div>

      <div class="as-field">
        <label for="as-code">编号</label>
        <span class="as-code-box">
          <input id="as-code" ref="codeInput" v-model="filters.code" class="as-input tnum">
          <!-- 鼠标点的清空按钮，不进 Tab 顺序：焦点在它上面时回车会被 as-body 拿去搜索 -->
          <button v-if="filters.code" type="button" class="as-code-clear" tabindex="-1" title="清空编号和筛选" aria-label="清空编号和筛选" @click="clearCode">
            <FluentIcon name="dismiss" :size="12" />
          </button>
        </span>
      </div>
      <div class="as-filters">
        <div class="as-field">
          <label>品牌</label>
          <FbSearchSelect v-model="filters.brand" :options="brandOptions" :allow-custom="false" placeholder="全部" search-placeholder="搜索品牌…" />
        </div>
        <div class="as-field">
          <label>供货商</label>
          <FbSearchSelect v-model="filters.supplier" :options="supplierOptions" :allow-custom="false" placeholder="全部" search-placeholder="搜索供货商…" />
        </div>
        <div class="as-field">
          <label>规格</label>
          <FbSearchSelect v-model="filters.spec" :options="specOptions" :allow-custom="false" placeholder="全部" search-placeholder="搜索规格…" />
        </div>
        <div class="as-field">
          <label>色号</label>
          <FbSearchSelect v-model="filters.colorCode" :options="colorOptions" :allow-custom="false" placeholder="全部" search-placeholder="搜索色号…" />
        </div>
      </div>

      <div class="as-divider" role="separator"></div>

      <div class="as-count">{{ searched ? `共 ${results.length} 条` : '尚未搜索' }}</div>

      <div class="as-table-scroll">
        <table class="as-table">
          <thead>
            <tr>
              <th>编号</th><th>规格</th><th>色号</th><th>库位</th><th class="num">单价</th><th class="num">可用量</th><th>品牌 · 供货商</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading" class="empty"><td colspan="7">正在搜索…</td></tr>
            <tr v-else-if="!searched" class="empty"><td colspan="7">填好条件，回车或点「搜索」</td></tr>
            <tr v-else-if="!results.length" class="empty"><td colspan="7">没有符合条件的商品</td></tr>
            <tr
              v-for="option in results" v-else :key="`${option.goodsId}|${option.colorCode}|${option.location}`"
              class="as-row" tabindex="0" @click="emit('pick', option)" @keydown.enter.stop.prevent="emit('pick', option)"
            >
              <td class="strong tnum">{{ option.code }}</td>
              <td class="ellipsis" :title="option.spec">{{ option.spec || '—' }}</td>
              <td><span class="as-batch" :class="{ 'is-df': option.colorCode === 'DF' }">{{ colorLabel(option.colorCode) }}</span></td>
              <td>{{ option.location || '未记库位' }}</td>
              <td class="num tnum">{{ option.priceCents == null ? '无参考价' : `¥${formatMoney(option.priceCents / 100)}` }}</td>
              <td class="num tnum" :class="{ 'is-zero': option.availableQty <= 0 }">{{ option.availableQty }} {{ option.unit }}</td>
              <td class="ellipsis" :title="[option.brand, option.supplierName].filter(Boolean).join(' · ')">
                {{ [option.brand, option.supplierName].filter(Boolean).join(' · ') || '—' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="searched && found.length >= 200" class="as-more">只显示前 200 条，请输入更完整的编号缩小范围</div>
    </div>

    <template #footer>
      <div class="as-footer">
        <label class="as-check">
          <input v-model="filters.inStock" type="checkbox" @change="onToggleInStock"> 只看有库存的
        </label>
        <span class="as-footer-gap"></span>
        <button type="button" class="as-btn as-btn-sec" @click="emit('close')">关闭</button>
        <button type="button" class="as-btn as-btn-pri" :disabled="loading" @click="search">
          <FluentIcon name="search" :size="14" />
          <span>搜索</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.as-header { min-width: 0; }
.as-title { font-size: var(--fui-fs-lg); font-weight: 600; line-height: 22px; color: var(--fui-text-1); }
.as-desc { margin: 2px 0 0; font-size: var(--fui-fs-sm); line-height: 17px; color: var(--fui-text-3); }

.as-body { display: flex; flex-direction: column; gap: 12px; }
/* 编号框占满整行；有内容时尾部出 ×，输入框右边留出它的位置 */
.as-code-box { position: relative; display: flex; }
.as-code-box .as-input { padding-right: 32px; }
.as-code-clear {
  position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
  width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center;
  padding: 0; border: none; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-3); cursor: pointer;
}
.as-code-clear:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.as-filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; align-items: end; }
.as-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.as-field > label { font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-3); }
.as-input {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: inherit;
  font-size: var(--fui-fs-base);
  outline: none;
}
.as-input:focus { border-color: var(--fui-stroke-focus-1); }
.as-input.tnum { font-family: var(--fui-font-number); }
.as-check {
  height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  cursor: pointer;
}
.as-divider { height: 1px; margin: 0 -16px; background: var(--fui-stroke-2); }

.as-table-scroll { height: 360px; overflow-y: auto; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); }
.as-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-sm); table-layout: fixed; }
.as-table th {
  position: sticky;
  top: 0;
  padding: 8px 10px;
  text-align: left;
  font-weight: 600;
  color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  white-space: nowrap;
}
/* 编号 | 规格（不定宽）| 色号 | 库位 | 单价 | 可用量 | 品牌 · 供货商 */
.as-table th:nth-child(1) { width: 130px; }
.as-table th:nth-child(3) { width: 70px; }
.as-table th:nth-child(4) { width: 90px; }
.as-table th:nth-child(5) { width: 90px; }
.as-table th:nth-child(6) { width: 90px; }
.as-table th:nth-child(7) { width: 160px; }
.as-table td { padding: 8px 10px; border-bottom: 1px solid var(--fui-stroke-subtle); color: var(--fui-text-2); }
.as-table .num { text-align: right; }
.as-table .strong { font-weight: 600; color: var(--fui-text-1); }
.as-table .ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.as-table .empty td { padding: 24px 10px; text-align: center; color: var(--fui-text-3); }
.as-row { cursor: pointer; }
.as-row:hover, .as-row:focus-visible { background: var(--fui-neutral-hover); outline: none; }
.is-zero { color: var(--fui-danger-fg); }
.as-batch {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}
.as-batch.is-df { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.as-count { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.as-table .muted { color: var(--fui-text-3); }
.as-more { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }

.as-footer { display: flex; align-items: center; gap: 8px; width: 100%; }
.as-footer-gap { flex: 1; }
.as-btn {
  height: 32px;
  padding: 0 16px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  font: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
}
.as-btn:disabled { opacity: .5; cursor: default; }
.as-btn-sec { background: var(--fui-neutral-bg-1); border-color: var(--fui-stroke-1); color: var(--fui-text-2); }
.as-btn-sec:hover { background: var(--fui-neutral-hover); }
.as-btn-pri { background: var(--fui-brand); color: var(--fui-on-brand); }
.as-btn-pri:hover:not(:disabled) { background: var(--fui-brand-hover); }
.as-btn-ghost { padding: 0 8px; background: transparent; color: var(--fui-brand); }
.as-btn-ghost:hover { background: var(--fui-neutral-hover); }
</style>
