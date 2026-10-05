import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { isSystemAdmin } from '../services/authSession'
import type { InjectionKey } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useAppToast } from './useAppToast'
import { useConfirmDialog } from './useConfirmDialog'
import { getPaymentInitialBalanceStatus, getPaymentMethods, setPaymentInitialBalances } from '../services/settingsService'
import {
  deleteAccountEntry as deleteAccountEntryCommand,
  getAccountEntries,
  getAccountEntrySummary,
  getPaymentBalancesBeforeDate,
  reorderAccountEntries as reorderAccountEntriesCommand,
  saveAccountEntry,
} from '../services/accountService'
import { getLedgers, getUnlinkedLedgerPayments } from '../services/debtService'
import { createDeposit, deleteDeposit, getDeposit, getDeposits, updateDeposit } from '../services/depositService'
import { ApiError } from '../services/api'
import { errMsg } from '../utils/errors'
import { cloneJsonSnapshot, KeyedSerialTaskQueue, LatestRequestGuard } from '../utils/asyncCoordination'
import {
  ACCOUNT_ROW_PERSISTENCE_DEFERRED,
  accountEntryBusinessSnapshot,
  planAccountRowPersistence,
} from '../utils/accountRowPersistence'
import { readAccountRecoveryDraft, removeAccountRecoveryDraft, writeAccountRecoveryDraft } from '../utils/accountRecoveryDraft'
import type { AccountRecoveryDraft } from '../utils/accountRecoveryDraft'
import { storeScopedKey, storeScopedStorage } from '../services/storeSession'
import { centsToMoney, moneyToCents, sumMoney } from '../utils/money'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import type { DataChangeEvent } from '../services/dataSync'
import { ACCOUNT_ENTRY_TYPE_OPTIONS, depositStatusLabel, displayBillSubject, normalizeDepositStatus } from '../domain/accountPresentation'
import type { AccountDirection, AccountEntry, AccountEntryDraft, AccountEntrySummary, AccountEntryType, DepositRecord, DepositRecordDraft, DepositStatus, Ledger, LinkedDepositDraft, UnlinkedLedgerPayment } from '../types'

export type EntryRow = AccountEntryDraft & { id: number | string }
export type AddRowEntry = EntryRow & { isAddRowEntry: true }
export type PaymentGroupEntry = {
  id: string
  isPaymentGroupEntry: true
  paymentMethod: string
  count: number
  total: number
}
export type TableRow = EntryRow | AddRowEntry | PaymentGroupEntry
export type AccountSubView = 'entries' | 'deposits'
export type DepositFormDraft = Omit<DepositRecordDraft, 'depositAmount'> & { depositAmount: number | null }
export type EntryCellField = 'entryType' | 'subject' | 'paymentMethod' | 'amount' | 'remark'

function createAccountWorkspaceController() {
const AUTO_SAVE_DELAY = 800
const SALES_ORDER_OUT_PREFIX = 'XSCKD'
const SALES_ORDER_RETURN_PREFIX = 'XSTHD'

const { toast } = useAppToast()
const { confirm } = useConfirmDialog()
const selectedDate = ref(new Date())
const accountSubView = ref<AccountSubView>('entries')
const rows = ref<EntryRow[]>([])
const paymentMethods = ref<string[]>([])
const initialBalances = ref<Record<string, number>>({})
const inheritedBalances = ref<Record<string, number>>({})
const balanceDraft = ref<Record<string, number>>({})
const balanceDialogVisible = ref(false)
const balanceDisplayDialogVisible = ref(false)
const balanceActionsExpanded = ref(false)
const debtOrderDialogVisible = ref(false)
const debtOrderLoading = ref(false)
const debtOrderSearch = ref('')
const debtLedgers = ref<Ledger[]>([])
const debtUnlinkedPayments = ref<UnlinkedLedgerPayment[]>([])
const debtLedgerSelectedId = ref<number | null>(null)
const debtOrderTargetSyncKey = ref<string | null>(null)
const depositDialogVisible = ref(false)
const depositSaving = ref(false)
const depositLoading = ref(false)
const depositSearch = ref('')
const depositStatusFilter = ref<DepositStatus | ''>('')
const deposits = ref<DepositRecord[]>([])
const depositsLoaded = ref(false)
const depositTargetSyncKey = ref<string | null>(null)
const depositEditingId = ref<number | null>(null)
const depositEditingVersion = ref<number | null>(null)
const depositStatusReasonVisible = ref(false)
const depositStatusReasonSaving = ref(false)
const depositStatusReason = ref('')
const depositStatusChangeTarget = ref<{ record: DepositRecord, status: DepositStatus } | null>(null)
const destructiveEditSyncKey = ref<string | null>(null)
const salesSettlementPopover = ref()
const salesSettlementTargetSyncKey = ref<string | null>(null)
const salesSettlementLoading = ref(false)
const salesSettlementSaving = ref(false)
const salesSettlementVisible = ref(false)
const salesSettlementAttention = ref(false)
const salesSettlementDeposits = ref<DepositRecord[]>([])
const salesSettlementDraft = ref<{ orderAmount: number | null, depositId: number | null, writeOffAmount: number }>({
  orderAmount: null,
  depositId: null,
  writeOffAmount: 0,
})
const depositForm = ref<DepositFormDraft>({
  date: dateToIso(selectedDate.value),
  orderNo: '',
  depositAmount: null,
  paymentMethod: '',
  address: '',
  contact: '',
  contactPhone: '',
  remark: '',
  status: 'PENDING_DEDUCTION',
  statusChangeReason: '',
})
const balanceSaving = ref(false)
const initialBalanceLocked = ref(false)
const loading = ref(false)
const saving = ref(false)
const saveError = ref('')
const saveErrorCode = ref('')
const lastSavedAt = ref<Date | null>(null)
const activeDate = ref(dateToIso(selectedDate.value))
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
const activeEntryCell = ref<{ rowId: EntryRow['id'], field: EntryCellField, editing: boolean } | null>(null)
let tempId = 1
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let flashTimer: ReturnType<typeof setTimeout> | null = null
let salesSettlementAttentionTimer: ReturnType<typeof setTimeout> | null = null
const depositLoadGuard = new LatestRequestGuard()
const depositEditorGuard = new LatestRequestGuard()
const dayLoadGuard = new LatestRequestGuard()
let suppressAutoSave = false
const saveQueue = new KeyedSerialTaskQueue()
let syncNeedsFullRefresh = false
let syncNeedsDayRefresh = false
let syncNeedsDepositRefresh = false
let syncNeedsSettingsRefresh = false
let syncNeedsDebtRefresh = false

function findRowBySyncKey(syncKey: string | null) {
  if (!syncKey) return null
  return rows.value.find(row => row.syncKey === syncKey) ?? null
}

const debtOrderTargetRow = computed(() => findRowBySyncKey(debtOrderTargetSyncKey.value))
const depositTargetRow = computed(() => findRowBySyncKey(depositTargetSyncKey.value))
const salesSettlementTargetRow = computed(() => findRowBySyncKey(salesSettlementTargetSyncKey.value))

const paymentOptions = computed(() => paymentMethods.value.map(method => ({ label: method, value: method })))
const entryTypeOptions = computed(() => ACCOUNT_ENTRY_TYPE_OPTIONS.map(type => ({ label: type, value: type })))
const filteredRows = computed(() => {
  const keyword = subjectSearch.value.trim().toLowerCase()
  if (!keyword) return rows.value
  return rows.value.filter(row =>
    (row.subject || '').toLowerCase().includes(keyword)
    || String(row.amount || '').includes(keyword)
    || (row.remark || '').toLowerCase().includes(keyword)
  )
})
const tableRows = computed<TableRow[]>(() => [
  ...(groupMode.value === 'payment' ? buildGroupedRows() : groupMode.value === 'type' ? buildGroupedByTypeRows() : filteredRows.value),
  newAddRowEntry(),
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
const incomeRowCount = computed(() => validRows.value.filter(r => Number(r.amount || 0) > 0).length)
const expenseRowCount = computed(() => validRows.value.filter(r => Number(r.amount || 0) < 0).length)
const incompleteRowCount = computed(() => rows.value.filter(isIncompleteRow).length)
const currentSnapshot = computed(() => serializeRows(activeDate.value))
const hasPendingChanges = computed(() => currentSnapshot.value !== savedSnapshot.value)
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
const visibleBalanceMethods = ref<string[]>([])
const incompleteStatusText = computed(() => '')
const saveStatusText = computed(() => {
  if (loading.value) return '加载中...'
  if (saving.value) return `自动保存中...${incompleteStatusText.value}`
  if (hasSaveConflict.value) return `保存冲突，已保留本地修改${incompleteStatusText.value}`
  if (saveError.value) return `自动保存失败，已保留未保存修改${incompleteStatusText.value}`
  if (hasPendingChanges.value) return `编辑中..完成后将自动保存${incompleteStatusText.value}`
  if (lastSavedAt.value) {
    const hh = String(lastSavedAt.value.getHours()).padStart(2, '0')
    const mm = String(lastSavedAt.value.getMinutes()).padStart(2, '0')
    return `本次修改已自动保存 ${hh}:${mm}${incompleteStatusText.value}`
  }
  return `已就绪${incompleteStatusText.value}`
})
const methodBalances = computed(() => {
  const appeared = new Set([
    ...paymentMethods.value,
    ...Object.keys(inheritedBalances.value),
    ...validRows.value.map(row => row.paymentMethod).filter(Boolean),
  ])
  return Array.from(appeared).filter(Boolean).map(method => {
    const flow = sumMoney(validRows.value
      .filter(row => row.paymentMethod === method)
      .map(row => row.amount))
    return {
      method,
      balance: sumMoney([inheritedBalances.value[method] ?? 0, flow]),
    }
  })
})
const displayedMethodBalances = computed(() => {
  const visible = new Set(visibleBalanceMethods.value)
  return methodBalances.value.filter(item => visible.has(item.method))
})
const unlinkedPaymentByLedger = computed(() => {
  const map = new Map<number, UnlinkedLedgerPayment>()
  for (const item of debtUnlinkedPayments.value) map.set(item.ledgerId, item)
  return map
})

function ledgerUnlinkedPayment(ledger: Ledger) {
  return unlinkedPaymentByLedger.value.get(ledger.id) ?? null
}

/**
 * 冲抵前欠款 = 当前余额 + 账本里已记、但还没进资金流水的收款。
 *
 * `ledger.total` 是**冲抵后**的数：用户一旦先在地址账本里记了收款，这笔钱就已经从
 * total 里扣掉了，选地址时看到的是 ¥0，反而不知道这次该记多少。
 * 这里把那笔钱加回去，还原成「这笔收款登记之前，这个地址欠多少」。
 *
 * 走整数分相加，不直接加浮点：两个 .01 结尾的金额相加会飘出 0.000000001。
 */
function ledgerGrossTotal(ledger: Ledger) {
  const pending = unlinkedPaymentByLedger.value.get(ledger.id)
  if (!pending) return Number(ledger.total || 0)
  return centsToMoney(moneyToCents(ledger.total) + moneyToCents(pending.amount))
}

/**
 * 一个地址值得出现在这个选择器里，有两个理由：**还欠着钱**，
 * 或者**账本里有钱还没进资金流水**。后者正是被自己冲平的那种地址——
 * 欠款显示 0，但这次要记的金额就躺在那笔未入流水的收款里。
 *
 * 真正结清的地址（收款是从资金流水同步过去的，早已关联）照旧不列，列表不会变脏。
 */
const relevantDebtLedgers = computed(() =>
  debtLedgers.value.filter(ledger =>
    moneyToCents(ledger.total) > 0 || unlinkedPaymentByLedger.value.has(ledger.id)))

const filteredDebtLedgers = computed(() => {
  const query = debtOrderSearch.value.trim().toLowerCase()
  // 搜索跨**全部**在用地址：默认不显示不等于找不到，输入地址名永远能把它捞出来
  const matchedLedgers = query
    ? debtLedgers.value.filter(ledger =>
        [ledger.customer, ledger.address, ledger.phone, ledger.remark]
          .some(value => String(value ?? '').toLowerCase().includes(query)),
    )
    : relevantDebtLedgers.value
  return [...matchedLedgers].sort((a, b) => {
    // 有钱没进流水的排最前：本次要记的多半就是它们
    const pending = Number(unlinkedPaymentByLedger.value.has(b.id)) - Number(unlinkedPaymentByLedger.value.has(a.id))
    // 按冲抵前的欠款排，否则刚被冲平的地址会掉到队尾 —— 而它恰恰是最该被看见的
    return pending || ledgerGrossTotal(b) - ledgerGrossTotal(a)
  })
})

/** 默认视图下被收起的地址数——底部说明用，免得用户以为地址丢了 */
const hiddenDebtLedgerCount = computed(() =>
  debtOrderSearch.value.trim() ? 0 : debtLedgers.value.length - relevantDebtLedgers.value.length)
const selectedDebtLedger = computed(() =>
  debtLedgers.value.find(ledger => ledger.id === debtLedgerSelectedId.value) ?? null,
)
const activeDeposits = computed(() =>
  deposits.value.filter(item => normalizeDepositStatus(item.status) === 'PENDING_DEDUCTION'),
)
const depositTotal = computed(() =>
  sumMoney(activeDeposits.value.map(item => item.depositAmount)),
)
const salesSettlementActualAmount = computed(() =>
  centsToMoney(Math.abs(moneyToCents(salesSettlementTargetRow.value?.amount))),
)
const salesSettlementDepositOptions = computed(() => {
  const currentId = Number(salesSettlementTargetRow.value?.settlementDepositId || 0)
  return salesSettlementDeposits.value
    .filter(record => normalizeDepositStatus(record.status) === 'PENDING_DEDUCTION' || record.id === currentId)
    .map(record => ({
      label: `${record.orderNo} · ￥${formatMoney(record.depositAmount)}${record.address ? ` · ${record.address}` : ''}`,
      value: record.id,
      amount: Number(record.depositAmount || 0),
      status: normalizeDepositStatus(record.status),
    }))
})
const selectedSalesSettlementDeposit = computed(() =>
  salesSettlementDeposits.value.find(record => record.id === salesSettlementDraft.value.depositId) ?? null,
)
const salesSettlementDepositAmount = computed(() => {
  if (!salesSettlementDraft.value.depositId) return 0
  if (selectedSalesSettlementDeposit.value) return Number(selectedSalesSettlementDeposit.value.depositAmount || 0)
  if (salesSettlementDraft.value.depositId === salesSettlementTargetRow.value?.settlementDepositId) {
    return Number(salesSettlementTargetRow.value?.depositDeduction || 0)
  }
  return 0
})
const salesSettlementGrossOutstanding = computed(() => centsToMoney(
  moneyToCents(salesSettlementDraft.value.orderAmount)
    - moneyToCents(salesSettlementActualAmount.value)
    - moneyToCents(salesSettlementDepositAmount.value),
))
const salesSettlementWriteOffAmount = computed(() =>
  Math.max(0, Number(salesSettlementDraft.value.writeOffAmount || 0)),
)
const salesSettlementOutstanding = computed(() => centsToMoney(
  moneyToCents(salesSettlementGrossOutstanding.value) - moneyToCents(salesSettlementWriteOffAmount.value),
))
const salesSettlementEditorTitle = computed(() =>
  salesSettlementTargetRow.value?.entryType === '欠款入账' ? '欠款入账结算' : '销售单结算',
)
const salesSettlementAmountLabel = computed(() =>
  salesSettlementTargetRow.value?.entryType === '欠款入账' ? '欠款金额' : '开单金额',
)
const salesSettlementAmountPlaceholder = computed(() =>
  salesSettlementTargetRow.value?.entryType === '欠款入账' ? '请输入本次欠款总额' : '请输入销售单总额',
)
const depositDialogTitle = computed(() => depositEditingId.value ? '编辑定金信息' : '新增定金')
const debtEntrySubjectParts = (subject: string) =>
  subject.split(' · ').map(part => part.trim()).filter(Boolean)
const visibleDebtEntrySubjectParts = (subject: string) =>
  debtEntrySubjectParts(subject).filter(part => !/\b(?:XSCKD|XSTHD|CKD|THD)-\d{8}-\d+\b/.test(part))
const depositSubjectParts = (subject: string) =>
  subject.split(/[，,]/).map(part => part.trim()).filter(Boolean)

function salesSettlementDeduction(row: EntryRow) {
  return Math.max(0, Number(row.depositDeduction || 0))
}

function salesSettlementWriteOff(row: EntryRow) {
  return Math.max(0, Number(row.writeOffAmount || 0))
}

function salesSettlementBalance(row: EntryRow) {
  const orderAmount = Math.max(0, Number(row.orderAmount || 0))
  if (!orderAmount) return 0
  return centsToMoney(
    moneyToCents(orderAmount)
      - Math.abs(moneyToCents(row.amount))
      - moneyToCents(salesSettlementDeduction(row))
      - moneyToCents(salesSettlementWriteOff(row)),
  )
}

function isSettlementEntryType(entryType: AccountEntryType | string) {
  return entryType === '销售单' || entryType === '欠款入账'
}

function hasSalesSettlement(row: EntryRow) {
  return isSettlementEntryType(row.entryType)
    && Number(row.amount || 0) >= 0
    && (Number(row.orderAmount || 0) > 0 || salesSettlementDeduction(row) > 0 || salesSettlementWriteOff(row) > 0)
}

function salesSettlementBadgeText(row: EntryRow) {
  const outstanding = salesSettlementBalance(row)
  if (moneyToCents(outstanding) > 0) return `未收 ${formatNumber(outstanding)}`
  const deduction = salesSettlementDeduction(row)
  if (salesSettlementWriteOff(row) > 0 && deduction === 0) return '已抹零'
  return deduction > 0 ? `定金 ${formatNumber(deduction)}` : '结算'
}

function salesSettlementTitle(row: EntryRow) {
  const orderAmount = Number(row.orderAmount || 0)
  if (!orderAmount) return row.entryType === '欠款入账' ? '设置欠款金额和定金抵扣' : '设置开单金额和定金抵扣'
  return [
    `${row.entryType === '欠款入账' ? '欠款' : '开单'} ￥${formatMoney(orderAmount)}`,
    `实收 ￥${formatMoney(Math.abs(Number(row.amount || 0)))}`,
    `定金抵扣 ￥${formatMoney(salesSettlementDeduction(row))}`,
    `抹零 ￥${formatMoney(salesSettlementWriteOff(row))}`,
    `未收 ￥${formatMoney(Math.max(0, salesSettlementBalance(row)))}`,
  ].join(' · ')
}

function debtEntrySubjectAmount(row: EntryRow) {
  if (row.entryType !== '欠款入账') return 0
  const match = row.subject.match(/(?:^| · )￥([\d,]+(?:\.\d+)?)(?: · |$)/)
  return Math.max(0, Number(match?.[1].replace(/,/g, '') || 0))
}

async function loadSalesSettlementDeposits() {
  salesSettlementLoading.value = true
  try {
    salesSettlementDeposits.value = await getDeposits()
  } catch (error) {
    toast.add({ severity: 'error', summary: '定金列表加载失败', detail: errMsg(error), life: 3500 })
  } finally {
    salesSettlementLoading.value = false
  }
}

function openSalesSettlement(event: MouseEvent, row: EntryRow) {
  if (Number(row.amount || 0) < 0) {
    toast.add({
      severity: 'info',
      summary: row.entryType === '销售单' ? '销售退货无需配置定金抵扣' : '支出记录无需配置定金抵扣',
      life: 2200,
    })
    return
  }
  salesSettlementTargetSyncKey.value = row.syncKey || null
  salesSettlementDraft.value = {
    orderAmount: Number(row.orderAmount || 0) || debtEntrySubjectAmount(row) || null,
    depositId: Number(row.settlementDepositId || 0) || null,
    writeOffAmount: salesSettlementWriteOff(row),
  }
  const trigger = event.currentTarget as HTMLElement | null
  salesSettlementPopover.value?.show(event, trigger)
  void nextTick(() => {
    salesSettlementPopover.value?.alignOverlay?.()
  })
  void loadSalesSettlementDeposits()
}

function clearSalesSettlementAttention() {
  if (salesSettlementAttentionTimer) {
    clearTimeout(salesSettlementAttentionTimer)
    salesSettlementAttentionTimer = null
  }
  salesSettlementAttention.value = false
}

function pulseSalesSettlementAttention() {
  clearSalesSettlementAttention()
  void nextTick(() => {
    salesSettlementAttention.value = true
    salesSettlementAttentionTimer = setTimeout(() => {
      salesSettlementAttention.value = false
      salesSettlementAttentionTimer = null
    }, 1000)
  })
}

function handleSalesSettlementShow() {
  salesSettlementVisible.value = true
}

function handleSalesSettlementHide() {
  salesSettlementVisible.value = false
  clearSalesSettlementAttention()
  salesSettlementTargetSyncKey.value = null
  accountSync.refreshIfNeeded()
}

function handleSalesSettlementOutsidePointerDown(event: PointerEvent) {
  if (!salesSettlementVisible.value || !(event.target instanceof Node)) return
  const popover = document.querySelector('.sales-settlement-popover.p-popover')
  if (!popover || popover.contains(event.target)) return
  pulseSalesSettlementAttention()
}

function toggleSalesSettlementWriteOff() {
  if (salesSettlementWriteOffAmount.value > 0 && moneyToCents(salesSettlementOutstanding.value) === 0) {
    salesSettlementDraft.value.writeOffAmount = 0
    return
  }
  salesSettlementDraft.value.writeOffAmount = Math.max(0, salesSettlementGrossOutstanding.value)
}

async function saveSalesSettlement() {
  const row = salesSettlementTargetRow.value
  if (!row) return
  const orderAmount = Number(salesSettlementDraft.value.orderAmount || 0)
  const depositId = salesSettlementDraft.value.depositId
  const deduction = salesSettlementDepositAmount.value
  const writeOffAmount = salesSettlementWriteOffAmount.value
  const settledAmount = salesSettlementActualAmount.value + deduction
  if (orderAmount <= 0) {
    toast.add({
      severity: 'warn',
      summary: row.entryType === '欠款入账' ? '请填写欠款金额' : '请填写开单金额',
      life: 2400,
    })
    return
  }
  if (depositId && !selectedSalesSettlementDeposit.value) {
    toast.add({ severity: 'warn', summary: '所选定金不可用', detail: '请重新选择一笔待抵扣定金。', life: 3200 })
    return
  }
  if (moneyToCents(orderAmount) < moneyToCents(settledAmount)) {
    toast.add({
      severity: 'warn',
      summary: row.entryType === '欠款入账' ? '结算金额超过欠款金额' : '结算金额超过开单金额',
      detail: `实收与定金抵扣合计 ￥${formatMoney(settledAmount)}`,
      life: 3500,
    })
    return
  }
  if (moneyToCents(writeOffAmount) > moneyToCents(salesSettlementGrossOutstanding.value)) {
    toast.add({
      severity: 'warn',
      summary: '抹零金额超过本单未收',
      detail: '请点击“重新抹零”按当前结算金额更新。',
      life: 3200,
    })
    return
  }

  salesSettlementSaving.value = true
  try {
    row.orderAmount = orderAmount
    row.settlementDepositId = depositId
    row.depositDeduction = deduction
    row.writeOffAmount = writeOffAmount
    await flushAutoSave(true)
    salesSettlementPopover.value?.hide()
    toast.add({ severity: 'success', summary: `${row.entryType}结算已更新`, life: 1800 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '结算保存失败', detail: errMsg(error), life: 3500 })
  } finally {
    salesSettlementSaving.value = false
    accountSync.refreshIfNeeded()
  }
}

async function clearSalesSettlement() {
  const row = salesSettlementTargetRow.value
  if (!row) return
  salesSettlementSaving.value = true
  try {
    row.orderAmount = null
    row.settlementDepositId = null
    row.depositDeduction = 0
    row.writeOffAmount = 0
    await flushAutoSave(true)
    salesSettlementPopover.value?.hide()
    toast.add({ severity: 'success', summary: '结算拆分已清除', life: 1800 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '清除失败', detail: errMsg(error), life: 3500 })
  } finally {
    salesSettlementSaving.value = false
    accountSync.refreshIfNeeded()
  }
}

function releaseSalesSettlementDeposit(row: EntryRow) {
  row.orderAmount = null
  row.settlementDepositId = null
  row.depositDeduction = 0
  row.writeOffAmount = 0
}

function dateToIso(date: Date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function compactIsoDate(date: string) {
  return date.replace(/-/g, '')
}

function saleOrderPrefix(row: EntryRow) {
  return Number(row.amount || 0) < 0 ? SALES_ORDER_RETURN_PREFIX : SALES_ORDER_OUT_PREFIX
}

function isBillEntryType(entryType: AccountEntryType | string) {
  return entryType === '销售单'
}

function billNoPrefixForRow(row: EntryRow, date = activeDate.value) {
  return `${saleOrderPrefix(row)}-${compactIsoDate(date)}-`
}

function matchFullBillNo(value: string) {
  return value.trim().match(/^(?:(XSCKD|XSTHD)-)?(\d{8})-(\d+)$/)
}

function formatBillNoSuffix(value: string | number) {
  const digits = String(value).replace(/\D/g, '')
  return digits ? digits.padStart(4, '0') : ''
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
  if (row.paymentMethod === paymentMethod) return
  if (row.entryType === '定金') {
    void openDepositDialog(row)
    return
  }
  row.paymentMethod = paymentMethod
  scheduleAutoSave()
}

async function handleEntryTypeChange(row: EntryRow, entryType: AccountEntryType) {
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
      icon: 'pi pi-exclamation-triangle',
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

/**
 * 全量拉在用地址，**不再按「有欠款」筛掉**——筛选放到展示层。
 *
 * 原先在这里就砍掉 total <= 0 的地址，结果是一条死路：用户要是先在地址账本里
 * 记了这笔收款，欠款当场被冲平，回到资金流水页这个地址就从列表里消失了，
 * 连选都选不中。而后端从来没要求「欠款入账必须对着还欠钱的地址」，
 * 这个假设是前端单方面加的。
 *
 * 同时拉一份「账本记了但没进资金流水」的收款：那笔钱不是没了，
 * 只是从 total 挪进了这里，得让用户在选地址时看得见。
 */
async function loadDebtLedgers(force = false) {
  if (debtLedgers.value.length && !force) return
  debtOrderLoading.value = true
  try {
    const [ledgers, unlinked] = await Promise.all([
      getLedgers(),
      getUnlinkedLedgerPayments(activeDate.value),
    ])
    debtLedgers.value = ledgers.filter(ledger => ledger.status === 'ACTIVE')
    debtUnlinkedPayments.value = unlinked
  } finally {
    debtOrderLoading.value = false
  }
}

async function openDebtOrderDialog(row: EntryRow) {
  debtOrderTargetSyncKey.value = row.syncKey || null
  debtOrderSearch.value = ''
  debtLedgerSelectedId.value = null
  debtOrderDialogVisible.value = true
  try {
    await loadDebtLedgers(true)
  } catch (error) {
    if (debtOrderTargetSyncKey.value === row.syncKey) {
      debtOrderDialogVisible.value = false
      toast.add({ severity: 'error', summary: '欠款地址加载失败', detail: errMsg(error), life: 3500 })
    }
    return
  }
  const currentRow = debtOrderTargetRow.value
  if (!currentRow) return
  const linkedLedger = debtLedgers.value.find(ledger => ledger.id === Number(currentRow.debtLedgerId || 0))
    ?? debtLedgers.value.find(ledger => currentRow.subject.startsWith(`${ledger.address} ·`))
  debtLedgerSelectedId.value = linkedLedger?.id ?? null
}

function selectDebtLedger(ledger: Ledger) {
  debtLedgerSelectedId.value = debtLedgerSelectedId.value === ledger.id ? null : ledger.id
}

function clearLinkedOrderRemark(remark: string) {
  return remark
    .split(/\r?\n/)
    .filter(line => !line.trim().startsWith('关联销售单：'))
    .join('\n')
    .trim()
}

function buildDebtEntrySubject(ledger: Ledger) {
  return `${ledger.address} · ${formatSignedMoney(ledger.total)} · ${ledger.txCount} 条流水`
}

function applyDebtOrderSelection() {
  const row = debtOrderTargetRow.value
  if (!row) return
  const ledger = selectedDebtLedger.value
  row.subject = ledger ? buildDebtEntrySubject(ledger) : ''
  row.debtLedgerId = ledger?.id ?? null
  row.remark = clearLinkedOrderRemark(row.remark)
  debtOrderDialogVisible.value = false
  scheduleAutoSave()
}

function depositSummary(row: EntryRow) {
  return row.subject || '录入定金信息'
}

function extractDepositOrderNo(subject: string) {
  const match = subject.match(/订单号\s*[:：·]\s*([^，,\s]+)/)
  return (match?.[1] || subject).trim()
}

function extractDepositAddress(subject: string) {
  const match = subject.match(/地址\s*[:：·]\s*([^，,]+)/)
  return (match?.[1] || '').trim()
}

function extractDepositRemarkField(remark: string, label: string) {
  const pattern = new RegExp(`^${label}\\s*[:：]\\s*(.*)$`)
  const line = remark.split(/\r?\n/).find(item => pattern.test(item.trim()))
  return (line?.trim().match(pattern)?.[1] || '').trim()
}

function extractDepositId(remark: string) {
  const value = extractDepositRemarkField(remark, '定金ID')
  const id = Number(value)
  return Number.isFinite(id) && id > 0 ? id : null
}

function rowDepositId(row: EntryRow) {
  const id = Number(row.depositId ?? 0)
  if (Number.isFinite(id) && id > 0) return id
  return extractDepositId(row.remark)
}

async function findDepositRecordForRow(row: EntryRow) {
  const depositId = rowDepositId(row)
  if (depositId) return await getDeposit(depositId)
  return null
}

function extractDepositPlainRemark(remark: string) {
  return remark
    .split(/\r?\n/)
    .filter(line => {
      const clean = line.trim()
      return clean && !/^定金ID\s*[:：]/.test(clean) && !/^联系人\s*[:：]/.test(clean) && !/^联系电话\s*[:：]/.test(clean)
    })
    .join('\n')
    .trim()
}

function applyDepositToEntryRow(row: EntryRow, deposit: Pick<DepositRecord, 'orderNo' | 'address' | 'depositAmount' | 'paymentMethod'> & { id?: number }) {
  row.entryType = '定金'
  row.subject = [
    `订单号：${deposit.orderNo}`,
    deposit.address ? `地址：${deposit.address}` : '',
  ].filter(Boolean).join('，')
  row.depositId = deposit.id ?? null
  row.amount = Number(deposit.depositAmount || 0)
  row.paymentMethod = deposit.paymentMethod
}

async function openDepositDialog(row: EntryRow) {
  const requestId = depositEditorGuard.begin()
  depositTargetSyncKey.value = row.syncKey || null
  const orderNo = extractDepositOrderNo(row.subject)
  const address = extractDepositAddress(row.subject)
  const contact = extractDepositRemarkField(row.remark, '联系人')
  const contactPhone = extractDepositRemarkField(row.remark, '联系电话')
  const remark = extractDepositPlainRemark(row.remark)
  let existing: DepositRecord | null
  try {
    existing = await findDepositRecordForRow(row)
  } catch (error) {
    if (depositEditorGuard.isCurrent(requestId)) {
      depositTargetSyncKey.value = null
      toast.add({ severity: 'error', summary: '定金信息加载失败', detail: errMsg(error), life: 3500 })
    }
    return
  }
  if (!depositEditorGuard.isCurrent(requestId) || depositTargetSyncKey.value !== row.syncKey) return
  depositEditingId.value = existing?.id ?? null
  depositEditingVersion.value = existing?.version ?? null
  depositForm.value = existing
    ? {
        date: existing.date,
        orderNo: existing.orderNo,
        depositAmount: existing.depositAmount,
        paymentMethod: row.paymentMethod || existing.paymentMethod,
        address: existing.address,
        contact: existing.contact,
        contactPhone: existing.contactPhone,
        remark: existing.remark,
        status: normalizeDepositStatus(existing.status),
        statusChangeReason: '',
      }
    : {
        date: activeDate.value,
        orderNo,
        depositAmount: Number(row.amount || 0) ? Math.abs(Number(row.amount || 0)) : null,
        paymentMethod: row.paymentMethod || paymentMethods.value[0] || '',
        address,
        contact,
        contactPhone,
        remark,
        status: 'PENDING_DEDUCTION',
        statusChangeReason: '',
      }
  depositDialogVisible.value = true
}

async function saveDepositDialog() {
  const row = depositTargetRow.value
  const form = depositForm.value
  const orderNo = String(form.orderNo ?? '').trim()
  const depositAmount = Number(form.depositAmount)
  const address = String(form.address ?? '').trim()
  const contactPhone = String(form.contactPhone ?? '').trim()
  if (!orderNo) {
    toast.add({ severity: 'warn', summary: '订单号不能为空', life: 2200 })
    return
  }
  if (!Number.isFinite(depositAmount) || depositAmount <= 0) {
    toast.add({ severity: 'warn', summary: '定金金额必须大于 0', life: 2200 })
    return
  }
  if (!address) {
    toast.add({ severity: 'warn', summary: '地址不能为空', life: 2400 })
    return
  }
  if (!form.paymentMethod.trim()) {
    toast.add({ severity: 'warn', summary: '付款方式不能为空', life: 2200 })
    return
  }
  if (!row && normalizeDepositStatus(form.status) !== 'PENDING_DEDUCTION' && !form.statusChangeReason?.trim()) {
    toast.add({ severity: 'warn', summary: '请填写状态变更原因', life: 2400 })
    return
  }
  depositSaving.value = true
  try {
    const draft = {
      ...form,
      orderNo,
      depositAmount,
      address,
      contactPhone,
      expectedVersion: depositEditingVersion.value ?? undefined,
      statusChangeReason: form.statusChangeReason?.trim() || undefined,
    }
    if (row) {
      if (draft.date !== activeDate.value) {
        throw new Error('流水页面中的定金日期必须与当前流水日期一致；跨日期移动请在定金管理中编辑。')
      }
      const linkedDeposit: LinkedDepositDraft = {
        ...draft,
        id: depositEditingId.value ?? undefined,
      }
      row.linkedDeposit = linkedDeposit
      applyDepositToEntryRow(row, {
        id: depositEditingId.value ?? undefined,
        orderNo: draft.orderNo,
        address: draft.address,
        depositAmount: draft.depositAmount,
        paymentMethod: draft.paymentMethod,
      })
      await flushAutoSave(true)
      const savedRow = findRowBySyncKey(row.syncKey || null)
      if (savedRow) {
        focusAndFlashRow(savedRow)
        const rowIndex = rows.value.findIndex(item => item.syncKey === savedRow.syncKey) + 1
        toast.add({
          severity: 'success',
          summary: '定金与流水已同时保存',
          detail: `${activeDate.value} · 第 ${rowIndex} 行`,
          life: 2600,
        })
      }
    } else {
      await flushAutoSave(true)
      if (depositEditingId.value) await updateDeposit(depositEditingId.value, draft)
      else await createDeposit(draft)
      await loadDay(true)
      toast.add({ severity: 'success', summary: depositEditingId.value ? '定金信息已更新' : '定金记录已新增', life: 2200 })
    }
    depositDialogVisible.value = false
    await loadDeposits()
  } catch (error) {
    toast.add({ severity: 'error', summary: '定金保存失败', detail: errMsg(error), life: 3500 })
  } finally {
    depositSaving.value = false
    accountSync.refreshIfNeeded()
  }
}

async function loadDeposits(silentOrEvent: boolean | Event = false) {
  const silent = typeof silentOrEvent === 'boolean' ? silentOrEvent : false
  const requestId = depositLoadGuard.begin()
  const showLoading = !silent || deposits.value.length === 0
  if (showLoading) depositLoading.value = true
  try {
    const loaded = await getDeposits(depositSearch.value, depositStatusFilter.value)
    if (!depositLoadGuard.isCurrent(requestId)) return
    deposits.value = loaded
    depositsLoaded.value = true
  } catch (error) {
    if (!silent) {
      toast.add({ severity: 'error', summary: '加载定金失败', detail: errMsg(error), life: 3500 })
      return
    }
    throw error
  } finally {
    if (showLoading && depositLoadGuard.isCurrent(requestId)) depositLoading.value = false
  }
}

function setDepositStatusFilter(status: DepositStatus | '') {
  if (depositStatusFilter.value === status) return
  depositStatusFilter.value = status
  void loadDeposits()
}

function newDepositRecord() {
  depositTargetSyncKey.value = null
  depositEditingId.value = null
  depositEditingVersion.value = null
  depositForm.value = {
    date: dateToIso(new Date()),
    orderNo: '',
    depositAmount: null,
    paymentMethod: paymentMethods.value[0] || '',
    address: '',
    contact: '',
    contactPhone: '',
    remark: '',
    status: 'PENDING_DEDUCTION',
    statusChangeReason: '',
  }
  depositDialogVisible.value = true
}

function editDepositRecord(record: DepositRecord) {
  const status = normalizeDepositStatus(record.status)
  if (status !== 'PENDING_DEDUCTION') {
    toast.add({
      severity: 'warn',
      summary: '无法编辑此定金',
      detail: `订单号 ${record.orderNo} 当前状态为「${depositStatusLabel(status)}」，只有「待抵扣」状态的定金才能编辑。`,
      life: 3600,
    })
    return
  }
  depositTargetSyncKey.value = null
  depositEditingId.value = record.id
  depositEditingVersion.value = record.version
  depositForm.value = {
    date: record.date,
    orderNo: record.orderNo,
    depositAmount: record.depositAmount,
    paymentMethod: record.paymentMethod,
    address: record.address,
    contact: record.contact,
    contactPhone: record.contactPhone,
    remark: record.remark,
    status: normalizeDepositStatus(record.status),
    statusChangeReason: '',
  }
  depositDialogVisible.value = true
}

function updateDepositStatus(record: DepositRecord, status: DepositStatus) {
  const previous = normalizeDepositStatus(record.status)
  if (previous === status) return
  if (previous !== 'PENDING_DEDUCTION') {
    toast.add({
      severity: 'warn',
      summary: '无法修改此定金',
      detail: `订单号 ${record.orderNo} 当前状态为「${depositStatusLabel(previous)}」，只有「待抵扣」状态的定金才能修改。`,
      life: 3600,
    })
    return
  }
  depositStatusChangeTarget.value = { record, status }
  depositStatusReason.value = ''
  depositStatusReasonVisible.value = true
}

async function confirmDepositStatusChange() {
  const target = depositStatusChangeTarget.value
  const reason = depositStatusReason.value.trim()
  if (!target || !reason) {
    toast.add({ severity: 'warn', summary: '请填写状态变更原因', life: 2200 })
    return
  }
  const { record, status } = target
  const previous = normalizeDepositStatus(record.status)
  depositStatusReasonSaving.value = true
  try {
    await flushAutoSave(true)
    const saved = await updateDeposit(record.id, {
      date: record.date,
      orderNo: record.orderNo,
      depositAmount: record.depositAmount,
      paymentMethod: record.paymentMethod,
      address: record.address,
      contact: record.contact,
      contactPhone: record.contactPhone,
      remark: record.remark,
      status,
      expectedVersion: record.version,
      statusChangeReason: reason,
    })
    Object.assign(record, saved, { status: normalizeDepositStatus(saved.status) })
    depositStatusReasonVisible.value = false
    depositStatusChangeTarget.value = null
    depositStatusReason.value = ''
    await loadDay(true)
  } catch (error) {
    record.status = previous
    toast.add({ severity: 'error', summary: '状态保存失败', detail: errMsg(error), life: 3500 })
  } finally {
    depositStatusReasonSaving.value = false
  }
}

function handleDepositStatusReasonHide() {
  if (depositStatusReasonSaving.value) return
  const target = depositStatusChangeTarget.value
  if (target?.record) {
    target.record.status = normalizeDepositStatus(target.record.status)
  }
  depositStatusChangeTarget.value = null
  depositStatusReason.value = ''
}

async function deleteDepositRecordConfirmed(record: DepositRecord) {
  await flushAutoSave(true)
  await deleteDeposit(record.id, record.version)
  await loadDay(true)
  toast.add({ severity: 'success', summary: '定金记录已删除', life: 1800 })
  await loadDeposits()
}

function removeDepositRecord(record: DepositRecord) {
  const status = normalizeDepositStatus(record.status)
  if (status !== 'PENDING_DEDUCTION') {
    toast.add({
      severity: 'warn',
      summary: '无法删除此定金',
      detail: `订单号 ${record.orderNo} 当前状态为「${depositStatusLabel(status)}」，只有「待抵扣」状态的定金才能删除。`,
      life: 3600,
    })
    return
  }
  destructiveEditSyncKey.value = `deposit-record-${record.id}`
  confirm.require({
    message: `确认删除定金记录「${record.orderNo}」？删除后不可恢复。`,
    header: '删除定金确认',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: '取消',
    acceptLabel: '删除',
    acceptClass: 'p-button-danger',
    accept: async () => {
      try {
        await deleteDepositRecordConfirmed(record)
      } catch (error) {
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

function canEditDepositRecord(record: DepositRecord) {
  return normalizeDepositStatus(record.status) === 'PENDING_DEDUCTION'
}

function formatNumber(value: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}

function formatMoney(value: number) {
  return Number(value || 0).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function formatSignedMoney(value: number) {
  const amount = Number(value || 0)
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : ''
  return `￥${sign}${formatMoney(Math.abs(amount))}`
}

function formatLedgerAmount(value: number) {
  const amount = Number(value || 0)
  const formatted = `￥${formatMoney(Math.abs(amount))}`
  return amount < 0 ? `(${formatted})` : formatted
}

function isMeaningfulRow(row: EntryRow) {
  return row.subject.trim() || Number(row.amount || 0) !== 0 || row.remark.trim()
}

function isBlankRow(row: EntryRow) {
  return !isMeaningfulRow(row)
}

// 待补充：非空白行中，科目或金额为空/0
function isIncompleteRow(row: EntryRow) {
  if (isBlankRow(row)) return false
  const hasSubject = row.subject.trim().length > 0
  const hasAmount = Number(row.amount || 0) !== 0
  return !hasSubject || !hasAmount
}

function paymentGroupName(row: EntryRow) {
  return row.paymentMethod || '未选择支付方式'
}

function expenseFlowIcon(row: EntryRow) {
  if (row.entryType !== '费用') return ''
  const amount = Number(row.amount || 0)
  if (amount > 0) return 'arrow-up-right'
  if (amount < 0) return 'arrow-down-right'
  return ''
}

function expenseFlowClass(row: EntryRow) {
  const amount = Number(row.amount || 0)
  return {
    'expense-flow-icon--income': row.entryType === '费用' && amount > 0,
    'expense-flow-icon--expense': row.entryType === '费用' && amount < 0,
  }
}

function loadVisibleBalanceMethods(methods: string[]) {
  const saved = window.localStorage.getItem(storeScopedKey('account.visibleBalanceMethods'))
  const parsed = saved ? safeParseStringArray(saved) : []
  const allowed = new Set(methods)
  const next = parsed.filter(method => allowed.has(method))
  visibleBalanceMethods.value = next.length ? next : [...methods]
}

function saveVisibleBalanceMethods() {
  window.localStorage.setItem(storeScopedKey('account.visibleBalanceMethods'), JSON.stringify(visibleBalanceMethods.value))
}

function safeParseStringArray(value: string) {
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : []
  } catch {
    return []
  }
}

function toggleVisibleBalanceMethod(method: string) {
  if (visibleBalanceMethods.value.includes(method)) {
    visibleBalanceMethods.value = visibleBalanceMethods.value.filter(item => item !== method)
  } else {
    visibleBalanceMethods.value = [...visibleBalanceMethods.value, method]
  }
  saveVisibleBalanceMethods()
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
    const type = row.entryType || '其他'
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

function createAccountEntrySyncKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `account-entry-${crypto.randomUUID()}`
  }
  return `account-entry-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function handleDepositDialogHide() {
  depositEditorGuard.invalidate()
  depositTargetSyncKey.value = null
  depositEditingId.value = null
  depositEditingVersion.value = null
  accountSync.refreshIfNeeded()
}

function handleDebtOrderDialogHide() {
  debtOrderTargetSyncKey.value = null
  accountSync.refreshIfNeeded()
}

function normalizeRow(row: EntryRow, date: string): AccountEntryDraft {
  return {
    id: typeof row.id === 'number' ? row.id : undefined,
    syncKey: row.syncKey,
    version: row.version,
    sortOrder: row.sortOrder,
    date,
    direction: (Number(row.amount || 0) >= 0 ? 'INCOME' : 'EXPENSE') as AccountDirection,
    entryType: row.entryType ?? '费用',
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

function cloneValue<T>(value: T): T {
  return cloneJsonSnapshot(value)
}

function createCommandId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `command-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function cancelAutoSave() {
  if (!autoSaveTimer) return
  clearTimeout(autoSaveTimer)
  autoSaveTimer = null
}

function scheduleAutoSave() {
  // 不再因为“有单元格正在编辑”整表停摆：编辑中的那一行会在 persistDay 里单独顺延
  if (suppressAutoSave || loading.value) return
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

/** 每日流水是门店的账：本机恢复草稿按门店分开存，切门店后不会把别的店的草稿当成这个店的 */
function recoveryStorage() {
  return storeScopedStorage(window.localStorage)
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
  await flushAutoSave(true)
}

function mapSavedRows(saved: AccountEntry[]): EntryRow[] {
  return saved.map(row => ({
    id: row.id,
    syncKey: row.syncKey || createAccountEntrySyncKey(),
    version: row.version,
    sortOrder: row.sortOrder,
    date: row.date,
    direction: row.direction,
    entryType: String(row.entryType) === '单据号' ? '销售单' : row.entryType ?? '费用',
    subject: row.subject,
    paymentMethod: row.paymentMethod,
    depositId: row.depositId ?? extractDepositId(row.remark),
    debtLedgerId: row.debtLedgerId ?? null,
    orderAmount: null,
    settlementDepositId: null,
    depositDeduction: 0,
    writeOffAmount: 0,
    amount: row.amount,
    remark: row.remark,
  }))
}

function replaceRows(nextRows: EntryRow[], date: string, markSaved: boolean) {
  suppressAutoSave = true
  activeDate.value = date
  activeEntryCell.value = null
  rows.value = nextRows
  ensureBlankRow()
  if (markSaved) {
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
    deferredSaveSyncKey(includeEditingRow),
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

function shouldRetryLineRequest(error: unknown) {
  return !(error instanceof ApiError)
    || error.status === 0
    || error.status >= 500
    || error.code === 'API_ERROR'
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
      lastSavedAt.value = new Date()
      if (!hasPendingChanges.value) clearAccountRecoveryDraft(date)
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
          icon: 'pi pi-exclamation-triangle',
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
  if (loading.value || !hasPendingChanges.value) return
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

function isAddRowEntry(row: TableRow): row is AddRowEntry {
  return 'isAddRowEntry' in row
}

function isPaymentGroupEntry(row: TableRow): row is PaymentGroupEntry {
  return 'isPaymentGroupEntry' in row
}

function rowNumber(row: EntryRow) {
  const index = rows.value.findIndex(item => item.id === row.id)
  return index >= 0 ? `#${String(index + 1).padStart(3, '0')}` : ''
}

function hasEntryCellData(row: EntryRow, field: EntryCellField) {
  if (field === 'amount') return Number(row.amount || 0) !== 0
  const value = row[field]
  return String(value ?? '').trim().length > 0
}

function isEntryCellSelected(row: EntryRow, field: EntryCellField) {
  return activeEntryCell.value?.rowId === row.id && activeEntryCell.value.field === field
}

function isEntryCellEditing(row: EntryRow, field: EntryCellField) {
  return isEntryCellSelected(row, field) && activeEntryCell.value?.editing === true
}

function shouldShowEntryCellEditor(row: EntryRow, field: EntryCellField) {
  if (field === 'remark') {
    return isEntryCellEditing(row, field)
  }
  return isEntryCellEditing(row, field) || !hasEntryCellData(row, field)
}

function selectEntryCell(row: EntryRow, field: EntryCellField) {
  activeEntryCell.value = { rowId: row.id, field, editing: false }
}

// 进入编辑不再取消已排的自动保存：否则连续跨行录入时定时器会被反复清掉，永远等不到 800ms
function markEntryCellEditing(row: EntryRow, field: EntryCellField) {
  activeEntryCell.value = { rowId: row.id, field, editing: true }
}

function beginEntryCellEdit(row: EntryRow, field: EntryCellField, event?: MouseEvent) {
  activeEntryCell.value = { rowId: row.id, field, editing: true }
  const targetRow = (event?.currentTarget as HTMLElement | null)?.closest('tr') as HTMLTableRowElement | null
  nextTick(() => {
    const focusField = field === 'entryType' ? 'type' : field === 'paymentMethod' ? 'payment' : field
    focusInputInRow(targetRow, focusField)
    if (field === 'entryType' || field === 'paymentMethod') openSelectInRow(targetRow, field)
  })
}

function finishEntryCellEdit(row: EntryRow, field: EntryCellField) {
  if (!isEntryCellEditing(row, field)) return
  activeEntryCell.value = hasEntryCellData(row, field)
    ? { rowId: row.id, field, editing: false }
    : null
  if (hasPendingChanges.value) scheduleAutoSave()
}

function openSelectInRow(row: HTMLTableRowElement | null, field: 'entryType' | 'paymentMethod') {
  const selector = field === 'entryType' ? '.entry-type-split-trigger, .entry-type-control' : '.payment-method-dropdown-btn, .payment-control'
  const control = row?.querySelector(selector) as HTMLElement | null
  control?.click()
}

function handleRemarkCellClick(row: EntryRow, event: MouseEvent) {
  if (!hasEntryCellData(row, 'remark')) {
    beginEntryCellEdit(row, 'remark', event)
  } else {
    selectEntryCell(row, 'remark')
  }
}

function handleSubjectCellDblClick(row: EntryRow, event: MouseEvent) {
  if (row.entryType === '欠款入账') {
    selectEntryCell(row, 'subject')
    void openDebtOrderDialog(row)
    return
  }
  if (row.entryType === '定金') {
    selectEntryCell(row, 'subject')
    void openDepositDialog(row)
    return
  }
  beginEntryCellEdit(row, 'subject', event)
}

function handleEntryRowReorder(event: { value?: TableRow[] }) {
  if (groupMode.value !== 'none') return
  const nextRows = (event.value ?? [])
    .filter((row): row is EntryRow => !isAddRowEntry(row) && !isPaymentGroupEntry(row))
  if (nextRows.length !== rows.value.length) return
  rows.value = nextRows
  ensureBlankRow()
  scheduleAutoSave()
}

function getPreviousDayIso(dateIso: string): string {
  const parts = dateIso.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return ''
  const dt = new Date(parts[0], parts[1] - 1, parts[2])
  dt.setDate(dt.getDate() - 1)
  const py = dt.getFullYear()
  const pm = String(dt.getMonth() + 1).padStart(2, '0')
  const pd = String(dt.getDate()).padStart(2, '0')
  return `${py}-${pm}-${pd}`
}

function ensureBlankRow() {
  if (rows.value.length === 0 || validRows.value.length === rows.value.length) rows.value.push(newRow())
}

async function loadDay(silent = false) {
  const requestId = dayLoadGuard.begin()
  const date = dateToIso(selectedDate.value)
  if (date !== activeDate.value) await flushAutoSave(true)
  if (!dayLoadGuard.isCurrent(requestId) || dateToIso(selectedDate.value) !== date) return

  const showLoading = !silent || rows.value.length === 0
  if (showLoading) loading.value = true
  try {
    const prevDate = getPreviousDayIso(date)
    const [result, balances, prevSummary] = await Promise.all([
      getAccountEntries(date),
      getPaymentBalancesBeforeDate(date),
      prevDate ? getAccountEntrySummary(prevDate) : Promise.resolve({ income: 0, expense: 0, balance: 0, count: 0 }),
    ])
    if (!dayLoadGuard.isCurrent(requestId) || dateToIso(selectedDate.value) !== date) return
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
    if (!silent) toast.add({ severity: 'error', summary: '加载流水失败', detail: errMsg(error), life: 3500 })
    if (silent) throw error
  } finally {
    if (showLoading && dayLoadGuard.isCurrent(requestId)) loading.value = false
  }
}

function addRow() {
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
      ? row.entryType || '其他'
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

function removeEntryRowOnly(row: EntryRow) {
  rows.value = rows.value.filter(item => item.id !== row.id)
  ensureBlankRow()
  scheduleAutoSave()
}

async function removeRow(row: EntryRow) {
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
    icon: 'pi pi-exclamation-triangle',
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

function openBalanceDialog() {
  // 期初余额是开账时一次性设置的财务基数，只给系统管理员（后端同样拦截）
  if (!isSystemAdmin()) {
    toast.add({ severity: 'warn', summary: '没有权限', detail: '初始金额只能由系统管理员设置', life: 2600 })
    return
  }
  if (initialBalanceLocked.value) {
    toast.add({ severity: 'warn', summary: '初始金额已设置', detail: '开账后不能再次修改初始金额', life: 2600 })
    return
  }
  balanceDraft.value = Object.fromEntries(paymentMethods.value.map(method => [method, Number(initialBalances.value[method] ?? 0)]))
  balanceDialogVisible.value = true
}

async function saveInitialBalances() {
  balanceSaving.value = true
  try {
    initialBalances.value = await setPaymentInitialBalances(balanceDraft.value)
    initialBalanceLocked.value = true
    inheritedBalances.value = await getPaymentBalancesBeforeDate(activeDate.value)
    balanceDialogVisible.value = false
    toast.add({ severity: 'success', summary: '初始金额已保存', life: 1800 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 4000 })
  } finally {
    balanceSaving.value = false
  }
}

function amountClass(row: EntryRow) {
  const amount = Number(row.amount || 0)
  return {
    'amount-positive': amount > 0,
    'amount-negative': amount < 0,
  }
}

function debtOrderAmountClass(value: number) {
  const amount = Number(value || 0)
  return {
    'debt-order-amount--positive': amount > 0,
    'debt-order-amount--negative': amount < 0,
    'debt-order-amount--neutral': amount === 0,
  }
}

function handleAmountFocus(event: Event) {
  const target = event.target as HTMLElement | null
  const input = target instanceof HTMLInputElement
    ? target
    : target?.querySelector?.('input') as HTMLInputElement | null
  input?.select()
}

function focusRowRemark(event: KeyboardEvent) {
  focusEntryCell(event, 'remark')
}

function handlePaymentEnter(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  const target = event.target as HTMLElement | null
  const row = target?.closest('tr') as HTMLTableRowElement | null
  target?.blur()
  requestAnimationFrame(() => focusInputInRow(row, 'amount'))
}

function handleEntryTypeEnter(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  const target = event.target as HTMLElement | null
  const row = target?.closest('tr') as HTMLTableRowElement | null
  target?.blur()
  requestAnimationFrame(() => focusInputInRow(row, 'subject'))
}

function focusEntryCell(event: Event | { target: EventTarget | null }, next: 'type' | 'subject' | 'payment' | 'amount' | 'remark' | 'next-subject') {
  const target = event.target as HTMLElement | null
  const currentRow = target?.closest('tr')
  if (!currentRow) return

  if (next === 'next-subject') {
    ensureNextEditableRow(currentRow)
    requestAnimationFrame(() => {
      const nextRow = findNextEditableRow(currentRow)
      focusInputInRow(nextRow, 'subject')
    })
    return
  }

  focusInputInRow(currentRow, next)
}

function ensureNextEditableRow(currentRow: HTMLTableRowElement) {
  if (findNextEditableRow(currentRow)) return
  addRow()
}

function findNextEditableRow(currentRow: HTMLTableRowElement) {
  let row = currentRow.nextElementSibling as HTMLTableRowElement | null
  while (row) {
    if (!row.classList.contains('row-add-entry') && !row.classList.contains('row-payment-group')) return row
    row = row.nextElementSibling as HTMLTableRowElement | null
  }
  return null
}

function focusInputInRow(row: HTMLTableRowElement | null, field: 'type' | 'subject' | 'payment' | 'amount' | 'remark') {
  const selectorMap = {
    type: '.entry-type-split-main, .entry-type-control, .entry-type-control .p-select-label',
    subject: '.subject-control input, input.subject-control, button.subject-control',
    payment: '.payment-method-dropdown-btn, .payment-control, .payment-control .p-select-label',
    amount: '.amount-control input',
    remark: '.remark-control input, input.remark-control, .ledger-cell-view--remark',
  }
  const target = row?.querySelector(selectorMap[field]) as HTMLElement | null
  target?.focus({ preventScroll: true })
  if (target instanceof HTMLInputElement) target.select()
}

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!hasPendingChanges.value
    && !saving.value
    && !depositDialogVisible.value
    && !debtOrderDialogVisible.value
    && !salesSettlementVisible.value
    && !destructiveEditSyncKey.value) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(async () => {
  const [methods, balanceStatus] = await Promise.all([getPaymentMethods(), getPaymentInitialBalanceStatus()])
  paymentMethods.value = methods
  loadVisibleBalanceMethods(methods)
  initialBalances.value = balanceStatus.balances
  initialBalanceLocked.value = balanceStatus.initialized
  await loadDay()
  void loadDeposits()
  window.addEventListener('beforeunload', handleBeforeUnload)
  document.addEventListener('pointerdown', handleSalesSettlementOutsidePointerDown, true)
})

async function refreshAccountData() {
  const selective = syncNeedsFullRefresh
    || syncNeedsDayRefresh
    || syncNeedsDepositRefresh
    || syncNeedsSettingsRefresh
    || syncNeedsDebtRefresh
  const refreshAll = !selective || syncNeedsFullRefresh
  const refreshDay = refreshAll || syncNeedsDayRefresh || syncNeedsSettingsRefresh
  const refreshDeposits = refreshAll || syncNeedsDepositRefresh
  const refreshSettings = refreshAll || syncNeedsSettingsRefresh
  const refreshDebt = refreshAll || syncNeedsDebtRefresh
  syncNeedsFullRefresh = false
  syncNeedsDayRefresh = false
  syncNeedsDepositRefresh = false
  syncNeedsSettingsRefresh = false
  syncNeedsDebtRefresh = false
  try {
    const tasks: Promise<unknown>[] = []
    if (refreshSettings) {
      tasks.push(Promise.all([getPaymentMethods(), getPaymentInitialBalanceStatus()]).then(([methods, balanceStatus]) => {
        paymentMethods.value = methods
        loadVisibleBalanceMethods(methods)
        initialBalances.value = balanceStatus.balances
        initialBalanceLocked.value = balanceStatus.initialized
      }))
    }
    if (refreshDay) tasks.push(loadDay(true))
    if (refreshDeposits) tasks.push(loadDeposits(true))
    if (refreshDebt && debtLedgers.value.length > 0) tasks.push(loadDebtLedgers(true))
    await Promise.all(tasks)
  } catch (error) {
    syncNeedsFullRefresh ||= refreshAll
    syncNeedsDayRefresh ||= refreshDay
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
    if (affectedDates.length === 0 || affectedDates.includes(activeDate.value)) {
      syncNeedsDayRefresh = true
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

function debtLedgerBalanceLabel(value: number) {
  return Number(value || 0) < 0 ? '地址结余' : '实际欠款'
}

const accountSync = useDataSyncRefresh(
  ['account', 'deposits', 'settings', 'debt-ledgers'],
  refreshAccountData,
  {
    canRefresh: () => !hasPendingChanges.value
      && !saving.value
      && !loading.value
      && !depositDialogVisible.value
      && !depositSaving.value
      && !debtOrderDialogVisible.value
      && !debtOrderLoading.value
      && !salesSettlementVisible.value
      && !salesSettlementSaving.value
      && !destructiveEditSyncKey.value
      && !activeEntryCell.value?.editing,
    onChange: handleAccountDataChange,
  },
)

onBeforeUnmount(() => {
  cancelAutoSave()
  if (flashTimer) clearTimeout(flashTimer)
  clearSalesSettlementAttention()
  window.removeEventListener('beforeunload', handleBeforeUnload)
  document.removeEventListener('pointerdown', handleSalesSettlementOutsidePointerDown, true)
})

onBeforeRouteLeave(async () => {
  if (depositDialogVisible.value || debtOrderDialogVisible.value || salesSettlementVisible.value || destructiveEditSyncKey.value) {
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
  if (suppressAutoSave || loading.value || !hasPendingChanges.value) return
  scheduleAutoSave()
}, { deep: true })

watch(hasPendingChanges, pending => {
  if (!pending) accountSync.refreshIfNeeded()
})

watch(selectedDate, () => {
  void loadDay()
})

watch(accountSubView, (view) => {
  if (view === 'deposits' && !depositsLoaded.value) void loadDeposits()
})

  return {
    selectedDate,
    accountSubView,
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
    prevIncomeTotal,
    prevExpenseTotal,
    prevBalance,
    validRows,
    incomeRowCount,
    expenseRowCount,
    incompleteRowCount,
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
    ledgerUnlinkedPayment,
    ledgerGrossTotal,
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
