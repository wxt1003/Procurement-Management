<script setup lang="ts">
import AutoComplete from 'primevue/autocomplete'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Tag from 'primevue/tag'
import {
  PURCHASE_PAY_OPTIONS,
  PURCHASE_QTY_OPTIONS,
  PURCHASE_STOCK_OPTIONS,
  supplierTypeLabel,
  type PurchaseFilterState,
} from '../../domain/purchasePresentation'
import type { Supplier } from '../../types'

defineProps<{
  filters: PurchaseFilterState
  selectedSupplier: Supplier | null
  supplierSuggestions: Supplier[]
  selectedCount: number
  exporting: boolean
  total: number
}>()

const emit = defineEmits<{
  'update:selectedSupplier': [value: Supplier | null]
  searchSupplier: [event: { query: string }]
  selectSupplier: [event: { value: Supplier }]
  clearSupplier: []
  apply: []
  reset: []
  export: []
}>()

function updateSelectedSupplier(value: unknown) {
  emit('update:selectedSupplier', value as Supplier | null)
}
</script>

<template>
  <aside class="filter-panel">
    <header class="filter-panel-hd">
      <div class="panel-title-wrap">
        <i class="ti ti-filter"></i>
        <span>筛选与查询</span>
      </div>
      <Button
        :icon="exporting ? 'pi pi-spinner pi-spin' : 'ti ti-file-spreadsheet'"
        :label="selectedCount ? `导出已选(${selectedCount})` : '导出'"
        size="small"
        severity="secondary"
        outlined
        :disabled="exporting || total === 0"
        @click="emit('export')"
      />
    </header>
    <div class="filter-grid">
      <InputText v-model="filters.search" class="filter-input filter-span" placeholder="编号 / 规格 / 供货商…" @keyup.enter="emit('apply')" />
      <AutoComplete
        :model-value="selectedSupplier"
        :suggestions="supplierSuggestions"
        option-label="name"
        placeholder="全部供货商"
        force-selection
        dropdown
        empty-search-message="未找到匹配的供货商"
        class="pv-supplier-filter filter-span"
        :input-style="{ width: '100%' }"
        @update:model-value="updateSelectedSupplier"
        @complete="emit('searchSupplier', $event)"
        @item-select="emit('selectSupplier', $event)"
        @clear="emit('clearSupplier')"
      >
        <template #option="{ option }">
          <div class="supplier-option">
            <div class="supplier-option-main">
              <span class="supplier-option-name">{{ option.name }}</span>
              <Tag v-if="option.type" :value="supplierTypeLabel(option.type)" severity="secondary" class="supplier-option-tag" />
            </div>
            <div v-if="option.address || option.phone" class="supplier-option-meta">
              <span v-if="option.address"><i class="ti ti-map-pin"></i>{{ option.address }}</span>
              <span v-if="option.phone"><i class="ti ti-phone"></i>{{ option.phone }}</span>
            </div>
          </div>
        </template>
      </AutoComplete>
      <div class="filter-field">
        <label class="entry-label">起始日期</label>
        <DatePicker v-model="filters.dateFrom" date-format="yy-mm-dd" show-icon icon-display="input" class="filter-input" placeholder="起" @date-select="emit('apply')" @clear="emit('apply')" />
      </div>
      <div class="filter-field">
        <label class="entry-label">结束日期</label>
        <DatePicker v-model="filters.dateTo" date-format="yy-mm-dd" show-icon icon-display="input" class="filter-input" placeholder="止" @date-select="emit('apply')" @clear="emit('apply')" />
      </div>
      <Select v-model="filters.stockStatus" :options="PURCHASE_STOCK_OPTIONS" option-label="label" option-value="value" placeholder="全部入库状态" show-clear class="filter-input" @change="emit('apply')" />
      <Select v-model="filters.payStatus" :options="PURCHASE_PAY_OPTIONS" option-label="label" option-value="value" placeholder="全部付款状态" show-clear class="filter-input" @change="emit('apply')" />
      <Select v-model="filters.qtyDirection" :options="PURCHASE_QTY_OPTIONS" option-label="label" option-value="value" placeholder="进货 or 退货" show-clear class="filter-input filter-span" @change="emit('apply')" />
      <div class="filter-actions filter-span">
        <Button icon="ti ti-search" label="立即查询" @click="emit('apply')" />
        <Button icon="ti ti-refresh" label="重置筛选" severity="secondary" outlined @click="emit('reset')" />
      </div>
    </div>
  </aside>
</template>
