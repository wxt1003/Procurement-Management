import { computed, reactive, ref } from 'vue'
import type { ToastMessageOptions } from 'primevue/toast'
import { getDashboardStats, getPurchaseRecords } from '../../services/purchaseService'
import type { PurchaseFilterState } from '../../domain/purchasePresentation'
import type { DashboardStats, PurchaseFilters, PurchaseRecord, Supplier } from '../../types'

type PurchaseListOptions = {
  formatDate: (date: Date) => string
  showToast: (message: ToastMessageOptions) => void
  loadSuppliers: () => Promise<Supplier[]>
}

export function usePurchaseList({ formatDate, showToast, loadSuppliers: fetchSuppliers }: PurchaseListOptions) {
  const records = ref<PurchaseRecord[]>([])
  const stats = ref<DashboardStats | null>(null)
  const total = ref(0)
  const page = ref(1)
  const pageSize = ref(25)
  const loading = ref(false)
  const recordsLoaded = ref(false)

  const filters = reactive<PurchaseFilterState>({
    dateFrom: null,
    dateTo: null,
    search: '',
    submitStatus: null,
    payStatus: null,
    supplierId: null,
    qtyDirection: null,
  })

  const suppliers = ref<Supplier[]>([])
  const selectedSupplier = ref<Supplier | null>(null)
  const supplierSuggestions = ref<Supplier[]>([])

  function searchSupplierFilter(event: { query: string }) {
    const query = event.query.trim().toLowerCase()
    if (!query) {
      supplierSuggestions.value = suppliers.value.slice(0, 50)
      return
    }
    supplierSuggestions.value = suppliers.value.filter(supplier =>
      supplier.name.toLowerCase().includes(query) ||
      (supplier.address || '').toLowerCase().includes(query) ||
      (supplier.phone || '').includes(query),
    ).slice(0, 50)
  }

  function buildRecordFilters(targetPage = page.value, targetPageSize = pageSize.value): PurchaseFilters {
    const clean: PurchaseFilters = { page: targetPage, pageSize: targetPageSize }
    if (filters.dateFrom) clean.dateFrom = formatDate(filters.dateFrom)
    if (filters.dateTo) clean.dateTo = formatDate(filters.dateTo)
    if (filters.submitStatus != null) clean.submitStatus = filters.submitStatus
    if (filters.payStatus != null) clean.payStatus = filters.payStatus
    if (filters.supplierId != null) clean.supplierId = filters.supplierId
    if (filters.qtyDirection != null) clean.qtyDirection = filters.qtyDirection
    if (filters.search.trim()) clean.search = filters.search.trim()
    return clean
  }

  let listVersion = 0

  async function loadRecords(silent = false) {
    const version = ++listVersion
    const showLoading = !silent || !recordsLoaded.value
    if (showLoading) loading.value = true
    try {
      const filterPayload = buildRecordFilters()
      const [result, nextStats] = await Promise.all([
        getPurchaseRecords(filterPayload),
        getDashboardStats(filterPayload),
      ])
      if (version !== listVersion) return
      records.value = result.rows
      total.value = result.total
      stats.value = nextStats
      recordsLoaded.value = true
    } catch (error) {
      if (version !== listVersion) return
      showToast({ severity: 'error', summary: 'Node API 连接异常', detail: error instanceof Error ? error.message : String(error), life: 4000 })
    } finally {
      if (version === listVersion) loading.value = false
    }
  }

  function applyFilters() {
    page.value = 1
    void loadRecords()
  }

  function onPageChange(nextPage: number) {
    page.value = nextPage
    void loadRecords()
  }

  function onPageSizeChange(nextPageSize: number) {
    pageSize.value = nextPageSize
    page.value = 1
    void loadRecords()
  }

  function resetFilters() {
    filters.dateFrom = null
    filters.dateTo = null
    filters.submitStatus = null
    filters.payStatus = null
    filters.supplierId = null
    filters.qtyDirection = null
    filters.search = ''
    selectedSupplier.value = null
    page.value = 1
    void loadRecords()
  }

  function onFilterSupplierSelect(event: { value: Supplier }) {
    filters.supplierId = event.value.id
    applyFilters()
  }

  function onFilterSupplierClear() {
    filters.supplierId = null
    selectedSupplier.value = null
    applyFilters()
  }

  async function loadSuppliers() {
    try {
      suppliers.value = await fetchSuppliers()
      supplierSuggestions.value = suppliers.value
    } catch {
      suppliers.value = []
      supplierSuggestions.value = []
    }
  }

  const totalQty = computed(() => records.value.reduce((sum, record) => sum + record.qty, 0))
  const totalSub = computed(() => records.value.reduce((sum, record) => sum + record.subtotal, 0))
  const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

  return {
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
  }
}
