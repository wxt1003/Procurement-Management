import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import * as vue from 'vue'
import type { PurchaseRecord } from '../../types'

const require = createRequire(path.resolve('package.json'))
const { transformSync } = require('esbuild') as typeof import('esbuild')
const code = transformSync(
  fs.readFileSync('src/composables/purchase/usePurchasePayment.ts', 'utf8'),
  { loader: 'ts', format: 'cjs' },
).code

function makeRecord(overrides: Partial<PurchaseRecord> = {}): PurchaseRecord {
  return {
    id: 1,
    date: '2026-11-15',
    goodsId: 10,
    code: 'A101',
    spec: '600×600',
    unit: '片',
    qty: 10,
    supplierId: 2,
    supplierName: '供货商',
    price: 10,
    subtotal: 100,
    stockStatus: 0,
    submitStatus: 1,
    receivedQty: 0,
    submittedBy: 0,
    submittedAt: '',
    rejectReason: '',
    intendedLedgerId: null,
    payStatus: 1,
    payAmount: 100,
    payDate: '2026-11-15',
    payMethod: '现金',
    payLinkedAccountDate: null,
    address: '',
    remark: '',
    ...overrides,
  }
}

function setup() {
  const confirms: any[] = []
  const toasts: any[] = []
  const updates: Array<{ id: number; payload: any }> = []
  let reloads = 0
  let updateImpl: (id: number, payload: any) => Promise<any> = async () => ({})
  const module = { exports: {} as any }
  const scope = vue.effectScope()
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require: (name: string) => {
      if (name === 'vue') return vue
      if (name === 'primevue/useconfirm') {
        return {
          useConfirm: () => ({
            require: (options: any) => { confirms.push(options) },
          }),
        }
      }
      if (name === '../../services/purchaseService') {
        return {
          updatePurchaseRecord: async (id: number, payload: any) => {
            updates.push({ id, payload })
            return updateImpl(id, payload)
          },
        }
      }
      if (name === '../../utils/errors') {
        return { errMsg: (error: unknown) => (error instanceof Error ? error.message : String(error)) }
      }
      throw new Error('Unexpected import: ' + name)
    },
  })
  const canPay = vue.ref(true)
  const payment = scope.run(() => module.exports.usePurchasePayment({
    canPay,
    reloadRecords: async () => { reloads++ },
    formatDate: () => '2026-11-15',
    showToast: (message: any) => toasts.push(message),
  }))
  return {
    payment,
    confirms,
    toasts,
    updates,
    scope,
    setUpdate: (fn: typeof updateImpl) => { updateImpl = fn },
    get reloads() { return reloads },
  }
}

async function main() {
  // 1. 每日流水「货款」登记的付款：不弹撤销确认框，直接提示阻止
  const linked = setup()
  await linked.payment.cyclePayStatus(makeRecord({ payLinkedAccountDate: '2026-11-15' }))
  assert.equal(linked.confirms.length, 0, '每日流水货款付款不得弹出撤销确认')
  assert.equal(linked.updates.length, 0)
  assert.equal(linked.toasts.length, 1)
  assert.equal(linked.toasts[0].severity, 'warn')
  assert.equal(linked.toasts[0].summary, '不允许手动改回未付款')
  assert.match(linked.toasts[0].detail, /2026-11-15/)
  linked.scope.stop()

  // 2. 每日流水「货款」登记的退货退款：同样拦截并提示「待退款」
  const linkedRefund = setup()
  await linkedRefund.payment.cyclePayStatus(makeRecord({ qty: -2, subtotal: -20, payAmount: -20, payLinkedAccountDate: '2026-11-16' }))
  assert.equal(linkedRefund.confirms.length, 0)
  assert.equal(linkedRefund.toasts[0].summary, '不允许手动改回待退款')
  assert.match(linkedRefund.toasts[0].detail, /2026-11-16/)
  linkedRefund.scope.stop()

  // 3. 手工登记的已付款（payLinkedAccountDate 为 null）：允许弹确认并撤销
  const manual = setup()
  await manual.payment.cyclePayStatus(makeRecord({ payLinkedAccountDate: null }))
  assert.equal(manual.confirms.length, 1)
  await manual.confirms[0].accept()
  assert.equal(manual.updates.length, 1)
  assert.equal(manual.updates[0].id, 1)
  assert.deepEqual({ ...manual.updates[0].payload }, {
    payStatus: 0,
    payAmount: null,
    payDate: null,
    payMethod: null,
  })
  assert.equal(manual.reloads, 1)
  assert.equal(manual.toasts.at(-1).summary, '已撤销付款')
  manual.scope.stop()

  // 4. 并发竞态（列表数据过旧，后端拦截）：捕获错误并提示 + 刷新列表
  const race = setup()
  race.setUpdate(async () => { throw new Error('该进货记录已通过每日流水（2026-11-15）「货款」登记付款，不允许手动改回未付款') })
  await race.payment.cyclePayStatus(makeRecord({ payLinkedAccountDate: null }))
  assert.equal(race.confirms.length, 1)
  await race.confirms[0].accept()
  assert.equal(race.toasts.at(-1).severity, 'error')
  assert.equal(race.toasts.at(-1).summary, '撤销付款失败')
  assert.match(race.toasts.at(-1).detail, /不允许手动改回未付款/)
  assert.equal(race.reloads, 1, '失败后刷新列表以同步最新关联状态')
  race.scope.stop()

  console.log('usePurchasePayment 每日流水货款撤销拦截与竞态处理测试通过')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
