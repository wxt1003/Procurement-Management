import assert from 'node:assert/strict'

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()
  get length() { return this.values.size }
  clear() { this.values.clear() }
  getItem(key: string) { return this.values.get(key) ?? null }
  key(index: number) { return Array.from(this.values.keys())[index] ?? null }
  removeItem(key: string) { this.values.delete(key) }
  setItem(key: string, value: string) { this.values.set(key, String(value)) }
}

type EventListener = (event: Event) => void

class FakeEventSource {
  static instances: FakeEventSource[] = []
  readonly url: string
  onopen: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  private readonly listeners = new Map<string, EventListener[]>()

  constructor(url: string | URL) {
    this.url = String(url)
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: EventListener) {
    const listeners = this.listeners.get(type) ?? []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  close() {}

  emit(type: string, payload: unknown) {
    const event = { data: JSON.stringify(payload) } as MessageEvent<string>
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

async function main() {
  const storage = new MemoryStorage()
  storage.setItem('procurement:auth-token', 'test-auth-token')
  Object.assign(globalThis, {
    localStorage: storage,
    sessionStorage: storage,
    window: { location: { search: '' }, localStorage: storage, sessionStorage: storage },
    EventSource: FakeEventSource,
  })

  const { API_CLIENT_ID, ApiError, apiGet, apiPost, getApiClientDiagnostics } = await import('./api')
  const { dataSyncState, stopDataSync, subscribeDataChanges } = await import('./dataSync')
  const received: Array<{ topics: string[], revision: number }> = []
  const unsubscribe = subscribeDataChanges(['account'], event => {
    received.push({ topics: event.topics, revision: event.revision })
  })
  const source = FakeEventSource.instances[0]
  assert.ok(source)
  assert.match(source.url, /lastSequence=0/)

  source.emit('connected', {
    revision: 5,
    databaseGeneration: 'generation-one',
    requiresFullRefresh: true,
  })
  assert.equal(storage.getItem('procurement:data-sync-sequence'), '5')
  assert.deepEqual(received.at(-1), { topics: ['all'], revision: 5 })

  source.emit('change', {
    revision: 6,
    topics: ['account'],
    sourceClientId: API_CLIENT_ID,
    databaseGeneration: 'generation-one',
    changedAt: new Date().toISOString(),
  })
  assert.equal(storage.getItem('procurement:data-sync-sequence'), '6')
  assert.equal(received.length, 1)

  source.emit('change', {
    revision: 7,
    topics: ['account'],
    sourceClientId: 'remote-client',
    databaseGeneration: 'generation-one',
    changedAt: new Date().toISOString(),
  })
  assert.deepEqual(received.at(-1), { topics: ['account'], revision: 7 })

  source.emit('change', {
    revision: 9,
    topics: ['account'],
    sourceClientId: 'remote-client',
    databaseGeneration: 'generation-one',
    changedAt: new Date().toISOString(),
  })
  assert.deepEqual(received.at(-1), { topics: ['all'], revision: 9 })
  assert.equal(dataSyncState.revision, 9)

  source.emit('change', {
    revision: 10,
    topics: ['account'],
    sourceClientId: 'remote-client',
    databaseGeneration: 'generation-two',
    changedAt: new Date().toISOString(),
  })
  assert.deepEqual(received.at(-1), { topics: ['all'], revision: 0 })
  assert.equal(dataSyncState.databaseGeneration, 'generation-two')
  assert.equal(dataSyncState.revision, 0)
  assert.equal(storage.getItem('procurement:data-sync-sequence'), '0')

  const originalFetch = globalThis.fetch
  const localEvents: Array<{ affectedDates?: string[]; receiptLedgerIds?: number[] }> = []
  const unsubscribeLocal = subscribeDataChanges(['debt-ledgers'], event => localEvents.push(event))
  globalThis.fetch = (async () => new Response(JSON.stringify({
    ok: true, data: {
      receiptChange: { ledgerIds: [5], affectedDates: ['2026-11-20', '2026-11-21'], accountSyncKeys: ['receipt-test'] },
    },
  }))) as typeof fetch
  await apiPost('/api/debt/transactions', { type: 'PAYMENT' })
  assert.deepEqual(localEvents.at(-1)?.affectedDates, ['2026-11-20', '2026-11-21'])
  assert.deepEqual(localEvents.at(-1)?.receiptLedgerIds, [5])
  assert.equal(storage.getItem('procurement:data-sync-sequence'), '0', '本机回执刷新不推进 SSE 序号')
  unsubscribeLocal()

  globalThis.fetch = (() => Promise.reject(new TypeError('模拟断网'))) as typeof fetch
  await assert.rejects(
    () => apiGet('/api/unreachable'),
    error => error instanceof ApiError
      && error.status === 0
      && error.code === 'NETWORK_ERROR'
      && (error.details as { requestId?: string } | undefined)?.requestId !== '',
  )
  globalThis.fetch = originalFetch
  const clientDiagnostic = getApiClientDiagnostics().at(-1)
  assert.equal(clientDiagnostic?.type, 'NETWORK_ERROR')
  assert.equal(clientDiagnostic?.method, 'GET')
  assert.equal(clientDiagnostic?.path, '/api/unreachable')

  unsubscribe()
  stopDataSync()
  console.log('数据同步序号与缺口恢复测试通过')
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
