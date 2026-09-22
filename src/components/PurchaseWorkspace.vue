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
import { submitForInbound, withdrawInbound } from '../services/stockInboundService'
import { errMsg } from '../utils/errors'
import { getPaymentMethods } from '../services/settingsService'
import GoodsPickerModal from './purchase/GoodsPickerModal.vue'
import PurchasePaymentPopover from './purchase/PurchasePaymentPopover.vue'
import GoodsFormModal from './goods/GoodsFormModal.vue'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { useSpecProfiles } from '../composables/useSpecProfiles'
import { usePurchaseList } from '../composables/purchase/usePurchaseList'
import { usePurchasePayment } from '../composables/purchase/usePurchasePayment'
import { usePurchaseCopyExport } from '../composables/purchase/usePurchaseCopyExport'
import { usePurchaseEntry } from '../composables/purchase/usePurchaseEntry'
import { usePurchaseRecordActions } from '../composables/purchase/usePurchaseRecordActions'
import { usePurchaseOrders } from '../composables/purchase/usePurchaseOrders'
import { usePurchaseOrderItemExport } from '../composables/purchase/usePurchaseOrderItemExport'
import { formatSignedNumber } from '../domain/purchasePresentation'
import type { PurchaseOrder, PurchaseOrderDraft, PurchaseOrderItem, PurchaseRecord } from '../types'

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

// 换算展示（阶段 4a）：只读，录入口径一点没动。资料没到齐或这一行不可换算时返回 null，
// 各显示点直接不渲染那一段。
const { describeRow } = useSpecProfiles()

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

/**
 * 登记付款走浮层（Popover），锚在被点的那个「未付款」胶囊上。
 *
 * `cyclePayStatus` 有两条分支：已付款 → 弹撤销确认（模态，不可逆操作该这样）；
 * 未付款 → 置好 `paymentTarget` 等着浮层显示。所以要等它跑完再看要不要弹。
 * 事件对象在 `await` 之后 `currentTarget` 会被置空，锚点必须先取下来。
 */
const paymentPopover = ref<InstanceType<typeof PurchasePaymentPopover> | null>(null)

async function onCyclePay(record: PurchaseRecord, event: MouseEvent) {
  const anchor = (event.currentTarget ?? event.target) as HTMLElement | null
  // 再点一次同一行 = 收起，和普通浮层的手感一致
  if (paymentTarget.value?.id === record.id) {
    paymentPopover.value?.hide()
    return
  }

  const wasOpen = !!paymentTarget.value
  await cyclePayStatus(record)

  // 目标没换成这一行 = 走的是撤销确认那条分支（已付款的行），浮层不该留在屏幕上
  if (paymentTarget.value?.id !== record.id) {
    paymentPopover.value?.hide()
    return
  }

  paymentPopover.value?.show(event, anchor)

  /*
   * 从别的行切过来时**绝不能先 hide 再 show**：
   * hide 的 `@hide` 是离场动画结束后才异步触发的，会晚于我们的 show 把刚设好的
   * paymentTarget 清掉，浮层就变成一个没有内容的空面板（鼠标处一个白色小方块）。
   * 已经开着时 show() 只更新锚点、不会重新定位（对齐只在进入动画里做一次），
   * 所以这里显式对齐一次；nextTick 是等新一行的内容渲染完，高度才是准的。
   */
  if (wasOpen) {
    await nextTick()
    paymentPopover.value?.alignOverlay()
  }
}

// 保存成功后 composable 自己清了 target，浮层要跟着收起来
watch(paymentTarget, value => {
  if (!value) paymentPopover.value?.hide()
})

const { removeRecord, cycleStockStatus } = usePurchaseRecordActions({
  selected,
  editingRecord,
  resetForm,
  loadRecords,
  showToast,
})

// ─── 入库审核流：提交 / 撤回 ───────────────────────────────────────────
// 两步走的第一步。录入人提交后由持「审核采购入库」权限的**其他账号**核对
// 实收量再过账——提交人不得审核自己的单，这条在后端校验。
const inboundBusy = ref(false)

async function onSubmitInbound(rows: PurchaseRecord[], reload: () => Promise<unknown> = loadRecords) {
  if (inboundBusy.value || rows.length === 0) return
  inboundBusy.value = true
  try {
    const result = await submitForInbound(rows.map(r => r.id))
    if (result.otherApprovers === 0) {
      // 不阻止提交——阻止只会让单子丢失；提示能让人去补授权限
      showToast({
        severity: 'warn',
        summary: `已提交 ${result.submitted} 条，但当前无人可审`,
        detail: '提交人不得审核自己的单据，请让管理员给其他账号授予「审核采购入库」权限',
        life: 6000,
      })
    } else {
      showToast({
        severity: 'success',
        summary: '已提交入库申请',
        detail: `${result.submitted} 条待审核`,
        life: 2500,
      })
    }
    // 只清直发型的勾选；备货型是逐行/整单提交，没有跨页选中态
    if (reload === loadRecords) selected.value = []
    await reload()
  } catch (error) {
    showToast({ severity: 'error', summary: '提交失败', detail: errMsg(error), life: 5000 })
  } finally {
    inboundBusy.value = false
  }
}

/*
 * 备货型走同一套提交/撤回，只是刷新的是采购单列表（loadOrders 会连带重拉
 * 展开中的明细），不是直发进货列表。
 *
 * 备货型的可入库量是「已提货 − 已入库」，这条约束在后端 inboundCapOf 里，
 * 前端只负责按钮的显隐。
 */
async function onOrderSubmitInbound(items: PurchaseOrderItem[]) {
  await onSubmitInbound(items as unknown as PurchaseRecord[], loadOrders)
}

async function onOrderWithdrawInbound(items: PurchaseOrderItem[]) {
  await onWithdrawInbound(items as unknown as PurchaseRecord[], loadOrders)
}

async function onWithdrawInbound(rows: PurchaseRecord[], reload: () => Promise<unknown> = loadRecords) {
  if (inboundBusy.value || rows.length === 0) return
  inboundBusy.value = true
  try {
    const result = await withdrawInbound(rows.map(r => r.id))
    showToast({ severity: 'info', summary: '已撤回', detail: `${result.withdrawn} 条`, life: 2500 })
    if (reload === loadRecords) selected.value = []
    await reload()
  } catch (error) {
    showToast({ severity: 'error', summary: '撤回失败', detail: errMsg(error), life: 5000 })
  } finally {
    inboundBusy.value = false
  }
}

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
  confirmPayCorrection: confirmOrderPayCorrection,
} = usePurchaseOrders({ formatDate: dateToIso, showToast })

// 采购单明细的跨单勾选与导出：选中的行在单据收起后依然留着，所以状态挂在这一层
const {
  selectedItemIds: orderExportItemIds,
  selectedCount: orderExportCount,
  selectedOrderCount: orderExportOrderCount,
  toggleItem: toggleOrderExportItem,
  toggleOrderItems: toggleOrderExportItems,
  clearSelection: clearOrderExportSelection,
  exportExcel: exportOrderItemsExcel,
  exportImage: exportOrderItemsImage,
} = usePurchaseOrderItemExport({ expandedDetail, showToast, formatSpecDisplay })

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
    // 列表按需加载，但顶部指标要的未提货量得先算出来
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
      :describe-conversion="describeRow"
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
          <span>调货记录</span>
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
          <span>采购单</span>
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
        :describe-conversion="describeRow"
        :format-signed-number="formatSignedNumber"
        :copy-purchase-cell="copyPurchaseCell"
        @row-contextmenu="onPurchaseRowContextMenu"
        @cycle-stock="cycleStockStatus"
        @submit-inbound="onSubmitInbound"
        @withdraw-inbound="onWithdrawInbound"
        @cycle-pay="onCyclePay"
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
          :describe-conversion="describeRow"
          :orders="orders"
          :loading="ordersLoading"
          :total="orderTotal"
          :page="orderPage"
          :page-size="orderPageSize"
          :filters="orderFilters"
          :expanded-order-id="expandedOrderId"
          :expanded-detail="expandedDetail"
          :detail-loading="detailLoading"
          :selected-item-ids="orderExportItemIds"
          :selected-count="orderExportCount"
          :selected-order-count="orderExportOrderCount"
          @toggle-item-select="toggleOrderExportItem"
          @toggle-order-items-select="toggleOrderExportItems"
          @clear-selection="clearOrderExportSelection"
          @export-excel="exportOrderItemsExcel"
          @export-image="exportOrderItemsImage"
          @toggle-expand="toggleExpand"
        @submit-inbound="onOrderSubmitInbound"
        @withdraw-inbound="onOrderWithdrawInbound"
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
    @correct="confirmOrderPayCorrection"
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

  <PurchasePaymentPopover
    ref="paymentPopover"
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


