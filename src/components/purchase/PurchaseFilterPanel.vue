<script setup lang="ts">
/**
 * 调货记录的过滤栏（FilterBar，2026-10-15）：左边分段按钮 + 日期范围 + 供货商，右边搜索框。
 * 三组分段快选（进货 / 退货、入库状态、付款状态）10-15 曾并进「添加筛选」，
 * 2026-10-16 用户要求加回分段按钮：常用、要随手切。按钮上不带计数——列表是分页的，只数本页会误导。
 * 供货商上百个，单独用可搜索的 SupplierFilter，不进「添加筛选」。导出按钮在页头。
 */
import { computed } from 'vue'
import FilterBar from '../common/FilterBar.vue'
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
  { label: '全部', value: null }, { label: '进货', value: 'in' }, { label: '退货', value: 'out' },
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
  <FilterBar aria-label="搜索与筛选" :clearable="hasFilters" @clear="emit('reset')">
    <SegFilter :model-value="filters.qtyDirection" :options="DIRECTION_OPTIONS" label="进货 / 退货" @update:model-value="value => setDirection(value as QtyDirection | null)" />
    <SegFilter :model-value="filters.submitStatus" :options="inboundOptions" label="入库状态" @update:model-value="value => setInbound(value as 1 | 2 | null)" />
    <SegFilter :model-value="filters.payStatus" :options="payOptions" :label="isReturnView ? '退款状态' : '付款状态'" @update:model-value="value => setPay(value as 0 | 1 | null)" />
    <DateRangeFilter label="调货日期" :from="dateFrom" :to="dateTo" @change="setDateRange" />
    <SupplierFilter :suppliers="suppliers" :model-value="filters.supplierId" recent-key="purchase.recentSuppliers" @update:model-value="setSupplier" />
    <template #search>
      <SearchBox
        v-model="filters.search" placeholder="搜索编号 / 规格 / 地址 / 备注"
        :debounce="300" @search="emit('apply')"
      />
    </template>
  </FilterBar>
</template>

<style scoped src="../stock/stock-page.css"></style>
