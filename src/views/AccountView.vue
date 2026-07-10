<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import Dialog from 'primevue/dialog'
import SearchBox from '../components/common/SearchBox.vue'
import PaymentMethodPill from '../components/account/PaymentMethodPill.vue'
import DepositStatusPill from '../components/account/DepositStatusPill.vue'
import AccountSummaryMetrics from '../components/account/AccountSummaryMetrics.vue'
import AccountSubnav from '../components/account/AccountSubnav.vue'
import { getPaymentInitialBalanceStatus, getPaymentMethods, setPaymentInitialBalances } from '../services/settingsService'
import { getAccountEntries, getLinkedDebtOrderRefs, getPaymentBalancesBeforeDate, saveAccountEntries } from '../services/accountService'
import { getDebtSalesOrders } from '../services/debtService'
import { createDeposit, deleteDeposit, getDeposit, getDeposits, updateDeposit } from '../services/depositService'
import { errMsg } from '../utils/errors'
import { depositStatusLabel, entryTypeIcon, entryTypePillStyle, normalizeDepositStatus, paymentMethodIcon, paymentMethodPillStyle } from '../domain/accountPresentation'
import type { AccountDirection, AccountEntry, AccountEntryDraft, AccountEntryType, DebtSalesOrder, DepositRecord, DepositRecordDraft, DepositStatus, LinkedDebtOrderRef } from '../types'

type EntryRow = AccountEntryDraft & { id: number | string }
type AddRowEntry = EntryRow & { isAddRowEntry: true }
type PaymentGroupEntry = {
  id: string
  isPaymentGroupEntry: true
  paymentMethod: string
  count: number
  total: number
}
type TableRow = EntryRow | AddRowEntry | PaymentGroupEntry
type AccountSubView = 'entries' | 'deposits'
type DepositFormDraft = Omit<DepositRecordDraft, 'depositAmount'> & { depositAmount: number | null }
type EntryCellField = 'entryType' | 'subject' | 'paymentMethod' | 'amount' | 'remark'

const AUTO_SAVE_DELAY = 800
const ENTRY_TYPE_OPTIONS: AccountEntryType[] = ['费用', '销售单', '定金', '欠款入账', '其他']
const DEPOSIT_STATUS_OPTIONS: { label: string, value: DepositStatus }[] = [
  { label: '待抵扣', value: 'PENDING_DEDUCTION' },
  { label: '已抵扣', value: 'DEDUCTED' },
  { label: '已退款', value: 'REFUNDED' },
]
const DEPOSIT_STATUS_FILTER_OPTIONS: { label: string, value: DepositStatus | '' }[] = [
  { label: '全部', value: '' },
  ...DEPOSIT_STATUS_OPTIONS,
]
const SALES_ORDER_OUT_PREFIX = 'XSCKD'
const SALES_ORDER_RETURN_PREFIX = 'XSTHD'

const toast = useToast()
const confirm = useConfirm()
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
const debtSalesOrders = ref<DebtSalesOrder[]>([])
const linkedDebtOrderRefs = ref<LinkedDebtOrderRef[]>([])
const debtOrderSelectedIds = ref<number[]>([])
const debtOrderTargetRow = ref<EntryRow | null>(null)
const depositDialogVisible = ref(false)
const depositSaving = ref(false)
const depositLoading = ref(false)
const depositSearch = ref('')
const depositStatusFilter = ref<DepositStatus | ''>('')
const deposits = ref<DepositRecord[]>([])
const depositsLoaded = ref(false)
const depositTargetRow = ref<EntryRow | null>(null)
const depositEditingId = ref<number | null>(null)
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
})
const balanceSaving = ref(false)
const initialBalanceLocked = ref(false)
const loading = ref(false)
const saving = ref(false)
const saveError = ref('')
const lastSavedAt = ref<Date | null>(null)
const activeDate = ref(dateToIso(selectedDate.value))
const savedSnapshot = ref('')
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
let depositLoadRequestId = 0
let suppressAutoSave = false
let saveAgainAfterCurrent = false

const paymentOptions = computed(() => paymentMethods.value.map(method => ({ label: method, value: method })))
const entryTypeOptions = computed(() => ENTRY_TYPE_OPTIONS.map(type => ({ label: type, value: type })))
const tableRows = computed<TableRow[]>(() => [
  ...(groupMode.value === 'payment' ? buildGroupedRows() : groupMode.value === 'type' ? buildGroupedByTypeRows() : rows.value),
  newAddRowEntry(),
])

const incomeTotal = computed(() =>
  rows.value.reduce((sum, row) => Number(row.amount || 0) > 0 ? sum + Number(row.amount || 0) : sum, 0),
)
const expenseTotal = computed(() =>
  rows.value.reduce((sum, row) => Number(row.amount || 0) < 0 ? sum + Math.abs(Number(row.amount || 0)) : sum, 0),
)
const balance = computed(() => incomeTotal.value - expenseTotal.value)
const validRows = computed(() => rows.value.filter(isMeaningfulRow))
const incomeRowCount = computed(() => validRows.value.filter(r => Number(r.amount || 0) > 0).length)
const expenseRowCount = computed(() => validRows.value.filter(r => Number(r.amount || 0) < 0).length)
const incompleteRowCount = computed(() => rows.value.filter(row => !isMeaningfulRow(row)).length)
const currentSnapshot = computed(() => serializeRows(activeDate.value))
const hasPendingChanges = computed(() => currentSnapshot.value !== savedSnapshot.value)
const visibleBalanceMethods = ref<string[]>([])
const incompleteStatusText = computed(() =>
  incompleteRowCount.value > 0 ? ` · 待补充 ${formatNumber(incompleteRowCount.value)} 条` : '',
)
const saveStatusText = computed(() => {
  if (loading.value) return '加载中...'
  if (saving.value) return `自动保存中...${incompleteStatusText.value}`
  if (saveError.value) return `自动保存失败，已保留未保存修改${incompleteStatusText.value}`
  if (hasPendingChanges.value) return `有未保存修改${incompleteStatusText.value}`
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
    const flow = validRows.value
      .filter(row => row.paymentMethod === method)
      .reduce((sum, row) => sum + Number(row.amount || 0), 0)
    return {
      method,
      balance: Number(inheritedBalances.value[method] ?? 0) + flow,
    }
  })
})
const displayedMethodBalances = computed(() => {
  const visible = new Set(visibleBalanceMethods.value)
  return methodBalances.value.filter(item => visible.has(item.method))
})
const filteredDebtSalesOrders = computed(() => {
  const query = debtOrderSearch.value.trim().toLowerCase()
  const matchedOrders = query
    ? debtSalesOrders.value.filter(order =>
        [order.orderNo, order.customer, order.address, order.remark]
          .some(value => String(value ?? '').toLowerCase().includes(query)),
    )
    : debtSalesOrders.value

  const selected = new Set(debtOrderSelectedIds.value)
  return [...matchedOrders]
    .filter(order => !selected.has(order.id))
    .sort((a, b) => Number(isDebtOrderUsedByOtherRow(a)) - Number(isDebtOrderUsedByOtherRow(b)))
})
const selectedDebtOrders = computed(() => {
  const selected = new Set(debtOrderSelectedIds.value)
  return debtSalesOrders.value.filter(order => selected.has(order.id))
})
const selectedDebtOrderTotal = computed(() =>
  selectedDebtOrders.value.reduce((sum, order) => sum + Number(order.amount || 0), 0),
)
const activeDeposits = computed(() =>
  deposits.value.filter(item => normalizeDepositStatus(item.status) === 'PENDING_DEDUCTION'),
)
const depositTotal = computed(() =>
  activeDeposits.value.reduce((sum, item) => sum + Number(item.depositAmount || 0), 0),
)
const depositDialogTitle = computed(() => depositTargetRow.value === null && depositForm.value.orderNo ? '编辑定金信息' : '新增定金')
const debtEntrySubjectParts = (subject: string) =>
  subject.split(' · ').map(part => part.trim()).filter(Boolean)
const visibleDebtEntrySubjectParts = (subject: string) =>
  debtEntrySubjectParts(subject).filter(part => !/\b(?:XSCKD|XSTHD|CKD|THD)-\d{8}-\d+\b/.test(part))
const depositSubjectParts = (subject: string) =>
  subject.split(/[，,]/).map(part => part.trim()).filter(Boolean)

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
  const previousPaymentMethod = row.paymentMethod
  row.paymentMethod = paymentMethod
  scheduleAutoSave()

  if (row.entryType !== '定金') return

  try {
    const record = await findDepositRecordForRow(row)
    if (!record) return
    const saved = await updateDeposit(record.id, {
      date: record.date,
      orderNo: record.orderNo,
      depositAmount: record.depositAmount,
      paymentMethod,
      address: record.address,
      contact: record.contact,
      contactPhone: record.contactPhone,
      remark: record.remark,
      status: normalizeDepositStatus(record.status),
    })
    const loadedRecord = deposits.value.find(item => item.id === saved.id)
    if (loadedRecord) Object.assign(loadedRecord, saved, { status: normalizeDepositStatus(saved.status) })
    syncDepositEntryRows(saved)
  } catch (error) {
    row.paymentMethod = previousPaymentMethod
    scheduleAutoSave()
    toast.add({ severity: 'error', summary: '定金支付方式同步失败', detail: errMsg(error), life: 3500 })
  }
}

function handleEntryTypeChange(row: EntryRow, entryType: AccountEntryType) {
  const changed = row.entryType !== entryType
  row.entryType = entryType
  if (changed) {
    row.subject = ''
    if (entryType === '定金') void openDepositDialog(row)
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

function linkedOrderNos(row: EntryRow) {
  const matches = `${row.subject}\n${row.remark}`.match(/\b(?:XSCKD|XSTHD|CKD|THD)-\d{8}-\d+\b/g)
  return matches ? Array.from(new Set(matches)) : []
}

function linkedOrderNosInOtherRows(targetRow: EntryRow | null) {
  const used = new Set<string>()
  for (const row of rows.value) {
    if (targetRow && row.id === targetRow.id) continue
    if (row.entryType !== '欠款入账') continue
    for (const orderNo of linkedOrderNos(row)) used.add(orderNo)
  }
  return used
}

function isSameEntryRef(ref: LinkedDebtOrderRef, row: EntryRow | null) {
  return row && typeof row.id === 'number' && ref.entryId === row.id
}

function isDebtOrderUsedByOtherRow(order: DebtSalesOrder) {
  const targetRow = debtOrderTargetRow.value
  if (targetRow && linkedOrderNos(targetRow).includes(order.orderNo)) return false
  if (debtOrderSelectedIds.value.includes(order.id)) return false
  const usedInCurrentRows = linkedOrderNosInOtherRows(targetRow).has(order.orderNo)
  const usedInSavedRows = linkedDebtOrderRefs.value
    .some(ref => ref.orderNo === order.orderNo && !isSameEntryRef(ref, targetRow))
  return usedInCurrentRows || usedInSavedRows
}

async function loadDebtSalesOrders(force = false) {
  if (debtSalesOrders.value.length && !force) return
  debtOrderLoading.value = true
  try {
    debtSalesOrders.value = await getDebtSalesOrders()
  } finally {
    debtOrderLoading.value = false
  }
}

async function loadLinkedDebtOrderRefs() {
  linkedDebtOrderRefs.value = await getLinkedDebtOrderRefs()
}

async function openDebtOrderDialog(row: EntryRow) {
  debtOrderTargetRow.value = row
  debtOrderSearch.value = ''
  debtOrderDialogVisible.value = true
  await Promise.all([loadDebtSalesOrders(), loadLinkedDebtOrderRefs()])
  const existing = new Set(linkedOrderNos(row))
  debtOrderSelectedIds.value = debtSalesOrders.value
    .filter(order => existing.has(order.orderNo))
    .map(order => order.id)
}

function toggleDebtOrder(order: DebtSalesOrder) {
  if (debtOrderSelectedIds.value.includes(order.id)) {
    debtOrderSelectedIds.value = debtOrderSelectedIds.value.filter(id => id !== order.id)
    return
  }

  if (isDebtOrderUsedByOtherRow(order)) return
  debtOrderSelectedIds.value = [...debtOrderSelectedIds.value, order.id]
}

function removeDebtOrder(orderId: number) {
  debtOrderSelectedIds.value = debtOrderSelectedIds.value.filter(id => id !== orderId)
}

function clearSelectedDebtOrders() {
  debtOrderSelectedIds.value = []
}

function clearLinkedOrderRemark(remark: string) {
  return remark
    .split(/\r?\n/)
    .filter(line => !line.trim().startsWith('关联销售单：'))
    .join('\n')
    .trim()
}

function buildDebtEntrySubject(orders: DebtSalesOrder[]) {
  if (!orders.length) return ''
  const addresses = Array.from(new Set(orders.map(order => order.address).filter(Boolean)))
  const owner = addresses.length === 1 ? addresses[0] : `${addresses.length}地址`
  const orderNos = orders.map(order => order.orderNo).join(', ')
  return `${owner} · ${orders.length}单 · ￥${formatMoney(orders.reduce((sum, order) => sum + Number(order.amount || 0), 0))} · ${orderNos}`
}

function applyDebtOrderSelection() {
  const row = debtOrderTargetRow.value
  if (!row) return
  const orders = selectedDebtOrders.value
  row.subject = buildDebtEntrySubject(orders)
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

function isDepositRowLinkedToRecord(row: EntryRow, deposit: DepositRecord) {
  if (row.entryType !== '定金') return false
  return rowDepositId(row) === deposit.id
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

function applyDepositToEntryRow(row: EntryRow, deposit: DepositRecord) {
  row.entryType = '定金'
  row.subject = [
    `订单号：${deposit.orderNo}`,
    deposit.address ? `地址：${deposit.address}` : '',
  ].filter(Boolean).join('，')
  row.depositId = deposit.id
  row.amount = Number(deposit.depositAmount || 0)
  row.paymentMethod = deposit.paymentMethod
}

function syncDepositEntryRows(deposit: DepositRecord) {
  let changed = false
  for (const row of rows.value) {
    if (!isDepositRowLinkedToRecord(row, deposit)) continue
    applyDepositToEntryRow(row, deposit)
    changed = true
  }
  if (changed) scheduleAutoSave()
}

function removeDepositEntryRows(deposit: DepositRecord) {
  const nextRows = rows.value.filter(row => {
    return !isDepositRowLinkedToRecord(row, deposit)
  })
  if (nextRows.length === rows.value.length) return
  rows.value = nextRows
  ensureBlankRow()
  scheduleAutoSave()
}

async function openDepositDialog(row: EntryRow) {
  depositTargetRow.value = row
  const orderNo = extractDepositOrderNo(row.subject)
  const address = extractDepositAddress(row.subject)
  const contact = extractDepositRemarkField(row.remark, '联系人')
  const contactPhone = extractDepositRemarkField(row.remark, '联系电话')
  const remark = extractDepositPlainRemark(row.remark)
  const existing = await findDepositRecordForRow(row)
  depositEditingId.value = existing?.id ?? null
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
      }
  depositDialogVisible.value = true
}

async function saveDepositDialog() {
  const row = depositTargetRow.value
  const form = depositForm.value
  if (!form.orderNo.trim()) {
    toast.add({ severity: 'warn', summary: '订单号不能为空', life: 2200 })
    return
  }
  depositSaving.value = true
  try {
    const draft = {
      ...form,
      orderNo: form.orderNo.trim(),
      depositAmount: Number(form.depositAmount || 0),
    }
    const saved = depositEditingId.value
      ? await updateDeposit(depositEditingId.value, draft)
      : await createDeposit(draft)
    if (row) {
      applyDepositToEntryRow(row, saved)
      scheduleAutoSave()
    } else {
      syncDepositEntryRows(saved)
    }
    depositDialogVisible.value = false
    if (accountSubView.value === 'deposits') await loadDeposits()
  } catch (error) {
    toast.add({ severity: 'error', summary: '定金保存失败', detail: errMsg(error), life: 3500 })
  } finally {
    depositSaving.value = false
  }
}

async function loadDeposits() {
  const requestId = ++depositLoadRequestId
  depositLoading.value = true
  try {
    const loaded = await getDeposits(depositSearch.value, depositStatusFilter.value)
    if (requestId !== depositLoadRequestId) return
    deposits.value = loaded
    depositsLoaded.value = true
  } finally {
    if (requestId === depositLoadRequestId) depositLoading.value = false
  }
}

function setDepositStatusFilter(status: DepositStatus | '') {
  if (depositStatusFilter.value === status) return
  depositStatusFilter.value = status
  void loadDeposits()
}

function newDepositRecord() {
  depositTargetRow.value = null
  depositEditingId.value = null
  depositForm.value = {
    date: activeDate.value,
    orderNo: '',
    depositAmount: null,
    paymentMethod: paymentMethods.value[0] || '',
    address: '',
    contact: '',
    contactPhone: '',
    remark: '',
    status: 'PENDING_DEDUCTION',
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
  depositTargetRow.value = null
  depositEditingId.value = record.id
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
  }
  depositDialogVisible.value = true
}

async function updateDepositStatus(record: DepositRecord, status: DepositStatus) {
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
  record.status = status
  try {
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
    })
    Object.assign(record, saved, { status: normalizeDepositStatus(saved.status) })
    syncDepositEntryRows(saved)
  } catch (error) {
    record.status = previous
    toast.add({ severity: 'error', summary: '状态保存失败', detail: errMsg(error), life: 3500 })
  }
}

async function deleteDepositRecordConfirmed(record: DepositRecord) {
  await deleteDeposit(record.id)
  removeDepositEntryRows(record)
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
  confirm.require({
    message: `确认删除定金记录「${record.orderNo}」？删除后不可恢复。`,
    header: '删除定金确认',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: '取消',
    acceptLabel: '删除',
    acceptClass: 'p-button-danger',
    accept: () => {
      void deleteDepositRecordConfirmed(record)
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

function paymentGroupName(row: EntryRow) {
  return row.paymentMethod || '未选择支付方式'
}

function expenseFlowIcon(row: EntryRow) {
  if (row.entryType !== '费用') return ''
  const amount = Number(row.amount || 0)
  if (amount > 0) return 'ti ti-arrow-up-right'
  if (amount < 0) return 'ti ti-arrow-down-right'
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
  const saved = window.localStorage.getItem('account.visibleBalanceMethods')
  const parsed = saved ? safeParseStringArray(saved) : []
  const allowed = new Set(methods)
  const next = parsed.filter(method => allowed.has(method))
  visibleBalanceMethods.value = next.length ? next : [...methods]
}

function saveVisibleBalanceMethods() {
  window.localStorage.setItem('account.visibleBalanceMethods', JSON.stringify(visibleBalanceMethods.value))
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

  for (const row of rows.value) {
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
    const total = groupRows.reduce((sum, row) => sum + Number(row.amount || 0), 0)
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

  for (const row of rows.value) {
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
    const total = groupRows.reduce((sum, row) => sum + Number(row.amount || 0), 0)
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
    date,
    direction: (Number(row.amount || 0) >= 0 ? 'INCOME' : 'EXPENSE') as AccountDirection,
    entryType: row.entryType ?? '费用',
    subject: isBillEntryType(row.entryType) ? normalizeBillSubject(row.subject, date, row) : row.subject,
    paymentMethod: row.paymentMethod,
    depositId: row.entryType === '定金' ? rowDepositId(row) : null,
    amount: Number(row.amount || 0),
    remark: row.remark,
  }
}

function buildEntries(date: string) {
  return validRows.value.map(row => normalizeRow(row, date))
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
  if (suppressAutoSave || loading.value) return
  saveError.value = ''
  cancelAutoSave()
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    void flushAutoSave()
  }, AUTO_SAVE_DELAY)
}

function mapSavedRows(saved: AccountEntry[]): EntryRow[] {
  return saved.map(row => ({
    id: row.id,
    date: row.date,
    direction: row.direction,
    entryType: String(row.entryType) === '单据号' ? '销售单' : row.entryType ?? '费用',
    subject: row.subject,
    paymentMethod: row.paymentMethod,
    depositId: row.depositId ?? extractDepositId(row.remark),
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
    savedSnapshot.value = serializeRows(date)
    lastSavedAt.value = new Date()
  }
  suppressAutoSave = false
}

async function persistDay(date: string) {
  if (saving.value) {
    saveAgainAfterCurrent = true
    return
  }
  if (!hasPendingChanges.value) return

  saving.value = true
  saveError.value = ''
  const entries = buildEntries(date)
  const expectedSnapshot = JSON.stringify(entries)
  try {
    await saveAccountEntries(date, entries)
    if (activeDate.value === date && serializeRows(date) === expectedSnapshot) {
      savedSnapshot.value = expectedSnapshot
      lastSavedAt.value = new Date()
    } else {
      savedSnapshot.value = expectedSnapshot
      saveAgainAfterCurrent = true
    }
  } catch (error) {
    saveError.value = errMsg(error)
    toast.add({ severity: 'error', summary: '自动保存失败', detail: saveError.value, life: 4000 })
    throw error
  } finally {
    saving.value = false
    if (saveAgainAfterCurrent) {
      saveAgainAfterCurrent = false
      if (hasPendingChanges.value) void flushAutoSave()
    }
  }
}

async function flushAutoSave() {
  cancelAutoSave()
  if (loading.value || !hasPendingChanges.value) return
  await persistDay(activeDate.value)
}

function newRow(): EntryRow {
  return {
    id: `tmp-${tempId++}`,
    date: activeDate.value,
    direction: 'EXPENSE',
    entryType: '费用',
    subject: '',
    paymentMethod: paymentMethods.value[0] ?? '',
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
  return isEntryCellEditing(row, field) || !hasEntryCellData(row, field)
}

function selectEntryCell(row: EntryRow, field: EntryCellField) {
  activeEntryCell.value = { rowId: row.id, field, editing: false }
}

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
}

function openSelectInRow(row: HTMLTableRowElement | null, field: 'entryType' | 'paymentMethod') {
  const selector = field === 'entryType' ? '.entry-type-control' : '.payment-control'
  const control = row?.querySelector(selector) as HTMLElement | null
  control?.click()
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

function ensureBlankRow() {
  if (rows.value.length === 0 || validRows.value.length === rows.value.length) rows.value.push(newRow())
}

async function loadDay() {
  const date = dateToIso(selectedDate.value)
  if (date !== activeDate.value) await flushAutoSave()

  loading.value = true
  try {
    const [result, balances] = await Promise.all([getAccountEntries(date), getPaymentBalancesBeforeDate(date)])
    inheritedBalances.value = balances
    replaceRows(mapSavedRows(result), date, true)
    saveError.value = ''
    lastSavedAt.value = null
  } finally {
    loading.value = false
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
      }, 1700)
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
    removeEntryRowOnly(row)
    return
  }

  const record = await findDepositRecordForRow(row)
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

  confirm.require({
    message: `删除流水明细中的定金「${record.orderNo}」时，将同步删除定金管理中的对应记录。删除后不可恢复，确认继续？`,
    header: '删除定金确认',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: '取消',
    acceptLabel: '同步删除',
    acceptClass: 'p-button-danger',
    accept: async () => {
      try {
        await deleteDeposit(record.id)
        removeEntryRowOnly(row)
        if (accountSubView.value === 'deposits') await loadDeposits()
        toast.add({ severity: 'success', summary: '定金已同步删除', life: 1800 })
      } catch (error) {
        toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 3500 })
      }
    },
  })
}

function openBalanceDialog() {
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

function focusEntryCell(event: KeyboardEvent, next: 'type' | 'payment' | 'amount' | 'remark' | 'next-subject') {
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
    type: '.entry-type-control, .entry-type-control .p-select-label',
    subject: '.subject-control input, input.subject-control, button.subject-control',
    payment: '.payment-control, .payment-control .p-select-label',
    amount: '.amount-control input',
    remark: '.remark-control input, input.remark-control',
  }
  const target = row?.querySelector(selectorMap[field]) as HTMLElement | null
  target?.focus({ preventScroll: true })
  if (target instanceof HTMLInputElement) target.select()
}

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!hasPendingChanges.value && !saving.value) return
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
})

onBeforeUnmount(() => {
  cancelAutoSave()
  if (flashTimer) clearTimeout(flashTimer)
  window.removeEventListener('beforeunload', handleBeforeUnload)
})

onBeforeRouteLeave(async () => {
  try {
    await flushAutoSave()
    return true
  } catch {
    return false
  }
})

watch(rows, () => {
  if (suppressAutoSave || loading.value || !hasPendingChanges.value) return
  scheduleAutoSave()
}, { deep: true })

watch(selectedDate, () => {
  void loadDay()
})

watch(accountSubView, (view) => {
  if (view === 'deposits' && !depositsLoaded.value) void loadDeposits()
})
</script>

<template>
  <div class="account-page">
    <section class="summary-bar">
      <!-- Metric Cards -->
      <AccountSummaryMetrics
        :income-total="incomeTotal"
        :expense-total="expenseTotal"
        :balance="balance"
        :income-count="incomeRowCount"
        :expense-count="expenseRowCount"
        :valid-count="validRows.length"
        :incomplete-count="incompleteRowCount"
      />

    </section>

    <section v-show="accountSubView === 'entries'" class="table-card">
      <!-- Table header toolbar -->
      <div class="table-toolbar table-tabbar">
        <div class="table-toolbar-left">
          <AccountSubnav v-model="accountSubView" />
        </div>
      </div>

      <div class="ledger-actionbar">
        <div class="ledger-actionbar-left">
          <div class="date-picker-wrap">
            <i class="ti ti-calendar-event date-picker-icon"></i>
            <DatePicker
              v-model="selectedDate"
              date-format="yy-mm-dd"
              show-icon
              icon-display="input"
              class="grid-date-picker"
            />
          </div>
          <Select
            v-model="groupMode"
            :options="groupModeOptions"
            option-label="label"
            option-value="value"
            class="group-mode-select"
          />
          <div class="save-status-chip" :class="{ 'save-status-chip--error': saveError, 'save-status-chip--saving': saving && !saveError, 'save-status-chip--pending': hasPendingChanges && !saving && !saveError }">
            <i :class="saveError ? 'ti ti-alert-circle' : saving ? 'ti ti-cloud-upload' : hasPendingChanges ? 'ti ti-clock' : 'ti ti-circle-check'"></i>
            <span>{{ saveStatusText }}</span>
          </div>
        </div>
        <div class="ledger-actionbar-right">
          <div class="balance-strip">
            <div class="balance-pills-wrap">
              <article
                v-for="item in displayedMethodBalances"
                :key="item.method"
                class="balance-pill"
                :style="paymentMethodPillStyle(item.method)"
              >
                <i :class="paymentMethodIcon(item.method)"></i>
                <span class="balance-pill-name">{{ item.method }}</span>
                <strong class="balance-pill-value" :class="item.balance >= 0 ? 'val-income' : 'val-expense'">
                  ￥{{ formatMoney(item.balance) }}
                </strong>
              </article>
              <button v-if="!displayedMethodBalances.length" type="button" class="balance-empty-hint" @click="balanceDisplayDialogVisible = true">
                <i class="ti ti-eye-off"></i>
                <span>点击配置余额显示</span>
              </button>
            </div>
            <div class="balance-action-group">
              <button
                type="button"
                class="balance-action-toggle"
                :aria-label="balanceActionsExpanded ? '收起余额设置' : '展开余额设置'"
                @click="balanceActionsExpanded = !balanceActionsExpanded"
              >
                <i :class="balanceActionsExpanded ? 'ti ti-chevron-right' : 'ti ti-chevron-left'"></i>
              </button>
              <button v-if="balanceActionsExpanded" type="button" class="balance-strip-config" @click="balanceDisplayDialogVisible = true">
                <i class="ti ti-settings"></i>
                <span>显示设置</span>
              </button>
              <button
                v-if="balanceActionsExpanded"
                type="button"
                class="balance-strip-config"
                :class="{ 'balance-strip-config--locked': initialBalanceLocked }"
                :disabled="initialBalanceLocked"
                @click="openBalanceDialog"
              >
                <i class="ti ti-coins"></i>
                <span>{{ initialBalanceLocked ? '初始已设' : '设置初始' }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <DataTable
        :value="tableRows"
        :loading="loading"
        data-key="id"
        scrollable
        scroll-height="flex"
        :reorderable-rows="groupMode === 'none'"
        @row-reorder="handleEntryRowReorder"
        :row-class="(data: TableRow) => {
          if (isAddRowEntry(data)) return 'row-add-entry'
          if (isPaymentGroupEntry(data)) return 'row-payment-group'
          return {
              'row-income': Number(data.amount || 0) > 0,
              'row-expense': Number(data.amount || 0) < 0,
              'row-neutral': Number(data.amount || 0) === 0,
              'row-empty-flash': flashingRowId === data.id,
            }
        }"
        class="account-table"
      >
        <template #empty>
          <div class="empty-state">
            <i class="ti ti-inbox empty-state-icon"></i>
            <p>暂无流水记录</p>
            <span>点击下方「+ 点击继续添加」开始记录</span>
          </div>
        </template>

        <Column v-if="groupMode === 'none'" row-reorder style="width:28px" body-style="text-align:center; padding-left:8px; padding-right:4px" />
        <Column header="ID" style="width:68px">
          <template #body="{ data }">
            <div v-if="isPaymentGroupEntry(data)" class="payment-group-strip">
              <div class="payment-group-strip-left">
                <button
                  type="button"
                  class="payment-group-toggle"
                  :aria-label="isPaymentGroupCollapsed(data.paymentMethod) ? '展开分组' : '折叠分组'"
                  @click="togglePaymentGroup(data.paymentMethod)"
                >
                  <i :class="isPaymentGroupCollapsed(data.paymentMethod) ? 'ti ti-chevron-right' : 'ti ti-chevron-down'"></i>
                </button>
                <span class="payment-group-method-pill">
                  <i :class="groupMode === 'type' ? entryTypeIcon(data.paymentMethod) : paymentMethodIcon(data.paymentMethod)"></i>
                  <strong>{{ data.paymentMethod }}</strong>
                </span>
                <span class="payment-group-count">{{ formatNumber(data.count) }} 条</span>
              </div>
            </div>
            <em v-if="isPaymentGroupEntry(data)" class="payment-group-subtotal">
              小计 ￥{{ formatMoney(data.total) }}
            </em>
            <button v-if="isAddRowEntry(data)" type="button" class="add-row-strip" @click="addRow">
              <i class="ti ti-plus"></i>
              <span>点击继续添加</span>
            </button>
            <template v-else-if="!isPaymentGroupEntry(data)">
              <span class="row-number">{{ rowNumber(data) }}</span>
            </template>
          </template>
        </Column>
        <Column style="width:200px">
          <template #header>
            <span>类型</span>
          </template>
          <template #body="{ data }">
            <Select
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && shouldShowEntryCellEditor(data, 'entryType')"
              :model-value="data.entryType"
              :options="entryTypeOptions"
              option-label="label"
              option-value="value"
              class="cell-control payment-control entry-type-control"
              placeholder="选择类型"
              @update:model-value="handleEntryTypeChange(data, $event); finishEntryCellEdit(data, 'entryType')"
              @hide="finishEntryCellEdit(data, 'entryType')"
              @keydown.enter="handleEntryTypeEnter"
            >
              <template #value="{ value, placeholder }">
                <span v-if="value" class="entry-type-value-wrap">
                  <span class="payment-method-pill entry-type-pill" :style="entryTypePillStyle(value)">
                    <i :class="entryTypeIcon(value)"></i>
                    <span>{{ value }}</span>
                  </span>
                  <i v-if="expenseFlowIcon(data)" class="expense-flow-icon" :class="[expenseFlowIcon(data), expenseFlowClass(data)]"></i>
                </span>
                <span v-else class="payment-placeholder">{{ placeholder }}</span>
              </template>
              <template #option="{ option }">
                <span class="payment-method-pill payment-method-pill-option entry-type-pill" :style="entryTypePillStyle(option.value)">
                  <i :class="entryTypeIcon(option.value)"></i>
                  <span>{{ option.label }}</span>
                </span>
              </template>
            </Select>
            <button
              v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              type="button"
              class="ledger-cell-view"
              :class="{ 'ledger-cell-view--selected': isEntryCellSelected(data, 'entryType') }"
              @click="selectEntryCell(data, 'entryType')"
              @dblclick="beginEntryCellEdit(data, 'entryType', $event)"
            >
              <span class="entry-type-value-wrap">
                <span class="payment-method-pill entry-type-pill" :style="entryTypePillStyle(data.entryType)">
                  <i :class="entryTypeIcon(data.entryType)"></i>
                  <span>{{ data.entryType }}</span>
                </span>
                <i v-if="expenseFlowIcon(data)" class="expense-flow-icon" :class="[expenseFlowIcon(data), expenseFlowClass(data)]"></i>
              </span>
            </button>
          </template>
        </Column>
        <Column header="科目" style="min-width:240px">
          <template #body="{ data }">
            <div
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && isBillEntryType(data.entryType) && shouldShowEntryCellEditor(data, 'subject')"
              class="bill-subject-control subject-control"
            >
              <span
                v-if="data.entryType === '销售单'"
                class="bill-kind-pill"
                :class="Number(data.amount || 0) < 0 ? 'bill-kind-pill--return' : 'bill-kind-pill--out'"
              >
                {{ saleOrderPrefix(data) }}
              </span>
              <span class="bill-subject-prefix">
                {{ billPrefixForRow(data).replace(`${saleOrderPrefix(data)}-`, '') }}
              </span>
              <InputText
                :model-value="billSuffixForRow(data)"
                class="bill-number-input"
                inputmode="numeric"
                placeholder="0001"
                @update:model-value="updateBillSubject(data, $event)"
                @focus="markEntryCellEditing(data, 'subject')"
                @blur="commitBillSubject(data); finishEntryCellEdit(data, 'subject')"
                @keydown.enter.prevent="commitBillSubject(data); focusEntryCell($event, 'payment')"
              />
            </div>
            <button
              v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && data.entryType === '欠款入账' && shouldShowEntryCellEditor(data, 'subject')"
              type="button"
              class="debt-link-control subject-control"
              @click="openDebtOrderDialog(data)"
              @keydown.enter.prevent="openDebtOrderDialog(data)"
            >
              <i class="ti ti-link"></i>
              <span v-if="!data.subject">{{ '选择销售单' }}</span>
              <span v-else class="subject-chip-wrap">
                <em v-for="part in visibleDebtEntrySubjectParts(data.subject)" :key="part">{{ part }}</em>
              </span>
            </button>
            <button
              v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && data.entryType === '定金' && shouldShowEntryCellEditor(data, 'subject')"
              type="button"
              class="deposit-link-control subject-control"
              @click="openDepositDialog(data)"
              @keydown.enter.prevent="openDepositDialog(data)"
            >
              <i class="ti ti-coins"></i>
              <span v-if="!data.subject">{{ depositSummary(data) }}</span>
              <span v-else class="subject-chip-wrap">
                <em v-for="part in depositSubjectParts(data.subject)" :key="part">{{ part }}</em>
              </span>
            </button>
            <InputText
              v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && shouldShowEntryCellEditor(data, 'subject')"
              v-model="data.subject"
              class="cell-control subject-control"
              placeholder="输入科目名称"
              @focus="markEntryCellEditing(data, 'subject')"
              @blur="finishEntryCellEdit(data, 'subject')"
              @keydown.enter.prevent="focusEntryCell($event, 'payment')"
            />
            <button
              v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              type="button"
              class="ledger-cell-view ledger-cell-view--subject"
              :class="{
                'ledger-cell-view--selected': isEntryCellSelected(data, 'subject'),
                'ledger-cell-view--debt': data.entryType === '欠款入账',
                'ledger-cell-view--deposit': data.entryType === '定金',
              }"
              @click="selectEntryCell(data, 'subject')"
              @dblclick="handleSubjectCellDblClick(data, $event)"
            >
              <span v-if="isBillEntryType(data.entryType)" class="ledger-cell-subject-line">
                <span
                  class="bill-kind-pill"
                  :class="Number(data.amount || 0) < 0 ? 'bill-kind-pill--return' : 'bill-kind-pill--out'"
                >
                  {{ saleOrderPrefix(data) }}
                </span>
                <span>{{ data.subject }}</span>
              </span>
              <template v-else-if="data.entryType === '欠款入账'">
                <i class="ti ti-link"></i>
                <span class="subject-chip-wrap">
                  <em v-for="part in visibleDebtEntrySubjectParts(data.subject)" :key="part">{{ part }}</em>
                </span>
              </template>
              <template v-else-if="data.entryType === '定金'">
                <i class="ti ti-coins"></i>
                <span class="subject-chip-wrap">
                  <em v-for="part in depositSubjectParts(data.subject)" :key="part">{{ part }}</em>
                </span>
              </template>
              <span v-else>{{ data.subject }}</span>
            </button>
          </template>
        </Column>
        <Column style="width:180px">
          <template #header>
            <span>支付方式</span>
          </template>
          <template #body="{ data }">
            <Select
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && shouldShowEntryCellEditor(data, 'paymentMethod')"
              :model-value="data.paymentMethod"
              :options="paymentOptions"
              option-label="label"
              option-value="value"
              class="cell-control payment-control"
              placeholder="选择方式"
              @update:model-value="updateEntryPaymentMethod(data, $event); finishEntryCellEdit(data, 'paymentMethod')"
              @hide="finishEntryCellEdit(data, 'paymentMethod')"
              @keydown.enter="handlePaymentEnter"
            >
              <template #value="{ value, placeholder }">
                <PaymentMethodPill v-if="value" :method="value" />
                <span v-else class="payment-placeholder">{{ placeholder }}</span>
              </template>
              <template #option="{ option }">
                <PaymentMethodPill :method="option.value" :label="option.label" option />
              </template>
            </Select>
            <button
              v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              type="button"
              class="ledger-cell-view"
              :class="{ 'ledger-cell-view--selected': isEntryCellSelected(data, 'paymentMethod') }"
              @click="selectEntryCell(data, 'paymentMethod')"
              @dblclick="beginEntryCellEdit(data, 'paymentMethod', $event)"
            >
              <PaymentMethodPill :method="data.paymentMethod" />
            </button>
          </template>
        </Column>
        <Column header="金额" style="width:150px">
          <template #body="{ data }">
            <InputNumber
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && shouldShowEntryCellEditor(data, 'amount')"
              v-model="data.amount"
              mode="decimal"
              locale="zh-CN"
              :use-grouping="true"
              :min-fraction-digits="2"
              :max-fraction-digits="2"
              inputmode="decimal"
              class="cell-control amount-control"
              :class="amountClass(data)"
              @focus="markEntryCellEditing(data, 'amount'); handleAmountFocus($event)"
              @blur="finishEntryCellEdit(data, 'amount')"
              @focusout="finishEntryCellEdit(data, 'amount')"
              @keydown.enter.prevent="focusRowRemark"
              @mouseup.prevent
            />
            <button
              v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              type="button"
              class="ledger-cell-view ledger-cell-view--amount"
              :class="[
                { 'ledger-cell-view--selected': isEntryCellSelected(data, 'amount') },
                amountClass(data),
              ]"
              @click="selectEntryCell(data, 'amount')"
              @dblclick="beginEntryCellEdit(data, 'amount', $event)"
            >
              {{ formatLedgerAmount(data.amount) }}
            </button>
          </template>
        </Column>
        <Column header="备注" style="min-width:200px">
          <template #body="{ data }">
            <InputText
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && shouldShowEntryCellEditor(data, 'remark')"
              v-model="data.remark"
              class="cell-control remark-control"
              v-tooltip.top="data.remark || ''"
              @focus="markEntryCellEditing(data, 'remark')"
              @blur="finishEntryCellEdit(data, 'remark')"
              @keydown.enter.prevent="focusEntryCell($event, 'next-subject')"
            />
            <button
              v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              type="button"
              class="ledger-cell-view ledger-cell-view--remark"
              :class="{ 'ledger-cell-view--selected': isEntryCellSelected(data, 'remark') }"
              :title="data.remark"
              @click="selectEntryCell(data, 'remark')"
              @dblclick="beginEntryCellEdit(data, 'remark', $event)"
            >
              {{ data.remark }}
            </button>
          </template>
        </Column>
        <Column style="width:52px" body-style="text-align:center">
          <template #header>
            <span class="col-header-center">操作</span>
          </template>
          <template #body="{ data }">
            <button
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              type="button"
              class="delete-row-btn ledger-delete-row-btn"
              aria-label="删除行"
              @click="removeRow(data)"
            >
              <i class="ti ti-trash"></i>
            </button>
          </template>
        </Column>
      </DataTable>
    </section>

    <section v-show="accountSubView === 'deposits'" class="table-card deposit-page-card">
      <div class="table-toolbar table-tabbar deposit-toolbar">
        <div class="table-toolbar-left">
          <AccountSubnav v-model="accountSubView" />
        </div>
      </div>

      <div class="deposit-actionbar">
        <div class="deposit-toolbar-actions">
          <SearchBox
            v-model="depositSearch"
            placeholder="搜索订单号 / 地址 / 联系人 / 电话"
            @search="loadDeposits"
          />
          <button type="button" class="group-toggle-btn" @click="loadDeposits">
            <i :class="depositLoading ? 'ti ti-loader-2 spin' : 'ti ti-refresh'"></i>
            <span>查询</span>
          </button>
          <div class="deposit-status-filter" aria-label="定金状态过滤">
            <button
              v-for="option in DEPOSIT_STATUS_FILTER_OPTIONS"
              :key="option.value || 'ALL'"
              type="button"
              :class="{ active: depositStatusFilter === option.value }"
              @click="setDepositStatusFilter(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
          <button type="button" class="action-btn action-btn--primary deposit-add-btn" @click="newDepositRecord">
            <i class="ti ti-plus"></i>
            <span>新增定金</span>
          </button>
          <span class="deposit-toolbar-total">共 {{ formatNumber(activeDeposits.length) }} 单（待抵扣） · 合计：￥{{ formatMoney(depositTotal) }}</span>
        </div>
      </div>

      <DataTable
        :value="deposits"
        :loading="depositLoading"
        data-key="id"
        paginator
        :rows="20"
        :rows-per-page-options="[10, 20, 50, 100]"
        paginator-template="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink RowsPerPageDropdown CurrentPageReport"
        current-page-report-template="共 {totalRecords} 条"
        scrollable
        scroll-height="flex"
        class="account-table deposit-table"
      >
        <template #empty>
          <div class="empty-state">
            <i class="ti ti-coins empty-state-icon"></i>
            <p>暂无定金记录</p>
            <span>点击右上角「新增定金」开始记录</span>
          </div>
        </template>

        <Column header="日期" style="width:140px">
          <template #body="{ data }">
            <span class="deposit-date">{{ data.date }}</span>
          </template>
        </Column>
        <Column header="订单号" style="min-width:130px">
          <template #body="{ data }">
            <strong class="deposit-order-no">{{ data.orderNo }}</strong>
          </template>
        </Column>
        <Column header="支付方式" style="width:130px">
          <template #body="{ data }">
            <PaymentMethodPill :method="data.paymentMethod" />
          </template>
        </Column>
        <Column header="定金" style="width:140px">
          <template #body="{ data }">
            <strong class="deposit-amount">￥{{ formatMoney(data.depositAmount) }}</strong>
          </template>
        </Column>
        <Column header="状态" style="width:150px">
          <template #body="{ data }">
            <Select
              :model-value="normalizeDepositStatus(data.status)"
              :options="DEPOSIT_STATUS_OPTIONS"
              option-label="label"
              option-value="value"
              class="deposit-status-select"
              :disabled="!canEditDepositRecord(data)"
              @update:model-value="updateDepositStatus(data, $event)"
            >
              <template #value="{ value }">
                <DepositStatusPill :status="value" />
              </template>
              <template #option="{ option }">
                <DepositStatusPill :status="option.value" :label="option.label" option />
              </template>
            </Select>
          </template>
        </Column>
        <Column header="联系人" style="width:130px">
          <template #body="{ data }">
            <span class="deposit-text-cell">{{ data.contact || '未填写' }}</span>
          </template>
        </Column>
        <Column header="电话" style="width:150px">
          <template #body="{ data }">
            <span class="deposit-phone">{{ data.contactPhone || '未填写' }}</span>
          </template>
        </Column>
        <Column header="地址" style="min-width:220px">
          <template #body="{ data }">
            <span class="deposit-text-cell">{{ data.address || '未填写' }}</span>
          </template>
        </Column>
        <Column header="备注" style="min-width:180px">
          <template #body="{ data }">
            <span class="deposit-remark">{{ data.remark || '' }}</span>
          </template>
        </Column>
        <Column header="操作" style="width:130px" body-style="text-align:center">
          <template #body="{ data }">
            <button
              type="button"
              class="deposit-row-action"
              aria-label="编辑定金"
              :disabled="!canEditDepositRecord(data)"
              @click="editDepositRecord(data)"
            >
              <i class="ti ti-pencil"></i>
            </button>
            <button
              type="button"
              class="delete-row-btn ledger-delete-row-btn deposit-row-delete"
              aria-label="删除定金"
              :disabled="!canEditDepositRecord(data)"
              @click="removeDepositRecord(data)"
            >
              <i class="ti ti-trash"></i>
            </button>
          </template>
        </Column>
      </DataTable>
    </section>

    <Dialog
      v-model:visible="depositDialogVisible"
      modal
      :draggable="false"
      class="deposit-dialog"
      :style="{ width: '620px', maxWidth: 'calc(100vw - 32px)' }"
    >
      <template #header>
        <div class="deposit-dialog-title">
          <strong>{{ depositDialogTitle }}</strong>
        </div>
      </template>

      <div class="deposit-editor">
        <p class="deposit-dialog-sub">
          记录客户定金信息，后续可在欠款流水的收款弹窗中选择并抵扣。
        </p>
        <section class="deposit-editor-section deposit-editor-section--primary">
          <div class="deposit-editor-section-head">
            <i class="ti ti-receipt"></i>
            <span>收款信息</span>
          </div>
          <div class="deposit-editor-grid deposit-editor-grid--primary">
            <label class="deposit-field">
              <span>日期</span>
              <InputText v-model="depositForm.date" placeholder="YYYY-MM-DD" />
            </label>
            <label class="deposit-field">
              <span>订单号</span>
              <InputText v-model="depositForm.orderNo" placeholder="输入订单号" />
            </label>
            <label class="deposit-field deposit-field--amount">
              <span>定金金额</span>
              <InputNumber
                v-model="depositForm.depositAmount"
                mode="decimal"
                locale="zh-CN"
                :use-grouping="true"
                :min-fraction-digits="2"
                :max-fraction-digits="2"
                placeholder="请输入定金金额"
              />
            </label>
            <label class="deposit-field">
              <span>付款方式</span>
              <Select
                v-model="depositForm.paymentMethod"
                :options="paymentOptions"
                option-label="label"
                option-value="value"
                placeholder="选择支付方式"
              >
                <template #value="{ value, placeholder }">
                  <PaymentMethodPill v-if="value" :method="value" />
                  <span v-else class="payment-placeholder">{{ placeholder }}</span>
                </template>
                <template #option="{ option }">
                  <PaymentMethodPill :method="option.value" :label="option.label" option />
                </template>
              </Select>
            </label>
            <label class="deposit-field">
              <span>状态</span>
              <Select
                v-model="depositForm.status"
                :options="DEPOSIT_STATUS_OPTIONS"
                option-label="label"
                option-value="value"
                placeholder="选择状态"
              >
                <template #value="{ value }">
                  <DepositStatusPill :status="value" />
                </template>
                <template #option="{ option }">
                  <DepositStatusPill :status="option.value" :label="option.label" option />
                </template>
              </Select>
            </label>
          </div>
        </section>

        <section class="deposit-editor-section">
          <div class="deposit-editor-section-head">
            <i class="ti ti-user"></i>
            <span>客户信息</span>
          </div>
          <div class="deposit-editor-grid">
            <label class="deposit-field">
              <span>联系人</span>
              <InputText v-model="depositForm.contact" placeholder="姓名" />
            </label>
            <label class="deposit-field">
              <span>联系电话</span>
              <InputText v-model="depositForm.contactPhone" placeholder="手机或固话" />
            </label>
            <label class="deposit-field deposit-field--wide">
              <span>地址</span>
              <InputText v-model="depositForm.address" placeholder="输入地址" />
            </label>
            <label class="deposit-field deposit-field--wide">
              <span>备注</span>
              <InputText v-model="depositForm.remark" placeholder="额外信息..." />
            </label>
          </div>
        </section>
      </div>

      <template #footer>
        <div class="deposit-dialog-footer">
          <span class="deposit-dialog-hint">
            <i class="ti ti-info-circle"></i>
            保存后将同步更新定金管理列表
          </span>
          <div>
            <Button label="取消" severity="secondary" outlined @click="depositDialogVisible = false" />
            <Button label="保存定金" icon="ti ti-device-floppy" :loading="depositSaving" @click="saveDepositDialog" />
          </div>
        </div>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="debtOrderDialogVisible"
      header="选择关联销售单"
      modal
      :draggable="false"
      class="debt-order-dialog"
      :style="{ width: '940px', maxWidth: 'calc(100vw - 32px)' }"
    >
      <div class="debt-order-picker debt-order-picker--expanded">
        <section class="debt-order-selected-pane" aria-label="已选销售单">
          <header class="debt-order-pane-header">
            <div>
              <span>已选销售单</span>
              <strong>
                {{ selectedDebtOrders.length }} 单 ·
                <em class="debt-order-total-amount" :class="debtOrderAmountClass(selectedDebtOrderTotal)">
                  {{ formatSignedMoney(selectedDebtOrderTotal) }}
                </em>
              </strong>
            </div>
            <button
              v-if="selectedDebtOrders.length"
              type="button"
              class="debt-order-panel-toggle debt-order-panel-toggle--clear"
              @click="clearSelectedDebtOrders"
            >
              <i class="ti ti-trash"></i>
              清空
            </button>
          </header>

          <div class="debt-order-selected-list">
            <article v-for="order in selectedDebtOrders" :key="order.id" class="debt-order-selected-item">
              <span class="debt-order-main">
                <strong>{{ order.orderNo }}</strong>
                <em>{{ order.customer }} · {{ order.address }}</em>
              </span>
              <span class="debt-order-meta">
                <span>{{ order.orderDate }}</span>
              </span>
              <strong class="debt-order-amount" :class="debtOrderAmountClass(order.amount)">
                {{ formatSignedMoney(order.amount) }}
              </strong>
              <button type="button" class="debt-order-remove" :aria-label="`移除 ${order.orderNo}`" @click="removeDebtOrder(order.id)">
                <i class="ti ti-x"></i>
              </button>
            </article>

            <div v-if="!debtOrderLoading && !selectedDebtOrders.length" class="debt-order-empty debt-order-empty--selected">
              <i class="ti ti-list-check"></i>
              <span>尚未选择销售单</span>
            </div>
          </div>
        </section>

        <section class="debt-order-source-pane" aria-label="可关联销售单">
          <header class="debt-order-source-head">
            <div>
              <span>可关联销售单</span>
              <strong>从候选记录中继续添加</strong>
            </div>
            <i class="ti ti-file-invoice"></i>
          </header>

          <div class="debt-order-filters">
            <span class="debt-order-search">
              <i class="ti ti-search"></i>
              <InputText v-model="debtOrderSearch" placeholder="搜索单号 / 客户 / 地址 / 备注" />
            </span>
            <button
              type="button"
              class="debt-order-clear"
              v-tooltip.top="'重新加载销售单'"
              @click="loadDebtSalesOrders(true)"
            >
              <i :class="debtOrderLoading ? 'ti ti-loader-2 spin' : 'ti ti-refresh'"></i>
            </button>
          </div>

          <div class="debt-order-count">
            <span>搜索结果 <strong>{{ filteredDebtSalesOrders.length }}</strong> / {{ debtSalesOrders.length }} 条</span>
            <span>已关联的销售单不可重复选择</span>
          </div>

          <div class="debt-order-list">
            <button
              v-for="order in filteredDebtSalesOrders"
              :key="order.id"
              type="button"
              class="debt-order-option"
              :class="{ disabled: isDebtOrderUsedByOtherRow(order) }"
              :disabled="isDebtOrderUsedByOtherRow(order)"
              @click="toggleDebtOrder(order)"
            >
              <span class="debt-order-check">
                <i class="ti ti-plus"></i>
              </span>
              <span class="debt-order-main">
                <strong>{{ order.orderNo }}</strong>
                <em>{{ order.customer }} · {{ order.address }}</em>
              </span>
              <span class="debt-order-meta">
                <span>{{ order.orderDate }}</span>
                <strong class="debt-order-amount" :class="debtOrderAmountClass(order.amount)">
                  {{ formatSignedMoney(order.amount) }}
                </strong>
              </span>
              <span class="debt-order-state-slot">
                <span v-if="isDebtOrderUsedByOtherRow(order)" class="debt-order-state">已关联</span>
                <span v-else-if="Number(order.amount || 0) < 0" class="debt-order-amount-tag">销售退货</span>
              </span>
            </button>

            <div v-if="!debtOrderLoading && !filteredDebtSalesOrders.length" class="debt-order-empty">
              <i class="ti ti-file-search"></i>
              <span>没有找到可关联的销售单</span>
            </div>
            <div v-if="debtOrderLoading" class="debt-order-empty">
              <i class="ti ti-loader-2 spin"></i>
              <span>正在加载销售单</span>
            </div>
          </div>
        </section>
      </div>

      <template #footer>
        <Button label="取消" severity="secondary" outlined @click="debtOrderDialogVisible = false" />
        <Button label="确认关联" icon="ti ti-check" :disabled="!debtOrderTargetRow" @click="applyDebtOrderSelection" />
      </template>
    </Dialog>

    <Dialog
      v-model:visible="balanceDisplayDialogVisible"
      header="余额栏显示设置"
      modal
      :draggable="false"
      :style="{ width: '460px' }"
    >
      <div class="balance-display-editor">
        <button
          v-for="method in paymentMethods"
          :key="method"
          type="button"
          class="balance-display-option"
          :class="{ active: visibleBalanceMethods.includes(method) }"
          @click="toggleVisibleBalanceMethod(method)"
        >
          <i :class="paymentMethodIcon(method)"></i>
          <span>{{ method }}</span>
          <i class="ti ti-check"></i>
        </button>
      </div>
      <template #footer>
        <Button label="关闭" severity="secondary" outlined @click="balanceDisplayDialogVisible = false" />
      </template>
    </Dialog>

    <Dialog
      v-model:visible="balanceDialogVisible"
      header="支付方式初始金额"
      modal
      :draggable="false"
      :style="{ width: '520px' }"
    >
      <div class="balance-editor">
        <p class="balance-editor-tip">初始金额仅用于开账，保存后不能再次修改；后续每日余额会自动继承前一天结余。</p>
        <div v-for="method in paymentMethods" :key="method" class="balance-row">
          <span>{{ method }}</span>
          <InputNumber
            v-model="balanceDraft[method]"
            mode="currency"
            currency="CNY"
            locale="zh-CN"
            :max-fraction-digits="2"
            class="balance-input"
          />
        </div>
      </div>
      <template #footer>
        <Button label="取消" severity="secondary" outlined @click="balanceDialogVisible = false" />
        <Button label="保存" icon="ti ti-device-floppy" :loading="balanceSaving" @click="saveInitialBalances" />
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   PAGE LAYOUT
═══════════════════════════════════════════════════ */
.account-page {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 24px;
  background: #eef2f7;
  color: #0d1c2e;
}

/* ═══════════════════════════════════════════════════
   SUMMARY BAR
═══════════════════════════════════════════════════ */
.summary-bar {
  display: flex;
  flex-direction: column;
  gap: 18px;
  flex-shrink: 0;
}

/* ═══════════════════════════════════════════════════
   CONTROL BAR
═══════════════════════════════════════════════════ */
.control-bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 54px;
  padding: 10px 14px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: rgba(239, 244, 255, .52);
  box-shadow: none;
  overflow: hidden;
  flex-shrink: 0;
}

.control-bar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 0;
  border-right: 0;
  flex-shrink: 0;
}

.date-picker-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.date-picker-icon {
  position: absolute;
  left: 8px;
  z-index: 2;
  color: #2563eb;
  font-size: 14px;
  pointer-events: none;
}

.grid-date-picker {
  width: 144px;
}

.grid-date-picker :deep(.p-inputtext) {
  height: 34px;
  padding-left: 28px;
  font-size: 12.5px;
  font-weight: 800;
  border-color: #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #0f172a;
}

.grid-date-picker :deep(.p-inputtext:focus) {
  border-color: #2563eb;
  background: #fff;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, .12);
}

.grid-date-picker :deep(.p-datepicker-input-icon-container) {
  display: none;
}

/* Save status chip — replaces old meta-chips */
.save-status-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: auto;
  max-width: 260px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid rgba(148, 163, 184, .2);
  border-radius: 8px;
  background: rgba(240, 253, 244, .8);
  color: #166534;
  font-size: 11.5px;
  font-weight: 700;
  white-space: nowrap;
  user-select: none;
  transition: all .15s ease;
}

.save-status-chip span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.save-status-chip i {
  flex-shrink: 0;
  font-size: 13px;
  color: #16a34a;
}

.save-status-chip--pending {
  background: rgba(254, 252, 232, .9);
  color: #854d0e;
  border-color: rgba(253, 230, 138, .5);
}
.save-status-chip--pending i { color: #ca8a04; }

.save-status-chip--saving {
  background: rgba(219, 234, 254, .8);
  color: #1d4ed8;
  border-color: rgba(147, 197, 253, .4);
}
.save-status-chip--saving i {
  color: #3b82f6;
  animation: spin .9s linear infinite;
}

.save-status-chip--error {
  background: rgba(255, 241, 242, .9);
  color: #be123c;
  border-color: rgba(254, 205, 211, .5);
}
.save-status-chip--error i { color: #e11d48; }

/* Balance strip */
.balance-strip {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 1px 0;
  border-right: 0;
  overflow: hidden;
}

.balance-action-group {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.balance-action-toggle {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #64748b;
  font-size: 16px;
  cursor: pointer;
  transition: all .12s ease;
}

.balance-action-toggle:hover {
  border-color: rgba(37, 99, 235, .3);
  background: #eff4ff;
  color: #1d4ed8;
}

.balance-strip-config {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #eff4ff;
  color: #475569;
  font-size: 13px;
  font-weight: 800;
  cursor: pointer;
  transition: all .12s ease;
  white-space: nowrap;
}

.balance-strip-config i {
  font-size: 16px;
  color: #64748b;
}

.balance-strip-config:hover {
  background: #fff;
  border-color: rgba(37, 99, 235, .3);
  color: #0f172a;
}

.balance-strip-config--locked,
.balance-strip-config:disabled {
  opacity: .55;
  cursor: not-allowed;
}

.balance-pills-wrap {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
}

.balance-pills-wrap::-webkit-scrollbar { display: none; }

.balance-pill {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 12px 0 10px;
  border: 1px solid var(--method-pill-border, #dde2eb);
  border-radius: 8px;
  background: var(--method-pill-bg, #f1f4fa);
  color: var(--method-pill-text, #0f2747);
  transition: box-shadow .12s ease;
}

.balance-pill:hover {
  box-shadow: 0 2px 6px rgba(0,0,0,.08);
}

.balance-pill i {
  flex-shrink: 0;
  color: var(--method-pill-icon, #005f99);
  font-size: 16px;
}

.balance-pill-name {
  font-size: 13px;
  font-weight: 800;
  color: inherit;
  white-space: nowrap;
}

.balance-pill-value {
  font-size: 13px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.val-income { color: #047857; }
.val-expense { color: #be123c; }

.balance-empty-hint {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border: 1px dashed #cbd5e1;
  border-radius: 8px;
  background: #fff;
  color: #94a3b8;
  font-size: 13px;
  font-weight: 750;
  cursor: pointer;
  transition: all .12s ease;
}

.balance-empty-hint:hover {
  border-color: #93c5fd;
  color: #1d4ed8;
  background: #eff6ff;
}

.balance-empty-hint i { font-size: 16px; }

/* Action group */
.action-group {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
  padding: 0;
  flex-shrink: 0;
}

.action-divider {
  width: 1px;
  height: 18px;
  background: #e2e8f0;
  margin: 0 2px;
  flex-shrink: 0;
}

.action-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #475569;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: all .12s ease;
}

.action-btn i {
  font-size: 13px;
  color: #64748b;
}

.action-btn:hover:not(:disabled) {
  background: #fff;
  border-color: #93c5fd;
  color: #1d4ed8;
}

.action-btn:hover:not(:disabled) i { color: #2563eb; }

.action-btn--locked,
.action-btn:disabled {
  opacity: .45;
  cursor: not-allowed;
}

.action-btn--primary {
  background: linear-gradient(135deg, #2563eb 0%, #0d9488 100%);
  border-color: rgba(255, 255, 255, .2);
  color: #fff;
  box-shadow: 0 2px 8px rgba(37, 99, 235, .28);
}

.action-btn--primary i { color: rgba(255, 255, 255, .9); }

.action-btn--primary:hover:not(:disabled) {
  background: linear-gradient(135deg, #1d4ed8 0%, #0f766e 100%);
  border-color: rgba(255, 255, 255, .3);
  color: #fff;
  box-shadow: 0 4px 12px rgba(37, 99, 235, .36);
}

.action-btn--primary:hover:not(:disabled) i { color: #fff; }

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* ═══════════════════════════════════════════════════
   TABLE CARD
═══════════════════════════════════════════════════ */
.table-card {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 14px 32px rgba(15, 23, 42, .10);
}

.table-card::before {
  content: none;
}

.table-toolbar {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 18px;
  min-height: 56px;
  border-bottom: 1px solid #e2e8f0;
  background: #f1f5f9;
  flex-shrink: 0;
}

.table-tabbar {
  padding: 0;
}

.table-toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.table-toolbar-icon {
  font-size: 15px;
  color: #2563eb;
}

.table-toolbar-title {
  font-size: 12.5px;
  font-weight: 800;
  color: #0f172a;
}

.table-toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.deposit-toolbar {
  gap: 12px;
  justify-content: space-between;
}

.deposit-toolbar-total {
  height: 34px;
  display: inline-flex;
  align-items: center;
  margin-left: auto;
  padding: 0 12px;
  border: 1px solid #dbe4f0;
  border-radius: 8px;
  background: #f8fafc;
  color: #434655;
  font-size: 12.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.deposit-actionbar {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 24px;
  border-bottom: 1px solid #e2e8f0;
  background: #fff;
}

.ledger-actionbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 24px;
  border-bottom: 1px solid #e2e8f0;
  background: #fff;
}

.ledger-actionbar-left,
.ledger-actionbar-right {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.ledger-actionbar-left {
  flex: 0 0 auto;
}

.ledger-actionbar-right {
  flex: 1 1 auto;
  justify-content: flex-end;
}

.group-mode-select {
  width: 150px;
  flex-shrink: 0;
}

.group-mode-select :deep(.p-select) {
  height: 34px;
  border-color: #e2e8f0;
  border-radius: 8px;
}

.group-mode-select :deep(.p-select-label) {
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 32px 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  font-size: 12px;
  font-weight: 800;
  color: #334155;
}

.group-mode-select :deep(.p-select:hover) {
  border-color: rgba(37, 99, 235, .36);
}

.group-mode-select :deep(.p-select.p-focus) {
  border-color: #2563eb;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, .12);
}

.deposit-toolbar-actions {
  min-width: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 12px;
}

.deposit-add-btn,
.deposit-add-btn:hover:not(:disabled) {
  border-color: #004ac6;
  background: #004ac6;
  color: #fff;
  box-shadow: 0 2px 8px rgba(0, 74, 198, .22);
}

.deposit-add-btn:hover:not(:disabled) {
  background: #003fa8;
  border-color: #003fa8;
}

.deposit-add-btn i,
.deposit-add-btn:hover:not(:disabled) i {
  color: #fff;
}
.deposit-status-filter {
  height: 34px;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  gap: 3px;
  padding: 3px;
  border: 1px solid #dbe4f0;
  border-radius: 8px;
  background: #f8fafc;
}

.deposit-status-filter button {
  height: 26px;
  min-width: 54px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  font-family: inherit;
  font-size: 12px;
  font-weight: 800;
  white-space: nowrap;
  cursor: pointer;
}

.deposit-status-filter button:hover {
  background: #fff;
  color: #0f172a;
}

.deposit-status-filter button.active {
  background: #004ac6;
  color: #fff;
  box-shadow: 0 1px 3px rgba(0, 74, 198, .22);
}

.group-toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #334155;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
  transition: all .12s ease;
}

.group-toggle-btn i { font-size: 13px; color: #64748b; }

.group-toggle-btn:hover {
  background: #fff;
  border-color: rgba(37, 99, 235, .36);
  color: #0f172a;
}

.group-toggle-btn--active {
  background: linear-gradient(135deg, rgba(37, 99, 235, .12), rgba(20, 184, 166, .13));
  border-color: rgba(37, 99, 235, .35);
  color: #1d4ed8;
}

.group-toggle-btn--active i { color: #2563eb; }

/* ═══════════════════════════════════════════════════
   DATA TABLE  (redesigned)
═══════════════════════════════════════════════════ */
.account-table {
  flex: 1;
  min-height: 0;
  font-family: 'PingFangSC-Medium', var(--font-sans);
}

.account-table :deep(.p-datatable-table-container) {
  background: #fff;
}

.account-table :deep(.p-datatable-thead > tr > th) {
  height: 36px;
  padding: 0 24px;
  border-color: #e2e8f0;
  border-right: 0;
  background: #f8fafc;
  color: #475569;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: .05em;
  text-transform: uppercase;
  box-shadow: none;
}

.col-header-center { display: block; text-align: right; }

.account-table :deep(.p-datatable-tbody > tr > td) {
  height: 44px;
  padding: 5px 24px;
  border-color: #e2e8f0;
  border-right: 0;
  vertical-align: middle;
  background: #fff;
  font-size: 13.5px;
  transition: background .12s ease;
}

.account-table :deep(.p-datatable-tbody > tr:hover > td) {
  background: #eff4ff;
  box-shadow: none;
}

.account-table :deep(.p-datatable-tbody > tr:nth-child(even) > td) {
  background: #fff;
}

.account-table :deep(.p-datatable-tbody > tr:nth-child(even):hover > td) {
  background: #eff4ff;
}

.account-table :deep(.p-datatable-reorderable-row-handle) {
  width: 18px;
  height: 18px;
  color: #cbd5e1;
  cursor: grab;
  transition: color .12s ease, transform .12s ease;
}

.account-table :deep(.p-datatable-reorderable-row-handle:hover) {
  color: #94a3b8;
  transform: scale(1.03);
}

.account-table :deep(.p-datatable-tbody > tr.p-datatable-dragpoint-top > td),
.account-table :deep(.p-datatable-tbody > tr.p-datatable-dragpoint-bottom > td) {
  box-shadow: inset 0 2px 0 #2563eb;
}

.account-table :deep(.p-datatable-tbody > tr.row-add-entry .p-datatable-reorderable-row-handle) {
  display: none;
}

.account-table :deep(.p-datatable-tbody > tr.row-income > td:first-child) {
  border-left: 0;
}

.account-table :deep(.p-datatable-tbody > tr.row-expense > td:first-child) {
  border-left: 0;
}

.account-table :deep(.p-datatable-tbody > tr.row-neutral > td:first-child) {
  border-left: 0;
}

.account-table :deep(.p-datatable-tbody > tr.row-empty-flash > td) {
  position: relative;
  animation: empty-row-flash 760ms ease-in-out 2;
}

.account-table :deep(.p-datatable-tbody > tr.row-empty-flash > td:first-child) {
  box-shadow:
    inset 2px 0 0 #f59e0b,
    inset 0 2px 0 #f59e0b,
    inset 0 -2px 0 #f59e0b;
}

.account-table :deep(.p-datatable-tbody > tr.row-empty-flash > td:not(:first-child):not(:last-child)) {
  box-shadow:
    inset 0 2px 0 #f59e0b,
    inset 0 -2px 0 #f59e0b;
}

.account-table :deep(.p-datatable-tbody > tr.row-empty-flash > td:last-child) {
  box-shadow:
    inset -2px 0 0 #f59e0b,
    inset 0 2px 0 #f59e0b,
    inset 0 -2px 0 #f59e0b;
}

@keyframes empty-row-flash {
  0%, 100% {
    background: #fff;
  }
  50% {
    background: #fffbeb;
  }
}

.row-number {
  display: inline-block;
  text-align: center;
  color: #0f172a;
  font-size: 12px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.account-table :deep(.p-datatable-tbody > tr.row-payment-group) {
  position: relative;
  width: 100%;
}

.account-table :deep(.p-datatable-tbody > tr.row-payment-group > td) {
  height: 34px;
  padding: 0;
  border-color: #e2e8f0;
  border-right: 0;
  background: #fff;
  color: #334155;
}

.account-table :deep(.p-datatable-tbody > tr.row-payment-group > td:first-child) {
  border-left: 0;
  overflow: visible;
}

.account-table :deep(.p-datatable-tbody > tr.row-payment-group > td:nth-child(2)) {
  padding: 0;
}

.account-table :deep(.p-datatable-tbody > tr.row-payment-group > td:nth-child(n+3)) {
  padding: 0;
}

.payment-group-strip {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  z-index: 2;
  width: 308px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 0 10px;
  border-radius: 6px 0 0 6px;
  background: #233144;
  font-size: 13px;
  color: #fff;
}

.payment-group-strip-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.payment-group-toggle {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(255, 255, 255, .18);
  border-radius: 999px;
  background: rgba(255, 255, 255, .12);
  color: #fff;
  cursor: pointer;
  transition: all .1s ease;
}

.payment-group-toggle:hover {
  border-color: rgba(255, 255, 255, .44);
  background: rgba(255, 255, 255, .2);
}

.payment-group-toggle i { font-size: 13px; }

.payment-group-method-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: #fff;
}

.payment-group-method-pill i {
  font-size: 12px;
  color: rgba(255, 255, 255, .84);
}

.payment-group-method-pill strong {
  font-size: 12.5px;
  font-weight: 750;
  color: inherit;
}

.payment-group-count {
  font-size: 13px;
  font-weight: 700;
  color: rgba(255, 255, 255, .7);
}

.payment-group-subtotal {
  position: absolute;
  right: 24px;
  top: 0;
  bottom: 0;
  display: inline-flex;
  align-items: center;
  font-style: normal;
  font-size: 12px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  color: #004ac6;
  white-space: nowrap;
}

.account-table :deep(.p-datatable-tbody > tr.row-add-entry) {
  position: relative;
}

.account-table :deep(.p-datatable-tbody > tr.row-add-entry > td) {
  height: 40px;
  padding: 0;
  border-color: #dbeafe;
  border-right: 0;
  background: linear-gradient(180deg, #fff, #f8fbff);
}

.account-table :deep(.p-datatable-tbody > tr.row-add-entry > td:first-child) {
  border-left: 0;
}

.ledger-cell-view {
  width: 100%;
  min-width: 0;
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #0f172a;
  font: inherit;
  font-size: 13px;
  line-height: 1.25;
  text-align: left;
  cursor: default;
  overflow: hidden;
  transition: border-color .12s ease, box-shadow .12s ease, background .12s ease;
}

.ledger-cell-view:hover {
  background: rgba(248, 250, 252, .7);
}

.ledger-cell-view--selected {
  border-color: #60a5fa;
  background: #fff;
  box-shadow: none;
}

.ledger-cell-view:focus-visible {
  outline: 0;
  border-color: #60a5fa;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, .12);
}

.ledger-cell-view > span:not(.subject-chip-wrap),
.ledger-cell-subject-line {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ledger-cell-view--subject {
  min-height: 30px;
}

.ledger-cell-view--debt,
.ledger-cell-view--deposit {
  gap: 7px;
}

.ledger-cell-view--debt > i,
.ledger-cell-view--deposit > i {
  flex-shrink: 0;
  color: #2563eb;
  font-size: 13px;
}

.ledger-cell-view--deposit > i {
  color: #ca8a04;
}

.ledger-cell-view--debt .subject-chip-wrap,
.ledger-cell-view--deposit .subject-chip-wrap {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: center;
  gap: 5px;
}

.ledger-cell-view--debt .subject-chip-wrap {
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
}

.ledger-cell-view--deposit .subject-chip-wrap {
  overflow: hidden;
}

.ledger-cell-view--debt .subject-chip-wrap em {
  flex: 0 0 auto;
  max-width: none;
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #075985;
}

.ledger-cell-view--deposit .subject-chip-wrap em {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  border-color: #fde68a;
  background: #fefce8;
  color: #854d0e;
}

.ledger-cell-subject-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ledger-cell-view--amount {
  justify-content: flex-end;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}

.ledger-cell-view--amount.amount-positive {
  color: #047857;
}

.ledger-cell-view--amount.amount-negative {
  color: #be123c;
}

.ledger-cell-view--remark {
  color: #334155;
}

.deposit-table :deep(.p-datatable-thead > tr > th),
.deposit-table :deep(.p-datatable-column-header-content),
.deposit-table :deep(.p-datatable-tbody > tr > td) {
  justify-content: flex-start;
  text-align: left;
}

.add-row-strip {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 0;
  border-top: 1px dashed rgba(37, 99, 235, .28);
  background: transparent;
  color: #2563eb;
  font-family: 'PingFangSC-Medium', var(--font-sans);
  font-size: 13px;
  font-weight: 800;
  cursor: pointer;
  letter-spacing: 0;
  transition: background .12s ease, color .12s ease;
}

.add-row-strip:hover {
  background: linear-gradient(90deg, rgba(219, 234, 254, .68), rgba(204, 251, 241, .46));
  color: #0f766e;
}

.add-row-strip i {
  font-size: 14px;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1.5px solid currentColor;
  border-radius: 50%;
}

.cell-control,
.cell-control :deep(.p-inputtext),
.cell-control :deep(.p-select),
:deep(.cell-control.p-inputtext),
:deep(.cell-control.p-select) {
  width: 100%;
}

:deep(.cell-control.p-inputtext),
:deep(.cell-control.p-select),
.cell-control :deep(.p-inputtext),
.cell-control :deep(.p-select) {
  height: 30px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  box-shadow: none;
  font-size: 13.5px;
  color: #0f172a;
}

:deep(.cell-control.p-inputtext:focus),
.cell-control :deep(.p-inputtext:focus),
:deep(.cell-control.p-select.p-focus),
.cell-control :deep(.p-select.p-focus) {
  border-color: rgba(37, 99, 235, .5);
  outline: 0;
  outline-offset: 0;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, .12);
  background: #fff;
}

.amount-control { width: 100%; }

.bill-subject-control {
  width: 100%;
  height: 30px;
  display: flex;
  align-items: center;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  overflow: hidden;
  transition: background .1s ease, border-color .1s ease, box-shadow .1s ease;
}

.bill-subject-control:focus-within {
  border-color: rgba(37, 99, 235, .5);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, .12);
  background: #fff;
}

.bill-kind-pill {
  height: 20px;
  display: inline-flex;
  align-items: center;
  margin-left: 6px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 900;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.bill-kind-pill--out {
  border-color: #93c5fd;
  background: #eff6ff;
  color: #1d4ed8;
}

.bill-kind-pill--return {
  border-color: #fecdd3;
  background: #fff1f2;
  color: #be123c;
}

.bill-subject-prefix {
  height: 100%;
  display: inline-flex;
  align-items: center;
  padding: 0 0 0 8px;
  color: #64748b;
  font-size: 13.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.bill-number-input {
  flex: 1;
  min-width: 0;
}

.bill-number-input :deep(.p-inputtext),
:deep(.bill-number-input.p-inputtext) {
  width: 100%;
  height: 28px;
  padding-left: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  color: #0f172a;
  font-size: 13.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.bill-number-input :deep(.p-inputtext:focus),
:deep(.bill-number-input.p-inputtext:focus) {
  outline: 0;
  box-shadow: none;
}

.debt-link-control,
.deposit-link-control {
  width: 100%;
  height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #334155;
  font-family: 'PingFangSC-Medium', var(--font-sans);
  font-size: 13.5px;
  font-weight: 750;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
}

.debt-link-control:hover,
.debt-link-control:focus,
.deposit-link-control:hover,
.deposit-link-control:focus {
  border-color: rgba(37, 99, 235, .5);
  outline: 0;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, .12);
  background: #fff;
}

.debt-link-control i,
.deposit-link-control i {
  flex-shrink: 0;
  color: #2563eb;
  font-size: 13px;
}

.deposit-link-control i {
  color: #ca8a04;
}

.debt-link-control span,
.deposit-link-control span {
  min-width: 0;
  font-family: inherit;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.debt-link-control .subject-chip-wrap,
.deposit-link-control .subject-chip-wrap {
  display: flex;
  align-items: center;
  gap: 5px;
}

.debt-link-control .subject-chip-wrap {
  min-width: 0;
  flex: 1;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
}

.subject-chip-wrap em {
  max-width: 150px;
  height: 25px;
  display: inline-flex;
  align-items: center;
  padding: 0 9px;
  border: 1px solid #dbe4f0;
  border-radius: 4px;
  background: #fff;
  color: #334155;
  font-size: 12.5px;
  font-style: normal;
  font-weight: 800;
  line-height: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deposit-link-control .subject-chip-wrap em {
  max-width: 100%;
  border-color: #fde68a;
  background: #fefce8;
  color: #854d0e;
}

.deposit-link-control .subject-chip-wrap {
  flex: 1;
  overflow: hidden;
}

.deposit-link-control .subject-chip-wrap em {
  flex: 0 1 auto;
  min-width: 0;
}

.debt-link-control .subject-chip-wrap em {
  flex: 0 0 auto;
  max-width: none;
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #075985;
}

.amount-control :deep(.p-inputnumber-input) {
  width: 100%;
  height: 30px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  box-shadow: none;
  text-align: right;
  font-size: 14px;
  font-weight: 900 !important;
  font-variant-numeric: tabular-nums;
  -webkit-text-stroke: .25px currentColor;
  transition: background .1s ease, border-color .1s ease;
}

.amount-control :deep(.p-inputnumber-input:focus) {
  border-color: rgba(37, 99, 235, .5);
  outline: 0;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, .12);
  background: #fff;
}

.amount-control.amount-positive :deep(.p-inputnumber-input) {
  color: #047857 !important;
}

.amount-control.amount-negative :deep(.p-inputnumber-input) {
  color: #be123c !important;
}

.payment-control :deep(.p-select-label) {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: 3px 28px 3px 6px;
}

.account-table :deep(.cell-control.p-select .p-select-dropdown) {
  opacity: 0;
  transition: opacity .12s ease;
}

.account-table :deep(.cell-control.p-select:hover .p-select-dropdown),
.account-table :deep(.cell-control.p-select.p-focus .p-select-dropdown),
.account-table :deep(.cell-control.p-select.p-overlay-open .p-select-dropdown) {
  opacity: 1;
}

.payment-method-pill {
  max-width: 100%;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border: 1px solid var(--method-pill-border, #dde2eb);
  border-radius: 999px;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, .82), rgba(255, 255, 255, .42)),
    var(--method-pill-bg, #f1f4fa);
  color: var(--method-pill-text, #0f2747);
  font-size: 13px;
  font-weight: 800;
  line-height: 17px;
}

.payment-method-text {
  padding: 2px 0;
  border-color: transparent;
  border-radius: 0;
  background: transparent;
}

.payment-method-pill i {
  flex-shrink: 0;
  color: var(--method-pill-icon, #005f99);
  font-size: 12px;
}

.entry-type-value-wrap {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.entry-type-value-wrap .entry-type-pill {
  min-width: 0;
}

.expense-flow-icon {
  width: 17px;
  height: 17px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  font-size: 12px;
  color: #64748b;
  background: #f1f5f9;
  flex: 0 0 17px;
}

.expense-flow-icon--income {
  color: #047857;
  background: #dcfce7;
}

.expense-flow-icon--expense {
  color: #be123c;
  background: #ffe4e6;
}

.payment-method-pill span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deposit-status-select {
  width: 100%;
}

.deposit-table .deposit-status-select {
  border-color: transparent;
  background: transparent;
  box-shadow: none;
}

.deposit-table .deposit-status-select:hover,
.deposit-table .deposit-status-select.p-focus,
.deposit-table .deposit-status-select.p-overlay-open {
  border-color: rgba(37, 99, 235, .5);
  background: #fff;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, .12);
}

.deposit-status-select :deep(.p-select-label) {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: 3px 28px 3px 6px;
}

.deposit-table .deposit-status-select :deep(.p-select-dropdown) {
  opacity: 0;
  transition: opacity .12s ease;
}

.deposit-table .deposit-status-select:hover :deep(.p-select-dropdown),
.deposit-table .deposit-status-select.p-focus :deep(.p-select-dropdown),
.deposit-table .deposit-status-select.p-overlay-open :deep(.p-select-dropdown) {
  opacity: 1;
}

.deposit-status-pill {
  max-width: 100%;
}

.deposit-status-text {
  padding: 2px 0;
  border-color: transparent;
  border-radius: 0;
  background: transparent;
}

.payment-method-pill-option {
  width: 100%;
  justify-content: flex-start;
}

.payment-placeholder {
  color: #94a3b8;
  font-size: 13px;
}

.deposit-date {
  color: #475569;
  font-size: 14px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.deposit-order-no {
  display: block;
  min-width: 0;
  overflow: hidden;
  color: #0f172a;
  font-size: 14px;
  font-weight: 900;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deposit-text-cell,
.deposit-phone {
  display: block;
  min-width: 0;
  overflow: hidden;
  color: #0f172a;
  font-size: 13px;
  font-weight: 650;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deposit-remark {
  display: block;
  min-width: 0;
  overflow: hidden;
  color: #64748b;
  font-size: 13px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deposit-amount {
  display: block;
  color: #004ac6;
  font-size: 15px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  text-align: left;
}

.deposit-row-action {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-right: 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #94a3b8;
  font-size: 15px;
  cursor: pointer;
  transition: all .12s ease;
}

.deposit-row-action:hover {
  border-color: transparent;
  background: transparent;
  color: #004ac6;
}

.deposit-row-action:disabled,
.deposit-row-delete:disabled {
  color: #d1d5db;
  cursor: not-allowed;
  opacity: .65;
}

.deposit-row-action:disabled:hover,
.deposit-row-delete:disabled:hover {
  border-color: transparent;
  background: transparent;
  color: #d1d5db;
}

:deep(.p-select-option) {
  padding: 6px 8px;
}

.delete-row-btn {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: #cbd5e1;
  font-size: 12px;
  cursor: pointer;
  transition: all .12s ease;
}

.account-table .ledger-delete-row-btn {
  width: 30px;
  height: 30px;
  border-radius: 6px;
  opacity: 0;
  pointer-events: none;
}

.account-table :deep(.p-datatable-tbody > tr > td:last-child:hover) .ledger-delete-row-btn,
.account-table .ledger-delete-row-btn:focus-visible {
  opacity: 1;
  pointer-events: auto;
  box-shadow: 0 4px 10px rgba(15, 23, 42, .14);
}

.deposit-table .deposit-row-action {
  opacity: 0;
  pointer-events: none;
}

.deposit-table :deep(.p-datatable-tbody > tr > td:last-child:hover) .deposit-row-action,
.deposit-table .deposit-row-action:focus-visible {
  opacity: 1;
  pointer-events: auto;
  box-shadow: 0 4px 10px rgba(15, 23, 42, .14);
}

.deposit-row-delete {
  width: 30px;
  height: 30px;
  font-size: 15px;
}

.delete-row-btn:hover {
  border-color: #fecdd3;
  background: #fff1f2;
  color: #be123c;
}

.ledger-delete-row-btn:hover {
  border-color: transparent;
  background: transparent;
  color: #be123c;
}

.deposit-row-delete:disabled:hover {
  border-color: transparent;
  background: transparent;
  color: #d1d5db;
}

.empty-state {
  min-height: 200px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.empty-state-icon {
  font-size: 40px;
  color: #cbd5e1;
  margin-bottom: 4px;
}

.empty-state p {
  margin: 0;
  color: #475569;
  font-size: 14px;
  font-weight: 700;
}

.empty-state span {
  color: #94a3b8;
  font-size: 12px;
}

/* ═══════════════════════════════════════════════════
   DIALOGS  (improved)
═══════════════════════════════════════════════════ */
.balance-editor {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px 0;
}

.balance-display-editor {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 4px 0;
}

.deposit-editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.deposit-dialog-title {
  min-width: 0;
  display: flex;
  align-items: center;
}

.deposit-dialog-title strong {
  min-width: 0;
  overflow: hidden;
  color: #0d1c2e;
  font-size: 16px;
  font-weight: 800;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deposit-dialog-sub {
  margin: 0;
  color: #666;
  font-size: 12px;
  line-height: 1.5;
}

.deposit-editor-section {
  padding: 10px 12px;
  border: 1px dashed #c8d6ea;
  border-radius: 6px;
  background: #f5f8fc;
}

.deposit-editor-section--primary {
  border-color: #b8cbea;
  background: #f5f8fc;
}

.deposit-editor-section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  color: #3b5998;
  font-size: 12px;
  font-weight: 700;
}

.deposit-editor-section-head i {
  width: auto;
  height: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 0;
  background: transparent;
  color: #3b5998;
  font-size: 14px;
}

.deposit-editor-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.deposit-editor-grid--primary {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.deposit-field {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.deposit-field--amount {
  grid-row: auto;
}

.deposit-field--wide {
  grid-column: 1 / -1;
}

.deposit-field > span {
  color: #6b7280;
  font-size: 11px;
  font-weight: 500;
}

.deposit-editor :deep(.p-inputtext),
.deposit-editor :deep(.p-inputnumber),
.deposit-editor :deep(.p-inputnumber-input),
.deposit-editor :deep(.p-select) {
  width: 100%;
}

.deposit-editor :deep(.p-inputtext),
.deposit-editor :deep(.p-inputnumber-input),
.deposit-editor :deep(.p-select) {
  height: 32px;
  border-color: #d1d5db;
  border-radius: 6px;
  background: #fff;
  color: #0f172a;
  font-size: 12px;
  box-shadow: none;
}

.deposit-field--amount :deep(.p-inputnumber-input) {
  height: 32px;
  color: #0f172a;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  font-variant-numeric: tabular-nums;
}

.deposit-editor :deep(.p-select-label) {
  display: flex;
  align-items: center;
}

.deposit-editor :deep(.p-inputtext:focus),
.deposit-editor :deep(.p-inputnumber-input:focus),
.deposit-editor :deep(.p-select.p-focus) {
  border-color: var(--p-primary-500, #3b5998);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--p-primary-500, #3b5998) 15%, transparent);
}

:deep(.deposit-dialog.p-dialog) {
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 20px 55px rgba(15, 23, 42, .2);
}

:deep(.deposit-dialog .p-dialog-header) {
  padding: 16px 18px 12px;
  border-bottom: 1px solid #e5e9ef;
  background: #fff;
}

:deep(.deposit-dialog .p-dialog-content) {
  padding: 14px 18px 16px;
  background: #fff;
}

:deep(.deposit-dialog .p-dialog-footer) {
  display: block;
  padding: 12px 18px;
  border-top: 1px solid #e5e9ef;
  background: #fff;
}

.deposit-dialog-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.deposit-dialog-hint {
  min-width: 0;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: #666;
  font-size: 11px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deposit-dialog-hint i {
  flex-shrink: 0;
  color: #9ca3af;
  font-size: 13px;
}

.deposit-dialog-footer > div {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

:deep(.debt-order-dialog.p-dialog),
:deep(.debt-order-dialog.p-dialog *),
:deep(.debt-order-dialog .p-component),
:deep(.debt-order-dialog .p-inputtext),
:deep(.debt-order-dialog .p-button) {
  font-family: var(--font-sans);
}

.debt-order-picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  align-items: stretch;
  padding: 2px 0 0;
}

.debt-order-picker--expanded {
  grid-template-columns: minmax(0, 1fr) minmax(390px, .95fr);
}

.debt-order-selected-pane,
.debt-order-source-pane {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.debt-order-source-pane {
  padding: 12px;
  border: 1px solid #dbe4f0;
  border-radius: 8px;
  background: linear-gradient(180deg, #f8fafc, #f1f5f9);
  box-shadow: inset 1px 0 0 rgba(255, 255, 255, .8);
}

.debt-order-pane-header {
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid #dbe4f0;
  border-radius: 8px;
  background: linear-gradient(180deg, #fff, #f8fafc);
  box-shadow: 0 8px 18px rgba(15, 23, 42, .06);
}

.debt-order-pane-header > div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.debt-order-pane-header span {
  color: #64748b;
  font-size: 11.5px;
  font-weight: 750;
}

.debt-order-pane-header strong {
  color: #0f172a;
  font-size: 13.5px;
  font-weight: 850;
  font-variant-numeric: tabular-nums;
}

.debt-order-panel-toggle {
  flex-shrink: 0;
  height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid #cbd5e1;
  border-radius: 999px;
  background: #fff;
  color: #334155;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}

.debt-order-panel-toggle:hover {
  border-color: #93c5fd;
  color: #1d4ed8;
}

.debt-order-panel-toggle i {
  color: #2563eb;
  font-size: 14px;
}

.debt-order-source-head {
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid #dbe4f0;
  border-radius: 7px;
  background: #fff;
}

.debt-order-source-head div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.debt-order-source-head span {
  color: #64748b;
  font-size: 11px;
  font-weight: 800;
}

.debt-order-source-head strong {
  color: #0f172a;
  font-size: 13px;
  font-weight: 850;
}

.debt-order-source-head > i {
  color: #2563eb;
  font-size: 18px;
}

.debt-order-search {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 0 0 2px;
}

.debt-order-search > i {
  color: #64748b;
  font-size: 15px;
}

.debt-order-search :deep(.p-inputtext) {
  width: 100%;
  height: 34px;
  border-color: #dbe4f0;
  background: #fff;
  font-size: 12.5px;
}

.debt-order-selected-list,
.debt-order-list {
  max-height: 400px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow: auto;
  padding-right: 2px;
}

.debt-order-selected-list {
  min-height: 300px;
  padding: 2px 0;
}

.debt-order-selected-item,
.debt-order-option {
  width: 100%;
  min-height: 58px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  color: #334155;
  text-align: left;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
}

.debt-order-option {
  grid-template-columns: 24px minmax(0, 1fr) minmax(98px, auto) 72px;
  cursor: pointer;
}

.debt-order-option:hover {
  border-color: #bfdbfe;
  background: #f8fbff;
  box-shadow: 0 6px 14px rgba(37, 99, 235, .08);
}

.debt-order-option.selected {
  border-color: #2563eb;
  background: #eff6ff;
  box-shadow: inset 3px 0 0 #2563eb, 0 6px 14px rgba(37, 99, 235, .1);
}

.debt-order-option.disabled {
  border-color: #e2e8f0;
  background: #f8fafc;
  color: #94a3b8;
  cursor: not-allowed;
}

.debt-order-option.disabled .debt-order-main strong,
.debt-order-option.disabled .debt-order-main em,
.debt-order-option.disabled .debt-order-meta,
.debt-order-option.disabled .debt-order-meta strong {
  color: #94a3b8;
}

.debt-order-check {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #cbd5e1;
  border-radius: 5px;
  background: #fff;
  color: transparent;
}

.debt-order-option.selected .debt-order-check {
  border-color: #2563eb;
  background: #2563eb;
  color: #fff;
}

.debt-order-selected-item {
  grid-template-columns: minmax(0, 1fr) auto auto 26px;
  border-color: #dbeafe;
  background: linear-gradient(180deg, #fff, #f8fbff);
}

.debt-order-remove {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
}

.debt-order-remove:hover {
  border-color: #fecdd3;
  background: #fff1f2;
  color: #be123c;
}

.debt-order-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.debt-order-main strong {
  color: #0f172a;
  font-size: 12.5px;
  font-weight: 850;
  font-variant-numeric: tabular-nums;
}

.debt-order-main em {
  min-width: 0;
  overflow: hidden;
  color: #64748b;
  font-size: 11.5px;
  font-style: normal;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.debt-order-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
  color: #64748b;
  font-size: 11.5px;
  font-weight: 700;
  white-space: nowrap;
}

.debt-order-meta strong {
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.debt-order-amount,
.debt-order-total-amount {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  min-width: 86px;
  padding: 2px 7px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-style: normal;
  font-weight: 650;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}

.debt-order-total-amount {
  min-width: auto;
  margin-left: 2px;
}

.debt-order-amount--positive {
  border-color: #a7f3d0;
  background: #ecfdf5;
  color: #047857;
}

.debt-order-amount--negative {
  border-color: #fecdd3;
  background: #fff1f2;
  color: #be123c;
}

.debt-order-amount--neutral {
  border-color: #e2e8f0;
  background: #f8fafc;
  color: #64748b;
}

.debt-order-state-slot {
  justify-self: end;
  width: 72px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  justify-content: center;
}

.debt-order-state {
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 8px;
  border: 1px solid #fecdd3;
  border-radius: 999px;
  background: #fff1f2;
  color: #be123c;
  font-size: 11px;
  font-weight: 850;
  white-space: nowrap;
}

.debt-order-amount-tag {
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 8px;
  border: 1px solid #fecdd3;
  border-radius: 999px;
  background: #fff7f8;
  color: #be123c;
  font-size: 11px;
  font-weight: 850;
  white-space: nowrap;
}

.debt-order-empty {
  min-height: 120px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 1px dashed #cbd5e1;
  border-radius: 6px;
  background: #f8fafc;
  color: #64748b;
  font-size: 12.5px;
  font-weight: 750;
}

.debt-order-empty--selected {
  min-height: 300px;
}

:deep(.debt-order-dialog.p-dialog) {
  border: 1px solid #d8e0eb;
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 22px 60px rgba(15, 23, 42, .22);
}

:deep(.debt-order-dialog .p-dialog-header) {
  padding: 18px 22px 14px;
  border-bottom: 1px solid #e2e8f0;
  background: #fff;
  color: #0f172a;
}

:deep(.debt-order-dialog .p-dialog-title) {
  font-size: 18px;
  font-weight: 900;
}

:deep(.debt-order-dialog .p-dialog-content) {
  padding: 16px 18px 0;
  background: #f6f8fb;
}

:deep(.debt-order-dialog .p-dialog-footer) {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 18px 18px;
  border-top: 1px solid #e2e8f0;
  background: #fff;
}

.debt-order-picker {
  height: 560px;
  grid-template-columns: minmax(360px, 560px);
  justify-content: center;
  gap: 14px;
}

.debt-order-picker--expanded {
  grid-template-columns: minmax(360px, .82fr) minmax(0, 1.18fr);
  justify-content: stretch;
}

.debt-order-selected-pane,
.debt-order-source-pane {
  min-height: 0;
  gap: 10px;
}

.debt-order-selected-pane {
  padding: 12px;
  border: 1px solid #dbe4f0;
  border-radius: 10px;
  background: #fff;
}

.debt-order-source-pane {
  padding: 12px;
  border: 1px solid #dbe4f0;
  border-radius: 10px;
  background: #fff;
  box-shadow: none;
}

.debt-order-pane-header,
.debt-order-source-head {
  min-height: 50px;
  padding: 10px 12px;
  border-color: #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
  box-shadow: none;
}

.debt-order-pane-header > div,
.debt-order-source-head div {
  gap: 4px;
}

.debt-order-pane-header span,
.debt-order-source-head span {
  color: #64748b;
  font-size: 12px;
  font-weight: 800;
}

.debt-order-pane-header strong,
.debt-order-source-head strong {
  color: #0f172a;
  font-size: 14px;
  font-weight: 900;
}

.debt-order-pane-note {
  flex-shrink: 0;
  max-width: 170px;
  color: #64748b !important;
  font-size: 12px !important;
  font-weight: 700 !important;
  text-align: right;
}

.debt-order-panel-toggle {
  border-radius: 7px;
}

.debt-order-search {
  grid-template-columns: auto minmax(0, 1fr) 34px;
  min-height: 38px;
  padding: 0 10px;
  border: 1px solid #dbe4f0;
  border-radius: 8px;
  background: #fff;
}

.debt-order-search :deep(.p-inputtext) {
  height: 36px;
  border: 0;
  box-shadow: none;
  background: transparent;
  font-size: 13px;
}

.debt-order-selected-list,
.debt-order-list {
  flex: 1;
  min-height: 0;
  max-height: none;
  gap: 7px;
  overflow: auto;
  padding: 0 3px 2px 0;
}

.debt-order-selected-list {
  min-height: 0;
}

.debt-order-selected-item,
.debt-order-option {
  min-height: 64px;
  border-color: #e2e8f0;
  border-radius: 8px;
  box-shadow: none;
}

.debt-order-selected-item {
  grid-template-columns: minmax(0, 1fr) 128px 56px 24px;
  column-gap: 6px;
  padding-right: 8px;
  background: #fff;
}

.debt-order-option {
  grid-template-columns: 24px minmax(0, 1fr) 112px 76px;
  padding: 10px 11px;
  background: #fff;
}

.debt-order-option:hover {
  border-color: #cbd5e1;
  background: #f8fafc;
  box-shadow: none;
}

.debt-order-option.selected {
  border-color: #2563eb;
  background: #eff6ff;
  box-shadow: inset 3px 0 0 #2563eb;
}

.debt-order-option.disabled {
  background: #f8fafc;
  opacity: .78;
}

.debt-order-main strong {
  font-size: 13px;
  font-weight: 900;
}

.debt-order-option .debt-order-main {
  flex: 1 1 auto;
  min-width: 0;
}

.debt-order-main em {
  margin-top: 2px;
  color: #64748b;
  font-size: 12px;
  font-weight: 700;
}

.debt-order-meta {
  justify-self: end;
  gap: 5px;
  font-size: 12px;
}

.debt-order-meta strong {
  font-size: 13px;
  font-weight: 900;
}

.debt-order-amount,
.debt-order-total-amount {
  min-width: 92px;
  padding: 3px 8px;
  border-radius: 6px;
  font-weight: 900;
}

.debt-order-state-slot {
  width: 76px;
  gap: 5px;
}

.debt-order-state,
.debt-order-amount-tag {
  height: 22px;
  border-radius: 6px;
  font-size: 11px;
}

.debt-order-empty {
  flex: 1;
  min-height: 0;
  border-radius: 8px;
  background: #f8fafc;
}

.debt-order-empty--selected {
  min-height: 0;
}

.debt-order-sub {
  margin: 0 0 12px;
  color: #666;
  font-size: 12px;
  line-height: 1.5;
}

.debt-order-filters {
  display: flex;
  gap: 10px;
  align-items: flex-end;
  padding: 10px 12px;
  margin-bottom: 8px;
  border: 1px dashed #c8d6ea;
  border-radius: 6px;
  background: #f5f8fc;
}

.debt-order-filter {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.debt-order-filter label {
  color: #6b7280;
  font-size: 11px;
  font-weight: 500;
}

.debt-order-clear {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid #d1d5db;
  border-radius: 6px;
  background: #fff;
  color: #6b7280;
  cursor: pointer;
  font-size: 14px;
  transition: all .15s;
}

.debt-order-clear:hover {
  border-color: #bfdbfe;
  background: #f0f6ff;
  color: #2b5797;
}

.debt-order-picker {
  height: auto;
  display: block;
  padding: 0;
}

.debt-order-search {
  width: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  padding: 0 8px;
  border: 1px solid #d1d5db;
  border-radius: 6px;
  background: #fff;
}

.debt-order-search > i {
  color: #9ca3af;
  font-size: 14px;
}

.debt-order-search :deep(.p-inputtext) {
  height: 28px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  color: #0f172a;
  font-size: 12px;
}

.debt-order-count {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  color: #666;
  font-size: 11px;
}

.debt-order-count strong {
  color: var(--p-primary-600, #2b5797);
  font-weight: 800;
}

.debt-order-list {
  max-height: 360px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  padding: 0;
}

.debt-order-option {
  min-height: 58px;
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 8px 12px;
  border: 1px solid #d8dde5;
  border-radius: 4px;
  background: #fff;
  box-shadow: none;
  font-family: var(--font-sans);
  cursor: pointer;
  transition: background .12s, border-color .12s;
}

.debt-order-option:hover {
  border-color: #b0bbd0;
  background: #f0f3f7;
}

.debt-order-option.selected {
  border-color: var(--p-primary-500, #3b5998);
  background: color-mix(in srgb, var(--p-primary-500, #3b5998) 8%, white);
  box-shadow: none;
}

.debt-order-option.disabled {
  border-color: #e5e7eb;
  background: #f9fafb;
  opacity: .72;
}

.debt-order-check {
  width: 20px;
  height: 20px;
  border-radius: 5px;
  flex: 0 0 20px;
}

.debt-order-option.selected .debt-order-check {
  border-color: var(--p-primary-500, #3b5998);
  background: var(--p-primary-500, #3b5998);
  color: #fff;
}

.debt-order-main strong {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 13px;
  font-weight: 600;
  line-height: 17px;
}

.debt-order-main em {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 2px;
  color: #666;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 500;
  line-height: 15px;
}

.debt-order-option .debt-order-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.debt-order-meta {
  width: 96px;
  flex: 0 0 96px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 3px;
  color: #666;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 500;
  line-height: 14px;
}

.debt-order-meta strong {
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 12px;
  font-weight: 700;
  line-height: 16px;
}

.debt-order-amount,
.debt-order-total-amount {
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-weight: 800;
}

.debt-order-state-slot {
  width: 64px;
  flex: 0 0 64px;
  display: flex;
  justify-content: flex-end;
  align-items: flex-end;
}

.debt-order-state,
.debt-order-amount-tag {
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 8px;
  border-radius: 999px;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 700;
  line-height: 20px;
  white-space: nowrap;
}

.debt-order-empty {
  min-height: 120px;
  flex: none;
  flex-direction: column;
  gap: 6px;
  border: 0;
  background: transparent;
  color: #9ca3af;
  font-size: 12px;
  font-weight: 500;
}

:deep(.debt-order-dialog.p-dialog) {
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 20px 55px rgba(15, 23, 42, .2);
}

:deep(.debt-order-dialog .p-dialog-header) {
  padding: 16px 18px 12px;
  border-bottom: 1px solid #e5e9ef;
  background: #fff;
}

:deep(.debt-order-dialog .p-dialog-title) {
  color: #0d1c2e;
  font-size: 16px;
  font-weight: 800;
}

:deep(.debt-order-dialog .p-dialog-content) {
  padding: 14px 18px 16px;
  background: #fff;
}

:deep(.debt-order-dialog .p-dialog-footer) {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 18px;
  border-top: 1px solid #e5e9ef;
  background: #fff;
}

/* Linked sales orders: keep the current selection independently visible and removable. */
.debt-order-picker.debt-order-picker--expanded {
  height: min(620px, calc(100vh - 220px));
  display: grid;
  grid-template-columns: minmax(280px, .82fr) minmax(0, 1.18fr);
  gap: 14px;
  padding: 0;
}

.debt-order-selected-pane,
.debt-order-source-pane {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
}

.debt-order-source-pane {
  background: #f8fafc;
}

.debt-order-pane-header,
.debt-order-source-head {
  min-height: 46px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  background: #f8fafc;
  box-shadow: none;
}

.debt-order-pane-header > div,
.debt-order-source-head > div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.debt-order-pane-header span,
.debt-order-source-head span {
  color: #64748b;
  font-size: 11px;
  font-weight: 700;
}

.debt-order-pane-header strong,
.debt-order-source-head strong {
  color: #0f172a;
  font-size: 13px;
  font-weight: 800;
}

.debt-order-source-head > i {
  color: #2563eb;
  font-size: 18px;
}

.debt-order-panel-toggle {
  height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid #fecaca;
  border-radius: 6px;
  background: #fff;
  color: #be123c;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.debt-order-panel-toggle:hover {
  background: #fff1f2;
}

.debt-order-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
}

.debt-order-search {
  width: auto;
  flex: 1;
  min-width: 0;
  min-height: 34px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 7px;
  padding: 0 9px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background: #fff;
}

.debt-order-search > i {
  color: #94a3b8;
  font-size: 14px;
}

.debt-order-search :deep(.p-inputtext) {
  width: 100%;
  height: 32px;
  border: 0;
  box-shadow: none;
  background: transparent;
  color: #0f172a;
  font-size: 12px;
}

.debt-order-clear {
  width: 34px;
  height: 34px;
  flex: none;
  border-color: #cbd5e1;
}

.debt-order-count {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0;
  color: #64748b;
  font-size: 11px;
}

.debt-order-count strong {
  color: #1d4ed8;
}

.debt-order-selected-list,
.debt-order-list {
  flex: 1;
  min-height: 0;
  max-height: none;
  display: flex;
  flex-direction: column;
  gap: 7px;
  overflow: auto;
  padding: 1px 2px 2px 0;
}

.debt-order-selected-item,
.debt-order-option {
  min-height: 58px;
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  box-shadow: none;
}

.debt-order-selected-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto 26px;
  align-items: center;
  gap: 7px;
  padding: 9px 8px 9px 10px;
  background: #fff;
}

.debt-order-option {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 104px 68px;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  background: #fff;
  color: #334155;
  text-align: left;
  cursor: pointer;
}

.debt-order-option:hover {
  border-color: #bfdbfe;
  background: #eff6ff;
  box-shadow: none;
}

.debt-order-option.disabled {
  background: #f8fafc;
  color: #94a3b8;
  cursor: not-allowed;
}

.debt-order-check {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #bfdbfe;
  border-radius: 5px;
  background: #eff6ff;
  color: #1d4ed8;
  font-size: 13px;
}

.debt-order-option.disabled .debt-order-check {
  border-color: #e2e8f0;
  background: #f8fafc;
  color: #94a3b8;
}

.debt-order-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.debt-order-main strong {
  min-width: 0;
  overflow: hidden;
  color: #0f172a;
  font-size: 12.5px;
  font-weight: 800;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.debt-order-main em {
  min-width: 0;
  overflow: hidden;
  margin: 0;
  color: #64748b;
  font-size: 11px;
  font-style: normal;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.debt-order-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
  color: #64748b;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.debt-order-amount {
  min-width: 86px;
  padding: 3px 7px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 800;
  text-align: right;
  white-space: nowrap;
}

.debt-order-total-amount {
  min-width: auto;
  padding: 0;
  border: 0;
  background: transparent;
  font-style: normal;
  font-weight: 800;
}

.debt-order-state-slot {
  width: 68px;
  display: flex;
  justify-content: flex-end;
}

.debt-order-remove {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
}

.debt-order-remove:hover {
  border-color: #fecaca;
  background: #fff1f2;
  color: #be123c;
}

.debt-order-empty {
  flex: 1;
  min-height: 100px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px dashed #cbd5e1;
  border-radius: 7px;
  background: #f8fafc;
  color: #64748b;
  font-size: 12px;
  font-weight: 600;
}

@media (max-width: 760px) {
  .debt-order-picker.debt-order-picker--expanded {
    height: auto;
    max-height: none;
    grid-template-columns: minmax(0, 1fr);
  }

  .debt-order-selected-list {
    max-height: 180px;
  }

  .debt-order-list {
    min-height: 280px;
    max-height: 360px;
  }
}

.balance-display-option {
  height: 42px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border: 1px solid rgba(148, 163, 184, .28);
  border-radius: 8px;
  background: linear-gradient(180deg, #fff, #f8fafc);
  color: #334155;
  font-size: 12.5px;
  font-weight: 750;
  cursor: pointer;
  transition: all .12s ease;
}

.balance-display-option:hover {
  background: #f7fbff;
  border-color: rgba(37, 99, 235, .32);
}

.balance-display-option > i:first-child {
  color: #2563eb;
  font-size: 16px;
}

.balance-display-option > i:last-child {
  margin-left: auto;
  color: transparent;
  font-size: 15px;
}

.balance-display-option.active {
  border-color: rgba(37, 99, 235, .42);
  background: linear-gradient(135deg, rgba(219, 234, 254, .9), rgba(204, 251, 241, .68));
  color: #1d4ed8;
}

.balance-display-option.active > i:first-child {
  color: #2563eb;
}

.balance-display-option.active > i:last-child {
  color: #0f766e;
}

.balance-editor-tip {
  margin: 0 0 4px;
  padding: 9px 11px;
  border-radius: 8px;
  background: #fff7ed;
  border: 1px solid #fed7aa;
  color: #9a3412;
  font-size: 12px;
  line-height: 1.55;
}

.balance-row {
  display: grid;
  grid-template-columns: 130px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}

.balance-row span {
  color: #334155;
  font-size: 13px;
  font-weight: 800;
}

.balance-input,
.balance-input :deep(.p-inputnumber-input) {
  width: 100%;
}

.balance-input :deep(.p-inputnumber-input) {
  text-align: right;
}

/* ═══════════════════════════════════════════════════
   RESPONSIVE
═══════════════════════════════════════════════════ */
@media (max-width: 980px) {
  .account-page {
    padding: 16px;
    gap: 14px;
  }
.balance-strip {
    align-items: stretch;
    gap: 8px;
    flex-direction: column;
    justify-content: flex-start;
  }

  .balance-pills-wrap {
    gap: 8px;
  }

  .balance-action-group {
    justify-content: flex-start;
    flex-wrap: wrap;
  }

  .balance-pill,
  .balance-action-toggle,
  .balance-strip-config,
  .balance-empty-hint {
    height: 34px;
    padding-left: 12px;
    padding-right: 12px;
  }

  .control-bar {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .control-bar-left {
    border-right: 0;
    flex-wrap: wrap;
  }

  .action-group {
    flex-wrap: wrap;
    justify-content: flex-start;
  }

  .table-toolbar,
  .ledger-actionbar,
  .deposit-actionbar {
    padding-left: 12px;
    padding-right: 12px;
  }

  .ledger-actionbar {
    flex-direction: column;
    align-items: stretch;
  }

  .ledger-actionbar-left,
  .ledger-actionbar-right {
    flex-wrap: wrap;
  }

  .ledger-actionbar-right {
    justify-content: flex-start;
  }

  .ledger-actionbar-right .balance-strip {
    width: 100%;
  }

  .save-status-chip {
    width: auto;
    min-width: 0;
  }
.deposit-toolbar {
    align-items: stretch;
  }

  .deposit-toolbar-total {
    height: 34px;
    margin-left: 0;
    padding: 0 14px;
  }

  .deposit-toolbar-actions {
    flex-wrap: wrap;
    justify-content: flex-start;
  }

  .pm-search-box {
    width: 100%;
    flex-basis: 100%;
  }

  .deposit-status-filter {
    flex-wrap: wrap;
    width: 100%;
    height: auto;
    min-height: 34px;
  }

  .deposit-editor {
    gap: 12px;
  }

  .deposit-editor-grid,
  .deposit-editor-grid--primary {
    grid-template-columns: 1fr;
  }

  .deposit-field--amount,
  .deposit-field--wide {
    grid-column: auto;
    grid-row: auto;
  }

  .deposit-field--amount :deep(.p-inputnumber-input) {
    height: 32px;
    font-size: 12px;
  }

  .deposit-dialog-footer {
    align-items: stretch;
    flex-direction: column;
  }

  .deposit-dialog-footer > div {
    justify-content: flex-end;
  }

  .account-table :deep(.p-datatable-thead > tr > th),
  .account-table :deep(.p-datatable-tbody > tr > td) {
    padding-left: 14px;
    padding-right: 14px;
  }
}
</style>
