import assert from 'node:assert/strict'

const local = new Map<string, string>(), session = new Map<string, string>()
const storage = (map: Map<string, string>) => ({
  getItem: (key: string) => map.get(key) ?? null,
  setItem: (key: string, value: string) => { map.set(key, value) },
  removeItem: (key: string) => { map.delete(key) },
})
Object.assign(globalThis, {
  localStorage: storage(local), sessionStorage: storage(session),
  window: { location: { search: '', hash: '#/print-only' }, localStorage: storage(local) },
})

async function main() {
  local.set('procurement:print-only-mode', '1')
  const { isPrintOnlyMode, setPrintOnlyMode, printOnlyRedirect } = await import('./printOnlyMode')
  assert.equal(isPrintOnlyMode.value, true)
  assert.equal(printOnlyRedirect('/'), '/print-only') // Reopening starts at the root, without a login session.
  assert.equal(printOnlyRedirect('/setup'), '/print-only')
  assert.equal(printOnlyRedirect('/sales-orders/new'), '/print-only')
  assert.equal(printOnlyRedirect('/login'), '/print-only')
  assert.equal(printOnlyRedirect('/print-only'), null)
  const api = await import('./api')
  let requests = 0
  globalThis.fetch = async () => { requests++; throw new Error('unexpected fetch') }
  for (const call of [() => api.apiGet('/api/customers'), () => api.apiPost('/api/sales-orders', { code: 'PRIVATE' }), () => api.apiPut('/api/settings', {}), () => api.apiPatch('/api/sales-orders/1', {}), () => api.apiDelete('/api/sales-orders/1')]) {
    await assert.rejects(call, (e: unknown) => e instanceof api.ApiError && e.code === 'PRINT_ONLY_MODE')
  }
  assert.equal(requests, 0)
  assert.deepEqual([...local], [['procurement:print-only-mode', '1']])
  setPrintOnlyMode(false)
  assert.equal(printOnlyRedirect('/print-only'), '/login')
  assert.equal(printOnlyRedirect('/sales-orders/new'), null)

  // A pending health lookup must not let a write reach the transport after entry.
  let finishHealth!: (response: Response) => void
  globalThis.fetch = async () => { requests++; return new Promise<Response>(resolve => { finishHealth = resolve }) }
  const pending = api.apiPost('/api/sales-orders', { code: 'PRIVATE' })
  setPrintOnlyMode(true)
  finishHealth(new Response(JSON.stringify({ ok: true, data: { databaseGeneration: 'test' } })))
  await assert.rejects(pending, (e: unknown) => e instanceof api.ApiError && e.code === 'PRINT_ONLY_MODE')
  assert.equal(requests, 1)
  setPrintOnlyMode(false)
  assert.equal(local.has('procurement:print-only-mode'), false)
  console.log('printOnlyMode: restored flag, route lock and API transport isolation passed')
}
void main().catch(error => { console.error(error); process.exitCode = 1 })
