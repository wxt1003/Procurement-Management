import { ref, computed, nextTick, onMounted, onBeforeUnmount, watch, inject, provide } from 'vue'
import type { InjectionKey } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import type { ToastMessageOptions } from 'primevue/toast'
import { useConfirm } from 'primevue/useconfirm'
import {
  getLedgers, getLedgerTransactions, createDebtTransaction, updateDebtTransaction,
  deleteDebtTransaction, archiveLedger, getAccountPaymentReminders, getDebtStats,
  ignoreAccountPaymentReminder, linkExistingDebtReceipt, restoreAccountPaymentReminder, getPendingDebtReviews, reviewDebtTransaction,
  lookupDebtSalesOrder,
} from '../services/debtService'
import { resolveActiveSalesOrderDeleteTarget } from '../domain/ledgerPresentation'
import type { SalesOrderDeletePrompt } from '../components/debt/LedgerSalesOrderDeleteDialog.vue'
import { ApiError } from '../services/api'
import { getDeposits } from '../services/depositService'
import { errMsg } from '../utils/errors'
import { centsToMoney, moneyToCents, sumMoney } from '../utils/money'
import { copyTextToClipboard } from '../utils/clipboard'
import { LatestRequestGuard } from '../utils/asyncCoordination'
import { createCommandId } from './account/entryRules'
import {
  clearPendingTxCommand,
  isDefinitiveClientRejection,
  readPendingTxCommand,
  writePendingTxCommand,
  type PendingDebtTxCommand,
} from './debt/pendingTxCommand'
import { useLedgerFilters } from './useLedgerFilters'
import { useLedgerPrint } from './useLedgerPrint'
import { useLedgerDepositPicker } from './useLedgerDepositPicker'
import type { Ledger, DebtTransaction, DebtTxType, CreateDebtTxDto, DepositRecord, AccountPaymentReminder, AccountPaymentLedgerMatch, DebtDashboardStats, DebtCustomerRank, PendingDebtReview } from '../types'
import { useDataSyncRefresh } from './useDataSyncRefresh'
import { usePermissions } from './usePermissions'

interface MonthGroup { month: string; items: DebtTransaction[] }

function createLedgerWorkspaceController() {
  const route   = useRoute()
  const router  = useRouter()
  const toast   = useToast()
  const LEDGER_TOAST_LIFE = 3000
  function showToast(message: ToastMessageOptions) {
    toast.add({ ...message, life: LEDGER_TOAST_LIFE })
  }
  const confirm = useConfirm()

  const ledgers = ref<Ledger[]>([])
  const ledgersError = ref('')
  const paymentReminders = ref<AccountPaymentReminder[]>([])
  const remindersLoading = ref(false)
  const loading = ref(false)
  const loadRequest = new LatestRequestGuard()
  const { canReviewDebt, canEditAccount } = usePermissions()
  /** 待复核的账本流水（跨地址）。只有「复核地址账本」权限的人拉得到，其他人恒为空 */
  const pendingReviews = ref<PendingDebtReview[]>([])

  // ── Inline pane ─────────────────────────────────────────────────────────
  const inlineLedger = ref<Ledger | null>(null)
  const inlineTx     = ref<DebtTransaction[]>([])
  const inlineTxLoading = ref(false)
  const inlineTxError = ref('')
  const inlineTxLoadedLedgerId = ref<number | null>(null)
  const inlineTxRequest = new LatestRequestGuard()
  const focusedTxId = ref<number | null>(null)
  let focusTxTimer: ReturnType<typeof setTimeout> | null = null

  function clearFocusedTx() {
    if (focusTxTimer) {
      clearTimeout(focusTxTimer)
      focusTxTimer = null
    }
    focusedTxId.value = null
  }

  const actionableReminders = computed(() => paymentReminders.value.filter(reminder => !reminder.ignoredAt))

  /**
   * 用户按过「忽略」的那些。不进角标、不进横幅、不参与排序 —— 但**必须留在手边**：
   * 忽略是一句「这笔账本里记过了」的口头担保，人会记错，也会点错。
   * 待办面板底部收着它们，随时能放回来。
   */
  const ignoredReminders = computed(() => paymentReminders.value.filter(reminder => reminder.ignoredAt))

  /** 每个账本的待办笔数 —— 地址行 pill + 列表置顶排序的数据源 */
  const reminderCountByLedger = computed(() => {
    const map = new Map<number, number>()
    for (const reminder of actionableReminders.value) {
      map.set(reminder.ledgerId, (map.get(reminder.ledgerId) || 0) + 1)
    }
    return map
  })

  /**
   * 横幅「查看 N 笔待办」→ 打开工具栏那个 Popover。
   * 两个组件不在同一棵子树上，借共享控制器传信号；用自增计数而不是布尔，
   * 这样「打开 → 手动关掉 → 再点横幅」第二次也能正常弹出。
   */
  const reminderPanelOpenRequest = ref(0)
  function openReminderPanel() {
    reminderPanelOpenRequest.value++
  }

  const { filters, hideSettledActiveLedgers, sortMode, filtered } = useLedgerFilters(ledgers, reminderCountByLedger)
  const {
    printGeneratedAt,
    printMode,
    statementDocs,
    statementLoading,
    debtSummaryRows,
    debtSummaryTotal,
    debtSummaryTxCount,
    exportCurrentLedgerPdf,
    exportDebtSummaryPdf,
  } = useLedgerPrint(ledgers, computed(() => inlineLedger.value), {
    loading: inlineTxLoading,
    error: inlineTxError,
    loadedLedgerId: inlineTxLoadedLedgerId,
  })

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

  async function loadPendingReviews() {
    if (!canReviewDebt.value) {
      pendingReviews.value = []
      return
    }
    try {
      pendingReviews.value = await getPendingDebtReviews()
    } catch (error) {
      pendingReviews.value = []
      showToast({ severity: 'error', summary: '待复核流水加载失败', detail: errMsg(error), life: 3500 })
    }
  }
  // 权限是异步拉的：首屏 load 时往往还不知道自己能不能复核，拿到后补一次
  watch(canReviewDebt, can => { void (can ? loadPendingReviews() : (pendingReviews.value = [])) })

  async function loadDebtStats() {
    try {
      debtStats.value = await getDebtStats()
    } catch {
      // fallback to computed stats
    }
  }

  async function load() {
    const requestId = loadRequest.begin()
    const isInitial = ledgers.value.length === 0
    if (isInitial) {
      loading.value = true
    }
    try {
      const [ledgersResult] = await Promise.all([
        getLedgers().then(rows => ({ ok: true as const, rows }), error => ({ ok: false as const, error })),
        loadPaymentReminders(),
        loadDebtStats(),
        loadPendingReviews(),
      ])
      if (!loadRequest.isCurrent(requestId)) return
      if (!ledgersResult.ok) {
        ledgersError.value = errMsg(ledgersResult.error)
        showToast({ severity: 'error', summary: '账本列表加载失败', detail: ledgersError.value, life: 3500 })
        return
      }
      ledgersError.value = ''
      const loadedLedgers = ledgersResult.rows
      ledgers.value = loadedLedgers

      if (inlineLedger.value) {
        const updated = loadedLedgers.find(l => l.id === inlineLedger.value?.id)
        if (updated) {
          inlineLedger.value = updated
        } else {
          closeInline()
        }
      }

      // Honor focus param after load
      const focus = Number(route.query.focus)
      if (focus && !inlineLedger.value) {
        const target = ledgers.value.find(l => l.id === focus)
        if (target) void openLedgerFromRoute(target)
      }
    } finally {
      if (loadRequest.isCurrent(requestId)) loading.value = false
    }
  }

  async function openInline(l: Ledger) {
    const requestId = inlineTxRequest.begin()
    if (inlineLedger.value?.id !== l.id) {
      clearFocusedTx()
      inlineTx.value = []
      inlineTxLoadedLedgerId.value = null
    }
    inlineLedger.value = l
    inlineTxLoading.value = true
    inlineTxError.value = ''
    try {
      const transactions = await getLedgerTransactions(l.id)
      if (!inlineTxRequest.isCurrent(requestId) || inlineLedger.value?.id !== l.id) return false
      inlineTx.value = transactions
      inlineTxLoadedLedgerId.value = l.id
      inlineTxError.value = ''
      return true
    } catch (error) {
      if (!inlineTxRequest.isCurrent(requestId) || inlineLedger.value?.id !== l.id) return false
      inlineTxLoadedLedgerId.value = null
      inlineTxError.value = errMsg(error)
      showToast({ severity: 'error', summary: '账目流水加载失败', detail: inlineTxError.value, life: 3500 })
      return false
    } finally {
      if (inlineTxRequest.isCurrent(requestId)) inlineTxLoading.value = false
    }
  }
  function closeInline() {
    inlineTxRequest.invalidate()
    clearFocusedTx()
    if (!salesOrderDeleteBusy.value) salesOrderDeleteTarget.value = null
    inlineLedger.value = null
    inlineTx.value = []
    inlineTxLoading.value = false
    inlineTxError.value = ''
    inlineTxLoadedLedgerId.value = null
  }

  const inlineAccDebt = computed(() => sumMoney(inlineTx.value.filter(t => t.type === 'DEBT').map(t => t.amount)))
  const inlineAccPaid = computed(() => sumMoney(inlineTx.value.filter(t => t.type === 'PAYMENT').map(t => t.amount)))
  /** 减免（抹零 / 优惠 / 折让）单独累计：不是钱，不算进「累计收款」 */
  const inlineAccWriteOff = computed(() => sumMoney(inlineTx.value.filter(t => t.type === 'WRITE_OFF').map(t => t.amount)))
  const totalReceivable = computed(() => sumMoney(ledgers.value.filter(l => l.status === 'ACTIVE' && l.total > 0).map(l => l.total)))
  const debtLedgerCount = computed(() => ledgers.value.filter(l => moneyToCents(l.total) > 0 && l.status === 'ACTIVE').length)
  const activeLedgerCount = computed(() => ledgers.value.filter(l => l.status === 'ACTIVE').length)
  const creditLedgerCount = computed(() => ledgers.value.filter(l => moneyToCents(l.total) < 0).length)

  const monthDebt = computed(() => debtStats.value?.monthDebt ?? 0)
  const monthDebtCount = computed(() => debtStats.value?.monthDebtCount ?? 0)
  const monthLedgerReduction = computed(() => sumMoney([debtStats.value?.monthPayment ?? 0, debtStats.value?.monthWriteOff ?? 0]))
  const monthAccountReceipt = computed(() => debtStats.value?.monthAccountReceipt ?? 0)
  const monthAccountReceiptCount = computed(() => debtStats.value?.monthAccountReceiptCount ?? 0)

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
  const quickLedgerVisible = ref(false)

  function exportCurrentLedgerStatement() {
    return exportCurrentLedgerPdf(showToast)
  }

  function exportAllDebtSummary() {
    return exportDebtSummaryPdf(showToast)
  }

  function openQuickLedger() {
    quickLedgerVisible.value = true
  }
  /** 快速建档弹窗建完（新客户或老客户新增地址）：刷新列表并定位到这个账本 */
  async function onQuickLedgerCreated(created: Ledger) {
    quickLedgerVisible.value = false
    await load()
    const target = ledgers.value.find(l => l.id === created.id) ?? created
    void openInline(target)
  }

  const txModalVisible = ref(false)
  const txModalMode    = ref<DebtTxType>('DEBT')
  const txModalResetKey = ref(0)
  const txSaving = ref(false)
  let txCommandId: string | null = null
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
  } = useLedgerDepositPicker(txModalLedger, depositRows)
  const paymentPrefill = ref<{
    key: number
    amount: number
    method: string
    date?: string
    depositOrderNo?: string
    depositId?: number
    expectedDepositVersion?: number
    depositAmount?: number
    depositRemainingAmount?: number
    remark: string
  } | null>(null)

  function cloneLedgerForTxModal(ledger: Ledger): Ledger {
    return { ...ledger }
  }

  function closeTxModal() {
    if (txSaving.value) return
    txModalVisible.value = false
    closeDepositPicker()
  }

  const txConflict = ref('')
  const pendingTxCommand = ref<PendingDebtTxCommand | null>(null)
  function openTxModal(ledger: Ledger, mode: DebtTxType) {
    const savedPending = readPendingTxCommand(ledger.id)
    pendingTxCommand.value = savedPending
    txCommandId = savedPending?.commandId ?? null
    txConflict.value = ''
    txModalLedger.value = cloneLedgerForTxModal(ledger)
    txModalMode.value = mode
    txModalVisible.value = true
  }

  function openTxForm(mode: DebtTxType) {
    if (txModalVisible.value || txSaving.value) return
    if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
      showToast({ severity: 'warn', summary: '已归档账本不可记账', life: 2000 })
      return
    }
    editingTx.value = null
    activePaymentReminder.value = null
    paymentPrefill.value = null
    openTxModal(inlineLedger.value, mode)
  }

  async function openPaymentReminder(reminder: AccountPaymentReminder) {
    if (txModalVisible.value || txSaving.value || !canEditAccount.value) return
    const target = ledgers.value.find(ledger => ledger.id === reminder.ledgerId)
    if (!target) {
      showToast({ severity: 'warn', summary: '欠款地址不存在', detail: '请刷新账本后重试', life: 2500 })
      await load()
      return
    }
    const opened = await openInline(target)
    if (!opened || inlineLedger.value?.id !== target.id || txModalVisible.value || txSaving.value) return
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
    paymentPrefill.value = {
      key: Date.now(),
      amount: reminder.amount,
      method: reminder.paymentMethod,
      date: reminder.date,
      remark: reminder.remark,
    }
    openTxModal(target, 'PAYMENT')
  }
  const ignoreDialogReminder = ref<AccountPaymentReminder | null>(null)
  const ignoreDialogVisible = ref(false)
  const reminderBusyKey = ref('')

  async function ignorePaymentReminder(reminder: AccountPaymentReminder, force = false) {
    if (reminderBusyKey.value || !canEditAccount.value) return
    if (!force) {
      ignoreDialogReminder.value = reminder
      ignoreDialogVisible.value = true
      return
    }
    reminderBusyKey.value = reminder.syncKey
    try {
      const result = await ignoreAccountPaymentReminder(reminder.syncKey, force, reminder.version)
      ignoreDialogVisible.value = false
      if (result.resolution === 'ALREADY_LINKED') {
        showToast({ severity: 'info', summary: '该待办已被处理', detail: '列表已刷新', life: 2500 })
      } else {
        showToast({
          severity: 'success',
          summary: '已忽略该待办',
          detail: '账本余额未变；如需找回，在待办面板「已忽略」里恢复',
          life: 4000,
        })
      }
      await load()
    } catch (error) {
      showToast({ severity: 'error', summary: '忽略失败', detail: errMsg(error), life: 3500 })
      if (error instanceof ApiError && error.status === 409) {
        ignoreDialogVisible.value = false
        await loadPaymentReminders()
      }
    } finally {
      reminderBusyKey.value = ''
    }
  }

  function linkPaymentReminder(reminder: AccountPaymentReminder, match: AccountPaymentLedgerMatch) {
    if (reminderBusyKey.value || !canEditAccount.value || !reminder.version) return
    const accountVersion = reminder.version
    confirm.require({
      header: '关联已有收款',
      message: `确认每日流水「${reminder.ledgerAddress}」${reminder.date} ¥${reminder.amount.toLocaleString()}（${reminder.paymentMethod || '方式未填'}）与账本「${match.ledgerAddress}」${match.date} ¥${match.amount.toLocaleString()}（${match.paymentMethod || '方式未填'}）是同一笔？确认后以每日流水为准重算余额。`,
      acceptLabel: '确认关联',
      rejectLabel: '取消',
      accept: async () => {
        if (reminderBusyKey.value) return
        reminderBusyKey.value = reminder.syncKey
        try {
          await linkExistingDebtReceipt(reminder.syncKey, match.transactionId, match.version, accountVersion)
          showToast({ severity: 'success', summary: '已关联已有账本收款', life: 2600 })
          await load()
          if (inlineLedger.value?.id === reminder.ledgerId) await openInline(inlineLedger.value)
        } catch (error) {
          showToast({ severity: 'error', summary: '关联失败', detail: errMsg(error), life: 3500 })
          if (error instanceof ApiError && error.status === 409) await loadPaymentReminders()
        } finally {
          reminderBusyKey.value = ''
        }
      },
    })
  }

  function confirmIgnorePaymentReminder() {
    const reminder = ignoreDialogReminder.value
    if (reminder) void ignorePaymentReminder(reminder, true)
  }

  function closeIgnoreDialog() {
    ignoreDialogVisible.value = false
  }

  /** 弹窗里的「去登记这笔收款」：撤回忽略这条路，直接拉起补录表单 */
  function registerFromIgnoreDialog() {
    const reminder = ignoreDialogReminder.value
    ignoreDialogVisible.value = false
    if (reminder) void openPaymentReminder(reminder)
  }

  /** 忽略错了，把待办放回来 */
  async function restorePaymentReminder(reminder: AccountPaymentReminder) {
    if (reminderBusyKey.value || !canEditAccount.value) return
    reminderBusyKey.value = reminder.syncKey
    try {
      await restoreAccountPaymentReminder(reminder.syncKey)
      showToast({ severity: 'success', summary: '已恢复该待办', life: 2000 })
      await load()
    } catch (error) {
      showToast({ severity: 'error', summary: '恢复失败', detail: errMsg(error), life: 3500 })
    } finally {
      reminderBusyKey.value = ''
    }
  }

  // ── 账本复核 ─────────────────────────────────────────────────────────────
  const reviewDialogItem = ref<PendingDebtReview | null>(null)
  const reviewSaving = ref(false)

  /** 从账本流水行上点「!」进来：用当前打开的地址把流水补成待复核条目的样子 */
  function reviewItemFromTx(tx: DebtTransaction): PendingDebtReview | null {
    const ledger = inlineLedger.value
    if (!ledger || ledger.id !== tx.ledgerId || !tx.reviewVersion) return null
    return {
      transactionId: Number(tx.id),
      reviewVersion: tx.reviewVersion,
      ledgerId: ledger.id,
      ledgerAddress: ledger.address,
      ledgerStatus: ledger.status,
      customer: ledger.customer,
      type: tx.type,
      amount: tx.amount,
      date: tx.date,
      method: tx.method ?? '',
      writeOffReason: tx.writeOffReason ?? '',
      remark: tx.remark ?? '',
      createdAt: tx.createdAt ?? '',
    }
  }

  function openReviewDialog(target: PendingDebtReview | DebtTransaction) {
    if (!canReviewDebt.value) return
    const item = 'transactionId' in target ? target : reviewItemFromTx(target)
    if (item) reviewDialogItem.value = item
  }

  function closeReviewDialog() {
    if (reviewSaving.value) return
    reviewDialogItem.value = null
  }

  async function confirmReview(note: string) {
    const item = reviewDialogItem.value
    if (!item || reviewSaving.value) return
    reviewSaving.value = true
    try {
      await reviewDebtTransaction(item.transactionId, note, item.reviewVersion)
      showToast({ severity: 'success', summary: '已复核', detail: `${item.ledgerAddress} ¥${item.amount.toLocaleString()}`, life: 2000 })
      reviewDialogItem.value = null
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'DEBT_REVIEW_CHANGED' || error.code === 'DEBT_REVIEW_NOT_PENDING')) {
        reviewDialogItem.value = null
      }
      showToast({ severity: 'error', summary: '复核失败', detail: errMsg(error), life: 3500 })
    } finally {
      reviewSaving.value = false
    }
    await loadPendingReviews()
    const ledger = inlineLedger.value
    if (ledger?.id === item.ledgerId) await openInline(ledger)
  }

  /** 待复核清单里点地址：打开那个账本看上下文（已归档的也能看，只是不能记账） */
  async function openReviewLedger(item: PendingDebtReview) {
    const target = ledgers.value.find(ledger => ledger.id === item.ledgerId)
    if (!target) {
      showToast({ severity: 'warn', summary: '欠款地址不存在', detail: '请刷新账本后重试', life: 2500 })
      return
    }
    await openInline(target)
  }

  function openEditTx(tx: DebtTransaction) {
    if (txModalVisible.value || txSaving.value) return
    if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
      showToast({ severity: 'warn', summary: '已归档账本不可编辑', life: 2000 })
      return
    }
    if (inlineLedger.value.id !== tx.ledgerId) return
    if (!canEditLedgerTransaction(tx)) return
    if (tx.sourceType === 'ACCOUNT_ENTRY') {
      showToast({ severity: 'info', summary: '请在资金流水中修改这笔收款', life: 2600 })
      return
    }
    editingTx.value = tx
    activePaymentReminder.value = null
    paymentPrefill.value = null
    openTxModal(inlineLedger.value, tx.type)
  }

  function canEditLedgerTransaction(tx: DebtTransaction) {
    return inlineLedger.value?.status === 'ACTIVE' && tx.sourceType !== 'ACCOUNT_ENTRY'
      && !tx.requiresReceiptReconciliation && (tx.sourceType !== 'LINKED_DEBT_RECEIPT' || canEditAccount.value)
  }

  function canDeleteLedgerTransaction(tx: DebtTransaction) {
    if (tx.sourceType === 'ACCOUNT_ENTRY') return false
    if (tx.type === 'DEBT' && tx.amount > 0 && !canReviewDebt.value) return false
    if (tx.sourceType === 'LINKED_DEBT_RECEIPT' || tx.requiresReceiptReconciliation) {
      return canEditAccount.value && !(tx.sourceType === 'LINKED_DEBT_RECEIPT' && tx.requiresReceiptReconciliation)
    }
    return inlineLedger.value?.status === 'ACTIVE'
  }

  async function reloadConflictedTx() {
    const editing = editingTx.value
    if (!editing || txSaving.value) return
    txSaving.value = true
    try {
      const rows = await getLedgerTransactions(editing.ledgerId)
      const latest = rows.find(item => item.id === editing.id)
      if (!latest) {
        txConflict.value = '这笔流水已删除或移到其他账本。当前草稿仍可查看。'
        return
      }
      confirm.require({
        header: '按最新记录重新编辑',
        message: `当前账本记录为 ${latest.date} ¥${latest.amount.toLocaleString()}（${latest.method || '无付款方式'}），备注「${latest.remark || '无'}」。确认后用这笔最新记录重新打开表单。`,
        acceptLabel: '重新编辑',
        rejectLabel: '保留草稿',
        defaultFocus: 'reject',
        accept: () => {
          editingTx.value = latest
          txCommandId = null
          txConflict.value = ''
          txModalResetKey.value += 1
        },
      })
    } catch (error) {
      showToast({ severity: 'error', summary: '读取最新流水失败', detail: errMsg(error), life: 3500 })
    } finally {
      txSaving.value = false
    }
  }

  function canPickDeposit() {
    return txModalVisible.value && !txSaving.value && !activePaymentReminder.value
      && editingTx.value?.sourceType !== 'ACCOUNT_PAYMENT_REMINDER'
  }

  async function loadDepositRows() {
    depositPickerLoading.value = true
    try {
      const rows = await getDeposits()
      const currentDepositId = editingTx.value?.depositId ?? null
      depositRows.value = rows.filter(row =>
        ((row.status === 'PENDING_DEDUCTION' || row.status === 'PARTIALLY_DEDUCTED')
          && (row.remainingAmount ?? row.depositAmount) > 0)
        || (currentDepositId != null && row.id === currentDepositId))
    } catch (error) {
      showToast({ severity: 'error', summary: '定金列表加载失败', detail: errMsg(error), life: 3500 })
    } finally {
      depositPickerLoading.value = false
    }
  }

  async function handleOpenDepositPicker() {
    if (!canPickDeposit()) return
    openDepositPicker()
    await loadDepositRows()
  }

  function applyDeposit(row = selectedDeposit.value) {
    if (!row || !canPickDeposit()) return
    selectedDeposit.value = row
    const editingSameDeposit = editingTx.value?.depositId != null && editingTx.value.depositId === row.id
    const availableCents = moneyToCents(row.remainingAmount ?? row.depositAmount)
      + (editingSameDeposit ? moneyToCents(editingTx.value?.amount) : 0)
    const dueCents = moneyToCents(txModalLedger.value?.total ?? 0)
      + (editingTx.value?.type === 'PAYMENT' ? moneyToCents(editingTx.value.amount) : 0)
    paymentPrefill.value = {
      key: Date.now(),
      amount: centsToMoney(Math.min(availableCents, Math.max(0, dueCents))),
      method: row.paymentMethod || '',
      depositOrderNo: row.orderNo,
      depositId: row.id,
      expectedDepositVersion: row.version,
      depositAmount: row.depositAmount,
      depositRemainingAmount: centsToMoney(availableCents),
      remark: `订单号：${row.orderNo || ''}`,
    }
    closeDepositPicker()
  }

  async function executeTxCommand(record: PendingDebtTxCommand) {
    txSaving.value = true
    try {
      if (record.editingTxId != null) {
        const saved = await updateDebtTransaction(record.editingTxId, record.payload)
        showToast({ severity: 'success', summary: saved?.sourceType === 'LINKED_DEBT_RECEIPT' ? '已同步更新每日流水' : '流水已更新', life: 2000 })
      } else {
        const created = await createDebtTransaction(record.payload)
        const detail = [
          created?.sourceType === 'LINKED_DEBT_RECEIPT' ? '已同步每日流水' : '',
          created?.writeOff?.needsReview ? `减免 ¥${created.writeOff.amount.toLocaleString()} 超过审核金额，已标记待复核`
            : created?.needsReview
              ? (created.type === 'WRITE_OFF' ? '超过减免审核金额，已标记待复核' : '对不上销售退货单，已标记待复核')
              : '',
        ].filter(Boolean).join(' · ')
        showToast({
          severity: 'success',
          summary: record.payload.type === 'DEBT' ? '已记欠款'
            : record.payload.type === 'WRITE_OFF' ? '已记减免'
              : created?.writeOff ? `已记收款和减免 ¥${created.writeOff.amount.toLocaleString()}` : '已记收款',
          detail,
          life: detail ? 3200 : 2000,
        })
      }
      clearPendingTxCommand(record.ledgerId)
      pendingTxCommand.value = null
      txCommandId = null
      await load()
      const refreshed = ledgers.value.find(l => l.id === record.ledgerId)
      if (refreshed) {
        if (inlineLedger.value?.id === record.ledgerId) await openInline(refreshed)
        if (!record.closeAfterSave) txModalLedger.value = cloneLedgerForTxModal(refreshed)
      }
      paymentPrefill.value = null
      if (record.closeAfterSave) {
        txModalVisible.value = false
      } else {
        txModalResetKey.value += 1
      }
    } catch (error) {
      if (isDefinitiveClientRejection(error)) {
        clearPendingTxCommand(record.ledgerId)
        pendingTxCommand.value = null
        txCommandId = null
        if (error instanceof ApiError && error.code === 'DEBT_TRANSACTION_CHANGED') {
          txConflict.value = record.editingTxId != null
            ? '收款已更新。草稿已保留，请核对最新记录后再提交。'
            : '原每日流水已更新。草稿已保留，请重新从收款待办打开核对。'
          await loadPaymentReminders()
        }
        showToast({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
      } else {
        pendingTxCommand.value = record
        txCommandId = record.commandId
        showToast({
          severity: 'error',
          summary: '保存结果未确认',
          detail: `${errMsg(error)}。请点击「重试确认结果」，避免重复入账`,
          life: 4500,
        })
      }
    } finally {
      txSaving.value = false
    }
  }

  async function onSaveTx(data: CreateDebtTxDto, options: { closeAfterSave: boolean } = { closeAfterSave: true }) {
    const ledger = txModalLedger.value
    const editing = editingTx.value
    if (txSaving.value || txConflict.value || pendingTxCommand.value || !txModalVisible.value || !ledger || data.ledgerId !== ledger.id) return
    const targetLedgerId = editing?.ledgerId ?? ledger.id
    if (targetLedgerId !== ledger.id) return
    const reminder = activePaymentReminder.value
    if (reminder && (data.type !== 'PAYMENT' || data.depositId || data.depositOrderNo)) {
      showToast({ severity: 'warn', summary: '资金流水补录只能登记该笔收款' })
      return
    }
    txCommandId ??= createCommandId()
    const payload: CreateDebtTxDto = {
      ...data,
      ledgerId: targetLedgerId,
      commandId: txCommandId,
      ...(editing ? { expectedVersion: editing.version } : {}),
      ...(reminder && !editing
        ? { sourceType: 'ACCOUNT_PAYMENT_REMINDER', sourceKey: reminder.syncKey, expectedAccountVersion: reminder.version }
        : {}),
    }
    const record: PendingDebtTxCommand = {
      commandId: txCommandId,
      ledgerId: targetLedgerId,
      editingTxId: editing?.id ?? null,
      payload,
      closeAfterSave: options.closeAfterSave || Boolean(reminder || editing),
      reminderSyncKey: reminder?.syncKey ?? null,
      createdAt: Date.now(),
    }
    writePendingTxCommand(record)
    await executeTxCommand(record)
  }

  async function retryPendingTxCommand() {
    const record = pendingTxCommand.value
    if (!record || txSaving.value) return
    await executeTxCommand(record)
  }

  async function discardPendingTxCommand() {
    const record = pendingTxCommand.value
    if (!record || txSaving.value) return
    txSaving.value = true
    try {
      await load()
      const refreshed = ledgers.value.find(l => l.id === record.ledgerId)
      if (refreshed) {
        if (inlineLedger.value?.id === record.ledgerId) await openInline(refreshed)
        if (txModalLedger.value?.id === record.ledgerId) txModalLedger.value = cloneLedgerForTxModal(refreshed)
      }
      clearPendingTxCommand(record.ledgerId)
      pendingTxCommand.value = null
      txCommandId = null
      showToast({ severity: 'info', summary: '已刷新账本并清除待确认草稿', life: 2500 })
    } finally {
      txSaving.value = false
    }
  }

  const salesOrderDeleteTarget = ref<SalesOrderDeletePrompt | null>(null)
  const salesOrderDeleteBusy = ref(false)
  let checkingDeleteTxId: number | string | null = null

  async function executeDeleteTx(ledger: Ledger, tx: DebtTransaction, orphanedAccountSource: boolean) {
    const linkedReceipt = tx.sourceType === 'LINKED_DEBT_RECEIPT'
    try {
      const result = await deleteDebtTransaction(ledger.id, tx.id, tx.version, orphanedAccountSource)
      const summary = result?.ledgerReopened
        ? (result.deletedWriteOffCount ? '收款及附带减免已撤销，账本已恢复' : '收款已撤销，账本已恢复')
        : linkedReceipt
          ? (result?.deletedWriteOffCount ? '已撤销收款、每日流水及附带减免' : '已撤销收款和每日流水')
          : (result?.deletedWriteOffCount ? '已删除流水及附带减免' : '流水已删除')
      showToast({ severity: 'success', summary, life: 2200 })
      await load()
      if (inlineLedger.value) {
        const refreshed = ledgers.value.find(l => l.id === inlineLedger.value!.id)
        if (refreshed) await openInline(refreshed)
      }
    } catch (error) {
      showToast({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 3500 })
      if (error instanceof ApiError && error.status === 409) {
        await load()
        if (inlineLedger.value?.id === ledger.id) await openInline(inlineLedger.value)
      }
    }
  }

  function closeSalesOrderDeleteDialog() {
    if (salesOrderDeleteBusy.value) return
    salesOrderDeleteTarget.value = null
  }

  function openSalesOrderFromDeleteDialog() {
    const target = salesOrderDeleteTarget.value
    if (!target || salesOrderDeleteBusy.value) return
    salesOrderDeleteTarget.value = null
    void router.push(`/sales-orders/${target.order.orderId}`)
  }

  async function confirmSalesOrderDelete() {
    const target = salesOrderDeleteTarget.value
    const ledger = inlineLedger.value
    if (!target || !ledger || ledger.id !== target.tx.ledgerId || salesOrderDeleteBusy.value) return
    salesOrderDeleteBusy.value = true
    try {
      await executeDeleteTx(ledger, target.tx, false)
      salesOrderDeleteTarget.value = null
    } finally {
      salesOrderDeleteBusy.value = false
    }
  }

  async function onDeleteTx(tx: DebtTransaction, options: { orphanedAccountSource?: boolean } = {}) {
    const ledger = inlineLedger.value
    const orphanedAccountSource = options.orphanedAccountSource === true
    const linkedReceipt = tx.sourceType === 'LINKED_DEBT_RECEIPT'
    if (!ledger || ledger.id !== tx.ledgerId) return
    if (tx.sourceType === 'ACCOUNT_ENTRY') {
      showToast({ severity: 'info', summary: '请在资金流水中删除这笔收款', life: 2600 })
      return
    }
    if (tx.type === 'DEBT' && tx.amount > 0 && !canReviewDebt.value) {
      showToast({ severity: 'warn', summary: '删除欠款需要「复核地址账本」权限', detail: '请找管理员处理', life: 3000 })
      return
    }
    if (orphanedAccountSource && !canEditAccount.value) {
      showToast({ severity: 'warn', summary: '撤销收款需要「编辑每日流水 / 定金」权限', life: 2500 })
      return
    }
    if (!orphanedAccountSource && !canDeleteLedgerTransaction(tx)) {
      if ((linkedReceipt || tx.requiresReceiptReconciliation) && !canEditAccount.value) {
        showToast({ severity: 'warn', summary: '撤销已同步或待核对的收款需要「编辑每日流水 / 定金」权限', life: 2500 })
      } else if (linkedReceipt && tx.requiresReceiptReconciliation) {
        showToast({ severity: 'warn', summary: '请先在收款待办中核对这笔收款的每日流水关联', life: 2500 })
      } else {
        showToast({ severity: 'warn', summary: '已归档账本不可删除流水', life: 2000 })
      }
      return
    }
    // 关联本系统「已过账且未红冲」销售单 / 销售退货单的欠款流水：先核对最新单据状态，命中则弹强提示二次确认
    const orderNo = (tx.orderNo ?? '').trim()
    if (!orphanedAccountSource && tx.type === 'DEBT' && orderNo && !orderNo.startsWith('[')) {
      if (checkingDeleteTxId !== null || salesOrderDeleteBusy.value) return
      checkingDeleteTxId = tx.id
      let lookup = null
      try {
        lookup = await lookupDebtSalesOrder(orderNo, ledger.id).catch(() => null)
      } finally {
        checkingDeleteTxId = null
      }
      if (inlineLedger.value?.id !== ledger.id) return
      const activeSalesOrder = resolveActiveSalesOrderDeleteTarget(tx, lookup)
      if (activeSalesOrder) {
        salesOrderDeleteTarget.value = {
          ledgerAddress: ledger.address,
          tx,
          order: activeSalesOrder,
        }
        return
      }
    }
    const hasLinkedWriteOff = tx.type === 'PAYMENT' && inlineTx.value.some(item => item.linkedPaymentId === Number(tx.id))
    const linkedWriteOffNote = hasLinkedWriteOff ? '（一并登记的减免也将同时撤销）' : ''
    confirm.require({
      message: orphanedAccountSource
        ? `资金流水已删除或变更。确认后将撤销「${ledger.address}」的该笔收款${linkedWriteOffNote}并重算欠款。${ledger.status === 'ARCHIVED' ? '账本将恢复为活跃。' : ''}`
        : linkedReceipt ? `将同时撤销这笔账本收款和对应的每日流水${linkedWriteOffNote}，并重算欠款余额。`
          : tx.requiresReceiptReconciliation ? `将撤销这笔待核对的账本收款${linkedWriteOffNote}，保留现有每日流水并重算欠款余额。`
          : `确认删除这条流水记录${linkedWriteOffNote}？删除后将重新计算账本余额。`,
      header: orphanedAccountSource ? '撤销失去来源的收款' : '删除确认',
      rejectLabel: '取消',
      acceptLabel: orphanedAccountSource ? '撤销收款' : '删除',
      acceptClass: 'p-button-danger',
      accept: () => executeDeleteTx(ledger, tx, orphanedAccountSource),
    })
  }

  async function onArchiveLedger() {
    if (!inlineLedger.value) return
    const ledgerId = inlineLedger.value.id
    const archivedAddress = inlineLedger.value.address
    confirm.require({
      message: '账本归档后将只能查看，无法记账，是否归档。',
      header: '归档确认',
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

  async function flashFocusedTx(txId: number) {
    clearFocusedTx()
    await nextTick()
    focusedTxId.value = txId
    focusTxTimer = setTimeout(() => {
      focusTxTimer = null
      if (focusedTxId.value === txId) focusedTxId.value = null
    }, 3000)
  }

  async function openLedgerFromRoute(target: Ledger) {
    const txId = Number(route.query.tx) || null
    if (!await openInline(target) || !txId) return
    await nextTick()
    if ((Number(route.query.tx) || null) !== txId || inlineLedger.value?.id !== target.id) return
    document.getElementById(`debt-tx-${txId}`)?.scrollIntoView({ block: 'center' })
    await flashFocusedTx(txId)
  }

  watch(() => [route.query.focus, route.query.tx], ([focus]) => {
    const target = ledgers.value.find(l => l.id === Number(focus))
    if (target) void openLedgerFromRoute(target)
  })

  const ledgerSync = useDataSyncRefresh(['debt-ledgers'], async () => {
    const currentId = inlineLedger.value?.id
    await load()
    if (currentId && inlineLedger.value?.id === currentId) await openInline(inlineLedger.value)
  }, {
    canRefresh: () => !txModalVisible.value,
  })
  watch(txModalVisible, visible => { if (!visible) ledgerSync.refreshIfNeeded() })

  onMounted(load)
  onBeforeUnmount(clearFocusedTx)

  return {
    // Data
    ledgers,
    ledgersError,
    load,
    paymentReminders,
    pendingReviews,
    canReviewDebt,
    actionableReminders,
    ignoredReminders,
    remindersLoading,
    reminderCountByLedger,
    reminderPanelOpenRequest,
    loading,
    // Filters
    filters,
    hideSettledActiveLedgers,
    sortMode,
    filtered,
    // Print
    printGeneratedAt,
    printMode,
    statementDocs,
    statementLoading,
    debtSummaryRows,
    debtSummaryTotal,
    debtSummaryTxCount,
    exportCurrentLedgerPdf,
    exportDebtSummaryPdf,
    // Inline pane
    inlineLedger,
    inlineTx,
    inlineTxLoading,
    inlineTxError,
    inlineTxLoadedLedgerId,
    openInline,
    closeInline,
    // KPI computed
    inlineAccDebt,
    inlineAccPaid,
    inlineAccWriteOff,
    totalReceivable,
    monthDebt,
    monthDebtCount,
    monthLedgerReduction,
    monthAccountReceipt,
    monthAccountReceiptCount,
    topCustomers,
    debtLedgerCount,
    activeLedgerCount,
    creditLedgerCount,
    isSettledAmount,
    // Grouped transactions
    inlineGroupedTx,
    // Modals
    quickLedgerVisible,
    openQuickLedger,
    onQuickLedgerCreated,
    // Tx modal
    txModalVisible,
    txSaving,
    txModalMode,
    txModalResetKey,
    editingTx,
    txModalLedger,
    activePaymentReminder,
    paymentPrefill,
    closeTxModal,
    openTxForm,
    openPaymentReminder,
    openReminderPanel,
    ignorePaymentReminder,
    linkPaymentReminder,
    focusedTxId,
    restorePaymentReminder,
    reminderBusyKey,
    ignoreDialogVisible,
    ignoreDialogReminder,
    confirmIgnorePaymentReminder,
    closeIgnoreDialog,
    registerFromIgnoreDialog,
    openEditTx,
    canEditLedgerTransaction,
    canDeleteLedgerTransaction,
    canEditAccount,
    txConflict,
    pendingTxCommand,
    reloadConflictedTx,
    retryPendingTxCommand,
    discardPendingTxCommand,
    onSaveTx,
    onDeleteTx,
    salesOrderDeleteTarget,
    salesOrderDeleteBusy,
    closeSalesOrderDeleteDialog,
    openSalesOrderFromDeleteDialog,
    confirmSalesOrderDelete,
    // Review
    reviewDialogItem,
    reviewSaving,
    openReviewDialog,
    closeReviewDialog,
    confirmReview,
    openReviewLedger,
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
