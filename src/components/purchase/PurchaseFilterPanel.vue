<script setup lang="ts">
/**
 * 调货记录的过滤栏（列表页模板 .sk-fbar，2026-10-15）：
 * 左边日期范围 + 已选条件的标签 +「＋ 添加筛选」，右边搜索框。
 * 原来表格工具栏上的三组分段快选（进货 / 退货、入库状态、付款状态）并进「添加筛选」。
 * 供货商上百个，单独用可搜索的 SupplierFilter，不进「添加筛选」。导出按钮在页头。
 */
import { computed } from 'vue'
import SearchBox from '../common/SearchBox.vue'
import DateRangeFilter from '../common/DateRangeFilter.vue'
import FilterMenu, { type FilterMenuField } from '../common/FilterMenu.vue'
import FilterTag from '../common/FilterTag.vue'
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

const DIRECTION_OPTIONS = [{ label: '进货', value: 'in' }, { label: '退货', value: 'out' }]
const inboundOptions = computed(() => [
  { label: '待审核', value: '1' },
  { label: isReturnView.value ? '已退货' : '已入库', value: '2' },
])
const payOptions = computed(() => isReturnView.value
  ? [{ label: '待退款', value: '0' }, { label: '已退款', value: '1' }]
  : [{ label: '待付款', value: '0' }, { label: '已付款', value: '1' }])

const optionLabel = (options: { label: string; value: string }[], value: unknown) =>
  value == null ? '' : options.find(option => option.value === String(value))?.label ?? ''

const directionLabel = computed(() => optionLabel(DIRECTION_OPTIONS, props.filters.qtyDirection))
const inboundLabel = computed(() => optionLabel(inboundOptions.value, props.filters.submitStatus))
const payLabel = computed(() => optionLabel(payOptions.value, props.filters.payStatus))

const filterFields = computed<FilterMenuField[]>(() => [
  { key: 'direction', label: '进货 / 退货', options: DIRECTION_OPTIONS, value: props.filters.qtyDirection ?? undefined },
  { key: 'inbound', label: '入库状态', options: inboundOptions.value, value: props.filters.submitStatus == null ? undefined : String(props.filters.submitStatus) },
  { key: 'pay', label: isReturnView.value ? '退款状态' : '付款状态', options: payOptions.value, value: props.filters.payStatus == null ? undefined : String(props.filters.payStatus) },
])

function onPickFilter(key: string, value: string) {
  if (key === 'direction') props.filters.qtyDirection = value as QtyDirection
  else if (key === 'inbound') props.filters.submitStatus = Number(value) as 1 | 2
  else if (key === 'pay') props.filters.payStatus = Number(value) as 0 | 1
  emit('apply')
}

function setSupplier(id: number | null) {
  props.filters.supplierId = id
  emit('apply')
}

function clearFilter(key: 'qtyDirection' | 'submitStatus' | 'payStatus') {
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

const hasFilters = computed(() => Boolean(
  props.filters.dateFrom || props.filters.dateTo || props.filters.search.trim()
  || props.filters.supplierId != null || props.filters.qtyDirection != null
  || props.filters.submitStatus != null || props.filters.payStatus != null,
))
</script>

<template>
  <div class="sk-toolbar sk-fbar" aria-label="搜索与筛选">
    <div class="sk-fgroup">
      <DateRangeFilter label="调货日期" :from="dateFrom" :to="dateTo" @change="setDateRange" />
      <SupplierFilter :suppliers="suppliers" :model-value="filters.supplierId" recent-key="purchase.recentSuppliers" @update:model-value="setSupplier" />
      <FilterTag v-if="filters.qtyDirection" label="类型" :value="directionLabel" @clear="clearFilter('qtyDirection')" />
      <FilterTag v-if="filters.submitStatus != null" label="入库" :value="inboundLabel" @clear="clearFilter('submitStatus')" />
      <FilterTag v-if="filters.payStatus != null" :label="isReturnView ? '退款' : '付款'" :value="payLabel" @clear="clearFilter('payStatus')" />
      <FilterMenu :fields="filterFields" @pick="onPickFilter" />
      <button v-if="hasFilters" type="button" class="sk-clear" title="重置所有筛选条件" @click="emit('reset')">
        <FluentIcon name="filter-dismiss" :size="13" />
        <span>清除筛选</span>
      </button>
    </div>
    <div class="sk-fgroup sk-fgroup-search">
      <SearchBox
        v-model="filters.search" placeholder="搜索编号 / 规格 / 地址 / 备注"
        :debounce="300" @search="emit('apply')"
      />
    </div>
  </div>
</template>

<style scoped src="../stock/stock-page.css"></style>
