import { reactive } from 'vue'
import { API_CLIENT_ID, getApiBaseUrl } from './api'
import { getAuthToken } from './authSession'
import { getCurrentStoreId, storeScopedKey } from './storeSession'
import { readStorage, writeStorage } from '../utils/safeStorage'
import { subscribeLocalReceiptChanges } from './localReceiptChanges'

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
  receiptLedgerIds?: number[]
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
const ownWriteListeners = new WeakSet<DataChangeListener>()
let eventSource: EventSource | null = null
/*
 * 同步序号、库版本都是「某个库」的状态：多门店后每个门店一个库，本地键按门店分开（storeScopedKey），
 * 否则在两个门店之间切换会互相覆盖，造成多余的全量刷新或漏刷新。
 */
const sequenceKey = () => storeScopedKey('procurement:data-sync-sequence')
const generationKey = () => storeScopedKey('procurement:database-generation')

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
  // EventSource 不能带请求头，门店走查询参数
  const storeId = getCurrentStoreId()
  const url = `${getApiBaseUrl()}/api/events?clientId=${encodeURIComponent(API_CLIENT_ID)}&lastSequence=${lastSequence}&token=${encodeURIComponent(token)}${storeId ? `&storeId=${storeId}` : ''}`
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
      writeStorage(sequenceKey(), String(serverRevision))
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
    writeStorage(sequenceKey(), String(revision))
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
    notifyListeners(payload, payload.sourceClientId === API_CLIENT_ID)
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

function notifyListeners(payload: DataChangeEvent, ownWrite = false) {
  const notified = new Set<DataChangeListener>()
  const topicSets = payload.topics.includes('all')
    ? Array.from(listeners.values())
    : [...payload.topics, 'all' as const].map(topic => listeners.get(topic) ?? new Set<DataChangeListener>())
  for (const topicListeners of topicSets) {
    for (const listener of topicListeners) {
      if (notified.has(listener) || (ownWrite && !ownWriteListeners.has(listener))) continue
      notified.add(listener)
      listener(payload)
    }
  }
}

export function notifyLocalStockChange() {
  notifyListeners({ revision: dataSyncState.revision, topics: ['stock'], changedAt: new Date().toISOString() })
}

subscribeLocalReceiptChanges(change => notifyListeners({
  revision: dataSyncState.revision,
  topics: ['account', 'debt-ledgers', 'debt-customers'],
  affectedDates: change.affectedDates,
  accountSyncKeys: change.accountSyncKeys,
  receiptLedgerIds: change.ledgerIds,
  changedAt: new Date().toISOString(),
}))

export function subscribeDataChanges(topics: DataSyncTopic[], listener: DataChangeListener, includeOwnWrites = false) {
  startDataSync()
  if (includeOwnWrites) ownWriteListeners.add(listener)
  for (const topic of topics) {
    const topicListeners = listeners.get(topic) ?? new Set<DataChangeListener>()
    topicListeners.add(listener)
    listeners.set(topic, topicListeners)
  }
  return () => {
    ownWriteListeners.delete(listener)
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
  const value = Number(readStorage(sequenceKey()) ?? 0)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

function observeDatabaseGeneration(value: unknown) {
  const generation = String(value ?? '').trim()
  if (!generation) return false
  const previous = readStorage(generationKey()) ?? ''
  dataSyncState.databaseGeneration = generation
  writeStorage(generationKey(), generation)
  if (!previous || previous === generation) return false
  writeStorage(sequenceKey(), '0')
  dataSyncState.revision = 0
  return true
}
