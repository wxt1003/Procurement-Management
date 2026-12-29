import { createAccountExpenses } from './account/expenses'
import type { ExpenseDraftOptions } from './account/expenses'
import { expenseSubtypeOf, typeGroupName } from '../domain/accountExpense'
import type { ExpenseSubtype } from '../types'
import { isPurchasePaymentRow } from './account/entryRules'
import { useWarehouseSwitchGuard } from './useCurrentWarehouse'
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import type { InjectionKey } from 'vue'
import { onBeforeRouteLeave, useRoute } from 'vue-router'
import { useAppToast } from './useAppToast'
import { useConfirmDialog } from './useConfirmDialog'
import { usePermissions } from './usePermissions'
import { isSystemAdmin } from '../services/authSession'
import { getPaymentInitialBalanceStatus, getPaymentMethods } from '../services/settingsService'
import {
  deleteAccountEntry as deleteAccountEntryCommand,
  getAccountEntries,
  getAccountEntrySummary,
  getPaymentBalancesBeforeDate,
  reorderAccountEntries as reorderAccountEntriesCommand,
  saveAccountEntry,
  saveAccountPurchasePayments,
} from '../services/accountService'
import { ApiError } from '../services/api'
import { linkExistingDebtReceipt, recordAccountForDebtReceipt } from '../services/debtService'
import { errMsg } from '../utils/errors'
import { KeyedSerialTaskQueue, LatestRequestGuard } from '../utils/asyncCoordination'
import {
  ACCOUNT_ROW_PERSISTENCE_DEFERRED,
  accountEntryBusinessSnapshot,
  planAccountRowPersistence,
} from '../utils/accountRowPersistence'
import { readAccountRecoveryDraft, removeAccountRecoveryDraft, writeAccountRecoveryDraft } from '../utils/accountRecoveryDraft'
import type { AccountRecoveryDraft } from '../utils/accountRecoveryDraft'
import { moneyToCents, sumMoney } from '../utils/money'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import type { DataChangeEvent } from '../services/dataSync'
import { ACCOUNT_ENTRY_TYPE_OPTIONS, depositStatusLabel, displayBillSubject, normalizeDepositStatus } from '../domain/accountPresentation'
import {
  detectNegativeBalanceExpense,
  formatNegativeBalanceMessage,
  NegativeBalanceCancelledError,
  type NegativeBalanceAlert,
} from '../domain/accountNegativeBalance'
import type { AccountDirection, AccountEntry, AccountEntryDraft, AccountEntrySummary, AccountEntryType, DebtReceiptAccountMatch, DepositRecord, MissingAccountEntry } from '../types'

export type { EntryRow, AddRowEntry, PaymentGroupEntry, TableRow, AccountSubView, DepositFormDraft, EntryCellField } from './account/types'
import type { EntryRow, AddRowEntry, PaymentGroupEntry, TableRow, AccountSubView } from './account/types'
import { SALES_ORDER_OUT_PREFIX, isSalesPaymentRow, salesPaymentOrderId, dateToIso, compactIsoDate, saleOrderPrefix, isBillEntryType, matchFullBillNo, formatBillNoSuffix, isSettlementEntryType, salesSettlementBalance, hasSalesSettlement, salesSettlementBadgeText, salesSettlementTitle, releaseSalesSettlementDeposit, debtLedgerBalanceLabel, isMeaningfulRow, isBlankRow, isIncompleteRow, isAddRowEntry, isPaymentGroupEntry, paymentGroupName, createAccountEntrySyncKey, createCommandId, getPreviousDayIso, mapSavedRows, shouldRetryLineRequest, cloneValue, recoveryStorage } from './account/entryRules'
import { depositSummary, rowDepositId, findDepositRecordForRow, canEditDepositRecord } from './account/depositLink'
import { formatNumber, formatMoney, formatSignedMoney, formatLedgerAmount, amountClass, debtOrderAmountClass, expenseFlowIcon, expenseFlowClass } from './account/format'
import { handleAmountFocus, focusInputInRow, handlePaymentEnter, handleEntryTypeEnter } from './account/gridDom'
import { createSalesSettlement } from './account/salesSettlement'
import { createDebtOrderPicker } from './account/debtOrderPicker'
import { createDeposits } from './account/deposits'
import { createBalances } from './account/balances'
import { createEntryCells } from './account/entryCells'
import { createMissingAccountEntries } from './account/missingAccountEntries'
import { createReconciliation } from './account/reconciliation'

function createAccountWorkspaceController() {
const AUTO_SAVE_DELAY = 800

/**
 * 子模块用的同步句柄。accountSync 要等下面的状态和刷新函数都齐了才创建，
 * 而子模块在前面就要拿到它，这里转发调用（调用发生在运行时，那时 accountSync 已经有了）。
 */
const accountSyncHandle = {
  get refreshing() { return accountSync.refreshing },
  refreshIfNeeded: (force?: boolean) => accountSync.refreshIfNeeded(force),
  markSynced: () => accountSync.markSynced(),
}

const route = useRoute()
const { toast } = useAppToast()
const { confirm, askConfirm } = useConfirmDialog()
/**
 * 没有「编辑每日流水 / 定金」权限 = 只读：格子不进编辑、不加行、不删行、不排序、不开定金 / 欠款弹窗，也不自动保存。
 * 权限还没取回来时也按只读，免得先让人改、取回来才发现存不进去
 */
const { canEditAccount, canEditPurchase } = usePermissions()
const isAdmin = ref(isSystemAdmin())
const todayIso = ref(dateToIso(new Date()))
const readOnly = computed(() => !canEditAccount.value)
const selectedDate = ref(new Date())
const activeDate = ref(dateToIso(selectedDate.value))
/** 非管理员查看当日之前的每日流水：只允许查看，修改需管理员权限 */
const isPastDateLocked = computed(() => !isAdmin.value && activeDate.value < todayIso.value)
/** 当前日期的每日流水是否只读（无编辑权限，或非管理员查看当日之前的流水） */
const ledgerReadOnly = computed(() => readOnly.value || isPastDateLocked.value)
/** 指定日期的每日流水是否受历史日期限制（用于跨日期补记、历史流水生成的定金） */
function isPastAccountDateLocked(date: string | null | undefined) {
  return !isAdmin.value && Boolean(date) && String(date) < todayIso.value
}
function syncAdminState() {
  isAdmin.value = isSystemAdmin()
}
function syncTodayIso() {
  const next = dateToIso(new Date())
  if (next !== todayIso.value) todayIso.value = next
}
function handleWindowVisibilityChange() {
  if (!document.hidden) syncTodayIso()
}
const accountSubView = ref<AccountSubView>('entries')
const reportDialogVisible = ref(false)
const rows = ref<EntryRow[]>([])
const paymentMethods = ref<string[]>([])
const destructiveEditSyncKey = ref<string | null>(null)
const negativeBalanceConfirming = ref(false)
const pausedNegativeBalanceRows = ref<Record<string, string>>({})
const pausedNegativeBalanceCount = computed(() => Object.keys(pausedNegativeBalanceRows.value).length)
const confirmedNegativeBalanceRows = new Map<string, string>()
const {
  salesSettlementPopover,
  salesSettlementLoading,
  salesSettlementSaving,
  salesSettlementVisible,
  salesSettlementAttention,
  salesSettlementDraft,
  salesSettlementTargetRow,
  salesSettlementActualAmount,
  salesSettlementDepositOptions,
  salesSettlementDepositAmount,
  salesSettlementGrossOutstanding,
  salesSettlementWriteOffAmount,
  salesSettlementOutstanding,
  salesSettlementEditorTitle,
  salesSettlementAmountLabel,
  salesSettlementAmountPlaceholder,
  openSalesSettlement,
  clearSalesSettlementAttention,
  handleSalesSettlementShow,
  handleSalesSettlementHide,
  handleSalesSettlementOutsidePointerDown,
  toggleSalesSettlementWriteOff,
  saveSalesSettlement,
  clearSalesSettlement,
} = createSalesSettlement({ accountSync: accountSyncHandle, findRowBySyncKey, flushAutoSave, toast })
const loading = ref(false)
const saving = ref(false)
const saveError = ref('')
const saveErrorCode = ref('')
const lastSavedAt = ref<Date | null>(null)
const {
  debtOrderDialogVisible,
  debtOrderLoading,
  debtOrderSearch,
  debtLedgers,
  debtLedgerSelectedId,
  debtOrderTargetRow,
  filteredDebtLedgers,
  hiddenDebtLedgerCount,
  selectedDebtLedger,
  loadDebtLedgers,
  openDebtOrderDialog,
  selectDebtLedger,
  applyDebtOrderSelection,
  handleDebtOrderDialogHide,
} = createDebtOrderPicker({ accountSync: accountSyncHandle, findRowBySyncKey, readOnly: ledgerReadOnly, scheduleAutoSave, toast })
const {
  depositDialogVisible,
  depositSaving,
  depositLoading,
  depositSearch,
  depositStatusFilter,
  deposits,
  depositsLoaded,
  depositStatusReasonVisible,
  depositStatusReasonSaving,
  depositStatusReason,
  depositStatusChangeTarget,
  depositForm,
  depositTargetRow,
  activeDeposits,
  depositTotal,
  depositDialogTitle,
  openDepositDialog,
  saveDepositDialog,
  loadDeposits,
  setDepositStatusFilter,
  newDepositRecord,
  editDepositRecord,
  updateDepositStatus,
  confirmDepositStatusChange,
  handleDepositStatusReasonHide,
  removeDepositRecord,
  handleDepositDialogHide,
} = createDeposits({ accountSync: accountSyncHandle, activeDate, confirm, destructiveEditSyncKey, findRowBySyncKey, flushAutoSave, focusAndFlashRow, isPastAccountDateLocked, ledgerReadOnly, loadDay, paymentMethods, readOnly, rows, selectedDate, toast })
const savedSnapshot = ref('')
const accountDatabaseGeneration = ref('')
const recoveryDraft = ref<AccountRecoveryDraft | null>(null)
const subjectSearch = ref('')
const groupMode = ref<'none' | 'payment' | 'type'>('none')
const GROUP_MODE_OPTIONS = [
  { label: '选择分组方式', value: 'none' },
  { label: '按支付方式分组', value: 'payment' },
  { label: '按类型分组', value: 'type' },
]
const groupModeOptions = GROUP_MODE_OPTIONS
const collapsedPaymentGroups = ref<string[]>([])
const flashingRowId = ref<EntryRow['id'] | null>(null)
let tempId = 1
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let flashTimer: ReturnType<typeof setTimeout> | null = null
let todayClockTimer: ReturnType<typeof setInterval> | null = null
const dayLoadGuard = new LatestRequestGuard()
let suppressAutoSave = false
const saveQueue = new KeyedSerialTaskQueue()
let syncNeedsFullRefresh = false
let syncNeedsDayRefresh = false
let syncNeedsOpeningBalanceRefresh = false
let syncNeedsDepositRefresh = false
let syncNeedsSettingsRefresh = false
let syncNeedsDebtRefresh = false

function findRowBySyncKey(syncKey: string | null) {
  if (!syncKey) return null
  return rows.value.find(row => row.syncKey === syncKey) ?? null
}

const paymentOptions = computed(() => paymentMethods.value.map(method => ({ label: method, value: method })))
const entryTypeOptions = computed(() => ACCOUNT_ENTRY_TYPE_OPTIONS.map(type => ({ label: type, value: type })))
const filteredRows = computed(() => {
  const keyword = subjectSearch.value.trim().toLowerCase()
  if (!keyword) return rows.value
  return rows.value.filter(row =>
    (row.subject || '').toLowerCase().includes(keyword)
    || String(row.amount || '').includes(keyword)
    || (row.remark || '').toLowerCase().includes(keyword)
    || (row.purchaseItems ?? []).some(it => [it.code, it.spec, it.supplierName].some(v => (v || '').toLowerCase().includes(keyword)))
    || (row.trackingNumbers ?? []).some(n => n.toLowerCase().includes(keyword))
  )
})
const tableRows = computed<TableRow[]>(() => [
  ...(groupMode.value === 'payment' ? buildGroupedRows() : groupMode.value === 'type' ? buildGroupedByTypeRows() : filteredRows.value),
  ...(ledgerReadOnly.value ? [] : [newAddRowEntry()]),
])

const incomeTotal = computed(() =>
  sumMoney(rows.value.filter(row => moneyToCents(row.amount) > 0).map(row => row.amount)),
)
const expenseTotal = computed(() =>
  -sumMoney(rows.value.filter(row => moneyToCents(row.amount) < 0).map(row => row.amount)),
)
const balance = computed(() => sumMoney([incomeTotal.value, -expenseTotal.value]))
const prevDaySummary = ref<AccountEntrySummary>({
  income: 0,
  expense: 0,
  balance: 0,
  count: 0,
})
const prevIncomeTotal = computed(() => prevDaySummary.value.income)
const prevExpenseTotal = computed(() => prevDaySummary.value.expense)
const prevBalance = computed(() => prevDaySummary.value.balance)
const validRows = computed(() => rows.value.filter(isMeaningfulRow))
const {
  initialBalances,
  inheritedBalances,
  balanceDraft,
  balanceDialogVisible,
  balanceDisplayDialogVisible,
  balanceActionsExpanded,
  balanceSaving,
  initialBalanceLocked,
  visibleBalanceMethods,
  displayedMethodBalances,
  loadVisibleBalanceMethods,
  toggleVisibleBalanceMethod,
  openBalanceDialog,
  saveInitialBalances,
} = createBalances({ activeDate, paymentMethods, toast, validRows })
const incomeRowCount = computed(() => validRows.value.filter(r => Number(r.amount || 0) > 0).length)
const expenseRowCount = computed(() => validRows.value.filter(r => Number(r.amount || 0) < 0).length)
const reconciliation = createReconciliation({
  canInteract: () => !expenses.expenseEditorVisible.value,
  activeDate, readOnly: ledgerReadOnly, paymentMethods,
  flush: () => flushAutoSave(true),
  applySnapshot: (snapshot, opening) => {
    accountDatabaseGeneration.value = snapshot.databaseGeneration
    inheritedBalances.value = opening
    replaceRows(mapSavedRows(snapshot.rows), activeDate.value, true)
    scheduleMissingEntriesRefresh()
    void loadDeposits(true).catch(() => undefined)
  },
  onClose: () => accountSync.refreshIfNeeded(),
})
const expenses = createAccountExpenses({ readOnly: ledgerReadOnly, canEditPurchase, rows, paymentMethods,
  flush: () => flushAutoSave(true), changed: () => { ensureBlankRow(); scheduleAutoSave() }, commitPayments: commitExpensePayments,
  revokePayment: revokePurchasePayment, onClose: () => accountSync.refreshIfNeeded(),
})
const { expenseEditorVisible, expenseBusy } = expenses
useWarehouseSwitchGuard(() => expenseEditorVisible.value ? '请先完成或取消费用登记' : false)
async function openExpenseEditor(row: EntryRow, subtype: ExpenseSubtype, options?: ExpenseDraftOptions) {
  try { await expenses.openExpenseEditor(row, subtype, options) }
  catch (error) { toast.add({severity:'warn',summary:errMsg(error),life:3500}) }
}
function handleExpenseSubtypeChange(row: EntryRow, subtype: ExpenseSubtype) {
  if (ledgerReadOnly.value || isSalesPaymentRow(row) || isPurchasePaymentRow(row)) return
  const apply = () => {
    if (subtype === 'PURCHASE' || subtype === 'LOGISTICS') { void openExpenseEditor(row, subtype); return }
    if (row.entryType !== '费用' || expenseSubtypeOf(row) !== subtype) {
      row.subject = ''; row.depositId = null; row.linkedDeposit = undefined; row.debtLedgerId = null
      row.entryType = '费用'; row.expenseSubtype = subtype; row.purchaseRecordId = null; row.purchaseItems = []; row.purchasePayment = undefined; row.trackingNumbers = []
      scheduleAutoSave()
    }
  }
  if (row.entryType === '定金') {
    confirm.require({header:'更改定金类型',message:'更改类型后将同步删除这条流水对应的待抵扣定金，确认继续？',accept:apply,rejectLabel:'取消',acceptLabel:'确认更改'})
  } else apply()
}
async function commitExpensePayments(drafts: AccountEntryDraft[], commandId: string): Promise<boolean> {
  const date = activeDate.value
  try {
    await flushAutoSave(true)
  } catch (error) {
    if (error instanceof NegativeBalanceCancelledError) return false
    throw error
  }
  let cancelled = false
  await saveQueue.run(date, async () => {
    const simulated = new Map(savedRowsByKey)
    for (const draft of drafts) {
      const alert = detectNegativeBalanceExpense(inheritedBalances.value, simulated.values(), draft)
      if (alert) {
        const accepted = await confirmNegativeBalance(alert)
        if (!accepted) {
          cancelled = true
          return
        }
      }
      simulated.set(String(draft.syncKey ?? ''), draft)
    }
    if (activeDate.value !== date) {
      cancelled = true
      return
    }
    const existingSaved = savedRowsByKey.get(String(drafts[0]?.syncKey ?? ''))
    const wasPurchaseEdit = Boolean(existingSaved && expenseSubtypeOf(existingSaved) === 'PURCHASE')
    const saved = await saveAccountPurchasePayments(date, drafts, commandId, accountDatabaseGeneration.value)
    if (activeDate.value !== date) return
    accountDatabaseGeneration.value = saved.databaseGeneration
    // The modal blocks further editing and flush above completes all local edits before replacing the day.
    replaceRows(mapSavedRows(saved.rows), date, true)
    const first = rows.value.find(row => row.syncKey === drafts[0]?.syncKey)
    if (first) focusAndFlashRow(first)
    const itemCount = drafts[0]?.purchaseItems?.length ?? (drafts[0]?.purchaseRecordId ? 1 : drafts.length)
    toast.add({
      severity: 'success',
      summary: wasPurchaseEdit ? `已更新合并流水（共关联 ${itemCount} 笔调货）` : `已合并 ${itemCount} 笔调货，回填 1 条流水`,
      life: 3000,
    })
  }, () => false)
  return !cancelled
}
async function revokePurchasePayment(target: EntryRow) {
  if (ledgerReadOnly.value) return
  if (!canEditPurchase.value) throw new Error('撤销货款需要编辑进货管理权限')
  const live = findRowBySyncKey(target.syncKey ?? null)
  if (!live) throw new Error('目标流水已不存在，请刷新后重试')
  const itemCount = live.purchaseItems?.length || (live.purchaseRecordId ? 1 : 0)
  const previousRows = cloneValue(rows.value)
  try {
    removeEntryRowOnly(live)
    await flushAutoSave(true)
    toast.add({ severity: 'success', summary: '已撤销货款登记', detail: `已删除流水并恢复 ${itemCount} 笔调货记录`, life: 3000 })
  } catch (error) {
    suppressAutoSave = true
    rows.value = previousRows
    ensureBlankRow()
    suppressAutoSave = false
    throw error
  }
}
const currentSnapshot = computed(() => serializeRows(activeDate.value))
const hasPendingChanges = computed(() => currentSnapshot.value !== savedSnapshot.value)
const {
  activeEntryCell,
  rowNumber,
  isEntryCellSelected,
  shouldShowEntryCellEditor,
  selectEntryCell,
  markEntryCellEditing,
  beginEntryCellEdit,
  finishEntryCellEdit,
  handleRemarkCellClick,
  handleSubjectCellDblClick,
  focusRowRemark,
  focusEntryCell,
} = createEntryCells({ openExpenseEditor, addRow, hasPendingChanges, openDebtOrderDialog, openDepositDialog, readOnly: ledgerReadOnly, rows, scheduleAutoSave })
const hasSaveConflict = computed(() => [
  'ENTRY_EDIT_CONFLICT',
  'ENTRY_DATE_CONFLICT',
  'ENTRY_REORDER_CONFLICT',
].includes(saveErrorCode.value))
const recoveryDraftAvailable = computed(() => Boolean(recoveryDraft.value))
const recoveryDraftTimeText = computed(() => {
  const value = recoveryDraft.value?.savedAt
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
})
const recoveryDraftReasonText = computed(() => {
  const reason = recoveryDraft.value?.reason ?? ''
  return reason === 'DATABASE_GENERATION_CHANGED' ? '数据库切换时保留' : '上次未完成的本地修改'
})
const incompleteStatusText = computed(() => '')
const saveStatusText = computed(() => {
  if (loading.value) return '加载中...'
  if (saving.value) return `自动保存中...${incompleteStatusText.value}`
  if (hasSaveConflict.value) return `保存冲突，已保留本地修改${incompleteStatusText.value}`
  if (saveError.value) return `自动保存失败，已保留未保存修改${incompleteStatusText.value}`
  if (pausedNegativeBalanceCount.value > 0) return `有 ${pausedNegativeBalanceCount.value} 笔负余额支出待确认`
  if (hasPendingChanges.value) return `编辑中..完成后将自动保存${incompleteStatusText.value}`
  if (lastSavedAt.value) {
    const hh = String(lastSavedAt.value.getHours()).padStart(2, '0')
    const mm = String(lastSavedAt.value.getMinutes()).padStart(2, '0')
    return `本次修改已自动保存 ${hh}:${mm}${incompleteStatusText.value}`
  }
  return `已就绪${incompleteStatusText.value}`
})
const debtEntrySubjectParts = (subject: string) =>
  subject.split(' · ').map(part => part.trim()).filter(Boolean)
const visibleDebtEntrySubjectParts = (subject: string) =>
  debtEntrySubjectParts(subject).filter(part => !/\b(?:XSCKD|XSTHD|CKD|THD)-\d{8}-\d+\b/.test(part))
const depositSubjectParts = (subject: string) =>
  subject.split(/[，,]/).map(part => part.trim()).filter(Boolean)

function billNoPrefixForRow(row: EntryRow, date = activeDate.value) {
  return `${saleOrderPrefix(row)}-${compactIsoDate(date)}-`
}

function normalizeBillSubject(value: string, date = activeDate.value, row?: EntryRow) {
  const trimmed = value.trim()
  if (!trimmed) return ''

  const fullMatch = matchFullBillNo(trimmed)
  if (fullMatch) {
    const suffix = formatBillNoSuffix(fullMatch[3])
    if (row?.entryType === '销售单') return `${saleOrderPrefix(row)}-${fullMatch[2]}-${suffix}`
    return `${SALES_ORDER_OUT_PREFIX}-${fullMatch[2]}-${suffix}`
  }

  if (/^\d+$/.test(trimmed)) {
    const prefix = row ? billNoPrefixForRow(row, date) : `${SALES_ORDER_OUT_PREFIX}-${compactIsoDate(date)}-`
    return `${prefix}${formatBillNoSuffix(trimmed)}`
  }

  return ''
}

function nextBillSubject(excludeRow?: EntryRow) {
  const prefix = excludeRow ? billNoPrefixForRow(excludeRow) : `${SALES_ORDER_OUT_PREFIX}-${compactIsoDate(activeDate.value)}-`
  const maxNo = rows.value.reduce((max, row) => {
    if (excludeRow && row.id === excludeRow.id) return max
    if (!isBillEntryType(row.entryType) || !row.subject.startsWith(prefix)) return max
    const suffix = row.subject.slice(prefix.length)
    if (!/^\d+$/.test(suffix)) return max
    return Math.max(max, Number(suffix))
  }, 0)
  return `${prefix}${String(maxNo + 1).padStart(4, '0')}`
}

function billPrefixForRow(row: EntryRow) {
  const fullMatch = matchFullBillNo(row.subject)
  if (fullMatch) return `${saleOrderPrefix(row)}-${fullMatch[2]}-`
  return billNoPrefixForRow(row)
}

function billSuffixForRow(row: EntryRow) {
  const fullMatch = matchFullBillNo(row.subject)
  if (fullMatch) return fullMatch[3]
  const prefix = billNoPrefixForRow(row)
  if (row.subject.startsWith(prefix)) return row.subject.slice(prefix.length)
  return /^\d+$/.test(row.subject) ? row.subject : ''
}

function updateBillSubject(row: EntryRow, value: string | undefined) {
  const nextValue = value ?? ''
  const fullMatch = matchFullBillNo(nextValue)
  if (fullMatch) {
    row.subject = normalizeBillSubject(nextValue, activeDate.value, row)
    return
  }

  const digits = nextValue.replace(/\D/g, '')
  row.subject = digits ? `${billNoPrefixForRow(row)}${digits}` : ''
}

function commitBillSubject(row: EntryRow) {
  if (!isBillEntryType(row.entryType)) return
  row.subject = normalizeBillSubject(row.subject, activeDate.value, row)
}

async function updateEntryPaymentMethod(row: EntryRow, paymentMethod: string) {
  if (ledgerReadOnly.value || row.paymentMethod === paymentMethod || isSalesPaymentRow(row) || isPurchasePaymentRow(row)) return
  if (row.entryType === '定金') {
    void openDepositDialog(row)
    return
  }
  row.paymentMethod = paymentMethod
  scheduleAutoSave()
}

async function handleEntryTypeChange(row: EntryRow, entryType: AccountEntryType) {
  if (ledgerReadOnly.value || isSalesPaymentRow(row) || isPurchasePaymentRow(row)) return
  const changed = row.entryType !== entryType
  const previousType = row.entryType
  if (changed && entryType === '定金') {
    void openDepositDialog(row)
    return
  }
  if (changed && previousType === '定金') {
    destructiveEditSyncKey.value = row.syncKey || null
    confirm.require({
      message: '改为其他类型将同步删除这条流水对应的待抵扣定金，确认继续？',
      header: '更改定金类型',
      rejectLabel: '取消',
      acceptLabel: '确认更改',
      accept: () => {
        const currentRow = findRowBySyncKey(destructiveEditSyncKey.value)
        destructiveEditSyncKey.value = null
        if (!currentRow) return
        currentRow.entryType = entryType
        currentRow.depositId = null
        currentRow.linkedDeposit = undefined
        currentRow.subject = ''
        scheduleAutoSave()
      },
      reject: () => { destructiveEditSyncKey.value = null },
    })
    return
  }
  if (changed && isSettlementEntryType(previousType)) releaseSalesSettlementDeposit(row)
  row.entryType = entryType
  if (changed) { row.expenseSubtype = entryType === '费用' ? 'DAILY' : null; row.purchaseRecordId = null; row.purchaseItems = []; row.purchasePayment = undefined; row.trackingNumbers = [] }
  if (changed) {
    row.subject = ''
    row.debtLedgerId = null
    scheduleAutoSave()
    return
  }
  if (entryType === '定金') {
    void openDepositDialog(row)
    return
  }
  if (!isBillEntryType(entryType)) return

  if (!row.subject.trim()) {
    row.subject = nextBillSubject(row)
    return
  }

  row.subject = normalizeBillSubject(row.subject, activeDate.value, row)
}

function isPaymentGroupCollapsed(method: string) {
  return collapsedPaymentGroups.value.includes(method)
}

function togglePaymentGroup(method: string) {
  if (isPaymentGroupCollapsed(method)) {
    collapsedPaymentGroups.value = collapsedPaymentGroups.value.filter(item => item !== method)
  } else {
    collapsedPaymentGroups.value = [...collapsedPaymentGroups.value, method]
  }
}

function buildGroupedRows(): TableRow[] {
  const order: string[] = []
  const groups = new Map<string, EntryRow[]>()

  for (const row of filteredRows.value) {
    const method = paymentGroupName(row)
    if (!groups.has(method)) {
      groups.set(method, [])
      order.push(method)
    }
    groups.get(method)!.push(row)
  }

  return order.flatMap(method => {
    const groupRows = groups.get(method) ?? []
    const meaningfulRows = groupRows.filter(isMeaningfulRow)
    const total = sumMoney(groupRows.map(row => row.amount))
    const header: PaymentGroupEntry = {
      id: `__payment-group-${method}__`,
      isPaymentGroupEntry: true,
      paymentMethod: method,
      count: meaningfulRows.length,
      total,
    }
    return isPaymentGroupCollapsed(method) ? [header] : [header, ...groupRows]
  })
}

function buildGroupedByTypeRows(): TableRow[] {
  const order: string[] = []
  const groups = new Map<string, EntryRow[]>()

  for (const row of filteredRows.value) {
    const type = typeGroupName(row)
    if (!groups.has(type)) {
      groups.set(type, [])
      order.push(type)
    }
    groups.get(type)!.push(row)
  }

  return order.flatMap(type => {
    const groupRows = groups.get(type) ?? []
    const meaningfulRows = groupRows.filter(isMeaningfulRow)
    const total = sumMoney(groupRows.map(row => row.amount))
    const header: PaymentGroupEntry = {
      id: `__type-group-${type}__`,
      isPaymentGroupEntry: true,
      paymentMethod: type,
      count: meaningfulRows.length,
      total,
    }
    return isPaymentGroupCollapsed(type) ? [header] : [header, ...groupRows]
  })
}

function normalizeRow(row: EntryRow, date: string): AccountEntryDraft {
  return {
    id: typeof row.id === 'number' ? row.id : undefined,
    syncKey: row.syncKey,
    version: row.version,
    sortOrder: row.sortOrder,
    date,
    direction: (Number(row.amount || 0) >= 0 ? 'INCOME' : 'EXPENSE') as AccountDirection,
    entryType: row.entryType === '成本' ? '费用' : row.entryType ?? '费用',
    expenseSubtype: expenseSubtypeOf(row),
    purchaseRecordId: row.entryType === '费用' ? row.purchaseRecordId ?? null : null,
    purchaseItems: expenseSubtypeOf(row) === 'PURCHASE' ? cloneValue(row.purchaseItems ?? []) : [],
    trackingNumbers: expenseSubtypeOf(row) === 'LOGISTICS' ? [...(row.trackingNumbers ?? [])] : [],
    purchasePayment: expenseSubtypeOf(row) === 'PURCHASE' ? row.purchasePayment : undefined,
    subject: isBillEntryType(row.entryType) ? normalizeBillSubject(row.subject, date, row) : row.subject,
    paymentMethod: row.paymentMethod,
    depositId: row.entryType === '定金' ? rowDepositId(row) : null,
    debtLedgerId: row.entryType === '欠款入账' ? Number(row.debtLedgerId || 0) || null : null,
    orderAmount: null,
    settlementDepositId: null,
    depositDeduction: 0,
    writeOffAmount: 0,
    amount: Number(row.amount || 0),
    remark: row.remark,
    linkedDeposit: row.linkedDeposit ? cloneValue(row.linkedDeposit) : undefined,
  }
}

function buildEntries(date: string) {
  return validRows.value.map((row, index) => ({
    ...normalizeRow(row, date),
    sortOrder: index,
  }))
}

function serializeRows(date: string) {
  return JSON.stringify(buildEntries(date))
}

function cancelAutoSave() {
  if (!autoSaveTimer) return
  clearTimeout(autoSaveTimer)
  autoSaveTimer = null
}

function scheduleAutoSave() {
  // 不再因为“有单元格正在编辑”整表停摆：编辑中的那一行会在 persistDay 里单独顺延
  if (suppressAutoSave || loading.value || ledgerReadOnly.value) return
  saveError.value = ''
  saveErrorCode.value = ''
  retryLineRequests.delete(activeDate.value)
  cancelAutoSave()
  if (!hasPendingChanges.value) return
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    void flushAutoSave().catch(() => undefined)
  }, AUTO_SAVE_DELAY)
}

function refreshAccountRecoveryDraft(date = activeDate.value) {
  recoveryDraft.value = readAccountRecoveryDraft(recoveryStorage(), date)
}

function preserveAccountRecoveryDraft(reason: string) {
  const draft: AccountRecoveryDraft = {
    date: activeDate.value,
    entries: buildEntries(activeDate.value),
    savedAt: new Date().toISOString(),
    reason,
  }
  try {
    writeAccountRecoveryDraft(recoveryStorage(), draft)
    recoveryDraft.value = draft
    return true
  } catch (error) {
    toast.add({ severity: 'error', summary: '本机恢复副本保存失败', detail: errMsg(error), life: 4000 })
    return false
  }
}

function clearAccountRecoveryDraft(date = activeDate.value) {
  removeAccountRecoveryDraft(recoveryStorage(), date)
  if (recoveryDraft.value?.date === date) recoveryDraft.value = null
}

function discardAccountRecoveryDraft() {
  clearAccountRecoveryDraft(activeDate.value)
  toast.add({ severity: 'info', summary: '本机恢复副本已忽略', life: 2200 })
}

function restoreAccountRecoveryDraft() {
  if (ledgerReadOnly.value) return
  const draft = recoveryDraft.value
  if (!draft || draft.date !== activeDate.value) return
  const restored = draft.entries.map((entry, index): EntryRow => ({
    ...cloneValue(entry),
    id: entry.id ?? `recovery-${Date.now()}-${index}`,
    syncKey: entry.syncKey || createAccountEntrySyncKey(),
    date: draft.date,
  }))
  replaceRows(restored, draft.date, false)
  recoveryDraft.value = null
  toast.add({ severity: 'success', summary: '本机草稿已恢复', detail: '草稿将沿用行级自动保存规则提交。', life: 3200 })
  scheduleAutoSave()
}

async function backupAndReloadAccount() {
  preserveAccountRecoveryDraft(saveErrorCode.value || 'MANUAL_CONFLICT_RELOAD')
  savedSnapshot.value = currentSnapshot.value
  saveError.value = ''
  saveErrorCode.value = ''
  await loadDay(true)
}

async function retryAccountSave() {
  saveError.value = ''
  saveErrorCode.value = ''
  try {
    await flushAutoSave(true)
  } catch (error) {
    if (error instanceof NegativeBalanceCancelledError) return
    throw error
  }
}

async function confirmAndSavePausedNegativeRows() {
  if (ledgerReadOnly.value || saving.value || negativeBalanceConfirming.value) return
  try {
    await flushAutoSave(true)
  } catch (error) {
    if (error instanceof NegativeBalanceCancelledError) return
    throw error
  }
}

function clearNegativeBalanceTracking() {
  if (Object.keys(pausedNegativeBalanceRows.value).length) pausedNegativeBalanceRows.value = {}
  confirmedNegativeBalanceRows.clear()
}

function pruneNegativeBalanceTracking(date = activeDate.value) {
  const paused = pausedNegativeBalanceRows.value
  const pausedKeys = Object.keys(paused)
  if (!pausedKeys.length && !confirmedNegativeBalanceRows.size) return false
  const currentByKey = new Map(buildEntries(date).map(entry => [String(entry.syncKey ?? ''), entry]))
  let removedPaused = false
  let nextPaused: Record<string, string> | null = null
  for (const syncKey of pausedKeys) {
    const entry = currentByKey.get(syncKey)
    const alert = entry ? detectNegativeBalanceExpense(inheritedBalances.value, savedRowsByKey.values(), entry) : null
    if (!alert || alert.signature !== paused[syncKey]) {
      if (!nextPaused) nextPaused = { ...paused }
      delete nextPaused[syncKey]
      removedPaused = true
    }
  }
  if (removedPaused && nextPaused) pausedNegativeBalanceRows.value = nextPaused
  for (const [syncKey, sig] of confirmedNegativeBalanceRows.entries()) {
    const entry = currentByKey.get(syncKey)
    const alert = entry ? detectNegativeBalanceExpense(inheritedBalances.value, savedRowsByKey.values(), entry) : null
    if (!alert || alert.signature !== sig) confirmedNegativeBalanceRows.delete(syncKey)
  }
  return removedPaused
}

async function confirmNegativeBalance(alert: NegativeBalanceAlert): Promise<boolean> {
  negativeBalanceConfirming.value = true
  try {
    return await askConfirm({
      header: '账户余额将为负数',
      message: formatNegativeBalanceMessage(alert),
      acceptLabel: '继续保存',
      rejectLabel: '返回修改',
      defaultFocus: 'reject',
    })
  } finally {
    negativeBalanceConfirming.value = false
  }
}

function focusNegativeBalanceRow(syncKey: string) {
  const row = findRowBySyncKey(syncKey)
  if (!row) return
  revealRowInCurrentGroup(row)
  if (flashTimer) {
    clearTimeout(flashTimer)
    flashTimer = null
  }
  flashingRowId.value = null
  nextTick(() => {
    requestAnimationFrame(() => {
      flashingRowId.value = row.id
      nextTick(() => {
        const targetRow = document.querySelector('.account-table .p-datatable-tbody > tr.row-empty-flash') as HTMLTableRowElement | null
        targetRow?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        if (row.entryType !== '定金' && !isSalesPaymentRow(row) && !isPurchasePaymentRow(row)) {
          activeEntryCell.value = { rowId: row.id, field: 'amount', editing: true }
          nextTick(() => { focusInputInRow(targetRow, 'amount') })
        }
      })
      flashTimer = setTimeout(() => {
        if (flashingRowId.value === row.id) flashingRowId.value = null
        flashTimer = null
      }, 2000)
    })
  })
}

function replaceRows(nextRows: EntryRow[], date: string, markSaved: boolean) {
  suppressAutoSave = true
  activeDate.value = date
  activeEntryCell.value = null
  rows.value = nextRows
  ensureBlankRow()
  if (markSaved) {
    clearNegativeBalanceTracking()
    savedRowsByKey = new Map(buildEntries(date).map(entry => [String(entry.syncKey), cloneValue(entry)]))
    commitSavedSnapshot()
    lastSavedAt.value = new Date()
  }
  suppressAutoSave = false
}

interface AccountLinePatchRequest {
  kind: 'patch'
  date: string
  syncKey: string
  entry: AccountEntryDraft
  snapshot: string
  expectedVersion: number
  commandId: string
  expectedDatabaseGeneration: string
}

interface AccountLineDeleteRequest {
  kind: 'delete'
  date: string
  syncKey: string
  expectedVersion: number
  commandId: string
  expectedDatabaseGeneration: string
}

interface AccountLineReorderRequest {
  kind: 'reorder'
  date: string
  items: Array<{ syncKey: string, expectedVersion: number }>
  commandId: string
  expectedDatabaseGeneration: string
}

type AccountLineRequest = AccountLinePatchRequest | AccountLineDeleteRequest | AccountLineReorderRequest

let savedRowsByKey = new Map<string, AccountEntryDraft>()
const retryLineRequests = new Map<string, AccountLineRequest>()

function commitSavedSnapshot() {
  savedSnapshot.value = JSON.stringify([...savedRowsByKey.values()]
    .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0)))
}

// 正在编辑中的那一行：本轮自动保存跳过它，但不冻结同一天的其他行
function deferredSaveSyncKey(includeEditingRow: boolean) {
  if (includeEditingRow) return null
  const cell = activeEntryCell.value
  if (!cell?.editing) return null
  const row = rows.value.find(item => item.id === cell.rowId)
  return row ? String(row.syncKey ?? '') : null
}

function deferredSaveSyncKeys(includeEditingRow: boolean, date: string): ReadonlySet<string> | null {
  pruneNegativeBalanceTracking(date)
  if (includeEditingRow) return null
  const deferred = new Set<string>(Object.keys(pausedNegativeBalanceRows.value))
  const editingKey = deferredSaveSyncKey(false)
  if (editingKey) deferred.add(editingKey)
  return deferred.size ? deferred : null
}

function nextAccountLineRequest(
  date: string,
  includeEditingRow: boolean,
): AccountLineRequest | typeof ACCOUNT_ROW_PERSISTENCE_DEFERRED | null {
  const retry = retryLineRequests.get(date)
  if (retry) return retry
  const currentEntries = cloneValue(buildEntries(date))
  const plan = planAccountRowPersistence(
    currentEntries,
    [...savedRowsByKey.values()],
    deferredSaveSyncKeys(includeEditingRow, date),
  )
  if (!plan) return null
  if (plan === ACCOUNT_ROW_PERSISTENCE_DEFERRED) return plan
  return {
    ...plan,
    date,
    commandId: createCommandId(),
    expectedDatabaseGeneration: accountDatabaseGeneration.value,
  }
}

function updateBaselineFromSavedRow(saved: AccountEntry, date: string) {
  const mapped = mapSavedRows([saved])[0]
  const baseline = normalizeRow(mapped, date)
  baseline.version = saved.version
  baseline.sortOrder = saved.sortOrder
  savedRowsByKey.set(String(saved.syncKey), cloneValue(baseline))
  return mapped
}

function mergeSavedRowIntoDraft(
  request: AccountLinePatchRequest,
  saved: AccountEntry,
  affectedDeposits: DepositRecord[],
) {
  const persisted = updateBaselineFromSavedRow(saved, request.date)
  const current = rows.value.find(row => row.syncKey === request.syncKey)
  if (!current) return
  const currentEntry = buildEntries(request.date).find(entry => entry.syncKey === request.syncKey)
  if (currentEntry && accountEntryBusinessSnapshot(currentEntry) === request.snapshot) {
    Object.assign(current, persisted, { linkedDeposit: undefined })
    return
  }

  current.id = persisted.id
  current.version = persisted.version
  current.sortOrder = persisted.sortOrder
  current.depositId = persisted.depositId
  current.linkedDebtTransactionId = persisted.linkedDebtTransactionId
  if (current.linkedDeposit && persisted.depositId) {
    const deposit = affectedDeposits.find(item => item.id === persisted.depositId)
    current.linkedDeposit = {
      ...current.linkedDeposit,
      id: persisted.depositId,
      expectedVersion: deposit?.version,
    }
  }
}

async function persistDay(date: string, includeEditingRow = false): Promise<void> {
  let deferredEditingRow = false
  return saveQueue.run(date, async () => {
    if (activeDate.value !== date || !hasPendingChanges.value) return
    const request = nextAccountLineRequest(date, includeEditingRow)
    if (request === ACCOUNT_ROW_PERSISTENCE_DEFERRED) {
      // 只剩正在编辑的那一行有改动，保留待保存状态，等 blur 后再写
      deferredEditingRow = true
      return
    }
    if (!request) {
      savedSnapshot.value = currentSnapshot.value
      return
    }
    deferredEditingRow = false

    // 支出使账户余额变为负数时先弹窗提醒，确认后允许继续保存；取消则暂缓该行自动保存并定位回去修改
    if (request.kind === 'patch') {
      const alert = detectNegativeBalanceExpense(
        inheritedBalances.value,
        savedRowsByKey.values(),
        request.entry,
      )
      if (alert && confirmedNegativeBalanceRows.get(request.syncKey) !== alert.signature) {
        const accepted = await confirmNegativeBalance(alert)
        if (!accepted) {
          pausedNegativeBalanceRows.value = {
            ...pausedNegativeBalanceRows.value,
            [request.syncKey]: alert.signature,
          }
          retryLineRequests.delete(date)
          focusNegativeBalanceRow(request.syncKey)
          if (includeEditingRow) throw new NegativeBalanceCancelledError()
          deferredEditingRow = true
          return
        }
        confirmedNegativeBalanceRows.set(request.syncKey, alert.signature)
        if (request.syncKey in pausedNegativeBalanceRows.value) {
          const next = { ...pausedNegativeBalanceRows.value }
          delete next[request.syncKey]
          pausedNegativeBalanceRows.value = next
        }
        if (activeDate.value !== date) return
      }
    }

    saving.value = true
    saveError.value = ''
    saveErrorCode.value = ''
    try {
      if (request.kind === 'patch') {
        const saved = await saveAccountEntry(
          request.syncKey,
          request.date,
          request.entry,
          request.expectedVersion,
          request.commandId,
          request.expectedDatabaseGeneration,
        )
        accountDatabaseGeneration.value = saved.databaseGeneration
        confirmedNegativeBalanceRows.delete(request.syncKey)
        if (activeDate.value === date) mergeSavedRowIntoDraft(request, saved.row, saved.affectedDeposits ?? [])
      } else if (request.kind === 'delete') {
        const saved = await deleteAccountEntryCommand(
          request.syncKey,
          request.expectedVersion,
          request.commandId,
          request.expectedDatabaseGeneration,
        )
        accountDatabaseGeneration.value = saved.databaseGeneration
        savedRowsByKey.delete(request.syncKey)
        // 删的是销售单收款流水：后端已把同一张单的其余收款流水一起删了，本地也拿掉
        const orderId = salesPaymentOrderId({ syncKey: request.syncKey })
        if (orderId) {
          const siblings = new Set([...savedRowsByKey.keys()].filter(key => salesPaymentOrderId({ syncKey: key }) === orderId))
          siblings.forEach(key => savedRowsByKey.delete(key))
          suppressAutoSave = true
          rows.value = rows.value.filter(row => !siblings.has(String(row.syncKey ?? '')))
          ensureBlankRow()
          suppressAutoSave = false
        }
      } else {
        const saved = await reorderAccountEntriesCommand(
          request.date,
          request.items,
          request.commandId,
          request.expectedDatabaseGeneration,
        )
        accountDatabaseGeneration.value = saved.databaseGeneration
        for (const row of saved.rows) {
          const mapped = updateBaselineFromSavedRow(row, date)
          const current = rows.value.find(item => item.syncKey === mapped.syncKey)
          if (current) {
            current.id = mapped.id
            current.version = mapped.version
            current.sortOrder = mapped.sortOrder
          }
        }
      }
      retryLineRequests.delete(date)
      commitSavedSnapshot()
      pruneNegativeBalanceTracking(date)
      lastSavedAt.value = new Date()
      if (!hasPendingChanges.value) clearAccountRecoveryDraft(date)
      // 保存时后端会把欠款入账和账本里先记的收款接上；自己发的改动不会收到同步事件，这里主动刷一下提醒
      scheduleMissingEntriesRefresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'DATABASE_GENERATION_CHANGED' && activeDate.value === date) {
        preserveAccountRecoveryDraft(error.code)
        retryLineRequests.clear()
        const details = error.details as { currentGeneration?: unknown } | undefined
        accountDatabaseGeneration.value = String(details?.currentGeneration ?? '').trim()
        savedSnapshot.value = currentSnapshot.value
        saveError.value = ''
        toast.add({
          severity: 'warn',
          summary: '数据库已切换，已重新加载',
          detail: '未保存内容已保存在本机恢复副本中，未写入新数据库。',
          life: 6000,
        })
        await loadDay(true)
        return
      }
      if (shouldRetryLineRequest(error)) retryLineRequests.set(date, request)
      else retryLineRequests.delete(date)
      // 业务校验失败（如已抵扣定金不能编辑）→ 回退 linkedDeposit 消除永久脏状态
      if (error instanceof ApiError && error.status === 422 && request.kind === 'patch') {
        const failedRow = rows.value.find(r => r.syncKey === request.syncKey)
        if (failedRow?.linkedDeposit) {
          suppressAutoSave = true
          failedRow.linkedDeposit = undefined
          suppressAutoSave = false
        }
        // 重新计算快照，若已无其他差异则彻底清除脏状态
        if (!hasPendingChanges.value) {
          savedSnapshot.value = currentSnapshot.value
        }
      }
      saveError.value = errMsg(error)
      saveErrorCode.value = error instanceof ApiError ? error.code : 'UNKNOWN_ERROR'
      toast.add({ severity: 'error', summary: '自动保存失败', detail: saveError.value, life: 4000 })
      if (error instanceof ApiError && error.status === 409 && activeDate.value === date) {
        confirm.require({
          message: '目标流水已被其他客户端修改。本地草稿仍保留；可以继续保留草稿人工处理，或保存一份本机恢复副本后重新加载服务端数据。',
          header: '行级流水保存冲突',
          rejectLabel: '保留草稿',
          acceptLabel: '备份并重新加载',
          accept: backupAndReloadAccount,
        })
      }
      throw error
    } finally {
      saving.value = false
    }
  }, () => activeDate.value === date && hasPendingChanges.value && !deferredEditingRow)
}

async function flushAutoSave(force = false) {
  cancelAutoSave()
  if (loading.value || ledgerReadOnly.value || !hasPendingChanges.value) return
  const date = activeDate.value
  await persistDay(date, force)
  // 强制刷盘时可能搭上了一轮已在跑的、会顺延编辑行的保存循环，补一轮把编辑行写进去
  if (force && activeDate.value === date && hasPendingChanges.value) await persistDay(date, true)
}

function newRow(): EntryRow {
  return {
    id: `tmp-${tempId++}`,
    syncKey: createAccountEntrySyncKey(),
    date: activeDate.value,
    direction: 'EXPENSE',
    entryType: '费用',
    subject: '',
    paymentMethod: paymentMethods.value[0] ?? '',
    debtLedgerId: null,
    orderAmount: null,
    settlementDepositId: null,
    depositDeduction: 0,
    writeOffAmount: 0,
    amount: 0,
    remark: '',
  }
}

function newAddRowEntry(): AddRowEntry {
  return {
    id: '__add-row-entry__',
    date: activeDate.value,
    direction: 'EXPENSE',
    entryType: '费用',
    subject: '',
    paymentMethod: '',
    debtLedgerId: null,
    orderAmount: null,
    settlementDepositId: null,
    depositDeduction: 0,
    writeOffAmount: 0,
    amount: 0,
    remark: '',
    isAddRowEntry: true,
  }
}

function handleEntryRowReorder(event: { value?: TableRow[] }) {
  if (ledgerReadOnly.value || groupMode.value !== 'none') return
  const nextRows = (event.value ?? [])
    .filter((row): row is EntryRow => !isAddRowEntry(row) && !isPaymentGroupEntry(row))
  if (nextRows.length !== rows.value.length) return
  rows.value = nextRows
  ensureBlankRow()
  scheduleAutoSave()
}

function ensureBlankRow() {
  // 只读时不补空白行：补了也填不了，只会多出一行空的
  if (ledgerReadOnly.value) return
  if (rows.value.length === 0 || validRows.value.length === rows.value.length) rows.value.push(newRow())
}

let rowRevision = 0
let restoredDate: Date | null = null

async function loadDay(silent = false, background = false) {
  syncTodayIso()
  const requestId = dayLoadGuard.begin()
  const date = dateToIso(selectedDate.value)
  const isCurrent = () => dayLoadGuard.isCurrent(requestId) && dateToIso(selectedDate.value) === date
  try {
    if (date !== activeDate.value) await flushAutoSave(true)
    if (!isCurrent()) return
    if (!silent || rows.value.length === 0) loading.value = true
    const revision = rowRevision
    const prevDate = getPreviousDayIso(date)
    const [result, balances, prevSummary] = await Promise.all([
      getAccountEntries(date),
      getPaymentBalancesBeforeDate(date),
      prevDate ? getAccountEntrySummary(prevDate) : Promise.resolve({ income: 0, expense: 0, balance: 0, count: 0 }),
    ])
    if (!isCurrent()) return
    if (background && (revision !== rowRevision || hasPendingChanges.value || activeEntryCell.value?.editing)) {
      // 同步器保留待刷新状态，编辑完成后再读取。
      throw new Error('流水正在编辑，延后刷新')
    }
    inheritedBalances.value = balances
    prevDaySummary.value = prevSummary
    if (accountDatabaseGeneration.value && accountDatabaseGeneration.value !== result.databaseGeneration) {
      retryLineRequests.clear()
    }
    accountDatabaseGeneration.value = result.databaseGeneration
    replaceRows(mapSavedRows(result.rows), date, true)
    saveError.value = ''
    saveErrorCode.value = ''
    lastSavedAt.value = null
    refreshAccountRecoveryDraft(date)
  } catch (error) {
    if (!isCurrent()) return
    if (date !== activeDate.value) {
      restoredDate = new Date(`${activeDate.value}T00:00:00`)
      selectedDate.value = restoredDate
    }
    if (error instanceof NegativeBalanceCancelledError) return
    if (!silent) toast.add({ severity: 'error', summary: '加载流水失败', detail: errMsg(error), life: 3500 })
    if (silent) throw error
  } finally {
    if (dayLoadGuard.isCurrent(requestId)) loading.value = false
  }
}

function addRow() {
  if (ledgerReadOnly.value) return
  const blankRow = rows.value.find(isBlankRow)
  if (blankRow) {
    focusAndFlashRow(blankRow)
    return
  }

  const row = newRow()
  rows.value.push(row)
  scheduleAutoSave()
}

function revealRowInCurrentGroup(row: EntryRow) {
  const groupName = groupMode.value === 'payment'
    ? paymentGroupName(row)
    : groupMode.value === 'type'
      ? typeGroupName(row)
      : ''
  if (!groupName) return
  collapsedPaymentGroups.value = collapsedPaymentGroups.value.filter(item => item !== groupName)
}

function focusAndFlashRow(row: EntryRow) {
  revealRowInCurrentGroup(row)
  if (flashTimer) {
    clearTimeout(flashTimer)
    flashTimer = null
  }
  flashingRowId.value = null

  nextTick(() => {
    requestAnimationFrame(() => {
      flashingRowId.value = row.id
      nextTick(() => {
        const targetRow = document.querySelector('.account-table .p-datatable-tbody > tr.row-empty-flash') as HTMLTableRowElement | null
        targetRow?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        focusInputInRow(targetRow, 'subject')
      })
      flashTimer = setTimeout(() => {
        if (flashingRowId.value === row.id) flashingRowId.value = null
        flashTimer = null
      }, 2000)
    })
  })
}

// ── 账本收款在每日流水里没有记录：去补记 ─────────────────────────────────

function waitUntil(predicate: () => boolean, timeoutMs: number) {
  if (predicate()) return Promise.resolve(true)
  return new Promise<boolean>(resolve => {
    const timer = setTimeout(() => { stop(); resolve(false) }, timeoutMs)
    const stop = watch(predicate, ok => {
      if (!ok) return
      clearTimeout(timer)
      stop()
      resolve(true)
    })
  })
}

/** 打开日报预览弹窗前先落盘当前流水改动，保证日报反映最新数据 */
async function openReportDialog() {
  if (expenseEditorVisible.value || reconciliation.visible.value || reconciliation.opening.value || depositDialogVisible.value || debtOrderDialogVisible.value || salesSettlementVisible.value || destructiveEditSyncKey.value || negativeBalanceConfirming.value) {
    toast.add({ severity: 'warn', summary: '请先完成或取消当前编辑', life: 2600 })
    return
  }
  try {
    await flushAutoSave(true)
  } catch (error) {
    if (error instanceof NegativeBalanceCancelledError) return
    throw error
  }
  reportDialogVisible.value = true
}

/** 日报对账入口：只打开并定位原流水，补记仍由用户在现有提醒里处理。 */
async function openReportAccountEntry(date: string, entryId: number | null) {
  if (expenseEditorVisible.value || reconciliation.visible.value || reconciliation.opening.value || depositDialogVisible.value || debtOrderDialogVisible.value || salesSettlementVisible.value || destructiveEditSyncKey.value || negativeBalanceConfirming.value) {
    toast.add({ severity: 'warn', summary: '请先完成或取消当前编辑', life: 2600 })
    return false
  }
  try {
    await flushAutoSave(true)
  } catch (error) {
    if (error instanceof NegativeBalanceCancelledError) return false
    throw error
  }
  reportDialogVisible.value = false
  accountSubView.value = 'entries'
  subjectSearch.value = ''
  if (dateToIso(selectedDate.value) !== date) selectedDate.value = new Date(`${date}T00:00:00`)
  const ready = await waitUntil(() => activeDate.value === date && !loading.value, 10_000)
  if (!ready) throw new Error(`没能打开 ${date} 的流水，请重试`)
  if (entryId !== null) {
    const row = rows.value.find(item => item.id === entryId)
    if (row) focusAndFlashRow(row)
    else toast.add({ severity: 'info', summary: '原流水已变更，请核对当前记录', life: 3000 })
  }
  return true
}

const linkedReceiptTarget = computed(() => {
  if (route.path !== '/account' || typeof route.query.date !== 'string' || typeof route.query.receipt !== 'string') return null
  const date = route.query.date
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || dateToIso(new Date(`${date}T00:00:00`)) !== date) return null
  return { date, syncKey: route.query.receipt }
})
let accountMounted = false

async function openLinkedAccountReceipt(date: string, syncKey: string) {
  const alreadyOnTargetDay = activeDate.value === date && dateToIso(selectedDate.value) === date
  if (!await openReportAccountEntry(date, null)) return
  if (alreadyOnTargetDay) await loadDay(true)
  const row = rows.value.find(item => item.syncKey === syncKey)
  if (row) focusAndFlashRow(row)
  else toast.add({ severity: 'info', summary: '找不到对应的每日流水，请核对收款日期', life: 3000 })
}

function followLinkedReceipt(target: { date: string; syncKey: string } | null) {
  if (target) void openLinkedAccountReceipt(target.date, target.syncKey).catch(error => {
    toast.add({ severity: 'error', summary: '打开关联流水失败', detail: errMsg(error), life: 3500 })
  })
}

watch(linkedReceiptTarget, target => {
  if (accountMounted) followLinkedReceipt(target)
})

async function fillMissingAccountEntry(item: MissingAccountEntry, match?: DebtReceiptAccountMatch) {
  if (readOnly.value) return false
  if (expenseEditorVisible.value || reconciliation.visible.value || reconciliation.opening.value || depositDialogVisible.value
    || debtOrderDialogVisible.value || salesSettlementVisible.value || destructiveEditSyncKey.value || negativeBalanceConfirming.value) {
    toast.add({ severity: 'warn', summary: '请先完成或取消当前编辑', life: 2600 })
    return false
  }
  const account = item.account ?? match
  if (!account && isPastAccountDateLocked(item.date)) {
    toast.add({
      severity: 'info',
      summary: '当前为只读状态',
      detail: '往日流水当前为只读，暂不可补记。',
      life: 3200,
    })
    return false
  }
  const ledgerDescription = `「${item.ledgerAddress}」${item.date} ¥${item.amount.toLocaleString()}（${item.method || '方式未填'}）`
  const accountDescription = account
    ? `「${account.ledgerAddress}」${account.date} ¥${account.amount.toLocaleString()}（${account.method || '方式未填'}）`
    : ''
  const accepted = await askConfirm({
    header: account ? '核对收款关联' : '补记每日流水',
    message: account
      ? `账本收款：${ledgerDescription}\n每日流水：${accountDescription}\n\n确认是同一笔后，将以每日流水为准重算余额。`
      : `将为以下账本收款补记一条欠款入账，请先核对当天流水：\n${ledgerDescription}`,
    acceptLabel: account ? '确认关联' : '确认补记',
    defaultFocus: 'reject',
  })
  if (!accepted) return false
  try {
    await flushAutoSave(true)
    const saved = account
      ? await linkExistingDebtReceipt(account.syncKey, item.transactionId, item.version, account.version)
      : await recordAccountForDebtReceipt(item.transactionId, item.version)
    toast.add({ severity: 'success', summary: account ? '已核对并关联收款' : '已补记并关联账本收款', life: 3000 })
    if (saved.sourceKey) followLinkedReceipt({ date: saved.date, syncKey: saved.sourceKey })
    return true
  } catch (error) {
    toast.add({ severity: 'error', summary: account ? '关联收款失败' : '补记流水失败', detail: errMsg(error), life: 3500 })
    if (error instanceof ApiError && error.status === 409) scheduleMissingEntriesRefresh()
    return false
  }
}

/** 销售单收款流水：删了就是「这笔钱没收到」，单据退回未付款，先说清楚再删 */
function removeSalesPaymentRow(row: EntryRow) {
  const targetSyncKey = row.syncKey || null
  const orderId = salesPaymentOrderId(row)
  const isReturn = Number(row.amount || 0) < 0
  const siblingCount = rows.value.filter(item => item.syncKey !== row.syncKey && salesPaymentOrderId(item) === orderId).length
  destructiveEditSyncKey.value = targetSyncKey
  confirm.require({
    message: `这条流水是${isReturn ? '退货单' : '销售单'} ${row.subject} ${isReturn ? '退款' : '付款'}后自动生成的。`
      + `删除后这张单会退回「${isReturn ? '未退款' : '未付款'}」`
      + `${siblingCount ? `，同一张单的另外 ${siblingCount} 条收款流水也会一起删除` : ''}，确认删除？`,
    header: isReturn ? '删除退款流水' : '删除收款流水',
    rejectLabel: '取消',
    acceptLabel: '删除',
    acceptClass: 'p-button-danger',
    accept: async () => {
      const currentRow = findRowBySyncKey(targetSyncKey)
      if (!currentRow) {
        destructiveEditSyncKey.value = null
        toast.add({ severity: 'warn', summary: '流水已变化', detail: '目标行已不存在，请刷新后重试。', life: 3500 })
        return
      }
      const previousRows = cloneValue(rows.value)
      try {
        removeEntryRowOnly(currentRow)
        await flushAutoSave(true)
        toast.add({ severity: 'success', summary: '已删除', detail: `${currentRow.subject} 已退回${isReturn ? '未退款' : '未付款'}`, life: 2500 })
      } catch (error) {
        suppressAutoSave = true
        rows.value = previousRows
        ensureBlankRow()
        suppressAutoSave = false
        toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 3500 })
      } finally {
        destructiveEditSyncKey.value = null
        accountSync.refreshIfNeeded()
      }
    },
    reject: () => {
      destructiveEditSyncKey.value = null
      accountSync.refreshIfNeeded()
    },
  })
}

function removeEntryRowOnly(row: EntryRow) {
  rows.value = rows.value.filter(item => item.id !== row.id)
  ensureBlankRow()
  scheduleAutoSave()
}

async function removeRow(row: EntryRow) {
  if (ledgerReadOnly.value) return
  if (isSalesPaymentRow(row)) {
    removeSalesPaymentRow(row)
    return
  }
  if (isPurchasePaymentRow(row)) {
    if (!canEditPurchase.value) { toast.add({severity:'warn',summary:'撤销货款需要编辑进货管理权限',life:3000}); return }
    const itemCount = row.purchaseItems?.length || (row.purchaseRecordId ? 1 : 0)
    const supplierLabel = row.purchaseItems?.[0]?.supplierName || row.subject.split(' · ')[0] || '调货'
    confirm.require({
      header: '撤销货款登记',
      message: `将撤销「${supplierLabel}」合并登记的 ${itemCount} 笔调货货款（流水金额 ${formatSignedMoney(row.amount)}），删除对应的每日流水，并将所含调货记录恢复为未付款 / 待退款。`,
      accept: () => { removeEntryRowOnly(row) },
      acceptLabel: '确认撤销',
      acceptClass: 'p-button-danger',
      rejectLabel: '取消',
    })
    return
  }
  if (row.entryType === '欠款入账' && row.linkedDebtTransactionId) {
    confirm.require({
      header: '撤销收款',
      message: '将同时撤销这笔每日流水和对应的账本收款，并重算欠款余额。',
      acceptLabel: '撤销收款',
      rejectLabel: '取消',
      acceptClass: 'p-button-danger',
      accept: () => { removeEntryRowOnly(row) },
    })
    return
  }
  if (row.entryType !== '定金') {
    if (isSettlementEntryType(row.entryType) && row.settlementDepositId) releaseSalesSettlementDeposit(row)
    removeEntryRowOnly(row)
    return
  }

  const targetSyncKey = row.syncKey || null
  let record: DepositRecord | null
  try {
    record = await findDepositRecordForRow(row)
  } catch (error) {
    toast.add({ severity: 'error', summary: '定金信息加载失败', detail: errMsg(error), life: 3500 })
    return
  }
  if (!record) {
    toast.add({
      severity: 'warn',
      summary: '无法删除此定金',
      detail: '未找到这条流水对应的定金管理记录，无法准确删除。',
      life: 5000,
    })
    return
  }

  const status = normalizeDepositStatus(record.status)
  if (status !== 'PENDING_DEDUCTION') {
    toast.add({
      severity: 'warn',
      summary: '无法删除此定金',
      detail: `订单号 ${record.orderNo} 当前状态为「${depositStatusLabel(status)}」，只有「待抵扣」状态的定金才能从流水明细删除。`,
      life: 5000,
    })
    return
  }

  destructiveEditSyncKey.value = targetSyncKey
  confirm.require({
    message: `删除流水明细中的定金「${record.orderNo}」时，将同步删除定金管理中的对应记录。删除后不可恢复，确认继续？`,
    header: '删除定金确认',
    rejectLabel: '取消',
    acceptLabel: '同步删除',
    acceptClass: 'p-button-danger',
    accept: async () => {
      const currentRow = findRowBySyncKey(targetSyncKey)
      if (!currentRow) {
        destructiveEditSyncKey.value = null
        toast.add({ severity: 'warn', summary: '流水已变化', detail: '目标行已不存在，请刷新后重试。', life: 3500 })
        return
      }
      const previousRows = cloneValue(rows.value)
      try {
        removeEntryRowOnly(currentRow)
        await flushAutoSave(true)
        if (accountSubView.value === 'deposits') await loadDeposits()
        toast.add({ severity: 'success', summary: '定金已同步删除', life: 1800 })
      } catch (error) {
        suppressAutoSave = true
        rows.value = previousRows
        ensureBlankRow()
        suppressAutoSave = false
        toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 3500 })
      } finally {
        destructiveEditSyncKey.value = null
        accountSync.refreshIfNeeded()
      }
    },
    reject: () => {
      destructiveEditSyncKey.value = null
      accountSync.refreshIfNeeded()
    },
  })
}

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!hasPendingChanges.value
    && !expenseEditorVisible.value
    && !saving.value
    && !depositDialogVisible.value
    && !debtOrderDialogVisible.value
    && !salesSettlementVisible.value
    && !destructiveEditSyncKey.value
    && !negativeBalanceConfirming.value) return
  event.preventDefault()
  event.returnValue = ''
}

const settingsLoadError = ref('')
let settingsRequest: Promise<void> | null = null

function loadAccountSettings() {
  if (!settingsRequest) settingsRequest = fetchAccountSettings().finally(() => { settingsRequest = null })
  return settingsRequest
}

async function fetchAccountSettings() {
  const [methods, balanceStatus] = await Promise.all([getPaymentMethods(), getPaymentInitialBalanceStatus()])
  paymentMethods.value = methods
  loadVisibleBalanceMethods(methods)
  initialBalances.value = balanceStatus.balances
  initialBalanceLocked.value = balanceStatus.initialized
  settingsLoadError.value = ''
}

async function retryAccountSettings() {
  try {
    await loadAccountSettings()
  } catch (error) {
    settingsLoadError.value = errMsg(error)
    syncNeedsSettingsRefresh = true
  }
}

onMounted(async () => {
  window.addEventListener('beforeunload', handleBeforeUnload)
  window.addEventListener('auth:user-updated', syncAdminState)
  window.addEventListener('focus', syncTodayIso)
  document.addEventListener('visibilitychange', handleWindowVisibilityChange)
  document.addEventListener('pointerdown', handleSalesSettlementOutsidePointerDown, true)
  todayClockTimer = setInterval(syncTodayIso, 30_000)
  syncAdminState()
  syncTodayIso()
  void loadDeposits()
  void retryAccountSettings()
  await loadDay()
  accountMounted = true
  followLinkedReceipt(linkedReceiptTarget.value)
})

onActivated(() => {
  syncAdminState()
  syncTodayIso()
})

async function refreshAccountData() {
  const selective = syncNeedsFullRefresh
    || syncNeedsDayRefresh
    || syncNeedsOpeningBalanceRefresh
    || syncNeedsDepositRefresh
    || syncNeedsSettingsRefresh
    || syncNeedsDebtRefresh
  const refreshAll = !selective || syncNeedsFullRefresh
  const refreshDay = refreshAll || syncNeedsDayRefresh || syncNeedsSettingsRefresh
  const refreshOpeningBalance = syncNeedsOpeningBalanceRefresh
  const refreshDeposits = refreshAll || syncNeedsDepositRefresh
  const refreshSettings = refreshAll || syncNeedsSettingsRefresh
  const refreshDebt = refreshAll || syncNeedsDebtRefresh
  syncNeedsFullRefresh = false
  syncNeedsDayRefresh = false
  syncNeedsOpeningBalanceRefresh = false
  syncNeedsDepositRefresh = false
  syncNeedsSettingsRefresh = false
  syncNeedsDebtRefresh = false
  try {
    const tasks: Promise<unknown>[] = []
    if (refreshSettings) tasks.push(loadAccountSettings())
    if (refreshDay) tasks.push(loadDay(true, true))
    else if (refreshOpeningBalance) {
      const date = activeDate.value
      tasks.push(getPaymentBalancesBeforeDate(date).then(balances => {
        if (date === activeDate.value && date === dateToIso(selectedDate.value)) inheritedBalances.value = balances
      }))
    }
    if (refreshDeposits) tasks.push(loadDeposits(true))
    if (refreshDebt && debtLedgers.value.length > 0) tasks.push(loadDebtLedgers(true))
    await Promise.all(tasks)
  } catch (error) {
    syncNeedsFullRefresh ||= refreshAll
    syncNeedsDayRefresh ||= refreshDay
    syncNeedsOpeningBalanceRefresh ||= refreshOpeningBalance
    syncNeedsDepositRefresh ||= refreshDeposits
    syncNeedsSettingsRefresh ||= refreshSettings
    syncNeedsDebtRefresh ||= refreshDebt
    throw error
  }
}

function handleAccountDataChange(event: DataChangeEvent) {
  let relevant = false
  const generation = String(event.databaseGeneration ?? '').trim()
  if (generation && accountDatabaseGeneration.value && generation !== accountDatabaseGeneration.value) {
    cancelAutoSave()
    retryLineRequests.clear()
    if (hasPendingChanges.value) {
      preserveAccountRecoveryDraft('DATABASE_GENERATION_CHANGED')
      savedSnapshot.value = currentSnapshot.value
      toast.add({
        severity: 'warn',
        summary: '数据库已切换，正在重新加载',
        detail: '未保存草稿已保存在本机恢复副本中，没有提交到已切换的数据库。',
        life: 6000,
      })
    }
    accountDatabaseGeneration.value = generation
    syncNeedsFullRefresh = true
    relevant = true
  }
  if (event.topics.includes('all')) {
    syncNeedsFullRefresh = true
    return true
  }
  if (event.topics.includes('account')) {
    const affectedDates = event.affectedDates ?? []
    if (affectedDates.length === 0 || affectedDates.includes(activeDate.value) || affectedDates.includes(getPreviousDayIso(activeDate.value))) {
      syncNeedsDayRefresh = true
      relevant = true
    } else if (affectedDates.some(date => date < activeDate.value)) {
      syncNeedsOpeningBalanceRefresh = true
      relevant = true
    }
  }
  if (event.topics.includes('deposits')) {
    syncNeedsDepositRefresh = true
    relevant = true
  }
  if (event.topics.includes('settings')) {
    syncNeedsSettingsRefresh = true
    relevant = true
  }
  if (event.topics.includes('debt-ledgers')) {
    syncNeedsDebtRefresh = true
    relevant = true
  }
  return relevant
}

const missingAccountEntries = createMissingAccountEntries({ readOnly, toast, fillEntry: fillMissingAccountEntry })
let missingRefreshTimer: ReturnType<typeof setTimeout> | null = null
function scheduleMissingEntriesRefresh() {
  if (missingRefreshTimer) clearTimeout(missingRefreshTimer)
  missingRefreshTimer = setTimeout(() => {
    missingRefreshTimer = null
    void missingAccountEntries.loadMissingEntries()
  }, 400)
}

const accountSync = useDataSyncRefresh(
  ['account', 'purchases', 'deposits', 'settings', 'debt-ledgers'],
  refreshAccountData,
  {
    canRefresh: () => activeDate.value === dateToIso(selectedDate.value) && !expenseEditorVisible.value && !expenseBusy.value && !reconciliation.visible.value && !reconciliation.opening.value && !hasPendingChanges.value
      && !saving.value
      && !loading.value
      && !depositDialogVisible.value
      && !depositSaving.value
      && !debtOrderDialogVisible.value
      && !debtOrderLoading.value
      && !salesSettlementVisible.value
      && !salesSettlementSaving.value
      && !destructiveEditSyncKey.value
      && !negativeBalanceConfirming.value
      && !activeEntryCell.value?.editing,
    onChange: handleAccountDataChange,
  },
)

onBeforeUnmount(() => {
  cancelAutoSave()
  if (flashTimer) clearTimeout(flashTimer)
  if (missingRefreshTimer) clearTimeout(missingRefreshTimer)
  if (todayClockTimer) clearInterval(todayClockTimer)
  clearSalesSettlementAttention()
  window.removeEventListener('beforeunload', handleBeforeUnload)
  window.removeEventListener('auth:user-updated', syncAdminState)
  window.removeEventListener('focus', syncTodayIso)
  document.removeEventListener('visibilitychange', handleWindowVisibilityChange)
  document.removeEventListener('pointerdown', handleSalesSettlementOutsidePointerDown, true)
})

onBeforeRouteLeave(async () => {
  if (reconciliation.visible.value || reconciliation.opening.value || depositDialogVisible.value || debtOrderDialogVisible.value || salesSettlementVisible.value || destructiveEditSyncKey.value || negativeBalanceConfirming.value) {
    toast.add({ severity: 'warn', summary: '请先完成或取消当前编辑', life: 2600 })
    return false
  }
  try {
    await flushAutoSave(true)
    return true
  } catch (error) {
    // 业务校验错误（4xx）无法通过重试解决，允许离开页面
    if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
      return true
    }
    return false
  }
})

watch(rows, () => {
  rowRevision++
  pruneNegativeBalanceTracking()
  if (suppressAutoSave || loading.value || !hasPendingChanges.value) return
  scheduleAutoSave()
}, { deep: true })

watch(inheritedBalances, () => {
  if (pruneNegativeBalanceTracking() && !suppressAutoSave && !loading.value && hasPendingChanges.value) {
    scheduleAutoSave()
  }
}, { deep: true })

watch([hasPendingChanges, () => activeEntryCell.value?.editing, saving], ([pending, editing, busy]) => {
  if (!pending && !editing && !busy) accountSync.refreshIfNeeded()
})

watch(selectedDate, date => {
  if (date === restoredDate) {
    restoredDate = null
    return
  }
  if (expenseEditorVisible.value) { if (dateToIso(selectedDate.value) !== activeDate.value) selectedDate.value = new Date(`${activeDate.value}T00:00:00`); return }
  void loadDay()
})

watch(ledgerReadOnly, (locked) => {
  if (locked) {
    cancelAutoSave()
    if (activeEntryCell.value?.editing) {
      activeEntryCell.value = { ...activeEntryCell.value, editing: false }
    }
    if (rows.value.some(isBlankRow)) {
      suppressAutoSave = true
      rows.value = rows.value.filter(row => !isBlankRow(row))
      suppressAutoSave = false
    }
    return
  }
  if (!loading.value) {
    suppressAutoSave = true
    ensureBlankRow()
    suppressAutoSave = false
  }
})

watch(accountSubView, (view) => {
  if (view === 'deposits' && !depositsLoaded.value) void loadDeposits()
})

  return {
    reconciliation,
    ...expenses, openExpenseEditor, handleExpenseSubtypeChange,
    ...missingAccountEntries,
    openReportAccountEntry,
    reportDialogVisible,
    openReportDialog,
    selectedDate,
    accountSubView,
    readOnly,
    isPastDateLocked,
    ledgerReadOnly,
    isPastAccountDateLocked,
    rows,
    paymentMethods,
    balanceDraft,
    balanceDialogVisible,
    balanceDisplayDialogVisible,
    balanceActionsExpanded,
    debtOrderDialogVisible,
    debtOrderLoading,
    debtOrderSearch,
    debtLedgers,
    debtLedgerSelectedId,
    depositDialogVisible,
    depositSaving,
    depositLoading,
    depositSearch,
    depositStatusFilter,
    deposits,
    depositStatusReasonVisible,
    depositStatusReasonSaving,
    depositStatusReason,
    depositStatusChangeTarget,
    destructiveEditSyncKey,
    negativeBalanceConfirming,
    pausedNegativeBalanceCount,
    confirmAndSavePausedNegativeRows,
    salesSettlementPopover,
    salesSettlementLoading,
    salesSettlementSaving,
    salesSettlementVisible,
    salesSettlementAttention,
    salesSettlementDraft,
    depositForm,
    balanceSaving,
    initialBalanceLocked,
    loading,
    saving,
    saveError,
    hasSaveConflict,
    recoveryDraftAvailable,
    recoveryDraftTimeText,
    recoveryDraftReasonText,
    groupMode,
    groupModeOptions,
    subjectSearch,
    flashingRowId,
    debtOrderTargetRow,
    depositTargetRow,
    salesSettlementTargetRow,
    paymentOptions,
    entryTypeOptions,
    tableRows,
    incomeTotal,
    expenseTotal,
    balance,
    settingsLoadError,
    retryAccountSettings,
    prevIncomeTotal,
    prevExpenseTotal,
    prevBalance,
    validRows,
    incomeRowCount,
    expenseRowCount,
    isIncompleteRow,
    hasPendingChanges,
    visibleBalanceMethods,
    saveStatusText,
    displayedMethodBalances,
    filteredDebtLedgers,
    selectedDebtLedger,
    activeDeposits,
    depositTotal,
    salesSettlementActualAmount,
    salesSettlementDepositOptions,
    salesSettlementDepositAmount,
    salesSettlementGrossOutstanding,
    salesSettlementWriteOffAmount,
    salesSettlementOutstanding,
    salesSettlementEditorTitle,
    salesSettlementAmountLabel,
    salesSettlementAmountPlaceholder,
    depositDialogTitle,
    visibleDebtEntrySubjectParts,
    depositSubjectParts,
    salesSettlementBalance,
    isSettlementEntryType,
    hasSalesSettlement,
    salesSettlementBadgeText,
    salesSettlementTitle,
    openSalesSettlement,
    handleSalesSettlementShow,
    handleSalesSettlementHide,
    toggleSalesSettlementWriteOff,
    saveSalesSettlement,
    clearSalesSettlement,
    saleOrderPrefix,
    isBillEntryType,
    billPrefixForRow,
    billSuffixForRow,
    displayBillSubject,
    updateBillSubject,
    commitBillSubject,
    updateEntryPaymentMethod,
    handleEntryTypeChange,
    loadDebtLedgers,
    hiddenDebtLedgerCount,
    openDebtOrderDialog,
    selectDebtLedger,
    applyDebtOrderSelection,
    depositSummary,
    openDepositDialog,
    saveDepositDialog,
    loadDeposits,
    setDepositStatusFilter,
    newDepositRecord,
    editDepositRecord,
    updateDepositStatus,
    confirmDepositStatusChange,
    handleDepositStatusReasonHide,
    removeDepositRecord,
    canEditDepositRecord,
    formatNumber,
    formatMoney,
    formatSignedMoney,
    formatLedgerAmount,
    expenseFlowIcon,
    expenseFlowClass,
    toggleVisibleBalanceMethod,
    isPaymentGroupCollapsed,
    togglePaymentGroup,
    handleDepositDialogHide,
    handleDebtOrderDialogHide,
    discardAccountRecoveryDraft,
    restoreAccountRecoveryDraft,
    backupAndReloadAccount,
    retryAccountSave,
    isAddRowEntry,
    isPaymentGroupEntry,
    rowNumber,
    isEntryCellSelected,
    shouldShowEntryCellEditor,
    selectEntryCell,
    markEntryCellEditing,
    beginEntryCellEdit,
    finishEntryCellEdit,
    handleRemarkCellClick,
    handleSubjectCellDblClick,
    handleEntryRowReorder,
    addRow,
    removeRow,
    openBalanceDialog,
    saveInitialBalances,
    amountClass,
    debtOrderAmountClass,
    handleAmountFocus,
    focusRowRemark,
    handlePaymentEnter,
    handleEntryTypeEnter,
    focusEntryCell,
    debtLedgerBalanceLabel,
  }
}

export type AccountWorkspaceController = ReturnType<typeof createAccountWorkspaceController>

const ACCOUNT_WORKSPACE_KEY: InjectionKey<AccountWorkspaceController> = Symbol('account-workspace')

export function provideAccountWorkspace() {
  const controller = createAccountWorkspaceController()
  provide(ACCOUNT_WORKSPACE_KEY, controller)
  return controller
}

export function useAccountWorkspace() {
  const controller = inject(ACCOUNT_WORKSPACE_KEY)
  if (!controller) throw new Error('Account workspace controller is not available')
  return controller
}
