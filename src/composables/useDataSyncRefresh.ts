import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue'
import { dataSyncState, subscribeDataChanges, type DataChangeEvent, type DataSyncTopic } from '../services/dataSync'

interface DataSyncRefreshOptions {
  staleTime?: number
  debounceMs?: number
  canRefresh?: () => boolean
  includeOwnWrites?: boolean
  onChange?: (event: DataChangeEvent) => boolean | void
}

export function useDataSyncRefresh(
  topics: DataSyncTopic[],
  refresh: () => Promise<unknown>,
  options: DataSyncRefreshOptions = {},
) {
  const refreshing = ref(false)
  const staleTime = options.staleTime ?? 10_000
  const debounceMs = options.debounceMs ?? 180
  let active = false
  let dirty = false
  let lastSyncedAt = Date.now()
  let refreshPromise: Promise<void> | null = null
  let refreshTimer: ReturnType<typeof setTimeout> | null = null
  let changeVersion = 0

  async function runRefresh() {
    if (refreshPromise) return refreshPromise
    if (options.canRefresh && !options.canRefresh()) return
    const startedAtVersion = changeVersion
    refreshing.value = true
    dataSyncState.refreshingCount += 1
    refreshPromise = Promise.resolve(refresh())
      .then(() => {
        dirty = changeVersion !== startedAtVersion
        lastSyncedAt = Date.now()
      })
      .catch(() => {
        dirty = true
      })
      .finally(() => {
        refreshing.value = false
        dataSyncState.refreshingCount = Math.max(0, dataSyncState.refreshingCount - 1)
        refreshPromise = null
        if (dirty) refreshIfNeeded(true)
      })
    return refreshPromise
  }

  function refreshIfNeeded(force = false) {
    if (!active) return
    if (!force && !dirty && Date.now() - lastSyncedAt < staleTime) return
    if (options.canRefresh && !options.canRefresh()) return
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      refreshTimer = null
      void runRefresh()
    }, debounceMs)
  }

  function markSynced() {
    dirty = false
    lastSyncedAt = Date.now()
  }

  const unsubscribe = subscribeDataChanges(topics, event => {
    if (options.onChange?.(event) === false) return
    changeVersion += 1
    dirty = true
    refreshIfNeeded(true)
  }, options.includeOwnWrites)

  function handleVisibilityOrFocus() {
    if (document.visibilityState === 'visible') refreshIfNeeded()
  }

  onMounted(() => {
    active = true
    lastSyncedAt = Date.now()
    window.addEventListener('focus', handleVisibilityOrFocus)
    document.addEventListener('visibilitychange', handleVisibilityOrFocus)
  })
  onActivated(() => {
    active = true
    refreshIfNeeded()
  })
  onDeactivated(() => { active = false })
  onBeforeUnmount(() => {
    active = false
    unsubscribe()
    if (refreshTimer) clearTimeout(refreshTimer)
    window.removeEventListener('focus', handleVisibilityOrFocus)
    document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
  })

  return { refreshing, refreshIfNeeded, markSynced }
}
