<script setup lang="ts">
/**
 * 出库明细的「高级搜索」：编号框弹出的候选列表尾部点进来。
 * 按编号 / 品牌 / 供货商 / 规格 / 色号过滤（都是「含这段文字」，取交集），可只看有库存的批次；
 * 点结果行就加到明细并关闭弹窗。取价、库位、可用量和候选列表是同一套。
 */
import { ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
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
const results = ref<SalesGoodsOption[]>([])
const searched = ref(false)
const loading = ref(false)
const codeInput = ref<HTMLInputElement | null>(null)

const hasFilter = () => {
  const f = filters.value
  return Boolean(f.code.trim() || f.brand.trim() || f.supplier.trim() || f.spec.trim() || f.colorCode.trim() || f.inStock)
}

async function search() {
  if (!hasFilter()) {
    appToast.warn('请至少填一个过滤条件', '', 2000)
    return
  }
  loading.value = true
  try {
    results.value = await searchSalesGoodsAdvanced(filters.value, props.customerId || undefined, props.warehouseId || undefined)
    searched.value = true
  } catch (err) {
    appToast.error('搜索失败', err)
  } finally {
    loading.value = false
  }
}

function reset() {
  filters.value = emptyFilters()
  results.value = []
  searched.value = false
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
        <p class="as-desc">按编号、品牌、供货商、规格、色号过滤（都是「含这段文字」，同时满足），点结果行加入明细</p>
      </div>
    </template>

    <div class="as-body" @keydown.enter.prevent="search">
      <div class="as-filters">
        <div class="as-field">
          <label>编号</label>
          <input ref="codeInput" v-model="filters.code" class="as-input tnum">
        </div>
        <div class="as-field">
          <label>品牌</label>
          <input v-model="filters.brand" class="as-input">
        </div>
        <div class="as-field">
          <label>供货商</label>
          <input v-model="filters.supplier" class="as-input">
        </div>
        <div class="as-field">
          <label>规格</label>
          <input v-model="filters.spec" class="as-input">
        </div>
        <div class="as-field">
          <label>色号</label>
          <input v-model="filters.colorCode" class="as-input tnum">
        </div>
        <label class="as-check">
          <input v-model="filters.inStock" type="checkbox"> 只看有库存的
        </label>
      </div>

      <div class="as-divider" role="separator"></div>

      <div class="as-table-scroll">
        <table class="as-table">
          <thead>
            <tr>
              <th>色号</th><th>编号</th><th>规格</th><th>库位</th><th class="num">单价</th><th class="num">可用量</th><th>品牌 · 供货商</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading" class="empty"><td colspan="7">正在搜索…</td></tr>
            <tr v-else-if="!searched" class="empty"><td colspan="7">填好条件，回车或点「搜索」</td></tr>
            <tr v-else-if="!results.length" class="empty"><td colspan="7">没有符合条件的商品</td></tr>
            <tr
              v-for="option in results" v-else :key="`${option.goodsId}|${option.colorCode}`"
              class="as-row" tabindex="0" @click="emit('pick', option)" @keydown.enter.stop.prevent="emit('pick', option)"
            >
              <td><span class="as-batch" :class="{ 'is-df': option.colorCode === 'DF' }">{{ colorLabel(option.colorCode) }}</span></td>
              <td class="strong tnum">{{ option.code }}</td>
              <td class="ellipsis" :title="option.spec">{{ option.spec || '—' }}</td>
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
      <div v-if="searched && results.length >= 200" class="as-more">只显示前 200 条，请加条件缩小范围</div>
    </div>

    <template #footer>
      <div class="as-footer">
        <button type="button" class="as-btn as-btn-ghost" @click="reset">清空条件</button>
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
.as-filters { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; align-items: end; }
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
  grid-column: 1 / -1;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  cursor: pointer;
}
.as-divider { height: 1px; margin: 0 -16px; background: var(--fui-stroke-2); }

.as-table-scroll { max-height: 360px; overflow-y: auto; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); }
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
.as-table th:nth-child(1) { width: 70px; }
.as-table th:nth-child(2) { width: 130px; }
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
