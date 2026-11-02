import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import type { PagedResult } from '../types'
import { LatestRequestGuard } from '../utils/asyncCoordination'

function hasMeaningfulFilterValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  return true
}

export interface UsePagedListOptions<T, F extends object, R extends PagedResult<T> = PagedResult<T>> {
  load: (params: F & { page: number; pageSize: number }) => Promise<R>
  defaultFilters: () => F
  defaultPageSize?: number
  /** 仅接受最后一次请求的附加数据，与 rows 同步提交。 */
  onLoaded?: (result: R) => void
  onError?: (error: unknown) => void
}

export function usePagedList<T, F extends object, R extends PagedResult<T> = PagedResult<T>>(options: UsePagedListOptions<T, F, R>) {
  const rows = ref<T[]>([]) as Ref<T[]>
  const total = ref(0)
  const page = ref(1)
  const pageSize = ref(options.defaultPageSize ?? 50)
  const loading = ref(false)
  const refreshing = ref(false)
  const loaded = ref(false)
  const error = ref<unknown>(null)
  const requests = new LatestRequestGuard()
  const filters = ref(options.defaultFilters()) as Ref<F>

  const resultFrom = computed(() => total.value === 0 ? 0 : (page.value - 1) * pageSize.value + 1)
  const resultTo = computed(() => Math.min(page.value * pageSize.value, total.value))
  const hasFilters = computed(() => Object.values(filters.value as Record<string, unknown>).some(hasMeaningfulFilterValue))

  async function reload(reloadOptions: { silent?: boolean } | Event = {}) {
    const request = requests.begin()
    const silent = !(reloadOptions instanceof Event) && reloadOptions.silent === true && loaded.value
    if (silent) refreshing.value = true
    else loading.value = true
    error.value = null
    try {
      const result = await options.load({ ...filters.value, page: page.value, pageSize: pageSize.value })
      if (!requests.isCurrent(request)) return
      rows.value = result.rows
      total.value = result.total
      page.value = result.page || page.value
      pageSize.value = result.pageSize || pageSize.value
      options.onLoaded?.(result)
      return result
    } catch (err) {
      if (!requests.isCurrent(request)) return
      error.value = err
      if (options.onError) options.onError(err)
      else throw err
    } finally {
      if (requests.isCurrent(request)) {
        loading.value = false
        refreshing.value = false
        loaded.value = true
      }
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
    error,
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
