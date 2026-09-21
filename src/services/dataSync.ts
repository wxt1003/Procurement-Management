import { reactive } from 'vue'
import { API_CLIENT_ID, getApiBaseUrl } from './api'
import { getAuthToken } from './authSession'

export type DataSyncTopic =
  | 'all'
  | 'account'
  | 'attendance'
  | 'deposits'
  | 'debt-customers'
  | 'debt-ledgers'
  | 'goods'
  | 'logs'
  | 'purchases'
  | 'quotes'
  | 'settings'
  | 'stock'
  | 'suppliers'
  | 'todos'

export interface DataChangeEvent {
  revision: number
  topics: DataSyncTopic[]
  affectedDates?: string[]
  accountSyncKeys?: string[]
  depositIds?: number[]
  sourceClientId?: string
  databaseGeneration?: string
  changedAt: string
}

type DataChangeListener = (event: DataChangeEvent) => void

export const dataSyncState = reactive({
  started: false,
  connected: false,
  revision: 0,
  databaseGeneration: '',
  refreshingCount: 0,
})

const listeners = new Map<DataSyncTopic, Set<DataChangeListener>>()
let eventSource: EventSource | null = null
const DATA_SYNC_SEQUENCE_KEY = 'procurement:data-sync-sequence'
const DATABASE_GENERATION_KEY = 'procurement:database-generation'

export function startDataSync() {
  if (eventSource || typeof EventSource === 'undefined') return
  const token = getAuthToken()
  if (!token) {
    dataSyncState.started = false
    dataSyncState.connected = false
    return
  }
  dataSyncState.started = true
  const lastSequence = readStoredSequence()
  const url = `${getApiBaseUrl()}/api/events?clientId=${encodeURIComponent(API_CLIENT_ID)}&lastSequence=${lastSequence}&token=${encodeURIComponent(token)}`
  const source = new EventSource(url)
  eventSource = source

  source.addEventListener('connected', event => {
    dataSyncState.connected = true
    const payload = parseEvent(event)
    const serverRevision = payload && typeof payload.revision === 'number' ? payload.revision : 0
    const generationChanged = observeDatabaseGeneration(payload?.databaseGeneration)
    const requiresFullRefresh = payload?.requiresFullRefresh === true
    if (generationChanged || requiresFullRefresh) {
      dataSyncState.revision = serverRevision
      localStorage.setItem(DATA_SYNC_SEQUENCE_KEY, String(serverRevision))
      notifyListeners({
        revision: serverRevision,
        topics: ['all'],
        databaseGeneration: dataSyncState.databaseGeneration,
        changedAt: new Date().toISOString(),
      })
    } else {
      dataSyncState.revision = readStoredSequence()
    }
  })
  source.addEventListener('change', event => {
    const payload = parseEvent(event) as DataChangeEvent | null
    if (!payload || !Array.isArray(payload.topics)) return
    dataSyncState.connected = true
    const revision = Number(payload.revision) || 0
    const previousRevision = readStoredSequence()
    dataSyncState.revision = revision
    localStorage.setItem(DATA_SYNC_SEQUENCE_KEY, String(revision))
    if (observeDatabaseGeneration(payload.databaseGeneration)) {
      notifyListeners({
        revision: dataSyncState.revision,
        topics: ['all'],
        databaseGeneration: dataSyncState.databaseGeneration,
        changedAt: new Date().toISOString(),
      })
      return
    }
    if (previousRevision > 0 && revision !== previousRevision + 1) {
      notifyListeners({
        revision,
        topics: ['all'],
        databaseGeneration: dataSyncState.databaseGeneration,
        changedAt: new Date().toISOString(),
      })
      return
    }
    if (payload.sourceClientId && payload.sourceClientId === API_CLIENT_ID) return
    notifyListeners(payload)
  })
  source.onopen = () => { dataSyncState.connected = true }
  source.onerror = () => { dataSyncState.connected = false }
}

export function stopDataSync() {
  eventSource?.close()
  eventSource = null
  dataSyncState.connected = false
  dataSyncState.started = false
}

export function restartDataSync() {
  stopDataSync()
  startDataSync()
}

function notifyListeners(payload: DataChangeEvent) {
  const notified = new Set<DataChangeListener>()
  const topicSets = payload.topics.includes('all')
    ? Array.from(listeners.values())
    : [...payload.topics, 'all' as const].map(topic => listeners.get(topic) ?? new Set<DataChangeListener>())
  for (const topicListeners of topicSets) {
    for (const listener of topicListeners) {
      if (notified.has(listener)) continue
      notified.add(listener)
      listener(payload)
    }
  }
}

export function subscribeDataChanges(topics: DataSyncTopic[], listener: DataChangeListener) {
  startDataSync()
  for (const topic of topics) {
    const topicListeners = listeners.get(topic) ?? new Set<DataChangeListener>()
    topicListeners.add(listener)
    listeners.set(topic, topicListeners)
  }
  return () => {
    for (const topic of topics) {
      const topicListeners = listeners.get(topic)
      topicListeners?.delete(listener)
      if (topicListeners?.size === 0) listeners.delete(topic)
    }
  }
}

function parseEvent(event: Event) {
  try {
    return JSON.parse((event as MessageEvent<string>).data) as Record<string, unknown>
  } catch {
    return null
  }
}

function readStoredSequence() {
  const value = Number(localStorage.getItem(DATA_SYNC_SEQUENCE_KEY) ?? 0)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

function observeDatabaseGeneration(value: unknown) {
  const generation = String(value ?? '').trim()
  if (!generation) return false
  const previous = localStorage.getItem(DATABASE_GENERATION_KEY) ?? ''
  dataSyncState.databaseGeneration = generation
  localStorage.setItem(DATABASE_GENERATION_KEY, generation)
  if (!previous || previous === generation) return false
  localStorage.setItem(DATA_SYNC_SEQUENCE_KEY, '0')
  dataSyncState.revision = 0
  return true
}
