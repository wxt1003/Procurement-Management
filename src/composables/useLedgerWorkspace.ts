import { ref, computed, onMounted, watch, inject, provide } from 'vue'
import type { InjectionKey } from 'vue'
import { useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import type { ToastMessageOptions } from 'primevue/toast'
import { useConfirm } from 'primevue/useconfirm'
import {
  getLedgers, getLedgerTransactions, createDebtTransaction, updateDebtTransaction,
  deleteDebtTransaction, archiveLedger, debtOrderNoExists, getAccountPaymentReminders, getDebtStats,
  ignoreAccountPaymentReminder, restoreAccountPaymentReminder, getPendingDebtReviews, reviewDebtTransaction,
} from '../services/debtService'
import { ApiError } from '../services/api'
import { getDeposits } from '../services/depositService'
import { errMsg } from '../utils/errors'
import { centsToMoney, moneyToCents, sumMoney } from '../utils/money'
import { copyTextToClipboard } from '../utils/clipboard'
import { useLedgerFilters } from './useLedgerFilters'
import { useLedgerPrint } from './useLedgerPrint'
import { useLedgerDepositPicker } from './useLedgerDepositPicker'
import type { Ledger, DebtTransaction, DebtTxType, CreateDebtTxDto, DepositRecord, AccountPaymentReminder, DebtDashboardStats, DebtCustomerRank, PendingDebtReview } from '../types'
import { useDataSyncRefresh } from './useDataSyncRefresh'
import { usePermissions } from './usePermissions'
import type { IconMenuItem } from '../components/common/icons'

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
  const { canReviewDebt } = usePermissions()
  /** 待复核的账本流水（跨地址）。只有「复核地址账本」权限的人拉得到，其他人恒为空 */
  const pendingReviews = ref<PendingDebtReview[]>([])

  // ── Inline pane ─────────────────────────────────────────────────────────
  const inlineLedger = ref<Ledger | null>(null)
  const inlineTx     = ref<DebtTransaction[]>([])

  /**
   * 能真正动手处理的待办 —— 已归档账本的待办进不了这里。
   *
   * 角标、横幅、Popover 列表、地址行 pill、列表置顶排序**全部**走这一份，
   * 口径由构造保证一致：不会再出现「横幅说 3 笔、列表里却只找得到 2 个带 pill 的地址，
   * 点第 3 笔只弹一句『账本已归档』」这种对不上的情况。办不了的活儿不进计数。
   */
  const actionableReminders = computed(() =>
    paymentReminders.value.filter(reminder => reminder.ledgerStatus === 'ACTIVE' && !reminder.ignoredAt))

  /**
   * 用户按过「忽略」的那些。不进角标、不进横幅、不参与排序 —— 但**必须留在手边**：
   * 忽略是一句「这笔账本里记过了」的口头担保，人会记错，也会点错。
   * 待办面板底部收着它们，随时能放回来。
   */
  const ignoredReminders = computed(() =>
    paymentReminders.value.filter(reminder => reminder.ledgerStatus === 'ACTIVE' && reminder.ignoredAt))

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
    const isInitial = ledgers.value.length === 0
    if (isInitial) {
      loading.value = true
    }
    try {
      const [loadedLedgers] = await Promise.all([getLedgers(), loadPaymentReminders(), loadDebtStats(), loadPendingReviews()])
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
  /** 减免（抹零 / 优惠 / 折让）单独累计：不是钱，不算进「累计收款」 */
  const inlineAccWriteOff = computed(() => sumMoney(inlineTx.value.filter(t => t.type === 'WRITE_OFF').map(t => t.amount)))
  const totalReceivable = computed(() => sumMoney(ledgers.value.filter(l => l.status === 'ACTIVE' && l.total > 0).map(l => l.total)))
  const debtLedgerCount = computed(() => ledgers.value.filter(l => moneyToCents(l.total) > 0 && l.status === 'ACTIVE').length)
  const activeLedgerCount = computed(() => ledgers.value.filter(l => l.status === 'ACTIVE').length)
  const creditLedgerCount = computed(() => ledgers.value.filter(l => moneyToCents(l.total) < 0).length)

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
  const quickLedgerVisible = ref(false)

  function exportCurrentLedgerStatement() {
    return exportCurrentLedgerPdf(showToast)
  }

  function exportAllDebtSummary() {
    return exportDebtSummaryPdf(showToast)
  }

  const moreActionItems = computed<IconMenuItem[]>(() => [
    {
      label: '打印所有欠款',
      icon: 'document-pdf',
      command: () => {
        exportAllDebtSummary()
      }
    }
  ])

  function openQuickLedger() {
    quickLedgerVisible.value = true
  }
  /** 快速建档弹窗建完（新客户或老客户新增地址）：刷新列表并定位到这个账本 */
  async function onQuickLedgerCreated(created: Ledger) {
    quickLedgerVisible.value = false
    await load()
    openInline(created)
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
    depositAmount?: number
    depositRemainingAmount?: number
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
    // 普通记账不该继承上一次待办/定金留下的预填（closeTxModal 的清理是延迟 150ms 的）
    paymentPrefill.value = null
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
  // ── 待办「忽略」 ─────────────────────────────────────────────────────────
  /**
   * 「这笔账本里已经记过了」。
   *
   * 先不带 force 打过去，让**后端**判断有没有证据（同地址同金额、±7 天内、未被关联的收款）：
   *   · 找到了 → 后端把两边接上，待办自然消失，这里只负责说清楚接的是哪一笔；
   *   · 没找到 → 后端抛 NO_MATCH，这里弹窗把后果讲明白，用户确认后带 force 再来一次。
   *
   * 判断放在后端而不是直接看 reminder.likelyMatch：那份数据是上次加载时的快照，
   * 这中间账本可能已经被别人改过。行上的 likelyMatch 只用来给用户看，不用来做决定。
   */
  const ignoreDialogReminder = ref<AccountPaymentReminder | null>(null)
  const ignoreDialogVisible = ref(false)
  const reminderBusyKey = ref('')

  async function ignorePaymentReminder(reminder: AccountPaymentReminder, force = false) {
    if (reminderBusyKey.value) return
    reminderBusyKey.value = reminder.syncKey
    try {
      const result = await ignoreAccountPaymentReminder(reminder.syncKey, force)
      ignoreDialogVisible.value = false
      if (result.resolution === 'LINKED' && result.match) {
        showToast({
          severity: 'success',
          summary: '已关联账本里的这笔收款',
          detail: `${reminder.ledgerAddress} · ${result.match.date} · ¥${reminder.amount.toLocaleString()}`,
          life: 3500,
        })
      } else if (result.resolution === 'ALREADY_LINKED') {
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
      if (error instanceof ApiError && error.code === 'ACCOUNT_PAYMENT_REMINDER_NO_MATCH') {
        ignoreDialogReminder.value = reminder
        ignoreDialogVisible.value = true
        return
      }
      showToast({ severity: 'error', summary: '忽略失败', detail: errMsg(error), life: 3500 })
    } finally {
      reminderBusyKey.value = ''
    }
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
    if (reminderBusyKey.value) return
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
    if (!ledger) return null
    return {
      transactionId: Number(tx.id),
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
      await reviewDebtTransaction(item.transactionId, note)
      showToast({ severity: 'success', summary: '已复核', detail: `${item.ledgerAddress} ¥${item.amount.toLocaleString()}`, life: 2000 })
      reviewDialogItem.value = null
    } catch (error) {
      showToast({ severity: 'error', summary: '复核失败', detail: errMsg(error), life: 3500 })
    } finally {
      reviewSaving.value = false
    }
    await loadPendingReviews()
    if (inlineLedger.value?.id === item.ledgerId) inlineTx.value = await getLedgerTransactions(item.ledgerId)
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
      const rows = await getDeposits()
      depositRows.value = rows.filter(row => (row.status === 'PENDING_DEDUCTION' || row.status === 'PARTIALLY_DEDUCTED')
        && (row.remainingAmount ?? row.depositAmount) > 0)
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
    const availableCents = moneyToCents(row.remainingAmount ?? row.depositAmount)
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
      depositRemainingAmount: row.remainingAmount ?? row.depositAmount,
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
        const created = await createDebtTransaction(payload)
        // 手录的收款被后端认领成了某条资金流水待办 —— 用户没点过待办入口，
        // 待办却少了一条，不说一声他会以为通知自己丢了。
        const autoClaimed = !payload.sourceType && created?.sourceType === 'ACCOUNT_PAYMENT_REMINDER'
        const detail = autoClaimed
          ? '金额与地址对上了资金流水的欠款入账，已一并销掉该笔收款待办'
          : created?.writeOff?.needsReview
            ? `减免 ¥${created.writeOff.amount.toLocaleString()} 超过审核金额，已标记待复核`
            : created?.needsReview
              ? (created.type === 'WRITE_OFF' ? '超过减免审核金额，已标记待复核' : '对不上销售退货单，已标记待复核')
              : created?.missingAccountEntry
                ? '每日流水里还没有这笔钱，会在每日流水页提醒补记；记上对应的欠款入账后自动消除'
                : undefined
        showToast({
          severity: 'success',
          summary: data.type === 'DEBT' ? '已记欠款'
            : data.type === 'WRITE_OFF' ? '已记减免'
              : created?.writeOff ? `已记收款和减免 ¥${created.writeOff.amount.toLocaleString()}` : '已记收款',
          detail,
          life: detail ? 3200 : 2000,
        })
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
    // 后端同样拦；这里先说清楚，免得确认完了才被拒
    if (tx.type === 'DEBT' && tx.amount > 0 && !canReviewDebt.value) {
      showToast({ severity: 'warn', summary: '删除欠款需要「复核地址账本」权限', detail: '请找管理员处理', life: 3000 })
      return
    }
    const ledgerId = inlineLedger.value.id
    const ledgerAddress = inlineLedger.value.address
    confirm.require({
      message: options.orphanedAccountSource
        ? `流水记录已删除或变更，即将删除"${ledgerAddress}"的付款记录并重新计算欠款金额。`
        : '确认删除这条流水记录？删除后将重新计算账本余额。',
      header: options.orphanedAccountSource ? '删除失去来源的收款' : '删除确认',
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
    openInline,
    closeInline,
    // KPI computed
    inlineAccDebt,
    inlineAccPaid,
    inlineAccWriteOff,
    totalReceivable,
    monthDebt,
    monthDebtCount,
    monthPayment,
    monthPaymentCount,
    topCustomers,
    debtLedgerCount,
    activeLedgerCount,
    creditLedgerCount,
    isSettledAmount,
    // Grouped transactions
    inlineGroupedTx,
    // Modals
    quickLedgerVisible,
    moreActionItems,
    openQuickLedger,
    onQuickLedgerCreated,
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
    openReminderPanel,
    ignorePaymentReminder,
    restorePaymentReminder,
    reminderBusyKey,
    ignoreDialogVisible,
    ignoreDialogReminder,
    confirmIgnorePaymentReminder,
    closeIgnoreDialog,
    registerFromIgnoreDialog,
    openEditTx,
    onSaveTx,
    onDeleteTx,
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
