<script setup lang="ts">
import { onMounted, onBeforeUnmount, onActivated, onDeactivated, nextTick } from 'vue'
import { useToast } from 'primevue/usetoast'
import type { ToastMessageOptions } from 'primevue/toast'
import PurchaseSummaryMetrics from './purchase/PurchaseSummaryMetrics.vue'
import PurchaseFilterPanel from './purchase/PurchaseFilterPanel.vue'
import PurchaseCopyDialog from './purchase/PurchaseCopyDialog.vue'
import PurchaseEntryPanel from './purchase/PurchaseEntryPanel.vue'
import PurchaseRecordsTable from './purchase/PurchaseRecordsTable.vue'
import { getSuppliers } from '../services/supplierService'
import { getPaymentMethods } from '../services/settingsService'
import GoodsPickerModal from './purchase/GoodsPickerModal.vue'
import PurchasePaymentDialog from './purchase/PurchasePaymentDialog.vue'
import GoodsFormModal from './goods/GoodsFormModal.vue'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePurchaseList } from '../composables/purchase/usePurchaseList'
import { usePurchasePayment } from '../composables/purchase/usePurchasePayment'
import { usePurchaseCopyExport } from '../composables/purchase/usePurchaseCopyExport'
import { usePurchaseEntry } from '../composables/purchase/usePurchaseEntry'
import { usePurchaseRecordActions } from '../composables/purchase/usePurchaseRecordActions'
import { formatSignedNumber } from '../domain/purchasePresentation'

const toast = useToast()
const PURCHASE_TOAST_LIFE = 3000
function showToast(message: ToastMessageOptions) {
  toast.add({ ...message, life: PURCHASE_TOAST_LIFE })
}
function dateToIso(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const {
  records,
  stats,
  total,
  page,
  pageSize,
  loading,
  filters,
  suppliers,
  selectedSupplier,
  supplierSuggestions,
  totalQty,
  totalSub,
  totalPages,
  searchSupplierFilter,
  onFilterSupplierSelect,
  onFilterSupplierClear,
  buildRecordFilters,
  loadRecords,
  applyFilters,
  onPageChange,
  onPageSizeChange,
  resetFilters,
  loadSuppliers,
} = usePurchaseList({
  formatDate: dateToIso,
  showToast,
  loadSuppliers: getSuppliers,
})

const {
  addressSuggestions,
  form,
  supplierErr,
  codeErr,
  specErr,
  unitErr,
  priceErr,
  editingRecord,
  entryPanel,
  subtotal,
  hasAutofill,
  goodsLookupMiss,
  formatSpecDisplay,
  pickerVisible,
  pickerGoods,
  quickAddVisible,
  goodsUnits,
  goodsSpecs,
  quickAddPrefill,
  focusCodeInput,
  onCodeEnter,
  onCodeInput,
  onPickerSelect,
  openQuickAddGoods,
  searchAddresses,
  doSave,
  resetForm,
  openEdit,
  loadGoodsMeta,
  loadAddressSuggestions,
  onQuickAddSave,
} = usePurchaseEntry({ loadRecords, showToast })

const {
  exporting,
  selected,
  purchaseCopyDialogVisible,
  purchaseCopyRows,
  exportExcel,
  formatPurchaseCopySpec,
  copySelectedPurchaseRows,
  copyPurchaseRowsAsImage,
  openPurchaseCopyDialog,
  onPurchaseRowContextMenu,
  copyPurchaseCell,
} = usePurchaseCopyExport({
  showToast,
  buildRecordFilters,
  total,
  pageSize,
  formatSpecDisplay,
})

const {
  paymentTarget,
  paymentAmount,
  paymentDefaultAmount,
  paymentMethod,
  paymentMethods,
  paymentErr,
  paymentSaving,
  isReturnPayment,
  paymentExceeds,
  paymentOverage,
  cyclePayStatus,
  closePaymentDialog,
  fillDefaultPaymentAmount,
  selectPaymentMethod,
  onPaymentMethodKeydown,
  confirmPayment,
} = usePurchasePayment({
  reloadRecords: loadRecords,
  formatDate: dateToIso,
  showToast,
})

const { removeRecord, cycleStockStatus } = usePurchaseRecordActions({
  selected,
  editingRecord,
  resetForm,
  loadRecords,
  showToast,
})

async function onPurchaseShortcut(e: KeyboardEvent) {
  // Don't fire while any modal is open (payment / picker / quick-add / copy)
  if (paymentTarget.value || pickerVisible.value || quickAddVisible.value || purchaseCopyDialogVisible.value) return
  if (e.key === 'Escape' && editingRecord.value) {
    e.preventDefault()
    e.stopPropagation()
    resetForm()
    return
  }
  if (e.key !== 'F1' && e.key !== 'F2') return
  e.preventDefault()
  e.stopPropagation()
  // Force the focused input to commit its pending value to v-model.
  // PrimeVue's InputNumber only updates v-model on input/blur, so pressing F1
  // while still inside the field would otherwise save stale data.
  const active = document.activeElement
  if (active instanceof HTMLElement && typeof active.blur === 'function') {
    active.blur()
  }
  await nextTick()
  if (e.key === 'F1') doSave()
  else if (e.key === 'F2') resetForm()
}

async function loadPaymentMethodOptions() {
  paymentMethods.value = await getPaymentMethods()
}

let purchaseShortcutActive = false

function enablePurchaseShortcut() {
  if (purchaseShortcutActive) return
  window.addEventListener('keydown', onPurchaseShortcut, true)
  purchaseShortcutActive = true
}

function disablePurchaseShortcut() {
  if (!purchaseShortcutActive) return
  window.removeEventListener('keydown', onPurchaseShortcut, true)
  purchaseShortcutActive = false
}

onMounted(() => {
  enablePurchaseShortcut()
  loadRecords()
  loadSuppliers()
  loadGoodsMeta()
  loadAddressSuggestions()
  loadPaymentMethodOptions()
  focusCodeInput()
})

onActivated(() => {
  enablePurchaseShortcut()
  focusCodeInput()
})

useDataSyncRefresh(['purchases', 'goods', 'suppliers', 'settings'], async () => {
  await Promise.all([loadRecords(true), loadSuppliers(), loadGoodsMeta(), loadAddressSuggestions(), loadPaymentMethodOptions()])
})

onDeactivated(disablePurchaseShortcut)
onBeforeUnmount(disablePurchaseShortcut)
</script>

<template>
  <div class="purchase-page" role="main" aria-label="进货管理工作台">
    <PurchaseSummaryMetrics :stats="stats" :records="records" :filters="filters" />

    <PurchaseEntryPanel
      ref="entryPanel"
      :form="form"
      :editing-record="editingRecord"
      :code-error="codeErr"
      :supplier-error="supplierErr"
      :spec-error="specErr"
      :unit-error="unitErr"
      :price-error="priceErr"
      :has-autofill="hasAutofill"
      :goods-lookup-miss="goodsLookupMiss"
      :address-suggestions="addressSuggestions"
      :subtotal="subtotal"
      :format-spec="formatSpecDisplay"
      @code-enter="onCodeEnter"
      @lookup-code="onCodeInput"
      @quick-add-goods="openQuickAddGoods"
      @search-addresses="searchAddresses"
      @save="doSave"
      @reset="resetForm"
    />

    <section class="purchase-list-workspace" aria-label="进货记录筛选与列表">
      <PurchaseFilterPanel
        v-model:selected-supplier="selectedSupplier"
        :filters="filters"
        :suppliers="suppliers"
        :supplier-suggestions="supplierSuggestions"
        :selected-count="selected.length"
        :exporting="exporting"
        :total="total"
        @search-supplier="searchSupplierFilter"
        @select-supplier="onFilterSupplierSelect"
        @clear-supplier="onFilterSupplierClear"
        @apply="applyFilters"
        @reset="resetFilters"
        @export="exportExcel"
      />

      <PurchaseRecordsTable
        v-model:selected="selected"
        :records="records"
        :loading="loading"
        :total="total"
        :page="page"
        :page-size="pageSize"
        :total-pages="totalPages"
        :total-qty="totalQty"
        :total-sub="totalSub"
        :filters="filters"
        :format-spec-display="formatSpecDisplay"
        :format-signed-number="formatSignedNumber"
        :copy-purchase-cell="copyPurchaseCell"
        @row-contextmenu="onPurchaseRowContextMenu"
        @cycle-stock="cycleStockStatus"
        @cycle-pay="cyclePayStatus"
        @edit="openEdit"
        @remove="removeRecord"
        @page="onPageChange"
        @page-size="onPageSizeChange"
        @filter-stock="val => { filters.stockStatus = val; applyFilters(); }"
        @filter-pay="val => { filters.payStatus = val; applyFilters(); }"
        @filter-qty-direction="val => { filters.qtyDirection = val; applyFilters(); }"
        @copy-selected="() => openPurchaseCopyDialog()"
        @refresh="loadRecords(true)"
      />
    </section>
  </div>

  <PurchaseCopyDialog
    v-model:visible="purchaseCopyDialogVisible"
    :rows="purchaseCopyRows"
    :format-spec="formatPurchaseCopySpec"
    :format-quantity="formatSignedNumber"
    @copy-text="copySelectedPurchaseRows"
    @copy-image="copyPurchaseRowsAsImage"
  />
  <GoodsPickerModal
    :visible="pickerVisible"
    :code="form.code"
    :goods="pickerGoods"
    @select="onPickerSelect"
    @close="() => { pickerVisible = false; focusCodeInput(); }"
  />

  <PurchasePaymentDialog
    :target="paymentTarget"
    v-model:amount="paymentAmount"
    :default-amount="paymentDefaultAmount"
    :method="paymentMethod"
    :methods="paymentMethods"
    :error="paymentErr"
    :saving="paymentSaving"
    :is-return="isReturnPayment"
    :exceeds="paymentExceeds"
    :overage="paymentOverage"
    @close="closePaymentDialog"
    @confirm="confirmPayment"
    @fill-default="fillDefaultPaymentAmount"
    @select-method="selectPaymentMethod"
    @method-keydown="onPaymentMethodKeydown"
  />

  <!-- ─── Quick-add goods modal ──────────────────────────────────────── -->
  <GoodsFormModal
    :visible="quickAddVisible"
    :editing="quickAddPrefill"
    :suppliers="suppliers"
    :goods-units="goodsUnits"
    :goods-specs="goodsSpecs"
    @save="onQuickAddSave"
    @close="() => { quickAddVisible = false; focusCodeInput(); }"
    @unit-added="loadGoodsMeta"
    @spec-added="loadGoodsMeta"
  />
</template>

<style src="../styles/purchase-workspace.css"></style>


