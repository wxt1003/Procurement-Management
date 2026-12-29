import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import * as vue from 'vue'

const require = createRequire(path.resolve('package.json'))
const { transformSync } = require('esbuild') as typeof import('esbuild')
const code = transformSync(fs.readFileSync('src/composables/purchase/usePurchaseEntry.ts', 'utf8'), { loader: 'ts', format: 'cjs' }).code
class RequestError extends Error {
  constructor(message: string, public status: number, public code: string) { super(message) }
}
const shortage = () => new RequestError('编号 TEST 当前仓库库存 3片，本次退货 5片，库存不足。', 409, 'PURCHASE_RETURN_STOCK_CONFIRM_REQUIRED')
const forbidden = () => new RequestError('严格禁止负库存，不能保存', 422, 'PURCHASE_RETURN_STOCK_INSUFFICIENT')

async function setup(options?: {
  purchaseAddresses?: (query?: string) => Promise<string[]>
  deposits?: (search?: string, status?: string) => Promise<any[]>
}) {
  const requests: any[] = []
  const updates: Array<{ id: number; data: any }> = []
  const prompts: any[] = []
  const messages: any[] = []
  const depositQueries: Array<{ search?: string; status?: string }> = []
  const scheduledTimers: Array<() => void> = []
  let reloads = 0
  let focused = ''
  let addressFocused = 0
  let save: (data: any) => Promise<any> = async () => ({ id: 1 })
  let update: (id: number, data: any) => Promise<any> = async () => ({})
  let answer: () => Promise<boolean> = async () => true
  const module = { exports: {} as any }
  const scope = vue.effectScope()
  vm.runInNewContext(code, {
    module, exports: module.exports,
    setTimeout: (fn: () => void) => { scheduledTimers.push(fn); return scheduledTimers.length },
    clearTimeout() {},
    require: (name: string) => {
      if (name === 'vue') return { ...vue, onBeforeUnmount() {} }
      if (name === '../../services/purchaseService') return {
        createPurchaseRecord: async (input: any) => { requests.push({ ...input }); return save(input) },
        updatePurchaseRecord: async (id: number, input: any) => { updates.push({ id, data: { ...input } }); return update(id, input) },
        getPurchaseAddresses: async (query?: string) => options?.purchaseAddresses ? options.purchaseAddresses(query) : [],
      }
      if (name === '../../services/depositService') return {
        getDeposits: async (search?: string, status?: string) => {
          depositQueries.push({ search, status })
          return options?.deposits ? options.deposits(search, status) : []
        },
      }
      if (name === '../../services/api') return { ApiError: RequestError }
      if (name === '../useCurrentWarehouse') return { currentWarehouseParam: async () => 7 }
      if (name === '../useConfirmDialog') return { useConfirmDialog: () => ({ askConfirm: async (options: any) => { prompts.push(options); return answer() } }) }
      if (name === '../../services/goodsService') return {}
      if (name === '../../utils/errors') return { errMsg: (error: Error) => error.message }
      if (name === '../../domain/purchasePresentation') return {
        isPurchaseRecordEditable: (record: { submitStatus?: number; payStatus?: number }) =>
          record.submitStatus !== 2 && record.submitStatus !== 9 && record.payStatus === 0,
        purchaseRecordLockReason: () => '',
      }
      throw new Error('Unexpected import: ' + name)
    },
  })
  const entry = scope.run(() => module.exports.usePurchaseEntry({
    loadRecords: async () => { reloads++ }, showToast: (message: any) => messages.push(message),
  }))
  entry.entryPanel.value = {
    focusNextEntryInput: (value: string) => { focused = value },
    focusAddressInput: () => { addressFocused++ },
    focusCodeInput() {},
  }
  entry.onPickerSelect({ id: 11, code: 'TEST', spec: '600*600', specUnit: 'mm', specId: 1, unit: '片', supplierId: 2, supplierName: '供货商', price: 10 })
  entry.form.qty = -5
  await vue.nextTick()
  return { entry, requests, updates, prompts, messages, depositQueries, scheduledTimers, scope,
    setSave: (fn: typeof save) => { save = fn }, setUpdate: (fn: typeof update) => { update = fn },
    setAnswer: (fn: typeof answer) => { answer = fn },
    get reloads() { return reloads }, get focused() { return focused }, get addressFocused() { return addressFocused },
  }
}

async function main() {
  const strict = await setup()
  strict.setSave(async () => { throw forbidden() })
  await strict.entry.doSave()
  assert.equal(strict.requests.length, 1)
  assert.equal(strict.prompts.length, 0)
  assert.equal(strict.entry.form.qty, -5)
  assert.equal(strict.reloads, 0)
  assert.equal(strict.messages.at(-1).summary, '库存不足，已阻止保存')
  assert.equal(strict.focused, 'code', '拦截后定位到数量输入框')
  assert.equal(strict.entry.saving.value, false)
  strict.scope.stop()

  const cancel = await setup()
  cancel.setSave(async () => { throw shortage() })
  cancel.setAnswer(async () => false)
  await cancel.entry.doSave()
  assert.equal(cancel.requests.length, 1)
  assert.equal(cancel.prompts[0].defaultFocus, 'reject')
  assert.equal(cancel.entry.form.qty, -5)
  assert.equal(cancel.reloads, 0)
  assert.equal(cancel.messages.length, 0, '取消提示不能误报保存成功或保存失败')
  cancel.scope.stop()

  const warn = await setup()
  let resolve!: (value: boolean) => void
  warn.setSave(async input => { if (!input.confirmStockShortage) throw shortage(); return { id: 1 } })
  warn.setAnswer(() => new Promise(yes => { resolve = yes }))
  const pending = warn.entry.doSave()
  for (let i = 0; i < 10 && !warn.prompts.length; i++) await Promise.resolve()
  assert.equal(warn.entry.saving.value, true)
  await warn.entry.doSave()
  assert.equal(warn.requests.length, 1, '确认期间重复点击/F1不能重复请求')
  resolve(true)
  await pending
  assert.equal(warn.requests.length, 2)
  assert.equal(warn.requests[1].confirmStockShortage, true)
  assert.equal(warn.requests[1].warehouseId, 7)
  assert.equal(warn.requests[1].qty, -5)
  assert.equal(warn.entry.form.qty, null)
  assert.equal(warn.reloads, 1)
  warn.scope.stop()

  const changedPolicy = await setup()
  changedPolicy.setSave(async input => { throw input.confirmStockShortage ? forbidden() : shortage() })
  await changedPolicy.entry.doSave()
  assert.equal(changedPolicy.requests.length, 2)
  assert.equal(changedPolicy.reloads, 0)
  assert.equal(changedPolicy.entry.form.qty, -5)
  assert.equal(changedPolicy.messages.at(-1).summary, '库存不足，已阻止保存')
  changedPolicy.scope.stop()

  const changedForm = await setup()
  changedForm.setSave(async () => { throw shortage() })
  changedForm.setAnswer(async () => { changedForm.entry.form.qty = -8; return true })
  await changedForm.entry.doSave()
  assert.equal(changedForm.requests.length, 1)
  assert.equal(changedForm.entry.form.qty, -8)
  assert.equal(changedForm.messages.at(-1).summary, '录入内容已变化')
  changedForm.scope.stop()

  const positive = await setup()
  positive.entry.form.qty = 10
  await positive.entry.doSave()
  assert.equal(positive.requests.length, 1)
  assert.equal(positive.prompts.length, 0)
  assert.equal(positive.reloads, 1)
  positive.scope.stop()

  const addrCtx = await setup({
    purchaseAddresses: async (query?: string) => (
      query
        ? ['万科金色家园 3栋1201', '万科云城 2栋'].filter(a => a.includes(query))
        : ['恒大绿洲 1栋201', '万科金色家园 3栋1201']
    ),
    deposits: async (_search?: string, status?: string) => {
      assert.equal(status, 'PENDING_DEDUCTION', '只应查询待抵扣定金')
      return [
        { id: 1, status: 'PENDING_DEDUCTION', address: ' 万科金色家园 3栋1201 ' },
        { id: 2, status: 'PENDING_DEDUCTION', address: '保利天悦 8栋502' },
        { id: 3, status: 'PENDING_DEDUCTION', address: '万科金色家园 3栋1201' },
        { id: 4, status: 'PENDING_DEDUCTION', address: '   ' },
        { id: 5, status: 'DEDUCTED', address: '已抵扣地址' },
        { id: 6, status: 'PARTIALLY_DEDUCTED', address: '部分抵扣地址' },
        { id: 7, status: 'REFUNDED', address: '已退款地址' },
      ]
    },
  })
  await addrCtx.entry.loadAddressSuggestions()
  const loaded = Array.from(addrCtx.entry.addressSuggestions.value) as any[]
  assert.deepEqual(
    loaded.slice(0, 3).map(item => ({ value: item.value, badge: item.badge })),
    [
      { value: '万科金色家园 3栋1201', badge: '来自定金' },
      { value: '保利天悦 8栋502', badge: '来自定金' },
      { value: '恒大绿洲 1栋201', badge: undefined },
    ],
    '应合并待抵扣定金地址与历史进货地址，去重后保留定金标识并排除非待抵扣定金',
  )
  assert.equal(loaded.some(item => ['已抵扣地址', '部分抵扣地址', '已退款地址'].includes(item.value)), false)

  addrCtx.scheduledTimers.length = 0
  addrCtx.entry.searchAddresses({ query: '万科' })
  assert.equal(addrCtx.scheduledTimers.length, 1)
  await addrCtx.scheduledTimers[0]()
  assert.deepEqual(
    Array.from(addrCtx.entry.addressSuggestions.value as any[], item => ({ value: item.value, badge: item.badge })),
    [
      { value: '万科金色家园 3栋1201', badge: '来自定金' },
      { value: '万科云城 2栋', badge: undefined },
    ],
    '按关键词搜索时应只保留地址命中的待抵扣定金并合并历史地址',
  )
  addrCtx.scope.stop()

  const depositErrCtx = await setup({
    purchaseAddresses: async () => ['恒大绿洲 1栋201'],
    deposits: async () => { throw new Error('network error') },
  })
  await depositErrCtx.entry.loadAddressSuggestions()
  assert.equal(depositErrCtx.entry.addressSuggestions.value[0].value, '恒大绿洲 1栋201', '定金接口失败时仍保留历史进货地址')
  assert.equal(depositErrCtx.entry.addressSuggestions.value[0].badge, undefined)
  depositErrCtx.scope.stop()

  // 已入库 / 已付款记录进入仅改地址与备注模式：允许打开、聚焦地址框，且保存只提交 address 和 remark
  const lockedCtx = await setup()
  const baseRecord = {
    id: 88, date: '2026-10-16', goodsId: 0, code: 'OLD-CODE', spec: '600*600', specUnit: 'mm', goodsSpecId: 0,
    colorCode: 'A1', unit: '片', qty: 10, supplierId: 2, supplierName: '供货商', price: 0, subtotal: 0,
    stockStatus: 1, submitStatus: 2, payStatus: 1, address: '旧地址', remark: '旧备注',
  }
  lockedCtx.scheduledTimers.length = 0
  lockedCtx.entry.openEdit(baseRecord)
  assert.equal(lockedCtx.entry.editingRecord.value?.id, 88)
  assert.equal(lockedCtx.entry.isAddressRemarkOnly.value, true)
  lockedCtx.scheduledTimers.forEach(fn => fn())
  assert.equal(lockedCtx.addressFocused, 1, '锁定记录打开编辑时应直接聚焦收货地址')
  lockedCtx.entry.openQuickAddGoods()
  assert.equal(lockedCtx.entry.quickAddVisible.value, false, '锁定编辑态不允许触发快速新增商品')
  lockedCtx.entry.form.address = '融创棠屿 9栋1-2'
  lockedCtx.entry.form.remark = '补录收货备注'
  await lockedCtx.entry.doSave()
  assert.deepEqual(lockedCtx.updates, [
    { id: 88, data: { address: '融创棠屿 9栋1-2', remark: '补录收货备注' } },
  ], '已入库/已付款记录保存时仅提交收货地址与备注说明')
  assert.equal(lockedCtx.entry.editingRecord.value, null)
  assert.equal(lockedCtx.reloads, 1)

  // 编辑未锁定记录期间若外部变为已付款，syncEditingRecord 应回正锁定字段并保留编辑中的地址和备注
  const editableRec = { ...baseRecord, id: 89, submitStatus: 1, payStatus: 0, price: 10, qty: 12, address: '原地址', remark: '原备注' }
  lockedCtx.entry.openEdit(editableRec)
  assert.equal(lockedCtx.entry.isAddressRemarkOnly.value, false)
  lockedCtx.entry.form.qty = 99
  lockedCtx.entry.form.address = '改了一半的新地址'
  lockedCtx.entry.form.remark = '改了一半的新备注'
  lockedCtx.entry.syncEditingRecord({ ...editableRec, payStatus: 1 })
  assert.equal(lockedCtx.entry.isAddressRemarkOnly.value, true)
  assert.equal(lockedCtx.entry.form.qty, 12, '转为锁定态后核心字段应回正为最新库值')
  assert.equal(lockedCtx.entry.form.address, '改了一半的新地址', '转为锁定态后应保留用户输入中的地址')
  assert.equal(lockedCtx.entry.form.remark, '改了一半的新备注', '转为锁定态后应保留用户输入中的备注')
  await lockedCtx.entry.doSave()
  assert.deepEqual(lockedCtx.updates.at(-1), {
    id: 89, data: { address: '改了一半的新地址', remark: '改了一半的新备注' },
  })
  lockedCtx.scope.stop()

  console.log('✅ 调货录入：严格拦截、警告确认/取消、重复保存、规则变化、表单快照保护、已入库/已付款仅改地址备注及待抵扣定金地址合并通过')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
