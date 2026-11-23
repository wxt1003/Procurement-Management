import assert from 'node:assert/strict'
import { ref } from 'vue'
import type { Ledger } from '../types'

const fakeStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
}
Object.assign(globalThis, {
  localStorage: fakeStorage,
  sessionStorage: fakeStorage,
  window: { localStorage: fakeStorage, location: { search: '', hash: '#/debt/ledger' }, dispatchEvent() {} },
})

const ledgerA: Ledger = {
  id: 101,
  customerId: 1,
  customer: '测试客户',
  customerStatus: 'ACTIVE',
  type: 'INDIVIDUAL',
  phone: '13800000000',
  address: '工地A',
  total: 500,
  txCount: 2,
  status: 'ACTIVE',
  lastTx: '2026-11-23',
  createdAt: '2026-11-01',
}

async function main() {
  const { useLedgerPrint } = await import('./useLedgerPrint')
  const ledgers = ref<Ledger[]>([ledgerA])
  const inlineLedger = ref<Ledger | null>(ledgerA)
  const txLoading = ref(true)
  const txError = ref('')
  const loadedLedgerId = ref<number | null>(null)
  const messages: Array<{ severity?: string; summary?: string }> = []
  const showToast = (msg: { severity?: string; summary?: string }) => { messages.push(msg) }

  const print = useLedgerPrint(ledgers, inlineLedger, {
    loading: txLoading,
    error: txError,
    loadedLedgerId,
  })

  // 1. 流水加载中禁止打印
  await print.exportCurrentLedgerPdf(showToast)
  assert.equal(messages.at(-1)?.summary, '账目流水正在加载')

  // 2. 流水加载失败禁止打印
  txLoading.value = false
  txError.value = '网络超时'
  await print.exportCurrentLedgerPdf(showToast)
  assert.equal(messages.at(-1)?.summary, '账目流水未加载成功')

  // 3. 流水属于其他账本（刚切换未落定）禁止打印
  txError.value = ''
  loadedLedgerId.value = 999
  await print.exportCurrentLedgerPdf(showToast)
  assert.equal(messages.at(-1)?.summary, '账目流水未加载成功')

  console.log('✅ 对账单打印前流水状态门禁测试通过')
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
