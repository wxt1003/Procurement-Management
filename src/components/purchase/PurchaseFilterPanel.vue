<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import { supplierTypeLabel, type PurchaseFilterState } from '../../domain/purchasePresentation'
import type { Supplier } from '../../types'

const props = withDefaults(defineProps<{
  filters: PurchaseFilterState
  selectedSupplier: Supplier | null
  supplierSuggestions?: Supplier[]
  suppliers?: Supplier[]
  selectedCount: number
  exporting: boolean
  total: number
}>(), {
  supplierSuggestions: () => [],
  suppliers: () => [],
})

const emit = defineEmits<{
  'update:selectedSupplier': [value: Supplier | null]
  searchSupplier: [event: { query: string }]
  selectSupplier: [event: { value: Supplier }]
  clearSupplier: []
  apply: []
  reset: []
  export: []
}>()

let searchTimer: ReturnType<typeof setTimeout> | null = null

function onSearchInput() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    emit('apply')
  }, 300)
}

function onSearchEnter() {
  if (searchTimer) clearTimeout(searchTimer)
  emit('apply')
}

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

const datePreset = ref<'ALL' | 'today' | '7d' | 'month' | '30d' | 'custom'>('ALL')

const effectiveSuppliers = computed(() => {
  if (props.suppliers && props.suppliers.length > 0) return props.suppliers
  return props.supplierSuggestions || []
})

const supplierOptions = computed(() => {
  return [
    { label: '全部供货商 (不限)', value: null, subtext: '' },
    ...effectiveSuppliers.value.map(sup => ({
      label: sup.name,
      value: sup.id,
      subtext: sup.type ? supplierTypeLabel(sup.type) : (sup.phone || ''),
    })),
  ]
})

// Formatter for date input (YYYY-MM-DD)
const startDateString = computed({
  get() {
    if (!props.filters.dateFrom) return ''
    const d = props.filters.dateFrom instanceof Date ? props.filters.dateFrom : new Date(props.filters.dateFrom)
    if (isNaN(d.getTime())) return ''
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  },
  set(val: string) {
    if (!val) {
      props.filters.dateFrom = null
    } else {
      const [y, m, d] = val.split('-').map(Number)
      const newStartDate = new Date(y, m - 1, d)
      props.filters.dateFrom = newStartDate
      if (props.filters.dateTo) {
        const endDate = props.filters.dateTo instanceof Date ? props.filters.dateTo : new Date(props.filters.dateTo)
        if (!isNaN(endDate.getTime()) && endDate.getTime() < newStartDate.getTime()) {
          props.filters.dateTo = new Date(newStartDate.getTime())
        }
      }
    }
    datePreset.value = 'custom'
    emit('apply')
  },
})

const endDateString = computed({
  get() {
    if (!props.filters.dateTo) return ''
    const d = props.filters.dateTo instanceof Date ? props.filters.dateTo : new Date(props.filters.dateTo)
    if (isNaN(d.getTime())) return ''
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  },
  set(val: string) {
    if (!val) {
      props.filters.dateTo = null
    } else {
      const [y, m, d] = val.split('-').map(Number)
      const newEndDate = new Date(y, m - 1, d)
      if (props.filters.dateFrom) {
        const startDate = props.filters.dateFrom instanceof Date ? props.filters.dateFrom : new Date(props.filters.dateFrom)
        if (!isNaN(startDate.getTime()) && newEndDate.getTime() < startDate.getTime()) {
          props.filters.dateTo = new Date(startDate.getTime())
        } else {
          props.filters.dateTo = newEndDate
        }
      } else {
        props.filters.dateTo = newEndDate
      }
    }
    datePreset.value = 'custom'
    emit('apply')
  },
})

function handleDatePreset(preset: 'ALL' | 'today' | '7d' | 'month' | '30d') {
  datePreset.value = preset
  const now = new Date()

  if (preset === 'today') {
    props.filters.dateFrom = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    props.filters.dateTo = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  } else if (preset === '7d') {
    props.filters.dateFrom = new Date(now.getTime() - 6 * 86400000)
    props.filters.dateTo = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  } else if (preset === 'month') {
    props.filters.dateFrom = new Date(now.getFullYear(), now.getMonth(), 1)
    props.filters.dateTo = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  } else if (preset === '30d') {
    props.filters.dateFrom = new Date(now.getTime() - 29 * 86400000)
    props.filters.dateTo = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  } else if (preset === 'ALL') {
    props.filters.dateFrom = null
    props.filters.dateTo = null
  }
  emit('apply')
}

function onSupplierSelect(val: any) {
  if (val == null || val === '' || val === 'ALL') {
    props.filters.supplierId = null
    emit('clearSupplier')
  } else {
    const supId = Number(val)
    props.filters.supplierId = isNaN(supId) ? null : supId
    const found = effectiveSuppliers.value.find(s => s.id === supId)
    if (found) {
      emit('selectSupplier', { value: found })
    } else {
      emit('apply')
    }
  }
}

function handleResetAll() {
  if (searchTimer) clearTimeout(searchTimer)
  datePreset.value = 'ALL'
  emit('reset')
}
</script>

<template>
  <div class="fb-filter-panel">
    <div class="fb-filter-row">
      <!-- 发生时间 -->
      <div class="fb-filter-item">
        <span class="fb-filter-label">发生时间</span>
        <input
          v-model="startDateString"
          id="purchase-filter-date-from"
          type="date"
          class="fb-input"
          aria-label="开始日期"
          :max="endDateString || undefined"
          style="width: 130px"
        />
        <span aria-hidden="true" style="color: var(--fui-text-3)">至</span>
        <input
          v-model="endDateString"
          id="purchase-filter-date-to"
          type="date"
          class="fb-input"
          aria-label="结束日期"
          :min="startDateString || undefined"
          style="width: 130px"
        />
      </div>

      <!-- 快捷时间预设分段微标签 -->
      <div class="fb-segment-group" role="radiogroup" aria-label="快捷时间筛选">
        <button
          type="button"
          role="radio"
          :aria-checked="datePreset === 'ALL'"
          class="fb-segment-btn"
          :class="{ active: datePreset === 'ALL' }"
          @click="handleDatePreset('ALL')"
        >
          全部
        </button>
        <button
          type="button"
          role="radio"
          :aria-checked="datePreset === 'today'"
          class="fb-segment-btn"
          :class="{ active: datePreset === 'today' }"
          @click="handleDatePreset('today')"
        >
          今日
        </button>
        <button
          type="button"
          role="radio"
          :aria-checked="datePreset === '7d'"
          class="fb-segment-btn"
          :class="{ active: datePreset === '7d' }"
          @click="handleDatePreset('7d')"
        >
          近7天
        </button>
        <button
          type="button"
          role="radio"
          :aria-checked="datePreset === 'month'"
          class="fb-segment-btn"
          :class="{ active: datePreset === 'month' }"
          @click="handleDatePreset('month')"
        >
          本月
        </button>
        <button
          type="button"
          role="radio"
          :aria-checked="datePreset === '30d'"
          class="fb-segment-btn"
          :class="{ active: datePreset === '30d' }"
          @click="handleDatePreset('30d')"
        >
          近30天
        </button>
      </div>

      <div class="fb-toolbar-divider"></div>

      <!-- 供货商筛选 (可搜可填下拉框) -->
      <div class="fb-filter-item" style="min-width: 200px">
        <div style="flex: 1; min-width: 180px">
          <FbSearchSelect
            id="purchase-filter-supplier"
            :model-value="filters.supplierId"
            :options="supplierOptions"
            placeholder="全部供货商 (不限)"
            search-placeholder="输入名称快速过滤供货商..."
            aria-label="供货商筛选"
            :clearable="true"
            :allow-custom="false"
            @update:model-value="onSupplierSelect"
          />
        </div>
      </div>

      <!-- 综合关键字搜索 -->
      <div class="fb-filter-item" style="flex: 1; min-width: 240px; max-width: 380px">
        <input
          v-model="filters.search"
          id="purchase-filter-search"
          type="text"
          class="fb-input"
          aria-label="搜索进货记录"
          style="width: 100%"
          placeholder="搜索编号 / 规格 / 仓位 / 备注..."
          @input="onSearchInput"
          @keydown.enter.prevent="onSearchEnter"
        />
      </div>

      <!-- 过滤操作与导出 -->
      <div class="fb-filter-actions">
        <button
          type="button"
          class="fb-btn"
          title="重置所有筛选条件"
          @click="handleResetAll"
        >
          <FluentIcon name="filter-off" :size="14" /> 清除筛选
        </button>
        <button
          type="button"
          class="fb-btn"
          :disabled="exporting || total === 0"
          :aria-busy="exporting"
          @click="emit('export')"
        >
          <FluentIcon :name="exporting ? 'sync' : 'document-table'" :size="14" :class="{ spin: exporting }" />
          <span>{{ selectedCount ? `导出已选(${selectedCount})` : '导出 Excel' }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
