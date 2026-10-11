<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import DatePicker from 'primevue/datepicker'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import type { Supplier } from '../../types'
import type { PurchaseOrderFilterState } from '../../composables/purchase/usePurchaseOrders'

const props = defineProps<{
  filters: PurchaseOrderFilterState
  suppliers: Supplier[]
  total: number
  exporting: boolean
}>()

const emit = defineEmits<{
  apply: []
  reset: []
  create: []
  export: []
}>()

let searchTimer: ReturnType<typeof setTimeout> | null = null

function onSearchInput() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => emit('apply'), 300)
}

function onSearchEnter() {
  if (searchTimer) clearTimeout(searchTimer)
  emit('apply')
}

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

const datePreset = ref<'ALL' | 'today' | '7d' | 'month' | '30d' | 'custom'>('ALL')

/** 手动选/清日期 = 脱离快捷预设并立刻重查；起止先后由 min-date / max-date 互相钳住 */
function onDateRangeChange() {
  datePreset.value = 'custom'
  emit('apply')
}

function handleDatePreset(preset: 'ALL' | 'today' | '7d' | 'month' | '30d') {
  datePreset.value = preset
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (preset === 'today') {
    props.filters.dateFrom = today
    props.filters.dateTo = today
  } else if (preset === '7d') {
    props.filters.dateFrom = new Date(now.getTime() - 6 * 86400000)
    props.filters.dateTo = today
  } else if (preset === 'month') {
    props.filters.dateFrom = new Date(now.getFullYear(), now.getMonth(), 1)
    props.filters.dateTo = today
  } else if (preset === '30d') {
    props.filters.dateFrom = new Date(now.getTime() - 29 * 86400000)
    props.filters.dateTo = today
  } else {
    props.filters.dateFrom = null
    props.filters.dateTo = null
  }
  emit('apply')
}

const supplierOptions = computed(() => props.suppliers.map(supplier => ({
  label: supplier.name,
  value: supplier.id,
  subtext: supplier.address || '',
})))

function onSupplierSelect(value: number | string | null) {
  const id = Number(value)
  props.filters.supplierId = Number.isFinite(id) && id > 0 ? id : null
  emit('apply')
}

function handleResetAll() {
  datePreset.value = 'ALL'
  emit('reset')
}
</script>

<template>
  <div class="fb-filter-panel">
    <div class="fb-filter-row">
      <!-- 开单日期 -->
      <div class="fb-filter-item date-range-box">
        <DatePicker
          v-model="filters.dateFrom"
          input-id="po-filter-date-from"
          date-format="yy-mm-dd"
          placeholder="开始日期"
          show-icon
          icon-display="input"
          show-clear
          class="fui-datepicker"
          aria-label="开单日期起"
          :max-date="filters.dateTo || undefined"
          @date-select="onDateRangeChange"
          @clear="onDateRangeChange"
        />
        <span class="range-separator" aria-hidden="true">至</span>
        <DatePicker
          v-model="filters.dateTo"
          input-id="po-filter-date-to"
          date-format="yy-mm-dd"
          placeholder="结束日期"
          show-icon
          icon-display="input"
          show-clear
          class="fui-datepicker"
          aria-label="开单日期止"
          :min-date="filters.dateFrom || undefined"
          @date-select="onDateRangeChange"
          @clear="onDateRangeChange"
        />
      </div>

      <div class="fb-segment-group" role="radiogroup" aria-label="快捷时间筛选">
        <button
          v-for="preset in ([
            { key: 'ALL', label: '全部' },
            { key: 'today', label: '今日' },
            { key: '7d', label: '近7天' },
            { key: 'month', label: '本月' },
            { key: '30d', label: '近30天' },
          ] as const)"
          :key="preset.key"
          type="button"
          role="radio"
          :aria-checked="datePreset === preset.key"
          class="fb-segment-btn"
          :class="{ active: datePreset === preset.key }"
          @click="handleDatePreset(preset.key)"
        >
          {{ preset.label }}
        </button>
      </div>

      <div class="fb-toolbar-divider"></div>

      <!-- 供货商筛选 -->
      <div class="fb-filter-item" style="min-width: 200px">
        <div style="flex: 1; min-width: 180px">
          <FbSearchSelect
            id="po-filter-supplier"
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
          id="po-filter-search"
          v-model="filters.search"
          type="text"
          class="fb-input"
          aria-label="搜索采购单"
          style="width: 100%"
          placeholder="搜索单号 / 供货商 / 编号 / 备注..."
          @input="onSearchInput"
          @keydown.enter.prevent="onSearchEnter"
        />
      </div>

      <div class="fb-filter-actions">
        <span class="fb-filter-count">共 {{ total }} 张单</span>
        <button type="button" class="fb-btn" title="重置所有筛选条件" @click="handleResetAll">
          <FluentIcon name="filter-dismiss" :size="14" /> 清除筛选
        </button>
        <button
          type="button"
          class="fb-btn"
          :disabled="exporting"
          title="按当前筛选条件导出所有已开单采购单的明细（Excel），草稿不导出"
          @click="emit('export')"
        >
          <FluentIcon :name="exporting ? 'sync' : 'document-table'" :size="14" :class="{ spin: exporting }" /> 导出明细
        </button>
        <button
          type="button"
          class="fb-btn primary"
          title="一次向供货商开单多个编号，货可分批提取"
          @click="emit('create')"
        >
          <FluentIcon name="add" :size="14" /> 新建采购单
        </button>
      </div>
    </div>
  </div>
</template>
