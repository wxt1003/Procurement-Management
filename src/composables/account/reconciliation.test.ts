import assert from 'node:assert/strict'
import test from 'node:test'
import { createRenderer, nextTick, ref } from 'vue'
import type { AccountEntry, AccountEntryDraft } from '../../types'
import type { AccountEntriesSnapshot } from '../../services/accountService'
import type { ReconciliationRow } from '../../domain/accountReconciliation'

type Reconciliation = ReturnType<typeof import('./reconciliation')['createReconciliation']>
interface Draft {
  version: 1
  date: string
  generation: string
  baseline: AccountEntry[]
  rows: ReconciliationRow[]
  actuals: Record<string, number | null>
  method: string
  completed: Record<string, { signature: string, at: string }>
  request: Reconciliation['request']['value']
}
interface Command {
  date: string
  entries: AccountEntryDraft[]
  expectedDayRevision: number
  commandId: string
  expectedDatabaseGeneration: string
}

const date = '2026-11-13'
const generation = 'reconciliation-test-generation'
const draftKey = `account.reconciliation.v1.0.${date}`
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const entry = (syncKey: string, paymentMethod: string, amount: number, version = 1): AccountEntry => ({
  id: syncKey, syncKey, paymentMethod, amount, version, date, sortOrder: 0,
  entryType: '费用', direction: 'INCOME', subject: syncKey, remark: '',
})
const bank = entry('bank-entry', '银行', 100)
const cash = entry('cash-entry', '现金', 10)
const snapshot = (rows = [bank, cash], revision = 1): AccountEntriesSnapshot => ({ rows: clone(rows), revision, databaseGeneration: generation })
const row = (value: AccountEntry): ReconciliationRow => ({ entry: clone(value), checked: true, deleted: false })
const draft = (overrides: Partial<Draft> = {}): Draft => ({
  version: 1, date, generation, baseline: clone([bank, cash]), rows: [row(bank), row(cash)],
  actuals: { 银行: 100, 现金: 10 }, method: '银行', completed: {}, request: null, ...overrides,
})
const pendingRequest = (): NonNullable<Draft['request']> => ({
  entries: clone([bank, cash]), revision: 0, commandId: 'original-command', generation,
})
const storage = (values: Map<string, string>) => ({
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value) },
  removeItem: (key: string) => { values.delete(key) },
})
const renderer = createRenderer<object, object>({
  patchProp() {}, insert() {}, remove() {},
  createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  setText() {}, setElementText() {}, parentNode: () => null, nextSibling: () => null,
})

async function start(enabled: string[], savedDraft?: Draft, initial = snapshot()) {
  const local = new Map([['procurement:database-generation', generation]])
  if (savedDraft) local.set(draftKey, JSON.stringify(savedDraft))
  const localStore = storage(local)
  Object.assign(globalThis, {
    localStorage: localStore, sessionStorage: storage(new Map()),
    window: {
      localStorage: localStore, location: { search: '', hash: '#/account' },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    },
  })
  const backend: {
    current: AccountEntriesSnapshot
    receipt: AccountEntriesSnapshot | null
    balances: Record<string, number>
    failRead: boolean
    failBalances: boolean
    rejectWrite: boolean
    writes: Command[]
    reads: number
    onWrite?: () => void
  } = { current: clone(initial), receipt: null, balances: {}, failRead: false, failBalances: false, rejectWrite: false, writes: [], reads: 0 }
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const response = (data: unknown) => new Response(JSON.stringify({ ok: true, data }))
    if (url.pathname === '/api/account-entries' && !init?.method?.includes('PUT')) {
      backend.reads++
      if (backend.failRead) throw new Error('snapshot unavailable')
      return response(backend.current)
    }
    if (url.pathname === '/api/account-entries/payment-balances-before') {
      if (backend.failBalances) throw new Error('balances unavailable')
      return response(backend.balances)
    }
    if (url.pathname === '/api/account-entries/day' && init?.method === 'PUT') {
      const command = JSON.parse(String(init.body)) as Command
      backend.writes.push(command)
      if (backend.rejectWrite) return new Response(JSON.stringify({ ok: false, error: { code: 'CONFLICT', message: '版本冲突' } }), { status: 409 })
      const saved = backend.receipt ?? snapshot(command.entries.map((value, index) => ({
        ...value, id: value.syncKey!, version: 2, sortOrder: index,
      })), backend.current.revision + 1)
      if (!backend.receipt) backend.current = clone(saved)
      backend.onWrite?.()
      return response(saved)
    }
    throw new Error(`Unexpected request: ${init?.method} ${url.pathname}`)
  }
  // Import after installing the browser storage used by the real API client.
  const { createReconciliation } = await import('./reconciliation')
  let reconciliation!: Reconciliation
  const applied: AccountEntriesSnapshot[] = []
  const paymentMethods = ref(enabled)
  const app = renderer.createApp({ setup() {
    reconciliation = createReconciliation({
      activeDate: ref(date), readOnly: ref(false), paymentMethods, flush: async () => {},
      applySnapshot: value => { applied.push(clone(value)) }, onClose() {},
    })
    return () => null
  } })
  app.mount({})
  await reconciliation.open()
  assert.equal(reconciliation.visible.value, true)
  return { reconciliation, backend, paymentMethods, applied, local, stop: () => app.unmount() }
}

test('禁用账户的隐藏草稿不能随当前账户提交，草稿保留并可显式重新载入', async t => {
  const context = await start(['现金'], draft({ rows: [row({ ...bank, amount: 999 }), row(cash)] }))
  t.after(context.stop)
  const { reconciliation: state, backend, local } = context
  assert.equal(state.method.value, '现金')
  assert.deepEqual(state.methods.value, ['现金'])
  assert.deepEqual(state.blockedAccounts.value, ['银行'])
  assert.equal(await state.sync(), false)
  assert.equal(backend.writes.length, 0)
  assert.match(state.error.value, /未启用账户.*银行/)
  assert.equal(state.saveDraft(), true)
  assert.equal((JSON.parse(local.get(draftKey)!) as Draft).rows[0].entry.amount, 999)
  await state.open(false)
  assert.deepEqual(state.blockedAccounts.value, [])
  assert.equal(state.rows.value[0].entry.amount, 100)
})

test('跨账户改动必须同时检查原账户，重新启用后允许提交', async t => {
  const context = await start(['现金'], draft({ rows: [row({ ...bank, paymentMethod: '现金', amount: 999 }), row(cash)] }))
  t.after(context.stop)
  const { reconciliation: state, backend, paymentMethods } = context
  assert.equal(await state.sync(), false)
  assert.equal(backend.writes.length, 0)
  paymentMethods.value = ['现金', '银行']
  assert.deepEqual(state.blockedAccounts.value, [])
  assert.equal(await state.sync(), true)
  assert.equal(backend.writes[0].entries[0].amount, 999)
})

test('未修改的禁用账户历史流水不阻止启用账户同步', async t => {
  const context = await start(['现金'], draft())
  t.after(context.stop)
  const { reconciliation: state, backend } = context
  state.stage({ ...state.rows.value[1].entry, amount: 20 })
  assert.deepEqual(state.blockedAccounts.value, [])
  assert.equal(await state.sync(), true)
  assert.equal(backend.writes[0].entries.find(value => value.syncKey === bank.syncKey)?.amount, 100)
})

test('幂等重试读取最新数据，其他客户端改动必须重新核对且不能误报平账', async t => {
  const context = await start(['银行', '现金'], draft({ request: pendingRequest() }), snapshot([entry('bank-entry', '银行', 200, 3), cash], 3))
  t.after(context.stop)
  const { reconciliation: state, backend, applied } = context
  backend.receipt = { ...snapshot(), idempotentReplay: true }
  assert.equal(await state.sync(), true)
  assert.equal(backend.reads, 3, '打开、重试前检查和回执确认后分别读取')
  assert.equal(state.rows.value[0].entry.amount, 200)
  assert.equal(state.rows.value[0].checked, false)
  assert.equal(applied[applied.length - 1].rows[0].amount, 200)
  assert.equal(state.canFinish.value, false)
  assert.equal(state.completedAt.value, '')
  assert.equal(await state.finish(), false)
})

for (const failure of ['snapshot', 'balances'] as const) {
  test(`回执已确认但${failure}刷新失败时禁止平账，重试刷新不重复写入`, async t => {
    const context = await start(['银行', '现金'], draft({ request: pendingRequest() }))
    t.after(context.stop)
    const { reconciliation: state, backend, local, applied } = context
    backend.receipt = { ...snapshot(), idempotentReplay: true }
    backend.onWrite = () => { if (failure === 'snapshot') backend.failRead = true; else backend.failBalances = true }
    assert.equal(await state.sync(), false)
    assert.equal(state.request.value, null)
    assert.equal((JSON.parse(local.get(draftKey)!) as Draft).request, null)
    assert.equal(state.refreshRequired.value, true)
    assert.equal(state.locked.value, true)
    assert.equal(state.canFinish.value, false)
    assert.equal(state.completedAt.value, '')
    assert.equal(applied.length, 1, '不向每日流水应用旧回执')
    assert.match(state.error.value, /流水写入已确认/)
    backend.failRead = false
    backend.failBalances = false
    assert.equal(await state.sync(), true)
    assert.equal(backend.writes.length, 1)
    assert.equal(state.refreshRequired.value, false)
    assert.equal(state.locked.value, false)
    assert.equal(state.canFinish.value, true)
  })
}

test('没有启用账户时仍按原命令确认已发请求，随后可重新载入', async t => {
  const pending = pendingRequest()
  const context = await start([], draft({ request: pending }))
  t.after(context.stop)
  const { reconciliation: state, backend } = context
  backend.receipt = { ...snapshot(), idempotentReplay: true }
  assert.equal(state.method.value, '')
  assert.equal(await state.sync(), true)
  assert.deepEqual(backend.writes[0], {
    date, entries: pending.entries, expectedDayRevision: pending.revision,
    commandId: pending.commandId, expectedDatabaseGeneration: pending.generation,
  })
  assert.equal(state.request.value, null)
  assert.equal(state.locked.value, false)
  assert.equal(state.canFinish.value, false)
  assert.equal(state.completedAt.value, '')
  await state.open(false)
  assert.equal(state.visible.value, true)
})

test('没有启用账户时请求被服务端明确拒绝，应解除请求锁定并保留草稿', async t => {
  const context = await start([], draft({ request: pendingRequest(), rows: [row({ ...bank, amount: 999 }), row(cash)] }))
  t.after(context.stop)
  const { reconciliation: state, backend } = context
  backend.rejectWrite = true
  assert.equal(await state.sync(), false)
  assert.equal(backend.writes.length, 1)
  assert.equal(state.request.value, null)
  assert.equal(state.locked.value, false)
  assert.equal(state.rows.value[0].entry.amount, 999)
  assert.deepEqual(state.blockedAccounts.value, ['银行'])
  await state.open(false)
  assert.equal(state.rows.value[0].entry.amount, 100)
})

test('没有启用账户且没有已发请求时禁止新建同步命令', async t => {
  const context = await start([], draft())
  t.after(context.stop)
  assert.equal(await context.reconciliation.sync(), false)
  assert.equal(context.backend.writes.length, 0)
  assert.equal(context.reconciliation.canFinish.value, false)
  await nextTick()
})

test('行内补录未填完整时禁止同步，关闭再打开后仍保留草稿，补全后可同步', async t => {
  const context = await start(['银行', '现金'])
  t.after(context.stop)
  const { reconciliation: state, backend } = context
  state.stage({ ...entry('inline-draft', '银行', 0), subject: '补录运费' })
  assert.equal(state.incompleteRows.value.length, 1)
  assert.equal(await state.sync(), false)
  assert.equal(backend.writes.length, 0)
  assert.match(state.error.value, /补录流水未填完整/)
  assert.equal(state.close(), true)
  await state.open()
  const restored = state.rows.value.find(row => row.entry.syncKey === 'inline-draft')!
  assert.ok(restored)
  assert.equal(restored.entry.amount, 0)
  state.stage({ ...restored.entry, subject: '补录运费', amount: -20 })
  assert.equal(state.incompleteRows.value.length, 0)
  assert.equal(await state.sync(), true)
  assert.equal(backend.writes[0].entries.find(value => value.syncKey === 'inline-draft')?.amount, -20)
})

test('其他账户的未完成补录同样阻止同步，删除后可继续提交', async t => {
  const context = await start(['银行', '现金'])
  t.after(context.stop)
  const { reconciliation: state, backend } = context
  state.stage({ ...entry('inline-debt', '银行', 20), entryType: '欠款入账', subject: '缺少关联账本' })
  state.method.value = '现金'
  state.stage({ ...state.rows.value.find(row => row.entry.syncKey === cash.syncKey)!.entry, amount: 30 })
  assert.equal(await state.sync(), false)
  assert.match(state.error.value, /银行.*请选择欠款地址账本/)
  assert.equal(backend.writes.length, 0)
  state.markDeleted(['inline-debt'])
  assert.equal(state.incompleteRows.value.length, 0)
  assert.equal(await state.sync(), true)
  assert.equal(backend.writes[0].entries.some(value => value.syncKey === 'inline-debt'), false)
})

test('连续录入后留下的全空补录行不计金额和笔数，也不会写入每日流水', async t => {
  const context = await start(['银行', '现金'])
  t.after(context.stop)
  const { reconciliation: state, backend } = context
  state.stage({ ...entry('inline-complete', '银行', -10), subject: '补录手续费' })
  state.stage({ ...entry('inline-empty', '银行', 0), subject: '' })
  assert.equal(state.metrics.value.total, 2)
  assert.equal(state.changes.value.new, 1)
  assert.equal(state.incompleteRows.value.length, 0)
  assert.equal(await state.sync(), true)
  assert.equal(backend.writes[0].entries.some(value => value.syncKey === 'inline-empty'), false)
  assert.equal(backend.writes[0].entries.find(value => value.syncKey === 'inline-complete')?.amount, -10)
})

test('单独修改费用子类和物流列表会取消已核对；已有行缺少单号也禁止同步', async t => {
  const context = await start(['银行', '现金'], draft())
  t.after(context.stop)
  const { reconciliation: state, backend } = context
  state.stage({ ...state.rows.value[0].entry, expenseSubtype: 'LOGISTICS', trackingNumbers: [] })
  assert.equal(state.rows.value[0].checked, false)
  assert.equal(state.changes.value.modified, 1)
  assert.equal(await state.sync(), false)
  assert.match(state.error.value, /物流单号/)
  assert.equal(backend.writes.length, 0)
  state.stage({ ...state.rows.value[0].entry, trackingNumbers: ['SF001-A'], subject: '物流单号：SF001-A' })
  assert.equal(await state.sync(), true)
  assert.deepEqual(backend.writes[0].entries[0].trackingNumbers, ['SF001-A'])
})

test('货款待执行信息和跨账户物流草稿完整暂存恢复，写入只发生在同步时', async t => {
  const { isPurchasePaymentRow } = await import('./entryRules')
  const context = await start(['银行', '现金'])
  const { reconciliation: state, backend, local } = context
  state.stage({ ...entry('purchase-draft', '现金', -30, 0), expenseSubtype: 'PURCHASE', purchaseRecordId: 31,
    purchasePayment: { expectedPaymentVersion: 7, warehouseId: 1 } })
  state.stage({
    ...entry('purchase-multi-draft', '现金', -40, 0),
    expenseSubtype: 'PURCHASE',
    purchaseRecordId: null,
    purchaseItems: [
      { purchaseRecordId: 41, amount: -60, expectedPaymentVersion: 2, warehouseId: 1, code: 'M1', spec: '600', date, qty: 2, subtotal: 60, supplierName: '供货商', price: 30, unit: '片' },
      { purchaseRecordId: 42, amount: 20, expectedPaymentVersion: 5, warehouseId: 1, code: 'M2', spec: '800', date, qty: -1, subtotal: -20, supplierName: '供货商', price: 20, unit: '片' },
    ],
    purchasePayment: { expectedPaymentVersion: 2, warehouseId: 1 },
  })
  state.stage({ ...entry('logistics-draft', '银行', -10, 0), expenseSubtype: 'LOGISTICS', trackingNumbers: ['000001-A'] })
  assert.equal(backend.writes.length, 0)
  assert.equal(state.saveDraft(), true)
  const saved = JSON.parse(local.get(draftKey)!) as Draft
  context.stop()
  const restored = await start(['银行', '现金'], saved)
  t.after(restored.stop)
  assert.deepEqual(restored.reconciliation.rows.value.find(row => row.entry.syncKey === 'purchase-draft')?.entry.purchasePayment,
    { expectedPaymentVersion: 7, warehouseId: 1 })
  const restoredMulti = restored.reconciliation.rows.value.find(row => row.entry.syncKey === 'purchase-multi-draft')!.entry
  assert.equal(isPurchasePaymentRow(restoredMulti), false, '恢复后的未同步多笔货款草稿仍不视为已关联流水')
  assert.equal(restoredMulti.purchaseItems?.length, 2)
  assert.equal(await restored.reconciliation.sync(), true)
  assert.deepEqual(restored.backend.writes[0].entries.find(row => row.syncKey === 'logistics-draft')?.trackingNumbers, ['000001-A'])
  assert.equal(restored.backend.writes[0].entries.find(row => row.syncKey === 'purchase-multi-draft')?.purchaseItems?.length, 2)
})
