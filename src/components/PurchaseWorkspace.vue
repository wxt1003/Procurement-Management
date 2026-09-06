<script setup lang="ts">
import { onMounted, onBeforeUnmount, onActivated, onDeactivated, nextTick, ref, watch } from 'vue'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import type { ToastMessageOptions } from 'primevue/toast'
import PurchaseSummaryMetrics from './purchase/PurchaseSummaryMetrics.vue'
import PurchaseOrderMetrics from './purchase/PurchaseOrderMetrics.vue'
import PurchaseOrderFilterPanel from './purchase/PurchaseOrderFilterPanel.vue'
import PurchaseOrderTable from './purchase/PurchaseOrderTable.vue'
import PurchaseOrderFormModal from './purchase/PurchaseOrderFormModal.vue'
import PurchaseOrderPaymentDialog from './purchase/PurchaseOrderPaymentDialog.vue'
import PurchasePickupDialog from './purchase/PurchasePickupDialog.vue'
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
import { usePurchaseOrders } from '../composables/purchase/usePurchaseOrders'
import { formatSignedNumber } from '../domain/purchasePresentation'
import type { PurchaseOrder, PurchaseOrderDraft } from '../types'

const toast = useToast()
const confirm = useConfirm()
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

// ─── 备货型采购单 Tab ──────────────────────────────────────────────────
// 直发型（现有进货记录）和备货型是两种业务，共用同一张表但视图完全分开。
type PurchaseTab = 'direct' | 'orders'
const PURCHASE_TAB_STORAGE_KEY = 'purchase.activeTab'

function loadSavedTab(): PurchaseTab {
  try {
    return window.localStorage?.getItem(PURCHASE_TAB_STORAGE_KEY) === 'orders' ? 'orders' : 'direct'
  } catch {
    return 'direct'
  }
}

const activeTab = ref<PurchaseTab>(loadSavedTab())
const ordersLoadedOnce = ref(false)

watch(activeTab, tab => {
  try {
    window.localStorage?.setItem(PURCHASE_TAB_STORAGE_KEY, tab)
  } catch {
    // ignore
  }
  // 采购单数据按需加载，没切过去就不请求。
  if (tab === 'orders' && !ordersLoadedOnce.value) {
    ordersLoadedOnce.value = true
    void loadOrders()
  }
})

const {
  orders,
  stats: orderStats,
  total: orderTotal,
  page: orderPage,
  pageSize: orderPageSize,
  loading: ordersLoading,
  filters: orderFilters,
  expandedOrderId,
  expandedDetail,
  detailLoading,
  formVisible: orderFormVisible,
  formEditing: orderFormEditing,
  formSaving: orderFormSaving,
  pickupTarget,
  pickupSaving,
  paymentTarget: orderPaymentTarget,
  paymentSaving: orderPaymentSaving,
  loadOrders,
  loadStats: loadOrderStats,
  toggleExpand,
  applyFilters: applyOrderFilters,
  onPageChange: onOrderPageChange,
  onPageSizeChange: onOrderPageSizeChange,
  resetFilters: resetOrderFilters,
  openCreateForm,
  openEditForm,
  closeForm: closeOrderForm,
  saveOrder,
  removeOrder,
  openPickup,
  closePickup,
  confirmPickup,
  undoPickup,
  openPayment: openOrderPayment,
  closePayment: closeOrderPayment,
  confirmPayment: confirmOrderPayment,
} = usePurchaseOrders({ formatDate: dateToIso, showToast })

// 「新建采购单」在直发 Tab 下也能点，存成功后切过去看结果。
async function onOrderSave(draft: PurchaseOrderDraft) {
  const saved = await saveOrder(draft)
  if (!saved) return
  ordersLoadedOnce.value = true
  activeTab.value = 'orders'
}

function confirmRemoveOrder(order: PurchaseOrder) {
  return new Promise<boolean>(resolve => {
    confirm.require({
      message: `确认删除采购单「${order.orderNo}」？${order.pickedQty > 0 ? `该单已提货 ${order.pickedQty}，提货流水会一并删除。` : ''}`,
      header: '删除采购单',
      icon: 'pi pi-exclamation-triangle',
      rejectLabel: '取消',
      acceptLabel: '删除',
      acceptClass: 'p-button-danger',
      accept: () => resolve(true),
      reject: () => resolve(false),
      onHide: () => resolve(false),
    })
  })
}

async function onPurchaseShortcut(e: KeyboardEvent) {
  // 录入区两个 Tab 下都在，所以 F1/F2 只按弹窗屏蔽，不按 Tab 屏蔽
  // Don't fire while any modal is open (payment / picker / quick-add / copy)
  if (paymentTarget.value || pickerVisible.value || quickAddVisible.value || purchaseCopyDialogVisible.value) return
  // 采购单相关的弹窗同样要让路
  if (orderFormVisible.value || pickupTarget.value || orderPaymentTarget.value) return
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
  if (activeTab.value === 'orders') {
    ordersLoadedOnce.value = true
    void loadOrders()
  } else {
    // 列表按需加载，但角标要的未提货量得先算出来
    void loadOrderStats()
  }
})

onActivated(() => {
  enablePurchaseShortcut()
  focusCodeInput()
})

useDataSyncRefresh(['purchases', 'goods', 'suppliers', 'settings'], async () => {
  await Promise.all([
    loadRecords(true),
    loadSuppliers(),
    loadGoodsMeta(),
    loadAddressSuggestions(),
    loadPaymentMethodOptions(),
    ordersLoadedOnce.value ? loadOrders(true) : loadOrderStats(),
  ])
})

onDeactivated(disablePurchaseShortcut)
onBeforeUnmount(disablePurchaseShortcut)
</script>

<template>
  <div class="purchase-page" role="main" aria-label="进货管理工作台">
    <!-- 顶部指标随 Tab 切换口径：直发看进货额/付款，备货看未提货量 -->
    <PurchaseSummaryMetrics
      v-if="activeTab === 'direct'"
      :stats="stats"
      :records="records"
      :filters="filters"
    />
    <PurchaseOrderMetrics v-else :stats="orderStats" />

    <!-- 录入区常驻：直发单行录入是高频动作，备货走「新建采购单」弹窗 -->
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
      <!-- Tab 只切换下面的筛选器与列表，上方指标与录入区常驻 -->
      <div class="purchase-tabs" role="tablist" aria-label="进货业务类型">
        <button
          type="button"
          role="tab"
          class="purchase-tab"
          :class="{ active: activeTab === 'direct' }"
          :aria-selected="activeTab === 'direct'"
          @click="activeTab = 'direct'"
        >
          <FluentIcon name="box" :size="15" />
          <span>直发进货</span>
          <span class="purchase-tab-count">{{ total }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="purchase-tab"
          :class="{ active: activeTab === 'orders' }"
          :aria-selected="activeTab === 'orders'"
          @click="activeTab = 'orders'"
        >
          <FluentIcon name="receipt" :size="15" />
          <span>采购单（备货）</span>
          <span
            v-if="orderStats && orderStats.pendingQty > 0"
            class="purchase-tab-badge"
            :title="`还有 ${orderStats.pendingQty} 未从供货商提走`"
          >
            未提 {{ orderStats.pendingQty }}
          </span>
          <span v-else-if="orderStats" class="purchase-tab-count">{{ orderStats.totalOrders }}</span>
        </button>
      </div>

      <template v-if="activeTab === 'direct'">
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
      </template>

      <template v-else>
        <PurchaseOrderFilterPanel
          :filters="orderFilters"
          :suppliers="suppliers"
          :total="orderTotal"
          @apply="applyOrderFilters"
          @reset="resetOrderFilters"
          @create="openCreateForm"
        />

        <PurchaseOrderTable
          :orders="orders"
          :loading="ordersLoading"
          :total="orderTotal"
          :page="orderPage"
          :page-size="orderPageSize"
          :filters="orderFilters"
          :expanded-order-id="expandedOrderId"
          :expanded-detail="expandedDetail"
          :detail-loading="detailLoading"
          @toggle-expand="toggleExpand"
          @edit="openEditForm"
          @remove="order => removeOrder(order, confirmRemoveOrder)"
          @pickup="openPickup"
          @pay="openOrderPayment"
          @page="onOrderPageChange"
          @page-size="onOrderPageSizeChange"
          @filter-pick="value => { orderFilters.pickState = value; applyOrderFilters(); }"
          @filter-pay="value => { orderFilters.payStatus = value; applyOrderFilters(); }"
          @refresh="loadOrders(true)"
        />
      </template>
    </section>
  </div>

  <PurchaseOrderFormModal
    :visible="orderFormVisible"
    :editing="orderFormEditing"
    :suppliers="suppliers"
    :goods-units="goodsUnits"
    :goods-specs="goodsSpecs"
    :saving="orderFormSaving"
    @close="closeOrderForm"
    @save="onOrderSave"
    @goods-meta-changed="loadGoodsMeta"
  />

  <PurchasePickupDialog
    :target="pickupTarget"
    :pickups="expandedDetail?.pickups ?? []"
    :saving="pickupSaving"
    @close="closePickup"
    @confirm="confirmPickup"
    @undo="undoPickup"
  />

  <PurchaseOrderPaymentDialog
    :target="orderPaymentTarget"
    :methods="paymentMethods"
    :saving="orderPaymentSaving"
    @close="closeOrderPayment"
    @confirm="confirmOrderPayment"
  />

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


