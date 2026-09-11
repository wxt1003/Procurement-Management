import { computed, reactive, ref } from 'vue'
import type { ToastMessageOptions } from 'primevue/toast'
import {
  correctPurchaseOrderPayAmount,
  createPurchaseOrder,
  createPurchasePickup,
  deletePurchaseOrder,
  deletePurchasePickup,
  getPurchaseOrder,
  getPurchaseOrderStats,
  getPurchaseOrders,
  payPurchaseOrder,
  updatePurchaseOrder,
} from '../../services/purchaseOrderService'
import { errMsg } from '../../utils/errors'
import type {
  PayStatus,
  PickState,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseOrderDraft,
  PurchaseOrderFilters,
  PurchaseOrderItem,
  PurchaseOrderPayCorrectionDraft,
  PurchaseOrderPaymentDraft,
  PurchaseOrderStats,
  Supplier,
} from '../../types'

export type PurchaseOrderFilterState = {
  dateFrom: Date | null
  dateTo: Date | null
  search: string
  supplierId: number | null
  payStatus: PayStatus | null
  pickState: PickState | null
}

type Options = {
  formatDate: (date: Date) => string
  showToast: (message: ToastMessageOptions) => void
}

export function usePurchaseOrders({ formatDate, showToast }: Options) {
  const orders = ref<PurchaseOrder[]>([])
  const stats = ref<PurchaseOrderStats | null>(null)
  const total = ref(0)
  const page = ref(1)
  const pageSize = ref(20)
  const loading = ref(false)
  const ordersLoaded = ref(false)

  const filters = reactive<PurchaseOrderFilterState>({
    dateFrom: null,
    dateTo: null,
    search: '',
    supplierId: null,
    payStatus: null,
    // 默认只看还有货没提完的单——这是这个页面每天真正要回答的问题。
    pickState: 'pending',
  })

  const selectedSupplier = ref<Supplier | null>(null)

  /** 展开的单据 → 明细，避免每次折叠都重新拉一次。 */
  const expandedOrderId = ref<number | null>(null)
  const detailCache = ref<Record<number, PurchaseOrderDetail>>({})
  const detailLoading = ref(false)

  const formVisible = ref(false)
  const formEditing = ref<PurchaseOrderDetail | null>(null)
  const formSaving = ref(false)

  const pickupTarget = ref<PurchaseOrderItem | null>(null)
  const pickupSaving = ref(false)

  const paymentTarget = ref<PurchaseOrder | null>(null)
  const paymentSaving = ref(false)

  function buildFilters(targetPage = page.value, targetPageSize = pageSize.value): PurchaseOrderFilters {
    const clean: PurchaseOrderFilters = { page: targetPage, pageSize: targetPageSize }
    if (filters.dateFrom) clean.dateFrom = formatDate(filters.dateFrom)
    if (filters.dateTo) clean.dateTo = formatDate(filters.dateTo)
    if (filters.supplierId != null) clean.supplierId = filters.supplierId
    if (filters.payStatus != null) clean.payStatus = filters.payStatus
    if (filters.pickState != null) clean.pickState = filters.pickState
    if (filters.search.trim()) clean.search = filters.search.trim()
    return clean
  }

  async function loadOrders(silent = false) {
    const showLoading = !silent || !ordersLoaded.value
    if (showLoading) loading.value = true
    try {
      const payload = buildFilters()
      const [result, nextStats] = await Promise.all([
        getPurchaseOrders(payload),
        getPurchaseOrderStats(payload),
      ])
      orders.value = result.rows
      total.value = result.total
      stats.value = nextStats
      ordersLoaded.value = true
      // 列表刷新后缓存的明细可能已经过期，展开中的那张单重新拉一次。
      detailCache.value = {}
      if (expandedOrderId.value != null) await loadDetail(expandedOrderId.value)
    } catch (error) {
      showToast({ severity: 'error', summary: '采购单加载失败', detail: errMsg(error), life: 4000 })
    } finally {
      if (showLoading) loading.value = false
    }
  }

  /** 只刷指标，不拉列表。直发 Tab 下也要用它把「未提 N」角标算出来。 */
  async function loadStats() {
    stats.value = await getPurchaseOrderStats(buildFilters())
  }

  async function loadDetail(orderId: number) {
    detailLoading.value = true
    try {
      const detail = await getPurchaseOrder(orderId)
      detailCache.value = { ...detailCache.value, [orderId]: detail }
      syncPickupTarget(detail)
    } catch (error) {
      showToast({ severity: 'error', summary: '采购单明细加载失败', detail: errMsg(error), life: 4000 })
    } finally {
      detailLoading.value = false
    }
  }

  async function toggleExpand(order: PurchaseOrder) {
    if (expandedOrderId.value === order.id) {
      expandedOrderId.value = null
      return
    }
    expandedOrderId.value = order.id
    if (!detailCache.value[order.id]) await loadDetail(order.id)
  }

  /** 单据变更后就地刷新缓存与列表行，避免整页闪烁。 */
  function absorbDetail(detail: PurchaseOrderDetail) {
    detailCache.value = { ...detailCache.value, [detail.id]: detail }
    const index = orders.value.findIndex(order => order.id === detail.id)
    if (index >= 0) {
      const { items: _items, pickups: _pickups, ...summary } = detail
      orders.value.splice(index, 1, summary)
    }
    syncPickupTarget(detail)
  }

  /**
   * 提货弹窗开着的时候，拿新明细里的同一行把 target 换掉，
   * 否则撤销提货后弹窗里的剩余量会一直停在打开时的旧值。
   */
  function syncPickupTarget(detail: PurchaseOrderDetail) {
    const current = pickupTarget.value
    if (!current || current.orderId !== detail.id) return
    const fresh = detail.items.find(item => item.id === current.id)
    if (fresh) pickupTarget.value = fresh
  }

  function applyFilters() {
    page.value = 1
    void loadOrders()
  }

  function onPageChange(nextPage: number) {
    page.value = nextPage
    void loadOrders()
  }

  function onPageSizeChange(nextPageSize: number) {
    pageSize.value = nextPageSize
    page.value = 1
    void loadOrders()
  }

  function resetFilters() {
    filters.dateFrom = null
    filters.dateTo = null
    filters.supplierId = null
    filters.payStatus = null
    filters.pickState = 'pending'
    filters.search = ''
    selectedSupplier.value = null
    page.value = 1
    void loadOrders()
  }

  function openCreateForm() {
    formEditing.value = null
    formVisible.value = true
  }

  async function openEditForm(order: PurchaseOrder) {
    const detail = detailCache.value[order.id] ?? await getPurchaseOrder(order.id).catch(error => {
      showToast({ severity: 'error', summary: '采购单明细加载失败', detail: errMsg(error), life: 4000 })
      return null
    })
    if (!detail) return
    detailCache.value = { ...detailCache.value, [detail.id]: detail }
    formEditing.value = detail
    formVisible.value = true
  }

  function closeForm() {
    formVisible.value = false
    formEditing.value = null
  }

  async function saveOrder(draft: PurchaseOrderDraft) {
    formSaving.value = true
    try {
      const editingId = formEditing.value?.id
      const saved = editingId
        ? await updatePurchaseOrder(editingId, draft)
        : await createPurchaseOrder(draft)
      showToast({
        severity: 'success',
        summary: editingId ? '采购单已更新' : '采购单已创建',
        detail: `${saved.orderNo} · ${saved.itemCount} 个编号共 ${saved.totalQty}`,
      })
      closeForm()
      await loadOrders(true)
      expandedOrderId.value = saved.id
      absorbDetail(saved)
      return saved
    } catch (error) {
      showToast({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 5000 })
      return null
    } finally {
      formSaving.value = false
    }
  }

  function removeOrder(order: PurchaseOrder, confirmRemove: (order: PurchaseOrder) => Promise<boolean>) {
    return confirmRemove(order).then(async confirmed => {
      if (!confirmed) return
      try {
        await deletePurchaseOrder(order.id)
        if (expandedOrderId.value === order.id) expandedOrderId.value = null
        showToast({ severity: 'info', summary: '采购单已删除', detail: order.orderNo, life: 2500 })
        await loadOrders()
      } catch (error) {
        showToast({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 4000 })
      }
    })
  }

  function openPickup(item: PurchaseOrderItem) {
    pickupTarget.value = item
  }

  function closePickup() {
    pickupTarget.value = null
  }

  async function confirmPickup(payload: { qty: number; date: Date | string; remark: string }) {
    const target = pickupTarget.value
    if (!target) return
    pickupSaving.value = true
    try {
      const detail = await createPurchasePickup({
        recordId: target.id,
        date: payload.date instanceof Date ? formatDate(payload.date) : payload.date,
        qty: payload.qty,
        remark: payload.remark,
      })
      absorbDetail(detail)
      await loadStats()
      const updatedItem = detail.items.find(item => item.id === target.id)
      showToast({
        severity: 'success',
        summary: '提货已登记',
        detail: `${target.code} 本次提货 ${payload.qty}，剩余 ${updatedItem?.remainingQty ?? 0}`,
      })
      closePickup()
    } catch (error) {
      showToast({ severity: 'error', summary: '提货登记失败', detail: errMsg(error), life: 5000 })
    } finally {
      pickupSaving.value = false
    }
  }

  async function undoPickup(pickupId: number) {
    try {
      const detail = await deletePurchasePickup(pickupId)
      if (detail) absorbDetail(detail)
      await loadStats()
      showToast({ severity: 'info', summary: '提货记录已撤销', life: 2500 })
    } catch (error) {
      showToast({ severity: 'error', summary: '撤销失败', detail: errMsg(error), life: 4000 })
    }
  }

  function openPayment(order: PurchaseOrder) {
    paymentTarget.value = order
  }

  function closePayment() {
    paymentTarget.value = null
  }

  async function confirmPayment(payload: PurchaseOrderPaymentDraft) {
    const target = paymentTarget.value
    if (!target) return
    paymentSaving.value = true
    try {
      const detail = await payPurchaseOrder(target.id, payload)
      absorbDetail(detail)
      await loadStats()
      // 金额 0 是「只改付款方式/日期」，别报成付款登记
      const infoOnly = Number(payload.amount) === 0
      showToast({
        severity: 'success',
        summary: infoOnly ? '结算信息已更新' : detail.payStatus === 1 ? '本单已结清' : '付款已登记',
        detail: `${detail.orderNo} 累计已付 ¥${detail.payAmount.toLocaleString('zh-CN')}`,
      })
      closePayment()
    } catch (error) {
      showToast({ severity: 'error', summary: '付款登记失败', detail: errMsg(error), life: 5000 })
    } finally {
      paymentSaving.value = false
    }
  }

  /** 更正累计已付：改写金额而不是累加，所以单独走一条接口 */
  async function confirmPayCorrection(payload: PurchaseOrderPayCorrectionDraft) {
    const target = paymentTarget.value
    if (!target) return
    paymentSaving.value = true
    try {
      const detail = await correctPurchaseOrderPayAmount(target.id, payload)
      absorbDetail(detail)
      await loadStats()
      showToast({
        severity: 'success',
        summary: '累计已付已更正',
        detail: `${detail.orderNo} 累计已付 ¥${detail.payAmount.toLocaleString('zh-CN')}`,
      })
      closePayment()
    } catch (error) {
      showToast({ severity: 'error', summary: '更正失败', detail: errMsg(error), life: 5000 })
    } finally {
      paymentSaving.value = false
    }
  }

  const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))
  const expandedDetail = computed(() =>
    expandedOrderId.value == null ? null : detailCache.value[expandedOrderId.value] ?? null)

  return {
    orders,
    stats,
    total,
    page,
    pageSize,
    loading,
    filters,
    selectedSupplier,
    totalPages,
    expandedOrderId,
    expandedDetail,
    detailLoading,
    formVisible,
    formEditing,
    formSaving,
    pickupTarget,
    pickupSaving,
    paymentTarget,
    paymentSaving,
    loadOrders,
    loadStats,
    toggleExpand,
    applyFilters,
    onPageChange,
    onPageSizeChange,
    resetFilters,
    openCreateForm,
    openEditForm,
    closeForm,
    saveOrder,
    removeOrder,
    openPickup,
    closePickup,
    confirmPickup,
    undoPickup,
    openPayment,
    closePayment,
    confirmPayment,
    confirmPayCorrection,
  }
}
