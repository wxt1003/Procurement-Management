import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'
import type { EntryRow } from './types'

const date = '2026-11-13'
const entry = (): EntryRow => ({ id: 'draft-row', syncKey: 'draft-row', date,
  entryType: '费用', direction: 'EXPENSE', subject: '', amount: 0, paymentMethod: '银行', remark: '' })
const ledger = { id: 7, address: '测试地址', customer: '测试客户', phone: '', remark: '', total: 1200, txCount: 3, status: 'ACTIVE' as const }

async function setup() {
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
  Object.assign(globalThis, { localStorage: storage, sessionStorage: storage,
    window: { localStorage: storage, location: { search: '', hash: '#/account' }, dispatchEvent() {} } })
  const requests: string[] = []
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    requests.push(`${init?.method ?? 'GET'} ${path}`)
    assert.equal(init?.method ?? 'GET', 'GET', '弹窗确认不能直接写入服务端')
    return new Response(JSON.stringify({ ok: true, data: path === '/api/debt/ledgers' ? [ledger] : [] }))
  }
  const rows = ref([entry()])
  const calls = { flush: 0, schedule: 0, refresh: 0 }
  const common = { rows, readOnly: ref(false), accountSync: { refreshing: ref(false), markSynced() {}, refreshIfNeeded() { calls.refresh++ } },
    findRowBySyncKey: (key: string | null) => rows.value.find(row => row.syncKey === key) ?? null,
    toast: { add() {}, remove() {}, removeGroup() {}, removeAllGroups() {} } }
  const { createDeposits } = await import('./deposits')
  const { createDebtOrderPicker } = await import('./debtOrderPicker')
  const deposits = createDeposits({ ...common, activeDate: ref('2026-11-14'), selectedDate: ref(new Date(2026, 10, 14)),
    paymentMethods: ref(['银行', '现金']), destructiveEditSyncKey: ref(null), confirm: { require() {}, close() {} },
    flushAutoSave: async () => { calls.flush++ }, focusAndFlashRow() {}, loadDay: async () => {} })
  const debt = createDebtOrderPicker({ ...common, scheduleAutoSave() { calls.schedule++ } })
  return { deposits, debt, rows, calls, requests }
}

test('父页面定金弹窗可回填对账草稿，保留草稿日期与关联信息，取消后不改原行', async () => {
  const { deposits, rows, calls, requests } = await setup()
  const saved: EntryRow[] = []
  const candidate = { ...entry(), entryType: '定金' as const }
  await deposits.openDepositDialog(candidate, { onSave: value => { saved.push(value) } })
  assert.equal(deposits.depositForm.value.date, date)
  Object.assign(deposits.depositForm.value, { orderNo: 'DJ-001', depositAmount: 200, address: '测试地址', contact: '客户', remark: '补录定金' })
  await deposits.saveDepositDialog()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].amount, 200)
  assert.equal(saved[0].linkedDeposit?.orderNo, 'DJ-001')
  assert.equal(saved[0].linkedDeposit?.contact, '客户')
  assert.equal(saved[0].remark, '补录定金')
  assert.deepEqual(rows.value[0], entry(), '同 syncKey 的父页面流水不能被修改')
  assert.deepEqual(candidate, { ...entry(), entryType: '定金' })
  deposits.handleDepositDialogHide()
  await deposits.openDepositDialog(saved[0], { onSave: value => { saved.push(value) } })
  assert.equal(deposits.depositForm.value.orderNo, 'DJ-001')
  assert.equal(deposits.depositForm.value.contact, '客户')
  deposits.depositForm.value.orderNo = '未确认修改'
  deposits.depositDialogVisible.value = false
  deposits.handleDepositDialogHide()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].linkedDeposit?.orderNo, 'DJ-001')
  assert.deepEqual(calls, { flush: 0, schedule: 0, refresh: 0 })
  assert.deepEqual(requests, [])
  rows.value[0].date = '2026-11-14'
  await deposits.openDepositDialog(rows.value[0])
  Object.assign(deposits.depositForm.value, { orderNo: 'MAIN-001', depositAmount: 100, address: '父页面地址' })
  await deposits.saveDepositDialog()
  assert.equal(rows.value[0].linkedDeposit?.orderNo, 'MAIN-001')
  assert.equal(calls.flush, 1, '父页面普通录入继续走自动保存')
  assert.equal(saved.length, 1, '关闭后不能残留草稿回调')
})

test('父页面欠款弹窗确认只回填草稿，取消不改原行，普通流水仍触发自动保存', async () => {
  const { debt, rows, calls } = await setup()
  const saved: EntryRow[] = []
  const candidate = { ...entry(), entryType: '欠款入账' as const }
  await debt.openDebtOrderDialog(candidate, { onSave: value => { saved.push(value) } })
  assert.ok(debt.debtOrderTargetRow.value)
  debt.selectDebtLedger(debt.debtLedgers.value[0])
  debt.applyDebtOrderSelection()
  assert.equal(saved[0].debtLedgerId, ledger.id)
  assert.match(saved[0].subject, /测试地址/)
  assert.deepEqual(rows.value[0], entry())
  debt.handleDebtOrderDialogHide()
  await debt.openDebtOrderDialog(saved[0], { onSave: value => { saved.push(value) } })
  assert.equal(debt.debtLedgerSelectedId.value, ledger.id)
  debt.debtOrderDialogVisible.value = false
  debt.handleDebtOrderDialogHide()
  assert.equal(saved.length, 1)
  assert.deepEqual(calls, { flush: 0, schedule: 0, refresh: 0 })
  await debt.openDebtOrderDialog(rows.value[0])
  debt.selectDebtLedger(debt.debtLedgers.value[0])
  debt.applyDebtOrderSelection()
  assert.equal(rows.value[0].debtLedgerId, ledger.id)
  assert.equal(calls.schedule, 1)
})

test('非管理员查看历史日期时：流水行定金弹窗与历史流水生成的定金均禁止编辑和删除，但定金状态流转不受影响', async () => {
  const { ref: vueRef } = await import('vue')
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  Object.assign(globalThis, {
    localStorage: storage,
    sessionStorage: storage,
    window: { localStorage: storage, location: { search: '', hash: '#/account' }, dispatchEvent() {} },
  })
  const toasts: Array<{ summary?: string; detail?: string }> = []
  let confirmCalls = 0
  const rows = vueRef([entry()])
  const { createDeposits } = await import('./deposits')
  const deposits = createDeposits({
    rows,
    readOnly: vueRef(false),
    ledgerReadOnly: vueRef(true),
    isPastAccountDateLocked: targetDate => Boolean(targetDate) && String(targetDate) < '2026-11-14',
    accountSync: { refreshing: vueRef(false), markSynced() {}, refreshIfNeeded() {} },
    findRowBySyncKey: key => rows.value.find(row => row.syncKey === key) ?? null,
    toast: { add: msg => { toasts.push(msg as { summary?: string; detail?: string }) }, remove() {}, removeGroup() {}, removeAllGroups() {} },
    activeDate: vueRef('2026-11-13'),
    selectedDate: vueRef(new Date(2026, 10, 13)),
    paymentMethods: vueRef(['现金']),
    destructiveEditSyncKey: vueRef(null),
    confirm: { require() { confirmCalls++ }, close() {} },
    flushAutoSave: async () => {},
    focusAndFlashRow() {},
    loadDay: async () => {},
  })

  await deposits.openDepositDialog({ ...entry(), entryType: '定金' })
  assert.equal(deposits.depositDialogVisible.value, false, '历史日期流水行不允许打开定金编辑弹窗')

  const pastLinkedDeposit = {
    id: 101,
    date: '2026-11-13',
    orderNo: 'DJ-OLD',
    depositAmount: 500,
    paymentMethod: '现金',
    address: '历史地址',
    contact: '',
    contactPhone: '',
    remark: '',
    status: 'PENDING_DEDUCTION' as const,
    origin: 'ACCOUNT_ENTRY' as const,
    version: 1,
    createdAt: '',
    updatedAt: '',
  }
  deposits.editDepositRecord(pastLinkedDeposit)
  assert.equal(deposits.depositDialogVisible.value, false, '历史流水生成的定金禁止编辑')
  deposits.removeDepositRecord(pastLinkedDeposit)
  assert.equal(confirmCalls, 0, '历史流水生成的定金禁止删除')
  assert.equal(toasts.length, 2)

  deposits.updateDepositStatus(pastLinkedDeposit, 'DEDUCTED')
  assert.equal(deposits.depositStatusReasonVisible.value, true, '历史流水生成的定金仍允许变更状态')

  const manualPastDeposit = { ...pastLinkedDeposit, id: 102, origin: 'MANUAL' as const }
  deposits.editDepositRecord(manualPastDeposit)
  assert.equal(deposits.depositDialogVisible.value, true, '手工录入的历史定金不关联每日流水，仍可编辑')
})
