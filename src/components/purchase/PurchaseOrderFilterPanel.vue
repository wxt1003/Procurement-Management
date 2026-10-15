<script setup lang="ts">
/**
 * 采购单的过滤栏（列表页模板 .sk-fbar，2026-10-15）：
 * 左边日期范围 + 已选条件的标签 +「＋ 添加筛选」，右边搜索框。
 * 原来表格工具栏上的提货状态 / 结算状态分段快选并进「添加筛选」；提货状态默认「未提完」。
 * 供货商上百个，单独用可搜索的 SupplierFilter，不进「添加筛选」。导出、新建采购单在页头。
 */
import { computed } from 'vue'
import SearchBox from '../common/SearchBox.vue'
import DateRangeFilter from '../common/DateRangeFilter.vue'
import FilterMenu, { type FilterMenuField } from '../common/FilterMenu.vue'
import FilterTag from '../common/FilterTag.vue'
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

const STATE_OPTIONS = [
  { label: '未提完', value: 'pending' },
  { label: '已提完', value: 'done' },
  { label: '草稿', value: 'draft' },
]
const PAY_OPTIONS = [{ label: '未结清', value: '0' }, { label: '已结清', value: '1' }]

const stateFilter = computed(() => props.filters.status === 'DRAFT' ? 'draft' : props.filters.pickState)

const optionLabel = (options: { label: string; value: string }[], value: unknown) =>
  value == null ? '' : options.find(option => option.value === String(value))?.label ?? ''

const filterFields = computed<FilterMenuField[]>(() => [
  { key: 'state', label: '提货状态', options: STATE_OPTIONS, value: stateFilter.value ?? undefined },
  { key: 'pay', label: '结算状态', options: PAY_OPTIONS, value: props.filters.payStatus == null ? undefined : String(props.filters.payStatus) },
])

function onPickFilter(key: string, value: string) {
  if (key === 'state') {
    emit('filterState', value as 'draft' | PickState)
    return
  }
  if (key === 'pay') props.filters.payStatus = Number(value) as PayStatus
  emit('apply')
}

function setSupplier(id: number | null) {
  props.filters.supplierId = id
  emit('apply')
}

function clearFilter(key: 'payStatus') {
  props.filters[key] = null
  emit('apply')
}

const dateFrom = computed(() => props.filters.dateFrom ? dateToIso(props.filters.dateFrom) : undefined)
const dateTo = computed(() => props.filters.dateTo ? dateToIso(props.filters.dateTo) : undefined)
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
  <div class="sk-toolbar sk-fbar" aria-label="搜索与筛选">
    <div class="sk-fgroup">
      <DateRangeFilter label="采购日期" :from="dateFrom" :to="dateTo" @change="setDateRange" />
      <SupplierFilter :suppliers="suppliers" :model-value="filters.supplierId" recent-key="purchase.recentSuppliers" @update:model-value="setSupplier" />
      <FilterTag v-if="stateFilter" label="提货" :value="optionLabel(STATE_OPTIONS, stateFilter)" @clear="emit('filterState', null)" />
      <FilterTag v-if="filters.payStatus != null" label="结算" :value="optionLabel(PAY_OPTIONS, filters.payStatus)" @clear="clearFilter('payStatus')" />
      <FilterMenu :fields="filterFields" @pick="onPickFilter" />
      <button v-if="hasFilters" type="button" class="sk-clear" title="恢复默认：只看未提完的采购单" @click="emit('reset')">
        <FluentIcon name="filter-dismiss" :size="13" />
        <span>清除筛选</span>
      </button>
    </div>
    <div class="sk-fgroup sk-fgroup-search">
      <SearchBox
        v-model="filters.search" placeholder="搜索单号 / 供货商 / 编号 / 备注"
        :debounce="300" @search="emit('apply')"
      />
    </div>
  </div>
</template>

<style scoped src="../stock/stock-page.css"></style>
