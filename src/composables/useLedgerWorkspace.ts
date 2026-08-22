import { ref, computed, onMounted, watch, inject, provide } from 'vue'
import type { InjectionKey } from 'vue'
import { useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import type { ToastMessageOptions } from 'primevue/toast'
import { useConfirm } from 'primevue/useconfirm'
import {
  getLedgers, getLedgerTransactions, createCustomer, createLedger, createDebtTransaction, updateDebtTransaction,
  deleteDebtTransaction, archiveLedger, debtOrderNoExists, getAccountPaymentReminders, getDebtStats,
} from '../services/debtService'
import { getDeposits } from '../services/depositService'
import type { QuickLedgerDraft } from '../components/debt/QuickLedgerDialog.vue'
import { errMsg } from '../utils/errors'
import { moneyToCents, sumMoney } from '../utils/money'
import { copyTextToClipboard } from '../utils/clipboard'
import { useLedgerFilters } from './useLedgerFilters'
import { useLedgerPrint } from './useLedgerPrint'
import { useLedgerDepositPicker } from './useLedgerDepositPicker'
import type { Ledger, DebtTransaction, DebtTxType, CreateLedgerDto, CreateDebtTxDto, DepositRecord, AccountPaymentReminder, DebtDashboardStats, DebtCustomerRank } from '../types'
import { useDataSyncRefresh } from './useDataSyncRefresh'

interface MonthGroup { month: string; items: DebtTransaction[] }

function createLedgerWorkspaceController() {
  const route   = useRoute()
  const toast   = useToast()
  const LEDGER_TOAST_LIFE = 3000
  function showToast(message: ToastMessageOptions) {
    toast.add({ ...message, life: LEDGER_TOAST_LIFE })
  }
  const confirm = useConfirm()

  const ledgers = ref<Ledger[]>([])
  const paymentReminders = ref<AccountPaymentReminder[]>([])
  const remindersLoading = ref(false)
  const loading = ref(false)

  // ── Inline pane ─────────────────────────────────────────────────────────
  const inlineLedger = ref<Ledger | null>(null)
  const inlineTx     = ref<DebtTransaction[]>([])

  const { filters, hideSettledActiveLedgers, sortMode, filtered } = useLedgerFilters(ledgers)
  const {
    printGeneratedAt,
    printMode,
    debtSummaryRows,
    debtSummaryTotal,
    debtSummaryTxCount,
    exportCurrentLedgerPdf,
    exportDebtSummaryPdf,
  } = useLedgerPrint(ledgers, computed(() => inlineLedger.value))

  const debtStats = ref<DebtDashboardStats | null>(null)

  async function loadPaymentReminders() {
    remindersLoading.value = true
    try {
      paymentReminders.value = await getAccountPaymentReminders()
    } catch (error) {
      paymentReminders.value = []
      showToast({ severity: 'error', summary: '付款待办加载失败', detail: errMsg(error), life: 3500 })
    } finally {
      remindersLoading.value = false
    }
  }

  async function loadDebtStats() {
    try {
      debtStats.value = await getDebtStats()
    } catch {
      // fallback to computed stats
    }
  }

  async function load() {
    const isInitial = ledgers.value.length === 0
    if (isInitial) {
      loading.value = true
    }
    try {
      const [loadedLedgers] = await Promise.all([getLedgers(), loadPaymentReminders(), loadDebtStats()])
      ledgers.value = loadedLedgers

      if (inlineLedger.value) {
        const updated = loadedLedgers.find(l => l.id === inlineLedger.value?.id)
        if (updated) {
          inlineLedger.value = updated
        }
      }

      // Honor focus param after load
      const focus = Number(route.query.focus)
      if (focus) {
        const target = ledgers.value.find(l => l.id === focus)
        if (target) openInline(target)
      }
    } finally {
      loading.value = false
    }
  }

  async function openInline(l: Ledger) {
    inlineLedger.value = l
    inlineTx.value = await getLedgerTransactions(l.id)
  }
  function closeInline() {
    inlineLedger.value = null
    inlineTx.value = []
  }

  const inlineAccDebt = computed(() => sumMoney(inlineTx.value.filter(t => t.type === 'DEBT').map(t => t.amount)))
  const inlineAccPaid = computed(() => sumMoney(inlineTx.value.filter(t => t.type === 'PAYMENT').map(t => t.amount)))
  const totalReceivable = computed(() => sumMoney(ledgers.value.filter(l => l.status === 'ACTIVE' && l.total > 0).map(l => l.total)))
  const debtLedgerCount = computed(() => ledgers.value.filter(l => moneyToCents(l.total) > 0 && l.status === 'ACTIVE').length)
  const activeLedgerCount = computed(() => ledgers.value.filter(l => l.status === 'ACTIVE').length)
  const creditLedgerCount = computed(() => ledgers.value.filter(l => moneyToCents(l.total) < 0).length)
  const totalTxCount = computed(() => ledgers.value.reduce((s, l) => s + l.txCount, 0))

  const monthDebt = computed(() => debtStats.value?.monthDebt ?? 0)
  const monthDebtCount = computed(() => debtStats.value?.monthDebtCount ?? 0)
  const monthPayment = computed(() => debtStats.value?.monthPayment ?? 0)
  const monthPaymentCount = computed(() => debtStats.value?.monthPaymentCount ?? 0)

  // 欠款客户排行 Top 3 (后端聚合与本地响应式兜底)
  const topCustomers = computed<DebtCustomerRank[]>(() => {
    const backendItems = (debtStats.value?.topCustomers || []).filter(c => !c.isEmpty && c.debtAmount > 0)
    if (backendItems.length > 0) {
      return debtStats.value!.topCustomers
    }
    const customerMap = new Map<number, { customerId: number; customer: string; phone?: string; debt: number; count: number }>()
    for (const l of ledgers.value) {
      const status = String(l.status || '').toUpperCase()
      const total = Number(l.total || 0)
      if (status !== 'ARCHIVED' && total > 0) {
        const item = customerMap.get(l.customerId) || {
          customerId: l.customerId,
          customer: l.customer || '未知客户',
          phone: l.phone,
          debt: 0,
          count: 0,
        }
        item.debt = sumMoney([item.debt, total])
        item.count += 1
        customerMap.set(l.customerId, item)
      }
    }
    const sorted = Array.from(customerMap.values()).sort((a, b) => b.debt - a.debt)
    const maxDebt = sorted[0]?.debt || 0
    const list: DebtCustomerRank[] = sorted.slice(0, 3).map(c => ({
      customerId: c.customerId,
      customer: c.customer,
      phone: c.phone,
      ledgerCount: c.count,
      debtAmount: c.debt,
      percent: maxDebt > 0 ? Math.max(12, Math.round((c.debt / maxDebt) * 100)) : 0,
      isEmpty: false,
    }))
    while (list.length < 3) {
      list.push({
        customerId: 0,
        customer: list.length === 0 ? '暂无欠款客户' : '—',
        ledgerCount: 0,
        debtAmount: 0,
        percent: 0,
        isEmpty: true,
      })
    }
    return list
  })
  function isSettledAmount(v: number) {
    return moneyToCents(v) === 0
  }

  const inlineGroupedTx = computed<MonthGroup[]>(() => {
    const groups: MonthGroup[] = []
    let current = ''
    for (const tx of inlineTx.value) {
      const label = tx.date.slice(0, 7).replace('-', '年') + '月'
      if (label !== current) { current = label; groups.push({ month: label, items: [] }) }
      groups[groups.length - 1].items.push(tx)
    }
    return groups
  })

  // ── Modals ──────────────────────────────────────────────────────────────
  const newLedgerVisible = ref(false)
  const quickLedgerVisible = ref(false)

  function exportCurrentLedgerStatement() {
    return exportCurrentLedgerPdf(showToast)
  }

  function exportAllDebtSummary() {
    return exportDebtSummaryPdf(showToast)
  }

  const moreActionItems = computed(() => [
    {
      label: '打印所有欠款',
      icon: 'ti ti-file-type-pdf',
      command: () => {
        exportAllDebtSummary()
      }
    }
  ])

  function openQuickLedger() {
    quickLedgerVisible.value = true
  }
  async function onSaveLedger(data: CreateLedgerDto & { remark?: string }) {
    try {
      const created = await createLedger(data)
      showToast({ severity: 'success', summary: '已创建账本', detail: created.address, life: 2000 })
      newLedgerVisible.value = false
      await load()
      openInline(created)
    } catch (error) {
      showToast({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
    }
  }

  async function onSaveQuickLedger(draft: QuickLedgerDraft) {
    try {
      const createdCustomer = await createCustomer({
        type: 'RETAIL',
        name: draft.name,
        phone: draft.phone,
        remark: draft.remark,
      })
      const created = await createLedger({
        customerId: createdCustomer.id,
        address: draft.address,
        recipient: draft.name,
        recipientPhone: draft.phone,
        remark: draft.remark,
      })
      showToast({ severity: 'success', summary: '已快速建账', detail: created.address, life: 2000 })
      quickLedgerVisible.value = false
      await load()
      openInline(created)
    } catch (error) {
      showToast({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
    }
  }

  const txModalVisible = ref(false)
  const txModalMode    = ref<DebtTxType>('DEBT')
  const txModalResetKey = ref(0)
  const editingTx = ref<DebtTransaction | null>(null)
  const txModalLedger = ref<Ledger | null>(null)
  const activePaymentReminder = ref<AccountPaymentReminder | null>(null)
  const depositRows = ref<DepositRecord[]>([])
  const {
    depositPickerVisible,
    depositPickerLoading,
    depositSearch,
    selectedDeposit,
    matchedDepositRows,
    openDepositPicker,
    closeDepositPicker,
  } = useLedgerDepositPicker(computed(() => inlineLedger.value), depositRows)
  const paymentPrefill = ref<{
    key: number
    amount: number
    method: string
    date?: string
    depositOrderNo?: string
    depositId?: number
    expectedDepositVersion?: number
    remark: string
  } | null>(null)

  function cloneLedgerForTxModal(ledger: Ledger): Ledger {
    return { ...ledger }
  }

  function closeTxModal() {
    txModalVisible.value = false
    // 延迟清理状态，避免阻塞关闭动画
    setTimeout(() => {
      editingTx.value = null
      txModalLedger.value = null
      paymentPrefill.value = null
      activePaymentReminder.value = null
    }, 150)
  }

  function openTxForm(mode: DebtTxType) {
    if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
      showToast({ severity: 'warn', summary: '已归档账本不可记账', life: 2000 })
      return
    }
    editingTx.value = null
    activePaymentReminder.value = null
    txModalLedger.value = cloneLedgerForTxModal(inlineLedger.value)
    txModalMode.value = mode
    txModalVisible.value = true
  }

  async function openPaymentReminder(reminder: AccountPaymentReminder) {
    if (reminder.ledgerStatus === 'ARCHIVED') {
      showToast({
        severity: 'warn',
        summary: '账本已归档',
        detail: reminder.action === 'DELETE_PAYMENT' ? '无法从待办删除账本流水' : '无法从待办补录收款',
        life: 2500,
      })
      return
    }
    const target = ledgers.value.find(ledger => ledger.id === reminder.ledgerId)
    if (!target) {
      showToast({ severity: 'warn', summary: '欠款地址不存在', detail: '请刷新账本后重试', life: 2500 })
      await load()
      return
    }
    await openInline(target)
    if (reminder.action === 'DELETE_PAYMENT') {
      const transaction = inlineTx.value.find(item => item.id === reminder.transactionId)
      if (!transaction) {
        showToast({ severity: 'info', summary: '对应流水已不存在', detail: '待办列表将自动刷新', life: 2200 })
        await loadPaymentReminders()
        return
      }
      await onDeleteTx(transaction, { orphanedAccountSource: true })
      return
    }
    editingTx.value = null
    activePaymentReminder.value = reminder
    txModalLedger.value = cloneLedgerForTxModal(target)
    txModalMode.value = 'PAYMENT'
    paymentPrefill.value = {
      key: Date.now(),
      amount: reminder.amount,
      method: reminder.paymentMethod,
      date: reminder.date,
      remark: `资金流水待办补录：${reminder.date}`,
    }
    txModalVisible.value = true
  }
  function openEditTx(tx: DebtTransaction) {
    if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
      showToast({ severity: 'warn', summary: '已归档账本不可编辑', life: 2000 })
      return
    }
    if (tx.sourceType === 'ACCOUNT_ENTRY') {
      showToast({ severity: 'info', summary: '请在资金流水中修改这笔收款', life: 2600 })
      return
    }
    editingTx.value = tx
    txModalLedger.value = cloneLedgerForTxModal(inlineLedger.value)
    txModalMode.value = tx.type
    txModalVisible.value = true
  }

  async function loadDepositRows() {
    if (!inlineLedger.value) return
    depositPickerLoading.value = true
    try {
      depositRows.value = await getDeposits('', 'PENDING_DEDUCTION')
    } catch (error) {
      showToast({ severity: 'error', summary: '定金列表加载失败', detail: errMsg(error), life: 3500 })
    } finally {
      depositPickerLoading.value = false
    }
  }

  async function handleOpenDepositPicker() {
    openDepositPicker()
    await loadDepositRows()
  }

  function applyDeposit(row = selectedDeposit.value) {
    if (!row) return
    selectedDeposit.value = row
    paymentPrefill.value = {
      key: Date.now(),
      amount: Number(row.depositAmount || 0),
      method: row.paymentMethod || '',
      depositOrderNo: row.orderNo,
      depositId: row.id,
      expectedDepositVersion: row.version,
      remark: `订单号：${row.orderNo || ''}`,
    }
    closeDepositPicker()
  }

  async function onSaveTx(data: CreateDebtTxDto, options: { closeAfterSave: boolean } = { closeAfterSave: true }) {
    try {
      const targetLedgerId = txModalLedger.value?.id ?? data.ledgerId
      const reminder = activePaymentReminder.value
      const payload: CreateDebtTxDto = {
        ...data,
        ledgerId: targetLedgerId,
        ...(reminder && !editingTx.value && data.type === 'PAYMENT'
          ? { sourceType: 'ACCOUNT_PAYMENT_REMINDER', sourceKey: reminder.syncKey }
          : {}),
      }
      if (payload.type === 'DEBT' && payload.orderNo && !payload.orderNo.startsWith('[')) {
        const exists = await debtOrderNoExists(payload.orderNo, editingTx.value?.id)
        if (exists) {
          confirm.require({
            message: `销售单号 ${data.orderNo} 已经录入过，不能重复录入。`,
            header: '销售单号重复',
            icon: 'pi pi-exclamation-triangle',
            acceptLabel: '知道了',
            rejectLabel: '取消',
            acceptClass: 'p-button-danger',
          })
          return
        }
      }
      if (editingTx.value) {
        await updateDebtTransaction(editingTx.value.id, payload)
        showToast({ severity: 'success', summary: '流水已更新', life: 2000 })
        editingTx.value = null
      } else {
        await createDebtTransaction(payload)
        showToast({ severity: 'success', summary: data.type === 'DEBT' ? '已记欠款' : '已记收款', life: 2000 })
      }
      const closeAfterSave = options.closeAfterSave || Boolean(reminder)
      if (closeAfterSave) txModalVisible.value = false
      if (reminder) activePaymentReminder.value = null
      await load()
      const refreshed = ledgers.value.find(l => l.id === targetLedgerId)
      if (refreshed) {
        await openInline(refreshed)
        if (!closeAfterSave && txModalLedger.value) {
          txModalLedger.value = cloneLedgerForTxModal(refreshed)
        }
      }
      if (closeAfterSave) {
        txModalLedger.value = null
        paymentPrefill.value = null
      } else {
        txModalResetKey.value += 1
      }
    } catch (error) {
      showToast({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
    }
  }

  async function onDeleteTx(tx: DebtTransaction, options: { orphanedAccountSource?: boolean } = {}) {
    if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
      showToast({ severity: 'warn', summary: '已归档账本不可删除流水', life: 2000 })
      return
    }
    if (tx.sourceType === 'ACCOUNT_ENTRY') {
      showToast({ severity: 'info', summary: '请在资金流水中删除这笔收款', life: 2600 })
      return
    }
    const ledgerId = inlineLedger.value.id
    const ledgerAddress = inlineLedger.value.address
    confirm.require({
      message: options.orphanedAccountSource
        ? `流水记录已删除或变更，即将删除"${ledgerAddress}"的付款记录并重新计算欠款金额。`
        : '确认删除这条流水记录？删除后将重新计算账本余额。',
      header: options.orphanedAccountSource ? '删除失去来源的收款' : '删除确认',
      icon: 'pi pi-exclamation-triangle',
      rejectLabel: '取消',
      acceptLabel: '删除',
      acceptClass: 'p-button-danger',
      accept: async () => {
        try {
          await deleteDebtTransaction(ledgerId, tx.id)
          showToast({ severity: 'success', summary: '流水已删除', life: 2000 })
          await load()
          if (inlineLedger.value) {
            const refreshed = ledgers.value.find(l => l.id === inlineLedger.value!.id)
            if (refreshed) openInline(refreshed)
          }
        } catch (error) {
          showToast({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 3500 })
        }
      },
    })
  }

  async function onArchiveLedger() {
    if (!inlineLedger.value) return
    const ledgerId = inlineLedger.value.id
    const archivedAddress = inlineLedger.value.address
    confirm.require({
      message: '账本归档后将只能查看，无法记账，是否归档。',
      header: '归档确认',
      icon: 'pi pi-exclamation-triangle',
      rejectLabel: '取消',
      acceptLabel: '归档',
      acceptClass: 'p-button-danger',
      accept: async () => {
        try {
          await archiveLedger(ledgerId)
          showToast({ severity: 'success', summary: '账本已归档', detail: archivedAddress, life: 2000 })
          closeInline()
          await load()
        } catch (error) {
          showToast({ severity: 'error', summary: '归档失败', detail: errMsg(error), life: 3500 })
        }
      },
    })
  }

  async function copyLedgerText(value: string | undefined, label: string) {
    const text = (value || '').trim()
    if (!text) {
      showToast({ severity: 'warn', summary: `${label}为空`, life: 1500 })
      return
    }
    try {
      await copyTextToClipboard(text)
      showToast({ severity: 'success', summary: `已复制${label}`, detail: text, life: 1600 })
    } catch (error) {
      showToast({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2500 })
    }
  }

  watch(() => route.query.focus, async (v) => {
    if (!v) return
    const target = ledgers.value.find(l => l.id === Number(v))
    if (target) openInline(target)
  })

  useDataSyncRefresh(['debt-ledgers'], load, {
    canRefresh: () => !txModalVisible.value,
  })

  onMounted(load)

  return {
    // Data
    ledgers,
    paymentReminders,
    remindersLoading,
    loading,
    // Filters
    filters,
    hideSettledActiveLedgers,
    sortMode,
    filtered,
    // Print
    printGeneratedAt,
    printMode,
    debtSummaryRows,
    debtSummaryTotal,
    debtSummaryTxCount,
    exportCurrentLedgerPdf,
    exportDebtSummaryPdf,
    // Inline pane
    inlineLedger,
    inlineTx,
    openInline,
    closeInline,
    // KPI computed
    inlineAccDebt,
    inlineAccPaid,
    totalReceivable,
    monthDebt,
    monthDebtCount,
    monthPayment,
    monthPaymentCount,
    topCustomers,
    debtLedgerCount,
    activeLedgerCount,
    creditLedgerCount,
    totalTxCount,
    isSettledAmount,
    // Grouped transactions
    inlineGroupedTx,
    // Modals
    newLedgerVisible,
    quickLedgerVisible,
    moreActionItems,
    openQuickLedger,
    onSaveLedger,
    onSaveQuickLedger,
    // Tx modal
    txModalVisible,
    txModalMode,
    txModalResetKey,
    editingTx,
    txModalLedger,
    activePaymentReminder,
    paymentPrefill,
    closeTxModal,
    openTxForm,
    openPaymentReminder,
    openEditTx,
    onSaveTx,
    onDeleteTx,
    // Deposit picker
    depositPickerVisible,
    depositPickerLoading,
    depositSearch,
    selectedDeposit,
    matchedDepositRows,
    handleOpenDepositPicker,
    closeDepositPicker,
    applyDeposit,
    // Archive
    onArchiveLedger,
    // Clipboard
    copyLedgerText,
    // Print wrappers
    exportCurrentLedgerStatement,
    exportAllDebtSummary,
  }
}

export type LedgerWorkspaceController =
  ReturnType<typeof createLedgerWorkspaceController>

const LEDGER_WORKSPACE_KEY:
  InjectionKey<LedgerWorkspaceController> =
    Symbol('ledger-workspace')

export function provideLedgerWorkspace() {
  const controller = createLedgerWorkspaceController()
  provide(LEDGER_WORKSPACE_KEY, controller)
  return controller
}

export function useLedgerWorkspace() {
  const controller = inject(LEDGER_WORKSPACE_KEY)
  if (!controller) {
    throw new Error('Ledger workspace controller is not available')
  }
  return controller
}
