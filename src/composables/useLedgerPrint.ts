import { ref, computed, nextTick } from 'vue'
import type { Ledger } from '../types'
import { moneyToCents, sumMoney } from '../utils/money'
import { printWithPageRule } from '../utils/printPage'
import { getLedgerStatementDocs, type DebtStatementDoc } from '../services/debtService'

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

export interface LedgerPrintTxState {
  loading: { value: boolean }
  error: { value: string }
  loadedLedgerId: { value: number | null }
}

export function useLedgerPrint(
  ledgers: { value: Ledger[] },
  inlineLedger: { value: Ledger | null },
  inlineTxState?: LedgerPrintTxState,
) {
  const printGeneratedAt = ref(formatPrintGeneratedAt())
  const printMode = ref<PrintMode>('ledger')
  /** 对账单上欠款流水的出货明细：每次打印前现取，单据可能刚改过 */
  const statementDocs = ref<Record<string, DebtStatementDoc>>({})
  const statementLoading = ref(false)

  const debtSummaryRows = computed(() => {
    return ledgers.value
      .filter(l => l.status === 'ACTIVE' && moneyToCents(l.total) > 0)
      .slice()
      .sort((a, b) => moneyToCents(b.total) - moneyToCents(a.total) || a.address.localeCompare(b.address))
  })

  const debtSummaryTotal = computed(() => sumMoney(debtSummaryRows.value.map(l => l.total)))
  const debtSummaryTxCount = computed(() => debtSummaryRows.value.reduce((s, l) => s + l.txCount, 0))

  function isCurrentLedgerTxReady(ledgerId: number) {
    if (!inlineTxState) return true
    return !inlineTxState.loading.value
      && !inlineTxState.error.value
      && inlineTxState.loadedLedgerId.value === ledgerId
  }

  async function exportCurrentLedgerPdf(showToast: (msg: any) => void) {
    if (!inlineLedger.value) {
      showToast({ severity: 'warn', summary: '请先选择账本', life: 2000 })
      return
    }
    if (statementLoading.value) return
    const ledger = inlineLedger.value
    if (inlineTxState?.loading.value) {
      showToast({ severity: 'warn', summary: '账目流水正在加载', detail: '请等待流水加载完成后再打印对账单', life: 2500 })
      return
    }
    if (!isCurrentLedgerTxReady(ledger.id)) {
      showToast({ severity: 'warn', summary: '账目流水未加载成功', detail: '请刷新账本流水后再打印对账单', life: 3000 })
      return
    }
    statementLoading.value = true
    try {
      statementDocs.value = await getLedgerStatementDocs(ledger.id)
    } catch {
      // 明细没取到不拦打印：照旧只印单号
      statementDocs.value = {}
      showToast({ severity: 'warn', summary: '出货明细没取到', detail: '对账单只打印单号，可稍后重试', life: 3500 })
    } finally {
      statementLoading.value = false
    }
    // 等明细的工夫里切到了别的账本或流水重新加载/失败：不打
    if (inlineLedger.value?.id !== ledger.id || !isCurrentLedgerTxReady(ledger.id)) return
    const previousTitle = document.title
    printGeneratedAt.value = formatPrintGeneratedAt()
    printMode.value = 'ledger'
    document.title = `客户对账单-${ledger.customer}-${ledger.address}`
    await nextTick()
    printWithPageRule('size: A4 portrait; margin: 12mm 14mm 12mm;')
    setTimeout(() => { document.title = previousTitle }, 600)
  }

  async function exportDebtSummaryPdf(showToast: (msg: any) => void) {
    if (debtSummaryRows.value.length === 0) {
      showToast({ severity: 'warn', summary: '暂无欠款地址可导出', life: 2000 })
      return
    }
    const previousTitle = document.title
    printGeneratedAt.value = formatPrintGeneratedAt()
    printMode.value = 'summary'
    document.title = `欠款地址汇总-${new Date().toISOString().slice(0, 10)}`
    await nextTick()
    printWithPageRule('size: A4 portrait; margin: 12mm 14mm 12mm;')
    setTimeout(() => {
      document.title = previousTitle
      printMode.value = 'ledger'
    }, 600)
  }

  return {
    printGeneratedAt,
    printMode,
    statementDocs,
    statementLoading,
    debtSummaryRows,
    debtSummaryTotal,
    debtSummaryTxCount,
    exportCurrentLedgerPdf,
    exportDebtSummaryPdf,
  }
}
