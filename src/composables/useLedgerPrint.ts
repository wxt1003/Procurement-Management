import { ref, computed, nextTick } from 'vue'
import type { Ledger } from '../types'
import { moneyToCents, sumMoney } from '../utils/money'
import { printWithPageRule } from '../utils/printPage'

type PrintMode = 'ledger' | 'summary'

function formatPrintGeneratedAt() {
  return new Date().toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function useLedgerPrint(
  ledgers: { value: Ledger[] },
  inlineLedger: { value: Ledger | null }
) {
  const printGeneratedAt = ref(formatPrintGeneratedAt())
  const printMode = ref<PrintMode>('ledger')

  const debtSummaryRows = computed(() => {
    return ledgers.value
      .filter(l => l.status === 'ACTIVE' && moneyToCents(l.total) > 0)
      .slice()
      .sort((a, b) => moneyToCents(b.total) - moneyToCents(a.total) || a.address.localeCompare(b.address))
  })

  const debtSummaryTotal = computed(() => sumMoney(debtSummaryRows.value.map(l => l.total)))
  const debtSummaryTxCount = computed(() => debtSummaryRows.value.reduce((s, l) => s + l.txCount, 0))

  async function exportCurrentLedgerPdf(showToast: (msg: any) => void) {
    if (!inlineLedger.value) {
      showToast({ severity: 'warn', summary: '请先选择账本', life: 2000 })
      return
    }
    const previousTitle = document.title
    printMode.value = 'ledger'
    document.title = `账本对账单-${inlineLedger.value.customer}-${inlineLedger.value.address}`
    await nextTick()
    printWithPageRule('size: A4; margin: 12mm;')
    setTimeout(() => { document.title = previousTitle }, 600)
  }

  async function exportDebtSummaryPdf(showToast: (msg: any) => void) {
    if (debtSummaryRows.value.length === 0) {
      showToast({ severity: 'warn', summary: '暂无欠款地址可导出', life: 2000 })
      return
    }
    const previousTitle = document.title
    printMode.value = 'summary'
    document.title = `全部地址欠款汇总对账单-${new Date().toISOString().slice(0, 10)}`
    await nextTick()
    printWithPageRule('size: A4; margin: 12mm;')
    setTimeout(() => {
      document.title = previousTitle
      printMode.value = 'ledger'
    }, 600)
  }

  return {
    printGeneratedAt,
    printMode,
    debtSummaryRows,
    debtSummaryTotal,
    debtSummaryTxCount,
    exportCurrentLedgerPdf,
    exportDebtSummaryPdf,
  }
}
