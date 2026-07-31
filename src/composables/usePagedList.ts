import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import type { PagedResult } from '../types'

function hasMeaningfulFilterValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  return true
}

export interface UsePagedListOptions<T, F extends object> {
  load: (params: F & { page: number; pageSize: number }) => Promise<PagedResult<T>>
  defaultFilters: () => F
  defaultPageSize?: number
}

export function usePagedList<T, F extends object>(options: UsePagedListOptions<T, F>) {
  const rows = ref<T[]>([]) as Ref<T[]>
  const total = ref(0)
  const page = ref(1)
  const pageSize = ref(options.defaultPageSize ?? 50)
  const loading = ref(false)
  const refreshing = ref(false)
  const loaded = ref(false)
  const filters = ref(options.defaultFilters()) as Ref<F>

  const resultFrom = computed(() => total.value === 0 ? 0 : (page.value - 1) * pageSize.value + 1)
  const resultTo = computed(() => Math.min(page.value * pageSize.value, total.value))
  const hasFilters = computed(() => Object.values(filters.value as Record<string, unknown>).some(hasMeaningfulFilterValue))

  async function reload(reloadOptions: { silent?: boolean } | Event = {}) {
    const silent = !(reloadOptions instanceof Event) && reloadOptions.silent === true && loaded.value
    if (silent) refreshing.value = true
    else loading.value = true
    try {
      const result = await options.load({ ...filters.value, page: page.value, pageSize: pageSize.value })
      rows.value = result.rows
      total.value = result.total
      page.value = result.page || page.value
      pageSize.value = result.pageSize || pageSize.value
      return result
    } finally {
      loading.value = false
      refreshing.value = false
      loaded.value = true
    }
  }

  async function applyFilters() {
    page.value = 1
    await reload()
  }

  async function resetFilters() {
    filters.value = options.defaultFilters()
    page.value = 1
    await reload()
  }

  async function onPageChange(nextPage: number) {
    page.value = nextPage
    await reload()
  }

  async function onPageSizeChange(nextPageSize: number) {
    pageSize.value = nextPageSize
    page.value = 1
    await reload()
  }

  return {
    rows,
    total,
    page,
    pageSize,
    loading,
    refreshing,
    loaded,
    filters,
    resultFrom,
    resultTo,
    hasFilters,
    reload,
    applyFilters,
    resetFilters,
    onPageChange,
    onPageSizeChange,
  }
}
