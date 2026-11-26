import { computed, reactive, ref } from 'vue'
import type { ToastMessageOptions } from 'primevue/toast'
import { getPurchaseOrderStats, getPurchaseOrders } from '../../services/purchaseOrderService'
import { errMsg } from '../../utils/errors'
import type {
  PayStatus,
  PickState,
  PurchaseOrder,
  PurchaseOrderFilters,
  PurchaseOrderStats,
  PurchaseOrderStatus,
  Supplier,
} from '../../types'

export type PurchaseOrderFilterState = {
  dateFrom: Date | null
  dateTo: Date | null
  search: string
  supplierId: number | null
  payStatus: PayStatus | null
  pickState: PickState | null
  /** 只看草稿时是 DRAFT；和 pickState 互斥（提货状态只对已开单有意义） */
  status: PurchaseOrderStatus | null
}

type Options = {
  formatDate: (date: Date) => string
  showToast: (message: ToastMessageOptions) => void
}

/**
 * 采购单列表 + 顶部指标。2026-10-11 起新建、编辑、提货、付款都在采购单据页（PurchaseOrderDocView），
 * 这里只管列表的筛选、分页和刷新。
 */
export function usePurchaseOrders({ formatDate, showToast }: Options) {
  const orders = ref<PurchaseOrder[]>([])
  const stats = ref<PurchaseOrderStats | null>(null)
  const total = ref(0)
  const page = ref(1)
  const pageSize = ref(25)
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
    status: null,
  })

  const selectedSupplier = ref<Supplier | null>(null)

  function buildFilters(targetPage = page.value, targetPageSize = pageSize.value): PurchaseOrderFilters {
    const clean: PurchaseOrderFilters = { page: targetPage, pageSize: targetPageSize }
    if (filters.dateFrom) clean.dateFrom = formatDate(filters.dateFrom)
    if (filters.dateTo) clean.dateTo = formatDate(filters.dateTo)
    if (filters.supplierId != null) clean.supplierId = filters.supplierId
    if (filters.payStatus != null) clean.payStatus = filters.payStatus
    if (filters.pickState != null) clean.pickState = filters.pickState
    if (filters.status != null) clean.status = filters.status
    if (filters.search.trim()) clean.search = filters.search.trim()
    return clean
  }

  let listVersion = 0
  let statsVersion = 0

  async function loadOrders(silent = false) {
    const version = ++listVersion
    const statsRequest = ++statsVersion
    const showLoading = !silent || !ordersLoaded.value
    if (showLoading) loading.value = true
    try {
      const payload = buildFilters()
      const [result, nextStats] = await Promise.all([
        getPurchaseOrders(payload),
        getPurchaseOrderStats(payload),
      ])
      if (version !== listVersion) return
      orders.value = result.rows
      total.value = result.total
      if (statsRequest === statsVersion) stats.value = nextStats
      ordersLoaded.value = true
    } catch (error) {
      if (version !== listVersion) return
      showToast({ severity: 'error', summary: '采购单加载失败', detail: errMsg(error), life: 4000 })
    } finally {
      if (version === listVersion) loading.value = false
    }
  }

  /** 只刷指标，不拉列表。直发 Tab 下也要用它把「未提 N」角标算出来。 */
  async function loadStats() {
    const version = ++statsVersion
    try {
      const nextStats = await getPurchaseOrderStats(buildFilters())
      if (version === statsVersion) stats.value = nextStats
    } catch (error) {
      if (version === statsVersion) showToast({ severity: 'error', summary: '采购统计加载失败', detail: errMsg(error) })
    }
  }

  function applyFilters() {
    page.value = 1
    void loadOrders()
  }

  /** 状态快选：草稿 / 未提完 / 已提完 / 全部 */
  function setStateFilter(value: 'draft' | PickState | null) {
    filters.status = value === 'draft' ? 'DRAFT' : null
    filters.pickState = value === 'draft' ? null : value
    applyFilters()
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
    filters.status = null
    filters.search = ''
    selectedSupplier.value = null
    page.value = 1
    void loadOrders()
  }

  const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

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
    buildFilters,
    loadOrders,
    loadStats,
    applyFilters,
    setStateFilter,
    onPageChange,
    onPageSizeChange,
    resetFilters,
  }
}
