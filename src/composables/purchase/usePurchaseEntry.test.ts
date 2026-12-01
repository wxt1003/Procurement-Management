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
  const prompts: any[] = []
  const messages: any[] = []
  const depositQueries: Array<{ search?: string; status?: string }> = []
  const scheduledTimers: Array<() => void> = []
  let reloads = 0
  let focused = ''
  let save: (data: any) => Promise<any> = async () => ({ id: 1 })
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
        updatePurchaseRecord: async () => ({}),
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
      if (name === '../../domain/purchasePresentation') return { isPurchaseRecordEditable: () => true, purchaseRecordLockReason: () => '' }
      throw new Error('Unexpected import: ' + name)
    },
  })
  const entry = scope.run(() => module.exports.usePurchaseEntry({
    loadRecords: async () => { reloads++ }, showToast: (message: any) => messages.push(message),
  }))
  entry.entryPanel.value = { focusNextEntryInput: (value: string) => { focused = value }, focusCodeInput() {} }
  entry.onPickerSelect({ id: 11, code: 'TEST', spec: '600*600', specUnit: 'mm', specId: 1, unit: '片', supplierId: 2, supplierName: '供货商', price: 10 })
  entry.form.qty = -5
  await vue.nextTick()
  return { entry, requests, prompts, messages, depositQueries, scheduledTimers, scope,
    setSave: (fn: typeof save) => { save = fn }, setAnswer: (fn: typeof answer) => { answer = fn },
    get reloads() { return reloads }, get focused() { return focused },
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
  console.log('✅ 调货录入：严格拦截、警告确认/取消、重复保存、规则变化、表单快照保护及待抵扣定金地址合并通过')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
