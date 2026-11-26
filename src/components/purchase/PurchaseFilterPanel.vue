<script setup lang="ts">
/**
 * 进货管理过滤卡片：左侧三组分段快选 + 分隔线 + 调货日期 + 供货商 + 清除筛选，右侧搜索框。
 */
import { computed } from 'vue'
import SearchBox from '../common/SearchBox.vue'
import DateRangeFilter from '../common/DateRangeFilter.vue'
import SegFilter from '../common/SegFilter.vue'
import SupplierFilter from '../common/SupplierFilter.vue'
import { dateToIso, isoToDate } from '../../utils/date'
import type { PurchaseFilterState } from '../../domain/purchasePresentation'
import type { QtyDirection, Supplier } from '../../types'

const props = withDefaults(defineProps<{
  filters: PurchaseFilterState
  suppliers?: Supplier[]
}>(), {
  suppliers: () => [],
})

const emit = defineEmits<{
  apply: []
  reset: []
}>()

const isReturnView = computed(() => props.filters.qtyDirection === 'out')

const DIRECTION_OPTIONS: Array<{ label: string; value: QtyDirection | null }> = [
  { label: '全部', value: null },
  { label: '进货', value: 'in' },
  { label: '退货', value: 'out' },
]
const inboundOptions = computed<Array<{ label: string; value: 1 | 2 | null }>>(() => [
  { label: '全部', value: null },
  { label: '待审核', value: 1 },
  { label: isReturnView.value ? '已退货' : '已入库', value: 2 },
])
const payOptions = computed<Array<{ label: string; value: 0 | 1 | null }>>(() => [
  { label: '全部', value: null },
  ...(isReturnView.value
    ? [{ label: '待退款', value: 0 as const }, { label: '已退款', value: 1 as const }]
    : [{ label: '待付款', value: 0 as const }, { label: '已付款', value: 1 as const }]),
])

function setDirection(value: QtyDirection | null) {
  props.filters.qtyDirection = value
  emit('apply')
}
function setInbound(value: 1 | 2 | null) {
  props.filters.submitStatus = value
  emit('apply')
}
function setPay(value: 0 | 1 | null) {
  props.filters.payStatus = value
  emit('apply')
}

function setSupplier(id: number | null) {
  props.filters.supplierId = id
  emit('apply')
}

const dateFrom = computed(() => (props.filters.dateFrom ? dateToIso(props.filters.dateFrom) : undefined))
const dateTo = computed(() => (props.filters.dateTo ? dateToIso(props.filters.dateTo) : undefined))
function setDateRange(range: { from?: string; to?: string }) {
  props.filters.dateFrom = range.from ? isoToDate(range.from) : null
  props.filters.dateTo = range.to ? isoToDate(range.to) : null
  emit('apply')
}

const hasFilters = computed(() => Boolean(
  props.filters.dateFrom || props.filters.dateTo || props.filters.search.trim()
  || props.filters.supplierId != null || props.filters.qtyDirection != null
  || props.filters.submitStatus != null || props.filters.payStatus != null,
))
</script>

<template>
  <section class="pf-card" role="search" aria-label="进货记录筛选">
    <div class="pf-left">
      <SegFilter
        :model-value="filters.qtyDirection"
        :options="DIRECTION_OPTIONS"
        label="单据方向"
        @update:model-value="value => setDirection(value as QtyDirection | null)"
      />
      <SegFilter
        :model-value="filters.submitStatus"
        :options="inboundOptions"
        label="入库状态"
        @update:model-value="value => setInbound(value as 1 | 2 | null)"
      />
      <SegFilter
        :model-value="filters.payStatus"
        :options="payOptions"
        :label="isReturnView ? '退款状态' : '付款状态'"
        @update:model-value="value => setPay(value as 0 | 1 | null)"
      />
      <span class="pf-div" aria-hidden="true" />
      <DateRangeFilter label="调货日期" :from="dateFrom" :to="dateTo" @change="setDateRange" />
      <SupplierFilter
        :suppliers="suppliers"
        :model-value="filters.supplierId"
        recent-key="purchase.recentSuppliers"
        @update:model-value="setSupplier"
      />
      <button
        v-if="hasFilters"
        type="button"
        class="pf-clear"
        title="重置所有筛选条件"
        @click="emit('reset')"
      >
        清除筛选
      </button>
    </div>

    <div class="pf-right">
      <SearchBox
        v-model="filters.search"
        placeholder="搜索编号 / 规格 / 地址 / 备注"
        :debounce="300"
        @search="emit('apply')"
      />
    </div>
  </section>
</template>

<style scoped>
.pf-card {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.pf-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.pf-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  max-width: 100%;
  margin-left: auto;
}

.pf-div {
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background-color: var(--fui-stroke-2);
  flex-shrink: 0;
}

.pf-clear {
  height: 28px;
  padding: 0 6px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.pf-clear:hover {
  background-color: var(--fui-brand-subtle);
}

/* 白底有边框控件 + 蓝色主题 + 搜索框聚焦平滑加宽 */
.pf-card :deep(.seg) {
  height: 30px;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-segmented-bg, var(--fui-neutral-bg-3));
  gap: 2px;
}

.pf-card :deep(.seg button) {
  height: 24px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-3);
}

.pf-card :deep(.seg button:hover) {
  color: var(--fui-text-1);
}

.pf-card :deep(.seg button.is-on) {
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
  font-weight: 600;
  box-shadow: var(--fui-shadow-subtle);
}

.pf-card :deep(.dr-trigger),
.pf-card :deep(.sf-trigger) {
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  transition: border-color 120ms ease, color 120ms ease;
}

.pf-card :deep(.dr-trigger:hover),
.pf-card :deep(.dr-trigger.is-open),
.pf-card :deep(.sf-trigger:hover),
.pf-card :deep(.sf-trigger.is-open) {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand);
  color: var(--fui-brand);
}

.pf-card :deep(.dr-tag),
.pf-card :deep(.sf-tag) {
  height: 30px;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.pf-card :deep(.dr-fn),
.pf-card :deep(.sf-fn) {
  color: var(--fui-brand);
}

.pf-card :deep(.pm-search-box) {
  flex: none;
  width: 240px;
  max-width: 100%;
  transition: width 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.pf-card :deep(.pm-search-box:focus-within) {
  width: 340px;
}

.pf-card :deep(.pm-search-box .p-inputtext) {
  height: 30px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  font-size: var(--fui-fs-sm);
  box-shadow: none;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.pf-card :deep(.pm-search-box .p-inputtext:hover) {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-text-3);
}

.pf-card :deep(.pm-search-box .p-inputtext:focus) {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-focus-1);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fui-brand) 16%, transparent);
}

@media (prefers-reduced-motion: reduce) {
  .pf-card :deep(.pm-search-box),
  .pf-card :deep(.pm-search-box .p-inputtext),
  .pf-card :deep(.dr-trigger),
  .pf-card :deep(.sf-trigger) {
    transition: none;
  }
}
</style>
