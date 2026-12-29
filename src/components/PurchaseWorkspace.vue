<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, onActivated, onDeactivated, nextTick, ref, watch } from 'vue'
import { useToast } from 'primevue/usetoast'
import { useRoute, useRouter } from 'vue-router'
import type { ToastMessageOptions } from 'primevue/toast'
import PurchaseSummaryMetrics from './purchase/PurchaseSummaryMetrics.vue'
import PurchaseOrderMetrics from './purchase/PurchaseOrderMetrics.vue'
import PurchaseOrderFilterPanel from './purchase/PurchaseOrderFilterPanel.vue'
import PurchaseOrderTable from './purchase/PurchaseOrderTable.vue'
import PurchaseFilterPanel from './purchase/PurchaseFilterPanel.vue'
import PurchaseCopyDialog from './purchase/PurchaseCopyDialog.vue'
import PurchaseEntryPanel from './purchase/PurchaseEntryPanel.vue'
import PurchaseRecordsTable from './purchase/PurchaseRecordsTable.vue'
import PageStatBar from './common/PageStatBar.vue'
import PageTabs, { type PageTab } from './layout/PageTabs.vue'
import { getSuppliers } from '../services/supplierService'
import { getPurchaseRecord } from '../services/purchaseService'
import { getPaymentMethods } from '../services/settingsService'
import GoodsPickerModal from './purchase/GoodsPickerModal.vue'
import PurchasePaymentPopover from './purchase/PurchasePaymentPopover.vue'
import GoodsFormModal from './goods/GoodsFormModal.vue'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { useCurrentWarehouse } from '../composables/useCurrentWarehouse'
import { usePermissions } from '../composables/usePermissions'
import { useSpecProfiles } from '../composables/useSpecProfiles'
import { usePurchaseList } from '../composables/purchase/usePurchaseList'
import { usePurchasePayment } from '../composables/purchase/usePurchasePayment'
import { usePurchaseCopyExport } from '../composables/purchase/usePurchaseCopyExport'
import { usePurchaseEntry } from '../composables/purchase/usePurchaseEntry'
import { usePurchaseRecordActions } from '../composables/purchase/usePurchaseRecordActions'
import { usePurchaseOrders } from '../composables/purchase/usePurchaseOrders'
import { usePurchaseOrderItemExport } from '../composables/purchase/usePurchaseOrderItemExport'
import { formatSignedNumber } from '../domain/purchasePresentation'
import { isScreenLocked } from '../services/screenLock'
import type { PurchaseOrder, PurchaseRecord } from '../types'

const toast = useToast()
/* 编辑控制业务维护；付款、退款另需独立授权（后端同样校验）。 */
const { canEditPurchase, canPayPurchase } = usePermissions()
const PURCHASE_TOAST_LIFE = 3000
function showToast(message: ToastMessageOptions) {
  toast.add({ ...message, life: message.life ?? PURCHASE_TOAST_LIFE })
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
  totalQty,
  totalSub,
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
  saving: entrySaving,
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
  syncEditingRecord,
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
  canPay: canPayPurchase,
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
  if (!canPayPurchase.value) return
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

const { removeRecord } = usePurchaseRecordActions({
  selected,
  editingRecord,
  resetForm,
  loadRecords,
  showToast,
})

// ─── 入库审核流 ────────────────────────────────────────────────────────
// 没有「提交 / 撤回」这一步（2026-09-23 去掉）：进货记录录入后、采购单登记
// 提货后，只要有可入库量就自动出现在「待入库审核」里，由持审核权的人过账。

// ─── 业务视图页签：进货管理 / 采购管理 ─────────────────────────────────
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
  buildFilters: buildOrderFilters,
  loadOrders,
  loadStats: loadOrderStats,
  applyFilters: applyOrderFilters,
  setStateFilter: setOrderStateFilter,
  onPageChange: onOrderPageChange,
  onPageSizeChange: onOrderPageSizeChange,
  resetFilters: resetOrderFilters,
} = usePurchaseOrders({ formatDate: dateToIso, showToast })

const purchaseTabs = computed<PageTab<PurchaseTab>[]>(() => [
  { value: 'direct', label: '调货管理' },
  {
    value: 'orders',
    label: '采购管理',
    count: orderStats.value?.pendingOrders || undefined,
    tone: 'warn',
  },
])

// 「导出明细」：按列表当前的筛选条件导出（不含分页），2026-10-11 替换展开行里的勾选导出
const { exporting: orderExporting, exportExcel: exportOrderItems } = usePurchaseOrderItemExport({
  buildFilters: () => buildOrderFilters(),
  showToast,
  formatSpecDisplay,
})

/* 新建、编辑、提货、付款都在采购单据页（2026-10-11 替换弹窗和行展开） */
function openOrderDoc(order: PurchaseOrder) {
  void router.push(`/purchase/orders/${order.id}`)
}
function createOrder() {
  void router.push('/purchase/orders/new')
}

const directExportTitle = computed(() => (
  selected.value.length ? `导出已勾选的 ${selected.value.length} 条调货记录` : '按当前筛选导出调货记录'
))
const orderExportTitle = '按当前筛选导出已开单采购单的明细，草稿不导出'

// ─── 顶部统计条快筛 ───────────────────────────────────────────────────
function toggleQuickUnpaid() {
  if (filters.qtyDirection === 'in' && filters.payStatus === 0) {
    filters.qtyDirection = null
    filters.payStatus = null
  } else {
    filters.qtyDirection = 'in'
    filters.payStatus = 0
  }
  applyFilters()
}

function toggleQuickReturn() {
  if (filters.qtyDirection === 'out' && filters.payStatus === 0) {
    filters.qtyDirection = null
    filters.payStatus = null
  } else {
    filters.qtyDirection = 'out'
    filters.payStatus = 0
  }
  applyFilters()
}

// ─── 新增 / 更新成功行高亮闪烁 + 编辑自动展开录入区 ─────────────────────
const flashRecordId = ref<number | null>(null)
let flashTimer: ReturnType<typeof setTimeout> | undefined

function triggerRowFlash(id: number | null) {
  clearTimeout(flashTimer)
  flashRecordId.value = id
  if (id != null) {
    flashTimer = setTimeout(() => {
      flashRecordId.value = null
    }, 1600)
  }
}

async function onEntrySave() {
  const wasEditingId = editingRecord.value?.id ?? null
  const prevFirstId = records.value[0]?.id ?? null
  await doSave()
  if (!editingRecord.value) {
    const nextFirstId = records.value[0]?.id ?? null
    const targetId = wasEditingId ?? (nextFirstId !== prevFirstId ? nextFirstId : null)
    triggerRowFlash(targetId)
  }
}

function onEditRecord(record: PurchaseRecord) {
  activeTab.value = 'direct'
  entryPanel.value?.expand?.()
  openEdit(record)
}

async function onPurchaseShortcut(e: KeyboardEvent) {
  if (isScreenLocked.value) return
  // 录入区仅在「进货管理」页签显示，切到采购管理时不响应 F1/F2
  if (activeTab.value !== 'direct') return
  // Don't fire while any modal is open (payment / picker / quick-add / copy)
  if (entrySaving.value || paymentTarget.value || pickerVisible.value || quickAddVisible.value || purchaseCopyDialogVisible.value) return
  if (!canEditPurchase.value) return
  if (e.key === 'Escape' && editingRecord.value) {
    e.preventDefault()
    e.stopPropagation()
    resetForm()
    return
  }
  if (e.key !== 'F1' && e.key !== 'F2') return
  if (entryPanel.value?.isCollapsed?.()) return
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
  if (e.key === 'F1') void onEntrySave()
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

const route = useRoute()
const router = useRouter()

function parseQueryInt(raw: unknown): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (value == null || value === '') return null
  const num = Number(value)
  return Number.isInteger(num) ? num : null
}

/**
 * 同步吸收路由带来的下钻筛选（tab / supplierId / payStatus / qtyDirection / pickState / search），
 * 必须在 onMounted 首屏发请求之前跑，免得先发一轮默认全量请求再被覆盖。
 */
function applyRouteFilterQuery(): { appliedDirect: boolean; appliedOrders: boolean } {
  const q = route.query
  const tabParam = q.tab === 'orders' ? 'orders' : (q.tab === 'direct' ? 'direct' : null)
  const supplierId = parseQueryInt(q.supplierId)
  const payParam = parseQueryInt(q.payStatus)
  const payStatus = payParam === 0 || payParam === 1 ? payParam : null
  const qtyDirection = q.qtyDirection === 'in' || q.qtyDirection === 'out' ? q.qtyDirection : null
  const pickParam = typeof q.pickState === 'string' ? q.pickState : null
  const search = typeof q.search === 'string' ? q.search.trim() : ''

  const hasFilterParams = Boolean(
    supplierId != null || payStatus != null || qtyDirection != null || pickParam != null || search,
  )
  if (!tabParam && !hasFilterParams) return { appliedDirect: false, appliedOrders: false }

  if (tabParam) activeTab.value = tabParam

  let appliedDirect = false
  let appliedOrders = false
  if (hasFilterParams) {
    if (activeTab.value === 'orders') {
      orderFilters.dateFrom = null
      orderFilters.dateTo = null
      orderFilters.supplierId = supplierId && supplierId > 0 ? supplierId : null
      orderFilters.payStatus = payStatus
      orderFilters.status = null
      orderFilters.pickState = pickParam === 'all'
        ? null
        : (pickParam === 'done' || pickParam === 'pending' ? pickParam : null)
      orderFilters.search = search
      orderPage.value = 1
      appliedOrders = true
    } else {
      filters.dateFrom = null
      filters.dateTo = null
      filters.submitStatus = null
      filters.supplierId = supplierId && supplierId > 0 ? supplierId : null
      filters.payStatus = payStatus
      filters.qtyDirection = qtyDirection
      filters.search = search
      page.value = 1
      appliedDirect = true
    }
  }

  return { appliedDirect, appliedOrders }
}

let workspaceActive = false
let routeVersion = 0

function enterWorkspace() {
  if (workspaceActive) return
  workspaceActive = true
  enablePurchaseShortcut()
  const { view, edit, ...query } = route.query
  const { appliedDirect, appliedOrders } = applyRouteFilterQuery()
  const filterKeys = ['tab', 'supplierId', 'payStatus', 'qtyDirection', 'pickState', 'search']
  if (view !== undefined || edit !== undefined || filterKeys.some(key => key in query)) {
    for (const key of filterKeys) delete query[key]
    void router.replace({ query })
  }
  return { view, edit, appliedDirect, appliedOrders }
}

onMounted(() => {
  const params = enterWorkspace()
  loadRecords()
  loadSuppliers()
  loadGoodsMeta()
  loadAddressSuggestions()
  loadPaymentMethodOptions()
  if (activeTab.value === 'orders') {
    ordersLoadedOnce.value = true
    void loadOrders()
  } else {
    void loadOrderStats()
  }
  if (params) void openFromRoute(params.view, params.edit)
})

onActivated(() => {
  const params = enterWorkspace()
  if (!params) return
  if (params.appliedDirect) applyFilters()
  if (params.appliedOrders) {
    ordersLoadedOnce.value = true
    applyOrderFilters()
  }
  void loadAddressSuggestions()
  void openFromRoute(params.view, params.edit)
})

async function openFromRoute(view: unknown, edit: unknown) {
  const viewId = parseQueryInt(view)
  const viewing = viewId != null && viewId > 0
  const id = viewing ? viewId : parseQueryInt(edit)
  if (id == null || id <= 0) return
  if (!viewing && !canEditPurchase.value) {
    showToast({ severity: 'warn', summary: '没有编辑进货的权限', detail: '只能查看进货记录' })
    return
  }
  const version = routeVersion
  const origin = route.path
  const stillActive = () => workspaceActive && version === routeVersion && route.path === origin
  try {
    const record = await getPurchaseRecord(id)
    if (!stillActive()) return
    if (record.orderId) {
      await router.push(`/purchase/orders/${record.orderId}`)
      return
    }
    activeTab.value = 'direct'
    await nextTick()
    if (!stillActive()) return
    if (viewing) {
      filters.dateFrom = record.date ? new Date(`${record.date}T00:00:00`) : null
      filters.dateTo = record.date ? new Date(`${record.date}T00:00:00`) : null
      filters.submitStatus = null
      filters.supplierId = record.supplierId || null
      filters.payStatus = null
      filters.qtyDirection = null
      filters.search = record.code || ''
      page.value = 1
      applyFilters()
      triggerRowFlash(record.id)
    } else {
      onEditRecord(record)
    }
  } catch (error) {
    if (stillActive()) showToast({ severity: 'error', summary: '打不开这条进货记录', detail: error instanceof Error ? error.message : String(error), life: 4000 })
  }
}

useDataSyncRefresh(['purchases', 'goods', 'suppliers', 'settings', 'deposits'], async () => {
  await Promise.all([
    loadRecords(true),
    loadSuppliers(),
    loadGoodsMeta(),
    loadAddressSuggestions(),
    loadPaymentMethodOptions(),
    ordersLoadedOnce.value ? loadOrders(true) : loadOrderStats(),
  ])
})

/*
 * 进货按仓库分（2026-10-05 用户定）：直发列表、指标、采购单都只看顶栏的当前仓库，
 * 新录入的进货 / 新开的采购单记在当前仓库（仓库参数在 purchaseService / purchaseOrderService 里统一带）。
 * 切换仓库后回到第一页重取
 */
const { currentWarehouseId } = useCurrentWarehouse()
/*
 * 刚登录时仓库还没取到（id 为 0），onMounted 的那批请求会先等仓库就绪再发（currentWarehouseParam），
 * 所以仓库从 0 变成门店仓库的这第一下不用再取一遍，否则列表、指标每个接口都请求两次
 */
let skipInitialWarehouse = currentWarehouseId.value === 0
watch(currentWarehouseId, (_id, oldId) => {
  const initial = skipInitialWarehouse && !oldId
  skipInitialWarehouse = false
  if (initial) return
  routeVersion++
  selected.value = []
  purchaseCopyRows.value = []
  purchaseCopyDialogVisible.value = false
  records.value = []
  total.value = 0
  stats.value = null
  orders.value = []
  orderTotal.value = 0
  orderStats.value = null
  applyFilters()
  if (ordersLoadedOnce.value) applyOrderFilters()
  else void loadOrderStats()
})

watch(records, rows => {
  const byId = new Map(rows.map(row => [row.id, row]))
  if (selected.value.length) {
    selected.value = selected.value.map(row => byId.get(row.id) ?? row)
  }
  if (editingRecord.value) {
    const fresh = byId.get(editingRecord.value.id)
    if (fresh) syncEditingRecord(fresh)
  }
})

function leaveWorkspace() {
  workspaceActive = false
  routeVersion++
  disablePurchaseShortcut()
}

onDeactivated(leaveWorkspace)
onBeforeUnmount(() => {
  leaveWorkspace()
  clearTimeout(flashTimer)
})
</script>

<template>
  <div class="pw-shell">
    <!-- 顶部固定通栏：统一统计条 + 页签 -->
    <PageStatBar class="pw-head" :bleed="false" :aria-label="activeTab === 'direct' ? '调货统计' : '采购统计'">
      <PurchaseSummaryMetrics
        v-if="activeTab === 'direct'"
        :stats="stats"
        :records="records"
        :filters="filters"
        @quick-filter-unpaid="toggleQuickUnpaid"
        @quick-filter-return="toggleQuickReturn"
      />
      <PurchaseOrderMetrics v-else :stats="orderStats" />
      <template #tabs>
        <PageTabs v-model="activeTab" :tabs="purchaseTabs" aria-label="业务视图切换" />
      </template>
    </PageStatBar>

    <!-- 主画布：浅灰底衬托白色卡片 -->
    <main class="pw-body" aria-label="进货管理工作台">
      <template v-if="activeTab === 'direct'">
        <PurchaseEntryPanel
          v-if="canEditPurchase"
          ref="entryPanel"
          :describe-conversion="describeRow"
          :form="form"
          :editing-record="editingRecord"
          :saving="entrySaving"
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
          @save="onEntrySave"
          @reset="resetForm"
        />

        <PurchaseFilterPanel
          :filters="filters"
          :suppliers="suppliers"
          @apply="applyFilters"
          @reset="resetFilters"
        />

        <PurchaseRecordsTable
          v-model:selected="selected"
          :records="records"
          :loading="loading"
          :total="total"
          :page="page"
          :page-size="pageSize"
          :total-qty="totalQty"
          :total-sub="totalSub"
          :editing-id="editingRecord?.id ?? null"
          :flash-id="flashRecordId"
          :exporting="exporting"
          :export-title="directExportTitle"
          :format-spec-display="formatSpecDisplay"
          :format-signed-number="formatSignedNumber"
          :copy-purchase-cell="copyPurchaseCell"
          :readonly="!canEditPurchase"
          :payment-readonly="!canPayPurchase"
          @row-contextmenu="onPurchaseRowContextMenu"
          @cycle-pay="onCyclePay"
          @edit="onEditRecord"
          @remove="removeRecord"
          @page="onPageChange"
          @page-size="onPageSizeChange"
          @copy-selected="() => openPurchaseCopyDialog()"
          @export="exportExcel"
          @refresh="loadRecords(true)"
        />
      </template>

      <template v-else>
        <PurchaseOrderFilterPanel
          :filters="orderFilters"
          :suppliers="suppliers"
          @apply="applyOrderFilters"
          @reset="resetOrderFilters"
          @filter-state="setOrderStateFilter"
        />

        <PurchaseOrderTable
          :orders="orders"
          :loading="ordersLoading"
          :total="orderTotal"
          :page="orderPage"
          :page-size="orderPageSize"
          :filters="orderFilters"
          :exporting="orderExporting"
          :export-title="orderExportTitle"
          :can-create="canEditPurchase"
          @open="openOrderDoc"
          @page="onOrderPageChange"
          @page-size="onOrderPageSizeChange"
          @export="exportOrderItems"
          @create="createOrder"
          @refresh="loadOrders(true)"
        />
      </template>
    </main>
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

<style scoped>
.pw-shell {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--fui-page-bg);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

.pw-head {
  --psb-px: 24px;
}

.pw-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 24px 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pw-body > :deep(.sk-card:not(.pe-panel)) {
  flex: 1 1 auto;
  min-height: 420px;
}

@media (max-width: 760px) {
  .pw-head {
    --psb-px: 12px;
  }
  .pw-body {
    padding: 12px 12px 16px;
  }
}
</style>
