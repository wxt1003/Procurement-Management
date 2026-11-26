<script setup lang="ts">
/**
 * 采购管理过滤卡片：左侧提货状态分段 + 结算状态分段 + 分隔线 + 采购日期 + 供货商 + 清除筛选，右侧搜索框。
 */
import { computed } from 'vue'
import SearchBox from '../common/SearchBox.vue'
import DateRangeFilter from '../common/DateRangeFilter.vue'
import SegFilter from '../common/SegFilter.vue'
import SupplierFilter from '../common/SupplierFilter.vue'
import { dateToIso, isoToDate } from '../../utils/date'
import type { PayStatus, PickState, Supplier } from '../../types'
import type { PurchaseOrderFilterState } from '../../composables/purchase/usePurchaseOrders'

const props = defineProps<{
  filters: PurchaseOrderFilterState
  suppliers: Supplier[]
}>()

const emit = defineEmits<{
  apply: []
  reset: []
  /** 提货状态：草稿 / 未提完 / 已提完 / 全部（null） */
  filterState: [value: 'draft' | PickState | null]
}>()

const STATE_OPTIONS: Array<{ label: string; value: 'draft' | PickState | null }> = [
  { label: '全部', value: null },
  { label: '未提完', value: 'pending' },
  { label: '已提完', value: 'done' },
  { label: '草稿', value: 'draft' },
]

const PAY_OPTIONS: Array<{ label: string; value: PayStatus | null }> = [
  { label: '全部', value: null },
  { label: '未结清', value: 0 },
  { label: '已结清', value: 1 },
]

const stateFilter = computed<'draft' | PickState | null>(() => (
  props.filters.status === 'DRAFT' ? 'draft' : props.filters.pickState
))

function setState(value: 'draft' | PickState | null) {
  emit('filterState', value)
}

function setPay(value: PayStatus | null) {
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

/** 和「清除筛选」后的默认状态（只看未提完）不一样，才算有筛选 */
const hasFilters = computed(() => Boolean(
  props.filters.dateFrom || props.filters.dateTo || props.filters.search.trim()
  || props.filters.supplierId != null || props.filters.payStatus != null
  || stateFilter.value !== 'pending',
))
</script>

<template>
  <section class="pf-card" role="search" aria-label="采购单筛选">
    <div class="pf-left">
      <SegFilter
        :model-value="stateFilter"
        :options="STATE_OPTIONS"
        label="提货状态"
        @update:model-value="value => setState(value as 'draft' | PickState | null)"
      />
      <SegFilter
        :model-value="filters.payStatus"
        :options="PAY_OPTIONS"
        label="结算状态"
        @update:model-value="value => setPay(value as PayStatus | null)"
      />
      <span class="pf-div" aria-hidden="true" />
      <DateRangeFilter label="采购日期" :from="dateFrom" :to="dateTo" @change="setDateRange" />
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
        title="恢复默认：只看未提完的采购单"
        @click="emit('reset')"
      >
        清除筛选
      </button>
    </div>

    <div class="pf-right">
      <SearchBox
        v-model="filters.search"
        placeholder="搜索单号 / 供货商 / 编号 / 备注"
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
