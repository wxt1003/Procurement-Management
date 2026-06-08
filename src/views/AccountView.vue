<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import Dialog from 'primevue/dialog'
import { getPaymentInitialBalanceStatus, getPaymentMethods, setPaymentInitialBalances } from '../services/settingsService'
import { getAccountEntries, getPaymentBalancesBeforeDate, saveAccountEntries } from '../services/accountService'
import type { AccountDirection, AccountEntry, AccountEntryDraft, AccountEntryType } from '../types'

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

const AUTO_SAVE_DELAY = 800
const ENTRY_TYPE_OPTIONS: AccountEntryType[] = ['费用', '单据号', '欠款入账', '其他']

const toast = useToast()
const selectedDate = ref(new Date())
const rows = ref<EntryRow[]>([])
const paymentMethods = ref<string[]>([])
const initialBalances = ref<Record<string, number>>({})
const inheritedBalances = ref<Record<string, number>>({})
const balanceDraft = ref<Record<string, number>>({})
const balanceDialogVisible = ref(false)
const balanceDisplayDialogVisible = ref(false)
const balanceSaving = ref(false)
const initialBalanceLocked = ref(false)
const loading = ref(false)
const saving = ref(false)
const saveError = ref('')
const lastSavedAt = ref<Date | null>(null)
const activeDate = ref(dateToIso(selectedDate.value))
const savedSnapshot = ref('')
const groupByPaymentMethod = ref(false)
const collapsedPaymentGroups = ref<string[]>([])
let tempId = 1
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let suppressAutoSave = false
let saveAgainAfterCurrent = false

const paymentOptions = computed(() => paymentMethods.value.map(method => ({ label: method, value: method })))
const entryTypeOptions = computed(() => ENTRY_TYPE_OPTIONS.map(type => ({ label: type, value: type })))
const tableRows = computed<TableRow[]>(() => [
  ...(groupByPaymentMethod.value ? buildGroupedRows() : rows.value),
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
const currentSnapshot = computed(() => serializeRows(activeDate.value))
const hasPendingChanges = computed(() => currentSnapshot.value !== savedSnapshot.value)
const visibleBalanceMethods = ref<string[]>([])
const saveStatusText = computed(() => {
  if (loading.value) return '加载中...'
  if (saving.value) return '自动保存中...'
  if (saveError.value) return '自动保存失败，已保留未保存修改'
  if (hasPendingChanges.value) return '有未保存修改'
  if (lastSavedAt.value) {
    const hh = String(lastSavedAt.value.getHours()).padStart(2, '0')
    const mm = String(lastSavedAt.value.getMinutes()).padStart(2, '0')
    return `已自动保存 ${hh}:${mm}`
  }
  return '已就绪'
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

function dateToIso(date: Date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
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

function isMeaningfulRow(row: EntryRow) {
  return row.subject.trim() || Number(row.amount || 0) !== 0 || row.remark.trim()
}

function paymentGroupName(row: EntryRow) {
  return row.paymentMethod || '未选择支付方式'
}

function paymentMethodIcon(method: string) {
  if (/微信|wechat/i.test(method)) return 'ti ti-brand-wechat'
  if (/支付宝|alipay/i.test(method)) return 'ti ti-scan'
  if (/现金|cash/i.test(method)) return 'ti ti-cash'
  if (/银行|银行卡|bank/i.test(method)) return 'ti ti-credit-card'
  return 'ti ti-wallet'
}

function paymentMethodPillStyle(method: string) {
  const namedColors = [
    { pattern: /微信|wechat/i, color: { bg: '#effaf5', border: '#bbf7d0', text: '#166534', icon: '#047857' } },
    { pattern: /现金|cash/i, color: { bg: '#fff7ed', border: '#fed7aa', text: '#9a3412', icon: '#c2410c' } },
    { pattern: /支付宝|alipay/i, color: { bg: '#eef6ff', border: '#bfdbfe', text: '#075985', icon: '#0369a1' } },
    { pattern: /银行|银行卡|bank/i, color: { bg: '#f7f3ff', border: '#ddd6fe', text: '#5b21b6', icon: '#7c3aed' } },
  ]
  const palette = [
    { bg: '#eef6ff', border: '#bfdbfe', text: '#075985', icon: '#0369a1' },
    { bg: '#effaf5', border: '#bbf7d0', text: '#166534', icon: '#047857' },
    { bg: '#fff7ed', border: '#fed7aa', text: '#9a3412', icon: '#c2410c' },
    { bg: '#f7f3ff', border: '#ddd6fe', text: '#5b21b6', icon: '#7c3aed' },
    { bg: '#fdf2f8', border: '#fbcfe8', text: '#9d174d', icon: '#db2777' },
    { bg: '#f0fdfa', border: '#99f6e4', text: '#115e59', icon: '#0f766e' },
  ]
  const namedColor = namedColors.find(item => item.pattern.test(method))?.color
  const hash = Array.from(method).reduce((sum, char) => ((sum << 5) - sum + char.charCodeAt(0)) >>> 0, 0)
  const color = namedColor ?? palette[hash % palette.length]
  return {
    '--method-pill-bg': color.bg,
    '--method-pill-border': color.border,
    '--method-pill-text': color.text,
    '--method-pill-icon': color.icon,
  }
}

function entryTypeIcon(type: AccountEntryType | string) {
  if (type === '费用') return 'ti ti-receipt-2'
  if (type === '单据号') return 'ti ti-file-barcode'
  if (type === '欠款入账') return 'ti ti-cash-banknote'
  return 'ti ti-dots'
}

function entryTypePillStyle(type: AccountEntryType | string) {
  const palette: Record<string, { bg: string, border: string, text: string, icon: string }> = {
    费用: { bg: '#fff7ed', border: '#fed7aa', text: '#9a3412', icon: '#c2410c' },
    单据号: { bg: '#eef6ff', border: '#bfdbfe', text: '#075985', icon: '#0369a1' },
    欠款入账: { bg: '#effaf5', border: '#bbf7d0', text: '#166534', icon: '#047857' },
    其他: { bg: '#f8fafc', border: '#cbd5e1', text: '#475569', icon: '#64748b' },
  }
  const color = palette[type] ?? palette.其他
  return {
    '--method-pill-bg': color.bg,
    '--method-pill-border': color.border,
    '--method-pill-text': color.text,
    '--method-pill-icon': color.icon,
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

function normalizeRow(row: EntryRow, date: string): AccountEntryDraft {
  return {
    id: typeof row.id === 'number' ? row.id : undefined,
    date,
    direction: (Number(row.amount || 0) >= 0 ? 'INCOME' : 'EXPENSE') as AccountDirection,
    entryType: row.entryType ?? '费用',
    subject: row.subject,
    paymentMethod: row.paymentMethod,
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
    entryType: row.entryType ?? '费用',
    subject: row.subject,
    paymentMethod: row.paymentMethod,
    amount: row.amount,
    remark: row.remark,
  }))
}

function replaceRows(nextRows: EntryRow[], date: string, markSaved: boolean) {
  suppressAutoSave = true
  activeDate.value = date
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
  } catch (e: any) {
    saveError.value = e?.message || String(e)
    toast.add({ severity: 'error', summary: '自动保存失败', detail: saveError.value, life: 4000 })
    throw e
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
  return index >= 0 ? index + 1 : ''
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
  rows.value.push(newRow())
  scheduleAutoSave()
}

function removeRow(row: EntryRow) {
  rows.value = rows.value.filter(item => item.id !== row.id)
  ensureBlankRow()
  scheduleAutoSave()
}

async function saveDay() {
  try {
    await flushAutoSave()
    toast.add({ severity: 'success', summary: '已保存当天流水', detail: `${activeDate.value} · ${validRows.value.length} 条`, life: 2200 })
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 4000 })
  }
}

async function resetDay() {
  await flushAutoSave()
  await loadDay()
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
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 4000 })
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
    subject: '.subject-control input, input.subject-control',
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
  window.addEventListener('beforeunload', handleBeforeUnload)
})

onBeforeUnmount(() => {
  cancelAutoSave()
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
</script>

<template>
  <div class="account-page">
    <section class="summary-bar">
      <div class="summary-metrics">
        <article class="metric-card metric-income">
          <span>今日总收入（Daily Income）</span>
          <strong>¥ {{ formatMoney(incomeTotal) }}</strong>
          <i class="ti ti-trending-up"></i>
        </article>
        <article class="metric-card metric-expense">
          <span>今日总支出（Daily Expense）</span>
          <strong>¥ {{ formatMoney(expenseTotal) }}</strong>
          <i class="ti ti-trending-down"></i>
        </article>
        <article class="metric-card metric-balance">
          <span>今日结余（Daily Balance）</span>
          <strong :class="balance >= 0 ? 'income' : 'expense'">¥ {{ formatMoney(balance) }}</strong>
          <i class="ti ti-scale"></i>
        </article>
        <article class="metric-card metric-count">
          <span>今日流水数（Valid Entrise）</span>
          <strong>{{ formatNumber(validRows.length) }}</strong>
          <i class="ti ti-list-check"></i>
        </article>
      </div>

      <!-- Redesigned control bar -->
      <div class="control-bar">
        <!-- Left: date + row count + save status -->
        <div class="control-bar-left">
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
          <div class="meta-chips">
            <span class="meta-chip">
              <i class="ti ti-rows"></i>
              {{ formatNumber(rows.length) }} 行
            </span>
            <span class="meta-chip save-chip" :class="{ 'save-chip--error': saveError, 'save-chip--saving': saving && !saveError }">
              <i :class="saveError ? 'ti ti-alert-triangle' : saving ? 'ti ti-cloud-upload' : 'ti ti-circle-check'"></i>
              {{ saveStatusText }}
            </span>
          </div>
        </div>

        <!-- Center: payment method balances -->
        <div class="balance-strip">
          <span class="balance-strip-label">
            <i class="ti ti-wallet"></i>
            余额
          </span>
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
                ¥{{ formatMoney(item.balance) }}
              </strong>
            </article>
            <span v-if="!displayedMethodBalances.length" class="balance-empty-hint">
              <i class="ti ti-eye-off"></i>
              未选择显示项
            </span>
          </div>
        </div>

        <!-- Right: action buttons -->
        <div class="action-group">
          <button type="button" class="action-btn" @click="balanceDisplayDialogVisible = true">
            <i class="ti ti-adjustments-horizontal"></i>
            <span>显示设置</span>
          </button>
          <button
            type="button"
            class="action-btn"
            :class="{ 'action-btn--disabled': initialBalanceLocked }"
            :disabled="initialBalanceLocked"
            @click="openBalanceDialog"
          >
            <i class="ti ti-coins"></i>
            <span>{{ initialBalanceLocked ? '初始已设' : '设置初始' }}</span>
          </button>
          <div class="action-divider"></div>
          <button type="button" class="action-btn" :disabled="loading || saving" @click="resetDay">
            <i class="ti ti-refresh"></i>
            <span>重新加载</span>
          </button>
          <button type="button" class="action-btn action-btn--primary" :disabled="saving" @click="saveDay">
            <i :class="saving ? 'ti ti-loader-2 spin' : 'ti ti-device-floppy'"></i>
            <span>立即保存</span>
          </button>
        </div>
      </div>
    </section>

    <section class="table-card">
      <!-- Table header toolbar -->
      <div class="table-toolbar">
        <div class="table-toolbar-left">
          <i class="ti ti-table-options table-toolbar-icon"></i>
          <span class="table-toolbar-title">流水明细</span>
        </div>
        <div class="table-toolbar-right">
          <button
            type="button"
            class="group-toggle-btn"
            :class="{ 'group-toggle-btn--active': groupByPaymentMethod }"
            :aria-label="groupByPaymentMethod ? '取消按支付方式分组' : '按支付方式分组'"
            @click="groupByPaymentMethod = !groupByPaymentMethod"
          >
            <i class="ti ti-layout-grid"></i>
            <span>{{ groupByPaymentMethod ? '取消分组' : '按支付分组' }}</span>
          </button>
        </div>
      </div>

      <DataTable
        :value="tableRows"
        :loading="loading"
        data-key="id"
        scrollable
        scroll-height="flex"
        :row-class="(data: TableRow) => {
          if (isAddRowEntry(data)) return 'row-add-entry'
          if (isPaymentGroupEntry(data)) return 'row-payment-group'
          return {
              'row-income': Number(data.amount || 0) > 0,
              'row-expense': Number(data.amount || 0) < 0,
              'row-neutral': Number(data.amount || 0) === 0,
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

        <Column header="#" style="width:52px">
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
                <span class="payment-group-method-pill" :style="paymentMethodPillStyle(data.paymentMethod)">
                  <i :class="paymentMethodIcon(data.paymentMethod)"></i>
                  <strong>{{ data.paymentMethod }}</strong>
                </span>
                <span class="payment-group-count">{{ formatNumber(data.count) }} 条</span>
              </div>
              <em class="payment-group-subtotal" :class="data.total >= 0 ? 'val-income' : 'val-expense'">
                小计 ¥{{ formatMoney(data.total) }}
              </em>
            </div>
            <button v-if="isAddRowEntry(data)" type="button" class="add-row-strip" @click="addRow">
              <i class="ti ti-plus"></i>
              <span>点击继续添加</span>
            </button>
            <template v-else-if="!isPaymentGroupEntry(data)">
              <span class="row-number">{{ rowNumber(data) }}</span>
            </template>
          </template>
        </Column>
        <Column style="width:132px">
          <template #header>
            <span>类型</span>
          </template>
          <template #body="{ data }">
            <Select
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              v-model="data.entryType"
              :options="entryTypeOptions"
              option-label="label"
              option-value="value"
              class="cell-control payment-control entry-type-control"
              placeholder="选择类型"
              @keydown.enter="handleEntryTypeEnter"
            >
              <template #value="{ value, placeholder }">
                <span v-if="value" class="payment-method-pill entry-type-pill" :style="entryTypePillStyle(value)">
                  <i :class="entryTypeIcon(value)"></i>
                  <span>{{ value }}</span>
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
          </template>
        </Column>
        <Column header="科目" style="min-width:240px">
          <template #body="{ data }">
            <InputText
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              v-model="data.subject"
              class="cell-control subject-control"
              placeholder="输入科目名称"
              @keydown.enter.prevent="focusEntryCell($event, 'payment')"
            />
          </template>
        </Column>
        <Column style="width:160px">
          <template #header>
            <span>支付方式</span>
          </template>
          <template #body="{ data }">
            <Select
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              v-model="data.paymentMethod"
              :options="paymentOptions"
              option-label="label"
              option-value="value"
              class="cell-control payment-control"
              placeholder="选择方式"
              @keydown.enter="handlePaymentEnter"
            >
              <template #value="{ value, placeholder }">
                <span v-if="value" class="payment-method-pill" :style="paymentMethodPillStyle(value)">
                  <i :class="paymentMethodIcon(value)"></i>
                  <span>{{ value }}</span>
                </span>
                <span v-else class="payment-placeholder">{{ placeholder }}</span>
              </template>
              <template #option="{ option }">
                <span class="payment-method-pill payment-method-pill-option" :style="paymentMethodPillStyle(option.value)">
                  <i :class="paymentMethodIcon(option.value)"></i>
                  <span>{{ option.label }}</span>
                </span>
              </template>
            </Select>
          </template>
        </Column>
        <Column header="金额" style="width:150px">
          <template #body="{ data }">
            <InputNumber
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              v-model="data.amount"
              mode="decimal"
              locale="zh-CN"
              :use-grouping="true"
              :min-fraction-digits="2"
              :max-fraction-digits="2"
              inputmode="decimal"
              class="cell-control amount-control"
              :class="amountClass(data)"
              @focus="handleAmountFocus"
              @keydown.enter.prevent="focusRowRemark"
              @mouseup.prevent
            />
          </template>
        </Column>
        <Column header="备注" style="min-width:200px">
          <template #body="{ data }">
            <InputText
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              v-model="data.remark"
              class="cell-control remark-control"
              placeholder="可选备注"
              @keydown.enter.prevent="focusEntryCell($event, 'next-subject')"
            />
          </template>
        </Column>
        <Column style="width:52px" body-style="text-align:center">
          <template #header>
            <span class="col-header-center">删除</span>
          </template>
          <template #body="{ data }">
            <button
              v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
              type="button"
              class="delete-row-btn"
              aria-label="删除行"
              @click="removeRow(data)"
            >
              <i class="ti ti-x"></i>
            </button>
          </template>
        </Column>
      </DataTable>
    </section>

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
  gap: 12px;
  padding: 16px 18px;
  background:
    linear-gradient(135deg, rgba(20, 184, 166, .12) 0%, transparent 28%),
    linear-gradient(315deg, rgba(37, 99, 235, .14) 0%, transparent 32%),
    #eef2f7;
  color: #1c1f21;
}

/* ═══════════════════════════════════════════════════
   SUMMARY BAR (kept as transparent wrapper)
═══════════════════════════════════════════════════ */
.summary-bar {
  display: grid;
  grid-template-columns: 1fr;
  gap: 10px;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  flex-shrink: 0;
}

/* ═══════════════════════════════════════════════════
   SUMMARY METRICS (kept exactly as-is per request)
═══════════════════════════════════════════════════ */
.summary-metrics {
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.metric-card {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "label icon"
    "value icon";
  align-items: center;
  column-gap: 12px;
  padding: 16px 18px;
  border: 1px solid #e2e8f0;
  border-left: 4px solid #94a3b8;
  border-radius: 4px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .05);
  transition: box-shadow .18s ease;
}

.metric-card:hover {
  box-shadow: 0 6px 12px rgba(15, 23, 42, .12);
}

.metric-card span {
  grid-area: label;
  min-width: 0;
  margin-bottom: 6px;
  color: #0f2747;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .04em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metric-card strong {
  grid-area: value;
  min-width: 0;
  margin-top: 0;
  color: #0f172a;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 17px;
  line-height: 1.2;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-text-stroke: .3px currentColor;
}

.metric-card > i {
  grid-area: icon;
  font-size: 30px;
  opacity: .18;
}

.metric-income { border-left-color: #047857; }
.metric-expense { border-left-color: #c62828; }
.metric-balance { border-left-color: #0369a1; }
.metric-count { border-left-color: #3b5998; }

.metric-income strong,
.metric-income > i { color: #047857; }
.metric-expense strong,
.metric-expense > i { color: #c62828; }
.metric-balance strong,
.metric-balance > i { color: #0369a1; }
.metric-count > i { color: #3b5998; }

/* ═══════════════════════════════════════════════════
   CONTROL BAR
═══════════════════════════════════════════════════ */
.control-bar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0;
  padding: 0;
  border: 1px solid rgba(30, 64, 175, .16);
  border-radius: 8px;
  background:
    linear-gradient(135deg, rgba(255, 255, 255, .96), rgba(248, 251, 255, .9)),
    radial-gradient(circle at 12% 0%, rgba(20, 184, 166, .16), transparent 30%),
    radial-gradient(circle at 85% 100%, rgba(37, 99, 235, .13), transparent 34%);
  box-shadow: 0 16px 38px rgba(31, 41, 55, .1), inset 0 1px 0 rgba(255, 255, 255, .86);
  overflow: hidden;
  flex-shrink: 0;
}

.control-bar::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(90deg, rgba(14, 165, 233, .28), transparent 18%, transparent 82%, rgba(20, 184, 166, .22));
  opacity: .45;
}

.control-bar-left {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  border-right: 1px solid rgba(148, 163, 184, .24);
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
  width: 148px;
}

.grid-date-picker :deep(.p-inputtext) {
  height: 32px;
  padding-left: 28px;
  font-size: 12.5px;
  font-weight: 800;
  border-color: rgba(37, 99, 235, .22);
  border-radius: 6px;
  background: rgba(255, 255, 255, .88);
  color: #0f172a;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .9);
}

.grid-date-picker :deep(.p-inputtext:focus) {
  border-color: #2563eb;
  background: #fff;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, .14);
}

.grid-date-picker :deep(.p-datepicker-input-icon-container) {
  display: none;
}

.meta-chips {
  display: flex;
  align-items: center;
  gap: 6px;
}

.meta-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border: 1px solid rgba(148, 163, 184, .18);
  border-radius: 999px;
  background: rgba(255, 255, 255, .7);
  color: #475569;
  font-size: 11.5px;
  font-weight: 750;
  white-space: nowrap;
  user-select: none;
}

.meta-chip i {
  font-size: 13px;
  color: #64748b;
}

.save-chip {
  background: rgba(219, 234, 254, .7);
  color: #1d4ed8;
}

.save-chip i { color: #3b82f6; }

.save-chip--error {
  background: rgba(255, 241, 242, .86);
  color: #be123c;
}

.save-chip--error i { color: #e11d48; }

.save-chip--saving i {
  animation: spin .9s linear infinite;
}

.balance-strip {
  position: relative;
  z-index: 1;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 14px;
  border-right: 1px solid rgba(148, 163, 184, .24);
  overflow: hidden;
}

.balance-strip-label {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #64748b;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0;
  text-transform: uppercase;
  padding-right: 10px;
  border-right: 1px solid rgba(148, 163, 184, .28);
}

.balance-strip-label i {
  font-size: 13px;
  color: #0f766e;
}

.balance-pills-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}

.balance-pills-wrap::-webkit-scrollbar { display: none; }

.balance-pill {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px 0 8px;
  border: 1px solid var(--method-pill-border, #dde2eb);
  border-radius: 999px;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, .82), rgba(255, 255, 255, .48)),
    var(--method-pill-bg, #f1f4fa);
  color: var(--method-pill-text, #0f2747);
  box-shadow: none;
  transition: transform .12s ease, box-shadow .12s ease, border-color .12s ease;
}

.balance-pill:hover {
  border-color: var(--method-pill-icon, #2563eb);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .62);
}

.balance-pill i {
  flex-shrink: 0;
  color: var(--method-pill-icon, #005f99);
  font-size: 13px;
}

.balance-pill-name {
  font-size: 11.5px;
  font-weight: 650;
  color: inherit;
  opacity: .75;
  white-space: nowrap;
}

.balance-pill-value {
  font-size: 12px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  -webkit-text-stroke: .3px currentColor;
  white-space: nowrap;
}

.val-income { color: #047857; }
.val-expense { color: #be123c; }

.balance-empty-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #b0bec5;
  font-size: 12px;
  font-weight: 600;
  user-select: none;
}

.balance-empty-hint i { font-size: 14px; }

.action-group {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px 10px;
  flex-shrink: 0;
}

.action-divider {
  width: 1px;
  height: 20px;
  background: rgba(148, 163, 184, .32);
  margin: 0 4px;
  flex-shrink: 0;
}

.action-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid rgba(148, 163, 184, .16);
  border-radius: 6px;
  background: rgba(255, 255, 255, .48);
  color: #334155;
  font-size: 12px;
  font-weight: 750;
  cursor: pointer;
  white-space: nowrap;
  transition: background .12s ease, border-color .12s ease, color .12s ease;
}

.action-btn i {
  font-size: 14px;
  color: #64748b;
  transition: color .12s ease;
}

.action-btn:hover {
  background: #fff;
  border-color: rgba(37, 99, 235, .28);
  color: #0f172a;
}

.action-btn:hover i { color: #2563eb; }

.action-btn--disabled,
.action-btn:disabled {
  opacity: .45;
  cursor: not-allowed;
}

.action-btn--primary {
  background: linear-gradient(135deg, #2563eb, #0f766e);
  border-color: rgba(255, 255, 255, .16);
  color: #fff;
  box-shadow: 0 10px 18px rgba(37, 99, 235, .24);
}

.action-btn--primary i { color: rgba(255,255,255,.85); }

.action-btn--primary:hover {
  background: linear-gradient(135deg, #1d4ed8, #0d9488);
  border-color: rgba(255, 255, 255, .32);
  color: #fff;
}

.action-btn--primary:hover i { color: #fff; }

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* ═══════════════════════════════════════════════════
   TABLE CARD  (redesigned)
═══════════════════════════════════════════════════ */
.table-card {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(30, 64, 175, .14);
  border-radius: 8px;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, .98), rgba(248, 250, 252, .98)),
    #fff;
  box-shadow: 0 18px 44px rgba(15, 23, 42, .11);
}

.table-card::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 2px;
  background: linear-gradient(90deg, #2563eb, #14b8a6, #f97316);
  opacity: .86;
  z-index: 2;
}

.table-toolbar {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 16px;
  height: 44px;
  border-bottom: 1px solid rgba(148, 163, 184, .2);
  background:
    linear-gradient(90deg, rgba(239, 246, 255, .9), rgba(240, 253, 250, .72)),
    #f8fafc;
  flex-shrink: 0;
}

.table-toolbar-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.table-toolbar-icon {
  font-size: 16px;
  color: #2563eb;
}

.table-toolbar-title {
  font-size: 13px;
  font-weight: 800;
  color: #0f172a;
  letter-spacing: 0;
}

.table-toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.group-toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 11px;
  border: 1px solid rgba(148, 163, 184, .28);
  border-radius: 999px;
  background: rgba(255, 255, 255, .72);
  color: #334155;
  font-size: 11.5px;
  font-weight: 750;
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
}

.account-table :deep(.p-datatable-table-container) {
  background: #fff;
}

.account-table :deep(.p-datatable-thead > tr > th) {
  height: 36px;
  padding: 0 14px;
  border-color: #dbe4f0;
  border-right: 0;
  background: linear-gradient(180deg, #f8fafc, #eef4fb);
  color: #475569;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0;
  text-transform: uppercase;
  box-shadow: inset 0 -1px 0 rgba(15, 23, 42, .04);
}

.col-header-center { display: block; text-align: center; }

.account-table :deep(.p-datatable-tbody > tr > td) {
  height: 44px;
  padding: 5px 14px;
  border-color: #e5edf6;
  border-right: 0;
  vertical-align: middle;
  background: #fff;
  transition: background .12s ease, box-shadow .12s ease;
}

.account-table :deep(.p-datatable-tbody > tr:hover > td) {
  background: #f7fbff;
  box-shadow: inset 0 1px 0 rgba(37, 99, 235, .05), inset 0 -1px 0 rgba(37, 99, 235, .05);
}

.account-table :deep(.p-datatable-tbody > tr:nth-child(even) > td) {
  background: #fbfdff;
}

.account-table :deep(.p-datatable-tbody > tr:nth-child(even):hover > td) {
  background: #f7fbff;
}

.account-table :deep(.p-datatable-tbody > tr.row-income > td:first-child) {
  border-left: 3px solid #14b8a6;
}

.account-table :deep(.p-datatable-tbody > tr.row-expense > td:first-child) {
  border-left: 3px solid #f43f5e;
}

.account-table :deep(.p-datatable-tbody > tr.row-neutral > td:first-child) {
  border-left: 3px solid #cbd5e1;
}

.row-number {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 22px;
  border-radius: 999px;
  background: #f1f5f9;
  text-align: center;
  color: #64748b;
  font-size: 11px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.account-table :deep(.p-datatable-tbody > tr.row-payment-group) {
  position: relative;
}

.account-table :deep(.p-datatable-tbody > tr.row-payment-group > td) {
  height: 38px;
  padding: 0;
  border-color: rgba(37, 99, 235, .18);
  border-right: 0;
  background:
    linear-gradient(90deg, rgba(219, 234, 254, .95), rgba(204, 251, 241, .62)),
    #eff6ff;
}

.account-table :deep(.p-datatable-tbody > tr.row-payment-group > td:first-child) {
  border-left: 0;
}

.payment-group-strip {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 16px;
  font-size: 12px;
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
  border: 1px solid transparent;
  border-radius: 999px;
  background: rgba(255, 255, 255, .62);
  color: #2563eb;
  cursor: pointer;
  transition: all .1s ease;
}

.payment-group-toggle:hover {
  border-color: rgba(37, 99, 235, .28);
  background: #fff;
}

.payment-group-toggle i { font-size: 13px; }

.payment-group-method-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--method-pill-border, #dde2eb);
  border-radius: 999px;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, .8), rgba(255, 255, 255, .45)),
    var(--method-pill-bg, #f1f4fa);
  color: var(--method-pill-text, #0f2747);
}

.payment-group-method-pill i {
  font-size: 12px;
  color: var(--method-pill-icon, #005f99);
}

.payment-group-method-pill strong {
  font-size: 11.5px;
  font-weight: 750;
  color: inherit;
}

.payment-group-count {
  font-size: 11.5px;
  font-weight: 700;
  color: #64748b;
}

.payment-group-subtotal {
  flex-shrink: 0;
  font-style: normal;
  font-size: 12px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  -webkit-text-stroke: .25px currentColor;
}

.account-table :deep(.p-datatable-tbody > tr.row-add-entry) {
  position: relative;
}

.account-table :deep(.p-datatable-tbody > tr.row-add-entry > td) {
  height: 46px;
  padding: 0;
  border-color: #dbeafe;
  border-right: 0;
  background: linear-gradient(180deg, #fff, #f8fbff);
}

.account-table :deep(.p-datatable-tbody > tr.row-add-entry > td:first-child) {
  border-left: 0;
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
  font-size: 12px;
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
  font-size: 12.5px;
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

.amount-control :deep(.p-inputnumber-input) {
  width: 100%;
  height: 30px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  box-shadow: none;
  text-align: right;
  font-size: 13px;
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
  font-size: 12px;
  font-weight: 800;
  line-height: 16px;
}

.payment-method-pill i {
  flex-shrink: 0;
  color: var(--method-pill-icon, #005f99);
  font-size: 12px;
}

.payment-method-pill span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.payment-method-pill-option {
  width: 100%;
  justify-content: flex-start;
}

.payment-placeholder {
  color: #94a3b8;
  font-size: 12px;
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

.delete-row-btn:hover {
  border-color: #fecdd3;
  background: #fff1f2;
  color: #be123c;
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
  .summary-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .metric-card { padding: 13px 14px; }

  .control-bar {
    flex-direction: column;
    align-items: stretch;
    gap: 0;
  }

  .control-bar-left {
    border-right: 0;
    border-bottom: 1px solid #eaeff7;
    flex-wrap: wrap;
  }

  .balance-strip {
    border-right: 0;
    border-bottom: 1px solid #eaeff7;
  }

  .action-group {
    flex-wrap: wrap;
    padding: 8px 10px;
  }
}
</style>
