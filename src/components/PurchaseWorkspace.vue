<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, onActivated, onDeactivated, nextTick, ref, watch } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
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
import type { PurchaseOrder, PurchaseRecord } from '../types'

const toast = useToast()
/* 编辑控制业务维护；付款、退款另需独立授权（后端同样校验）。 */
const { canEditPurchase, canPayPurchase } = usePermissions()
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

// ─── 备货型采购单 Tab ──────────────────────────────────────────────────
// 直发型（现有进货记录）和备货型是两种业务，共用同一张表但视图完全分开。
type PurchaseTab = 'direct' | 'orders'
const PURCHASE_TAB_STORAGE_KEY = 'purchase.activeTab'
const PURCHASE_TABS: PageTab<PurchaseTab>[] = [
  { value: 'direct', label: '调货记录' },
  { value: 'orders', label: '采购单' },
]
const TAB_DESC: Record<PurchaseTab, string> = {
  direct: '随到随录的调货，审核入库后计入库存',
  orders: '一次向供货商开单多个编号，货存在供货商处分批提回',
}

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

/* 页头「导出 Excel」：调货记录页签导出调货记录（勾选了就只导已选），采购单页签导出采购单明细 */
const exportBusy = computed(() => (activeTab.value === 'direct' ? exporting.value : orderExporting.value))
const exportTitle = computed(() => (activeTab.value === 'direct'
  ? (selected.value.length ? `导出已勾选的 ${selected.value.length} 条调货记录` : '按当前筛选导出调货记录')
  : '按当前筛选导出已开单采购单的明细，草稿不导出'))
function exportCurrentTab() {
  if (activeTab.value === 'direct') void exportExcel()
  else void exportOrderItems()
}

async function onPurchaseShortcut(e: KeyboardEvent) {
  // 录入区两个 Tab 下都在，所以 F1/F2 只按弹窗屏蔽，不按 Tab 屏蔽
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

const route = useRoute()
const router = useRouter()
const recordsTable = ref<InstanceType<typeof PurchaseRecordsTable> | null>(null)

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

  void router.replace({
    query: {
      ...route.query,
      tab: undefined,
      supplierId: undefined,
      payStatus: undefined,
      qtyDirection: undefined,
      pickState: undefined,
      search: undefined,
    },
  })
  return { appliedDirect, appliedOrders }
}

onMounted(() => {
  enablePurchaseShortcut()
  applyRouteFilterQuery()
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
  void openFromRoute()
})

onActivated(() => {
  enablePurchaseShortcut()
  const { appliedDirect, appliedOrders } = applyRouteFilterQuery()
  if (appliedDirect) applyFilters()
  if (appliedOrders) {
    ordersLoadedOnce.value = true
    applyOrderFilters()
  }
  focusCodeInput()
  void openFromRoute()
})

/*
 * 从别的页面带着 ?edit=<进货记录 id> 或 ?view=<进货记录 id> 跳过来时，直接打开那条记录：
 * · ?view=<id>（采购分析看板下钻）：所有有查看权限的账号都能看，调货记录弹只读详情抽屉，采购单跳采购单详情；
 * · ?edit=<id>（采购入库待审核「到进货记录修改」）：需编辑权限，调货记录进入顶部编辑区。
 * 页面被 KeepAlive 缓存时首次进入也会触发 onActivated，没缓存时只有 onMounted，
 * 两个都挂上，用 deepLinkBusy 防止同一次跳转处理两遍。
 */
let deepLinkBusy = false
async function openFromRoute() {
  const viewId = Number(route.query.view)
  if (viewId > 0 && !deepLinkBusy) {
    deepLinkBusy = true
    try {
      void router.replace({ query: { ...route.query, view: undefined } })
      const record = await getPurchaseRecord(viewId)
      if (record.orderId) {
        await router.push(`/purchase/orders/${record.orderId}`)
      } else {
        activeTab.value = 'direct'
        await nextTick()
        recordsTable.value?.openDetails(record)
      }
    } catch (error) {
      showToast({ severity: 'error', summary: '打不开这条进货记录', detail: error instanceof Error ? error.message : String(error), life: 4000 })
    } finally {
      deepLinkBusy = false
    }
    return
  }

  const id = Number(route.query.edit)
  if (!(id > 0) || deepLinkBusy) return
  if (!canEditPurchase.value) {
    void router.replace({ query: { ...route.query, edit: undefined } })
    showToast({ severity: 'warn', summary: '没有编辑进货的权限', detail: '只能查看进货记录' })
    return
  }
  deepLinkBusy = true
  try {
    void router.replace({ query: { ...route.query, edit: undefined } })
    const record = await getPurchaseRecord(id)
    if (record.orderId) {
      await router.push(`/purchase/orders/${record.orderId}`)
    } else {
      activeTab.value = 'direct'
      openEdit(record)
    }
  } catch (error) {
    showToast({ severity: 'error', summary: '打不开这条进货记录', detail: error instanceof Error ? error.message : String(error), life: 4000 })
  } finally {
    deepLinkBusy = false
  }
}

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
  applyFilters()
  if (ordersLoadedOnce.value) applyOrderFilters()
  else void loadOrderStats()
})

onDeactivated(disablePurchaseShortcut)
onBeforeUnmount(disablePurchaseShortcut)
</script>

<template>
  <div class="sk-page is-scroll" role="main" aria-label="进货管理工作台">
    <!-- ── 1. 标题 + 动作：导出跟着当前页签导出对应列表；新建采购单两个页签下都在 ── -->
    <header class="sk-bar" role="region" aria-label="进货管理">
      <div class="sk-heading">
        <div class="sk-title"><h1>进货管理</h1></div>
        <p class="sk-desc">{{ TAB_DESC[activeTab] }}</p>
      </div>
      <div class="sk-spacer" />
      <div class="sk-actions">
        <Button
          size="small" severity="secondary" outlined
          title="查看采购分析看板（调货 + 采购单 + 运费分摊）"
          @click="router.push({ path: '/analytics', query: { tab: 'purchase' } })"
        >
          <FluentIcon name="chart" :size="14" />
          <span>采购分析</span>
        </Button>
        <Button
          size="small" severity="secondary" outlined
          :disabled="exportBusy || (activeTab === 'direct' && total === 0)" :aria-busy="exportBusy"
          :title="exportTitle" @click="exportCurrentTab"
        >
          <FluentIcon :name="exportBusy ? 'sync' : 'document-table'" :size="14" :class="{ spin: exportBusy }" />
          <span>导出 Excel</span>
        </Button>
        <Button v-if="canEditPurchase" size="small" title="一次向供货商开单多个编号，货可分批提取" @click="createOrder">
          <FluentIcon name="add" :size="14" />
          <span>新建采购单</span>
        </Button>
      </div>
    </header>

    <!-- 指标卡随页签换口径：直发看进货额 / 付款，备货看未提货量 -->
    <PurchaseSummaryMetrics v-if="activeTab === 'direct'" :stats="stats" :records="records" :filters="filters" />
    <PurchaseOrderMetrics v-else :stats="orderStats" />

    <!-- 录入区常驻：直发单行录入是高频动作，两个页签下都在；备货走「新建采购单」单据页 -->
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
      @save="doSave"
      @reset="resetForm"
    />

    <!-- ── 2. 页签 + 过滤栏 + 表格：页签只切换下面的筛选和列表，上面的指标、录入区常驻 ── -->
    <div class="pw-tabs">
      <PageTabs v-model="activeTab" :tabs="PURCHASE_TABS" aria-label="进货业务类型" />
    </div>

    <template v-if="activeTab === 'direct'">
      <PurchaseFilterPanel
        :filters="filters"
        :suppliers="suppliers"
        @apply="applyFilters"
        @reset="resetFilters"
      />

      <PurchaseRecordsTable
        ref="recordsTable"
        v-model:selected="selected"
        :records="records"
        :loading="loading"
        :total="total"
        :page="page"
        :page-size="pageSize"
        :total-qty="totalQty"
        :total-sub="totalSub"
        :format-spec-display="formatSpecDisplay"
        :describe-conversion="describeRow"
        :format-signed-number="formatSignedNumber"
        :copy-purchase-cell="copyPurchaseCell"
        :readonly="!canEditPurchase"
        :payment-readonly="!canPayPurchase"
        @row-contextmenu="onPurchaseRowContextMenu"
        @cycle-pay="onCyclePay"
        @edit="openEdit"
        @remove="removeRecord"
        @page="onPageChange"
        @page-size="onPageSizeChange"
        @copy-selected="() => openPurchaseCopyDialog()"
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
        @open="openOrderDoc"
        @page="onOrderPageChange"
        @page-size="onOrderPageSizeChange"
        @refresh="loadOrders(true)"
      />
    </template>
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

<style scoped src="./stock/stock-page.css"></style>
<style scoped>
/* 录入卡常驻在上面，列表卡片至少留出 10 行左右的高度，屏幕矮时整页滚动 */
.sk-page > .sk-card:not(.pe-panel) { min-height: 480px; }
/* 页签条：下划线压在这条分隔线上，紧贴下面的过滤栏 */
.pw-tabs { flex: none; margin-bottom: -4px; border-bottom: 1px solid var(--fui-stroke-2); }
</style>
