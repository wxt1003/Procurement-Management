<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import type { ToastMessageOptions } from 'primevue/toast'
import { useConfirm } from 'primevue/useconfirm'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Menu from 'primevue/menu'
import {
  getLedgers, getLedgerTransactions, createCustomer, createLedger, createDebtTransaction, updateDebtTransaction,
  deleteDebtTransaction, archiveLedger, debtOrderNoExists,
} from '../../services/debtService'
import { getDeposit, getDeposits, updateDeposit } from '../../services/depositService'
import LedgerFormModal from '../../components/debt/LedgerFormModal.vue'
import DebtTxFormModal from '../../components/debt/DebtTxFormModal.vue'
import LedgerKpiRow from '../../components/debt/LedgerKpiRow.vue'
import LedgerPrintSheets from '../../components/debt/LedgerPrintSheets.vue'
import QuickLedgerDialog from '../../components/debt/QuickLedgerDialog.vue'
import LedgerDepositPickerDialog from '../../components/debt/LedgerDepositPickerDialog.vue'
import type { QuickLedgerDraft } from '../../components/debt/QuickLedgerDialog.vue'
import { errMsg } from '../../utils/errors'
import type { Ledger, LedgerStatus, DebtTransaction, DebtTxType, CreateLedgerDto, CreateDebtTxDto, CustomerType, DepositRecord } from '../../types'

const route   = useRoute()
const toast   = useToast()
const LEDGER_TOAST_LIFE = 3000
function showToast(message: ToastMessageOptions) {
  toast.add({ ...message, life: LEDGER_TOAST_LIFE })
}
const confirm = useConfirm()

const ledgers = ref<Ledger[]>([])
const loading = ref(false)
const filters = ref<{ status: LedgerStatus | ''; type: CustomerType | ''; search: string }>({ status: 'ACTIVE', type: '', search: '' })
const hideSettledActiveLedgers = ref(true)
type SortMode = 'lastTxDesc' | 'lastTxAsc' | 'amountDesc' | 'amountAsc' | 'createdDesc' | 'createdAsc'
const sortMode = ref<SortMode>('lastTxDesc')

const TYPE_OPTIONS = [
  { label: '全部', value: '' as const },
  { label: '公司', value: 'COMPANY' as const },
  { label: '个人', value: 'INDIVIDUAL' as const },
  { label: '零售', value: 'RETAIL' as const },
]
const SORT_OPTIONS = [
  { label: '最后流水最新', value: 'lastTxDesc' as const },
  { label: '最后流水最早', value: 'lastTxAsc' as const },
  { label: '金额由大到小', value: 'amountDesc' as const },
  { label: '金额由小到大', value: 'amountAsc' as const },
  { label: '建档时间最新', value: 'createdDesc' as const },
  { label: '建档时间最早', value: 'createdAsc' as const },
]

function compareDate(a: string, b: string, desc: boolean) {
  const result = (a || '').localeCompare(b || '')
  return desc ? -result : result
}

const filtered = computed(() => {
  const q = filters.value.search.trim().toLowerCase()
  const rows = ledgers.value.filter(l => {
    if (filters.value.status && l.status !== filters.value.status) return false
    if (filters.value.type   && l.type   !== filters.value.type)   return false
    if (hideSettledActiveLedgers.value && l.status !== 'ARCHIVED' && isSettledAmount(l.total)) return false
    if (!q) return true
    return l.address.toLowerCase().includes(q)
        || l.customer.toLowerCase().includes(q)
        || (l.phone || '').includes(q)
        || (l.recipient || '').toLowerCase().includes(q)
        || (l.recipientPhone || '').includes(q)
  })
  return rows.slice().sort((a, b) => {
    switch (sortMode.value) {
      case 'lastTxAsc':
        return compareDate(a.lastTx, b.lastTx, false) || compareDate(a.createdAt, b.createdAt, true)
      case 'amountDesc':
        return Math.abs(b.total) - Math.abs(a.total) || compareDate(a.lastTx, b.lastTx, true)
      case 'amountAsc':
        return Math.abs(a.total) - Math.abs(b.total) || compareDate(a.lastTx, b.lastTx, true)
      case 'createdDesc':
        return compareDate(a.createdAt, b.createdAt, true) || compareDate(a.lastTx, b.lastTx, true)
      case 'createdAsc':
        return compareDate(a.createdAt, b.createdAt, false) || compareDate(a.lastTx, b.lastTx, true)
      case 'lastTxDesc':
      default:
        return compareDate(a.lastTx, b.lastTx, true) || compareDate(a.createdAt, b.createdAt, true)
    }
  })
})

async function load() {
  loading.value = true
  try {
    ledgers.value = await getLedgers()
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

// ── Inline pane ─────────────────────────────────────────────────────────
const inlineLedger = ref<Ledger | null>(null)
const inlineTx     = ref<DebtTransaction[]>([])

async function openInline(l: Ledger) {
  inlineLedger.value = l
  inlineTx.value = await getLedgerTransactions(l.id)
}
function closeInline() {
  inlineLedger.value = null
  inlineTx.value = []
}

const inlineAccDebt = computed(() => inlineTx.value.filter(t => t.type === 'DEBT').reduce((s, t) => s + t.amount, 0))
const inlineAccPaid = computed(() => inlineTx.value.filter(t => t.type === 'PAYMENT').reduce((s, t) => s + t.amount, 0))
const totalReceivable = computed(() => ledgers.value.reduce((s, l) => s + l.total, 0))
const debtLedgerCount = computed(() => ledgers.value.filter(l => l.total > 0 && l.status === 'ACTIVE').length)
const activeLedgerCount = computed(() => ledgers.value.filter(l => l.status === 'ACTIVE').length)
const creditLedgerCount = computed(() => ledgers.value.filter(l => l.total < 0).length)
const totalTxCount = computed(() => ledgers.value.reduce((s, l) => s + l.txCount, 0))
const debtSummaryRows = computed(() => {
  return ledgers.value
    .filter(l => l.status === 'ACTIVE' && l.total > 0)
    .slice()
    .sort((a, b) => b.total - a.total || a.address.localeCompare(b.address))
})
const debtSummaryTotal = computed(() => debtSummaryRows.value.reduce((s, l) => s + l.total, 0))
const debtSummaryTxCount = computed(() => debtSummaryRows.value.reduce((s, l) => s + l.txCount, 0))
function isSettledAmount(v: number) {
  return Math.abs(v) < 0.005
}

interface MonthGroup { month: string; items: DebtTransaction[] }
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
const moreActionMenu = ref()
const moreActionItems = computed(() => [
  {
    label: '打印所有欠款',
    icon: 'ti ti-file-type-pdf',
    command: () => {
      exportDebtSummaryPdf()
    }
  }
])
function toggleMoreMenu(event: Event) {
  moreActionMenu.value.toggle(event)
}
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
const depositPickerVisible = ref(false)
const depositPickerLoading = ref(false)
const depositSearch = ref('')
const depositRows = ref<DepositRecord[]>([])
const selectedDeposit = ref<DepositRecord | null>(null)
const paymentPrefill = ref<{ key: number; amount: number; method: string; depositOrderNo?: string; remark: string } | null>(null)

function cloneLedgerForTxModal(ledger: Ledger): Ledger {
  return { ...ledger }
}

function closeTxModal() {
  txModalVisible.value = false
  editingTx.value = null
  txModalLedger.value = null
  paymentPrefill.value = null
}

function openTxForm(mode: DebtTxType) {
  if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
    showToast({ severity: 'warn', summary: '已归档账本不可记账', life: 2000 })
    return
  }
  editingTx.value = null
  txModalLedger.value = cloneLedgerForTxModal(inlineLedger.value)
  txModalMode.value = mode
  txModalVisible.value = true
}
function openEditTx(tx: DebtTransaction) {
  if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
    showToast({ severity: 'warn', summary: '已归档账本不可编辑', life: 2000 })
    return
  }
  editingTx.value = tx
  txModalLedger.value = cloneLedgerForTxModal(inlineLedger.value)
  txModalMode.value = tx.type
  txModalVisible.value = true
}

const matchedDepositRows = computed(() => {
  const ledger = inlineLedger.value
  const q = normalizeText(depositSearch.value)
  const rows = q
    ? depositRows.value.filter(row => {
      return normalizeText(row.orderNo).includes(q)
        || normalizeText(row.address).includes(q)
        || normalizeText(row.contact).includes(q)
        || normalizeText(row.contactPhone).includes(q)
        || normalizeText(row.paymentMethod).includes(q)
        || normalizeText(row.remark).includes(q)
        || normalizeText(row.date).includes(q)
    })
    : depositRows.value
  if (!ledger) return rows
  const address = normalizeText(ledger.address)
  const customer = normalizeText(ledger.customer)
  const phone = normalizeText(ledger.recipientPhone || ledger.phone)
  return rows.slice().sort((a, b) => depositMatchScore(b, address, customer, phone) - depositMatchScore(a, address, customer, phone))
})

function normalizeText(value: string | undefined) {
  return (value || '').trim().toLowerCase()
}

function depositMatchScore(row: DepositRecord, address: string, customer: string, phone: string) {
  let score = 0
  const rowAddress = normalizeText(row.address)
  const rowContact = normalizeText(row.contact)
  const rowPhone = normalizeText(row.contactPhone)
  if (address && rowAddress && (rowAddress.includes(address) || address.includes(rowAddress))) score += 4
  if (customer && rowContact && (rowContact.includes(customer) || customer.includes(rowContact))) score += 2
  if (phone && rowPhone && rowPhone.includes(phone)) score += 2
  return score
}

async function openDepositPicker() {
  if (!inlineLedger.value) return
  depositPickerVisible.value = true
  selectedDeposit.value = null
  depositSearch.value = ''
  depositPickerLoading.value = true
  try {
    depositRows.value = await getDeposits('', 'PENDING_DEDUCTION')
  } catch (error) {
    showToast({ severity: 'error', summary: '定金列表加载失败', detail: errMsg(error), life: 3500 })
  } finally {
    depositPickerLoading.value = false
  }
}

function applyDeposit(row = selectedDeposit.value) {
  if (!row) return
  selectedDeposit.value = row
  paymentPrefill.value = {
    key: Date.now(),
    amount: Number(row.depositAmount || 0),
    method: row.paymentMethod || '',
    depositOrderNo: row.orderNo,
    remark: `定金ID：${row.id}\n定金抵扣：${row.orderNo}`,
  }
  depositPickerVisible.value = false
}

async function markDepositDeducted(orderNo: string | undefined) {
  const cleanOrderNo = (orderNo || '').trim()
  if (!cleanOrderNo) return
  const record = selectedDeposit.value?.orderNo === cleanOrderNo ? selectedDeposit.value : null
  if (!record || record.status === 'DEDUCTED') return
  const saved = await updateDeposit(record.id, { ...record, status: 'DEDUCTED' })
  depositRows.value = depositRows.value.filter(row => row.id !== saved.id)
  if (selectedDeposit.value?.id === saved.id) selectedDeposit.value = null
}

function extractDepositIdFromRemark(remark: string | undefined) {
  const match = String(remark || '').match(/^定金ID\s*[:：]\s*(\d+)/m)
  const id = Number(match?.[1])
  return Number.isFinite(id) && id > 0 ? id : null
}

async function markDepositPending(tx: DebtTransaction) {
  const depositId = extractDepositIdFromRemark(tx.remark)
  if (!depositId) return
  const record = await getDeposit(depositId)
  if (!record || record.status === 'PENDING_DEDUCTION') return
  await updateDeposit(record.id, { ...record, status: 'PENDING_DEDUCTION' })
}
async function onSaveTx(data: CreateDebtTxDto, options: { closeAfterSave: boolean } = { closeAfterSave: true }) {
  try {
    const targetLedgerId = txModalLedger.value?.id ?? data.ledgerId
    const payload: CreateDebtTxDto = { ...data, ledgerId: targetLedgerId }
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
    if (payload.type === 'PAYMENT' && payload.depositOrderNo) {
      try {
        await markDepositDeducted(payload.depositOrderNo)
      } catch (error) {
        showToast({ severity: 'warn', summary: '定金状态更新失败', detail: errMsg(error), life: 3500 })
      }
    }
    if (options.closeAfterSave) txModalVisible.value = false
    await load()
    const refreshed = ledgers.value.find(l => l.id === targetLedgerId)
    if (refreshed) {
      await openInline(refreshed)
      if (!options.closeAfterSave && txModalLedger.value) {
        txModalLedger.value = cloneLedgerForTxModal(refreshed)
      }
    }
    if (options.closeAfterSave) {
      txModalLedger.value = null
      paymentPrefill.value = null
    } else {
      txModalResetKey.value += 1
    }
  } catch (error) {
    showToast({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
  }
}

async function onDeleteTx(tx: DebtTransaction) {
  if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
    showToast({ severity: 'warn', summary: '已归档账本不可删除流水', life: 2000 })
    return
  }
  const ledgerId = inlineLedger.value.id
  confirm.require({
    message: '确认删除这条流水记录？删除后将重新计算账本余额。',
    header: '删除确认',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: '取消',
    acceptLabel: '删除',
    acceptClass: 'p-button-danger',
    accept: async () => {
      try {
        await deleteDebtTransaction(ledgerId, tx.id)
        if (tx.type === 'PAYMENT' && tx.depositOrderNo) {
          try {
            await markDepositPending(tx)
          } catch (error) {
            showToast({ severity: 'warn', summary: '定金状态恢复失败', detail: errMsg(error), life: 3500 })
          }
        }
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

function statusLabel(s: LedgerStatus) { return s === 'ACTIVE' ? '记账中' : '已归档' }
function typeIcon(t: CustomerType) {
  if (t === 'COMPANY') return 'ti ti-building-community'
  if (t === 'RETAIL') return 'ti ti-shopping-cart'
  return 'ti ti-user'
}
function typeLabel(t: CustomerType) {
  return t === 'COMPANY' ? '公司客户' : t === 'RETAIL' ? '零售客户' : '个人客户'
}
function txAmountText(tx: DebtTransaction) {
  const sign = tx.type === 'DEBT'
    ? (tx.amount < 0 ? '−' : '+')
    : '−'
  return `${sign}¥${Math.abs(tx.amount).toLocaleString()}`
}
function txAmountClass(tx: DebtTransaction) {
  if (tx.type === 'PAYMENT' || tx.amount < 0) return 'num-clear'
  return 'num-debt'
}
function formatPrintGeneratedAt() {
  return new Date().toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}
const printGeneratedAt = ref(formatPrintGeneratedAt())
const printMode = ref<'ledger' | 'summary'>('ledger')
async function exportCurrentLedgerPdf() {
  if (!inlineLedger.value) {
    showToast({ severity: 'warn', summary: '请先选择账本', life: 2000 })
    return
  }
  const previousTitle = document.title
  printMode.value = 'ledger'
  document.title = `账本对账单-${inlineLedger.value.customer}-${inlineLedger.value.address}`
  await nextTick()
  window.print()
  setTimeout(() => { document.title = previousTitle }, 600)
}
async function exportDebtSummaryPdf() {
  if (debtSummaryRows.value.length === 0) {
    showToast({ severity: 'warn', summary: '暂无欠款地址可导出', life: 2000 })
    return
  }
  const previousTitle = document.title
  printMode.value = 'summary'
  document.title = `全部地址欠款汇总对账单-${new Date().toISOString().slice(0, 10)}`
  await nextTick()
  window.print()
  setTimeout(() => {
    document.title = previousTitle
    printMode.value = 'ledger'
  }, 600)
}
async function copyLedgerText(value: string | undefined, label: string) {
  const text = (value || '').trim()
  if (!text) {
    showToast({ severity: 'warn', summary: `${label}为空`, life: 1500 })
    return
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const el = document.createElement('textarea')
      el.value = text
      el.setAttribute('readonly', '')
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      document.execCommand('copy')
      document.body.removeChild(el)
    }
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

onMounted(load)
</script>

<template>
  <div class="ledger-workspace">

  <LedgerKpiRow
    :total-receivable="totalReceivable"
    :debt-ledger-count="debtLedgerCount"
    :active-ledger-count="activeLedgerCount"
    :total-tx-count="totalTxCount"
    :credit-ledger-count="creditLedgerCount"
  />
  <!-- Filter bar -->
  <div class="ledger-toolbar-row">
    <section class="ledger-filter-card">
      <div class="pv-filter">
        <span class="ledger-search-wrap">
          <i class="ti ti-search"></i>
          <InputText v-model="filters.search" placeholder="搜索地址、客户或电话..." class="ledger-search" />
          <button
            v-if="filters.search"
            type="button"
            class="ledger-search-reset"
            title="重置搜索"
            aria-label="重置搜索"
            @click="filters.search = ''"
          >重置</button>
        </span>
        <label class="ledger-zero-toggle">
          <input v-model="hideSettledActiveLedgers" type="checkbox" />
          <span>隐藏已结清未归档</span>
        </label>
        <div class="filter-segments">
          <div class="status-segment" role="radiogroup" aria-label="账本状态">
            <button type="button" role="radio" :aria-checked="filters.status === 'ACTIVE'" :class="{ active: filters.status === 'ACTIVE' }" @click="filters.status = 'ACTIVE'">记账中</button>
            <button type="button" role="radio" :aria-checked="filters.status === 'ARCHIVED'" :class="{ active: filters.status === 'ARCHIVED' }" @click="filters.status = 'ARCHIVED'">已归档</button>
            <button type="button" role="radio" :aria-checked="filters.status === ''" :class="{ active: filters.status === '' }" @click="filters.status = ''">全部</button>
          </div>
          <div class="filter-segment type-segment" role="radiogroup" aria-label="客户类型">
            <button
              v-for="option in TYPE_OPTIONS"
              :key="option.value || 'all'"
              type="button"
              role="radio"
              :aria-checked="filters.type === option.value"
              :class="{ active: filters.type === option.value }"
              @click="filters.type = option.value"
            >{{ option.label }}</button>
          </div>
          <Select
            v-model="sortMode"
            :options="SORT_OPTIONS"
            option-label="label"
            option-value="value"
            aria-label="排序方式"
            class="sort-select"
          />
        </div>
        <span class="pv-count">共 {{ filtered.length }} / {{ ledgers.length }} 个账本</span>
      </div>
    </section>

    <section class="ledger-actions-card">
      <div class="ledger-page-actions">
        <Button icon="ti ti-dots-vertical" size="small" severity="secondary" outlined @click="toggleMoreMenu" aria-haspopup="true" aria-controls="more_actions_menu" v-tooltip.top="'更多操作'" />
        <Button icon="ti ti-bolt" label="零售客户快速建档" size="small" severity="secondary" outlined class="quick-ledger-btn" @click="openQuickLedger" />
        <Button icon="ti ti-plus" label="新建账本" size="small" @click="newLedgerVisible = true" />
      </div>
    </section>
  </div>

  <!-- Body: list + inline pane -->
  <div class="ledger-body">
    <!-- Left list -->
    <div class="ledger-list">
      <div class="ledger-card-scroll">
        <div v-if="loading" class="pv-empty">加载账本中…</div>
        <div v-else-if="filtered.length === 0" class="pv-empty">
          <i class="ti ti-book-off"></i>
          <p>暂无账本</p>
        <Button icon="ti ti-plus" label="新建账本" size="small" @click="newLedgerVisible = true" />
        </div>
        <div v-else class="ledger-card-list">
          <article
            v-for="l in filtered"
            :key="l.id"
            class="ledger-card"
            :class="{
              selected: inlineLedger?.id === l.id,
              archived: l.status === 'ARCHIVED',
              'has-debt': l.total > 0,
              'has-credit': l.total < 0,
              'has-neutral': l.status === 'ARCHIVED' || l.total === 0,
            }"
            @click="openInline(l)"
          >
            <div class="ledger-card-inner">
              <div class="ledger-card-main">
                <div class="ledger-card-top">
                  <div class="ledger-card-title-wrap">
                    <div class="ledger-card-title">{{ l.address }}</div>
                    <div class="ledger-card-customer">
                      <i :class="typeIcon(l.type)"></i>
                      <span>{{ l.customer }}</span>
                      <span class="ledger-type-pill" :class="`type-${l.type.toLowerCase()}`">{{ typeLabel(l.type) }}</span>
                    </div>
                  </div>
                  <div class="ledger-card-amount">
                    <div class="ledger-card-amount-value num"
                         :class="{ 'num-debt': l.total > 0, 'num-credit': l.total < 0, 'pv-muted': l.total === 0 }">
                      {{ l.total < 0 ? `¥(${Math.abs(l.total).toLocaleString()})` : `¥${l.total.toLocaleString()}` }}
                    </div>
                  </div>
                </div>

                <div class="ledger-card-middle">
                  <button v-if="l.recipient" type="button" class="ledger-meta-chip" title="复制联系人" aria-label="复制联系人"
                          @click.stop="copyLedgerText(l.recipient || l.customer, '联系人')">
                    <i class="ti ti-user"></i>{{ l.recipient }}<i class="ti ti-copy ledger-copy-icon"></i>
                  </button>
                  <button v-if="l.recipientPhone || l.phone" type="button" class="ledger-meta-chip" title="复制联系电话" aria-label="复制联系电话"
                          @click.stop="copyLedgerText(l.recipientPhone || l.phone, '联系电话')">
                    <i class="ti ti-phone"></i>{{ l.recipientPhone || l.phone }}<i class="ti ti-copy ledger-copy-icon"></i>
                  </button>
                  <span v-if="l.customerStatus === 'INACTIVE'" class="ledger-customer-pill inactive">
                    <i class="ti ti-user-off"></i>不活跃客户
                  </span>
                  <span class="ledger-status-pill" :class="l.status === 'ACTIVE' ? 'active' : 'muted'">
                    <span></span>{{ statusLabel(l.status) }}
                  </span>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </div>

    <!-- Right inline pane -->
    <aside class="inline-pane">
      <template v-if="inlineLedger">
      <div class="ip-detail-header">
        <div class="ledger-type-logo detail-logo" :class="`type-${inlineLedger.type.toLowerCase()}`">
          <i :class="typeIcon(inlineLedger.type)"></i>
        </div>
        <div class="ip-detail-identity">
          <div class="ip-addr">{{ inlineLedger.address }}</div>
          <div class="ip-cust-line">
            <span class="ip-cust"><i :class="typeIcon(inlineLedger.type)"></i>{{ inlineLedger.customer }}</span>
            <span v-if="inlineLedger.remark" class="ip-remark">{{ inlineLedger.remark }}</span>
          </div>
          <div class="ip-detail-tags">
            <span class="ip-status-tag" :class="inlineLedger.status === 'ACTIVE' ? 'active' : 'archived'">
              <i :class="inlineLedger.status === 'ACTIVE' ? 'ti ti-rosette-discount-check' : 'ti ti-archive'"></i>
              {{ statusLabel(inlineLedger.status) }}
            </span>
            <button type="button" class="ip-contact-tag" aria-label="复制联系人" @click="copyLedgerText(inlineLedger.recipient || inlineLedger.customer, '联系人')">
              <i class="ti ti-user"></i>{{ inlineLedger.recipient || inlineLedger.customer }}
            </button>
            <button type="button" class="ip-contact-tag" aria-label="复制联系电话" :class="{ muted: !inlineLedger.recipientPhone && !inlineLedger.phone }"
                    @click="copyLedgerText(inlineLedger.recipientPhone || inlineLedger.phone, '联系电话')">
              <i class="ti ti-phone"></i>{{ inlineLedger.recipientPhone || inlineLedger.phone || '—' }}
            </button>
          </div>
        </div>
        <div class="ip-detail-actions">
          <Button icon="ti ti-file-type-pdf" label="打印对账单" severity="info" outlined class="pdf-export-btn" @click="exportCurrentLedgerPdf" />
        </div>
      </div>

      <div class="ip-summary-row">
        <div class="ip-balance-card" :class="{ debt: inlineLedger.total > 0, credit: inlineLedger.total < 0, clear: inlineLedger.total === 0 }">
          <span class="ip-total-label">{{ inlineLedger.total < 0 ? '客户结余 (Customer Credit)' : (inlineLedger.total === 0 ? '账本已结清 (Settled)' : '当前欠款 (Current Debt)') }}</span>
          <div class="ip-total-value num"
               :class="{ 'num-debt': inlineLedger.total > 0, 'num-credit': inlineLedger.total < 0, 'num-clear': inlineLedger.total === 0 }">
            ¥{{ Math.abs(inlineLedger.total).toLocaleString() }}
          </div>
          <p>最近流水：{{ inlineLedger.lastTx || '暂无流水' }} · 共 {{ inlineTx.length }} 条记录</p>
          <div class="ip-balance-stats">
            <span>累计欠款 <strong class="num-debt">¥{{ inlineAccDebt.toLocaleString() }}</strong></span>
            <span>累计收款 <strong class="num-clear">¥{{ inlineAccPaid.toLocaleString() }}</strong></span>
          </div>
        </div>
        <div class="ip-actions">
          <Button v-if="inlineLedger.status === 'ACTIVE'" icon="ti ti-plus" label="记欠款" @click="openTxForm('DEBT')" />
          <Button v-if="inlineLedger.status === 'ACTIVE'" icon="ti ti-cash" label="记收款" @click="openTxForm('PAYMENT')" />
          <span v-if="inlineLedger.status === 'ACTIVE'" class="archive-action-wrap"
                v-tooltip.left="isSettledAmount(inlineLedger.total) ? '归档账本' : '账本余额归零后才可归档'">
            <Button icon="ti ti-archive" label="归档账本" severity="secondary" outlined
                    :disabled="!isSettledAmount(inlineLedger.total)"
                    @click="onArchiveLedger" />
          </span>
          <span v-if="inlineLedger.status === 'ARCHIVED'" class="ip-archived-note">
            <i class="ti ti-archive"></i>已归档
          </span>
        </div>
      </div>

      <div class="ip-body">
        <div class="ip-timeline-header">
          <div>
            <h3>账目流水</h3>
            <p>Transaction History</p>
          </div>
          <span>{{ inlineTx.length }} 条记录</span>
        </div>
        <div class="ip-timeline">
          <template v-for="g in inlineGroupedTx" :key="g.month">
            <div class="ip-month">{{ g.month }}</div>
            <div v-for="tx in g.items" :key="tx.id"
                 class="ip-tx" :class="tx.type === 'DEBT' ? 'tx-debt' : 'tx-paid'">
              <div class="tx-time">
                <span class="tx-date">{{ tx.date.slice(5) }}</span>
                <span class="tx-dot"></span>
              </div>
              <div class="tx-content">
                <div class="tx-main">
                  <div class="tx-line">
                    <span class="tx-meta">{{ tx.type === 'DEBT' ? (tx.orderNo || '欠款记录') : (tx.method || '收款记录') }}</span>
                    <span class="tx-type">{{ tx.type === 'DEBT' ? '欠款' : '收款' }}</span>
                  </div>
                  <div class="tx-sub">
                    <span v-if="tx.remark" class="tx-remark">{{ tx.remark }}</span>
                    <span v-else class="tx-remark tx-empty">无备注</span>
                  </div>
                </div>
                <div class="tx-money">
                  <span class="tx-amount num" :class="txAmountClass(tx)">{{ txAmountText(tx) }}</span>
                  <span class="tx-balance">{{ tx.balance < 0 ? '结余 ¥' + Math.abs(tx.balance).toLocaleString() : '余额 ¥' + tx.balance.toLocaleString() }}</span>
                </div>
                <div v-if="inlineLedger.status === 'ACTIVE'" class="tx-actions">
                  <button type="button" class="tx-action" title="编辑" aria-label="编辑流水" @click="openEditTx(tx)"><i class="ti ti-pencil"></i></button>
                  <button type="button" class="tx-action danger" title="删除" aria-label="删除流水" @click="onDeleteTx(tx)"><i class="ti ti-trash"></i></button>
                </div>
              </div>
            </div>
          </template>
          <div v-if="inlineTx.length" class="ip-timeline-end">
            <span></span>账本创建于 {{ inlineLedger.createdAt }}
          </div>
          <div v-else class="pv-empty">暂无流水</div>
        </div>
      </div>
      </template>
      <div v-else class="inline-placeholder">
        <i class="ti ti-book-2"></i>
        <span>选择左侧账本查看流水</span>
      </div>
    </aside>
  </div>
  </div>

  <LedgerPrintSheets
    :mode="printMode"
    :ledger="inlineLedger"
    :transactions="inlineTx"
    :debt-summary-rows="debtSummaryRows"
    :debt-summary-total="debtSummaryTotal"
    :debt-summary-tx-count="debtSummaryTxCount"
    :credit-ledger-count="creditLedgerCount"
    :active-ledger-count="activeLedgerCount"
    :inline-acc-debt="inlineAccDebt"
    :inline-acc-paid="inlineAccPaid"
    :generated-at="printGeneratedAt"
  />
  <LedgerFormModal :visible="newLedgerVisible" @save="onSaveLedger" @close="newLedgerVisible = false" />
  <QuickLedgerDialog
    :visible="quickLedgerVisible"
    @close="quickLedgerVisible = false"
    @save="onSaveQuickLedger"
  />
  <DebtTxFormModal :visible="txModalVisible" :mode="txModalMode" :ledger="txModalLedger"
                   :editing-tx="editingTx" :reset-key="txModalResetKey"
                   :payment-prefill="paymentPrefill"
                   @save="onSaveTx" @close="closeTxModal"
                   @open-deposit-picker="openDepositPicker" />
  <LedgerDepositPickerDialog
    :visible="depositPickerVisible"
    v-model:search="depositSearch"
    v-model:selected="selectedDeposit"
    :loading="depositPickerLoading"
    :rows="matchedDepositRows"
    @close="depositPickerVisible = false"
    @apply="applyDeposit"
  />
  <Menu id="more_actions_menu" ref="moreActionMenu" :model="moreActionItems" popup />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Nordic Crisp Design Language — LedgerView
   Primary: #2563eb · Debt: #e11d48 · Success: #047857
   Font: PingFangSC-Medium (常规) / PingFangSC-Semibold (粗体/金额)
   ═══════════════════════════════════════════════════════════════ */

/* Toolbar / filter — match SupplierView, GoodsView, CustomerView */
.pv-toolbar    { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: #f1f5f9; border-bottom: 1px solid #e2e8f0; flex-shrink: 0; }
.ledger-toolbar-row { display: flex; align-items: stretch; gap: 16px; padding: 0; flex-shrink: 0; }
.ledger-filter-card,
.ledger-actions-card {
  display: flex; align-items: center; gap: 10px; padding: 6px 12px;
  border: 1px solid #e5e7eb; border-radius: 12px;
  background: rgba(255,255,255,.7); backdrop-filter: blur(8px);
  box-shadow: 0 1px 3px rgba(15,23,42,.04);
}
.ledger-filter-card { flex: 1; min-width: 0; }
.ledger-actions-card { flex-shrink: 0; }
.ledger-page-actions { display: flex; align-items: center; gap: 8px; }
.ledger-page-actions :deep(.p-button) { height: 34px; padding: 0 14px; border-radius: 12px; font-family: var(--font-sans); font-size: 12px; font-weight: 700; letter-spacing: .05em; }
.pv-filter     { display: flex; align-items: center; gap: 10px; width: 100%; min-width: 0; height: auto; padding: 0; border: 0; background: transparent; overflow: visible; flex-shrink: 0; }
.pv-label      { font-size: 12px; color: #64748b; font-family: var(--font-sans); }
.pv-spacer     { flex: 1; }
.pv-count      { margin-left: auto; color: #64748b; font-family: var(--font-sans); font-size: 12px; font-weight: 600; white-space: nowrap; letter-spacing: .05em; }
.pv-muted      { color: #cbd5e1; }

.ledger-page-actions :deep(.quick-ledger-btn.p-button) {
  background: #fff7ed;
  border-color: #fed7aa;
  color: #9a3412;
  font-weight: 700;
  box-shadow: none;
}
.ledger-page-actions :deep(.quick-ledger-btn.p-button:hover) {
  background: #ffedd5;
  border-color: #fdba74;
  color: #7c2d12;
}
.ledger-page-actions :deep(.quick-ledger-btn.p-button .p-button-icon) {
  font-size: 14px;
}

.pv-empty      { padding: 40px; text-align: center; color: #94a3b8; font-family: var(--font-sans); font-size: 13px;
                 display: flex; flex-direction: column; align-items: center; gap: 8px; }
.pv-empty i    { font-size: 32px; color: #cbd5e1; }
.pv-empty p    { margin: 0; }

.ledger-body   { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.ledger-list   { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 8px 10px 10px; background: #fff; overflow: hidden; }
.ledger-card-scroll { flex: 1; min-height: 0; overflow: auto; }
.ledger-card-list { display: flex; flex-direction: column; }

/* Address cards */
.ledger-card { position: relative; border: 1px solid transparent; border-bottom: 1px solid #eef0f5; background: #fff;
               padding: 8px 13px; cursor: pointer; transition: all .2s ease; }
.ledger-card:hover { background: #f8fafc; border-color: #e2e8f0; }
.ledger-card.selected { background: #eff6ff; border-color: rgba(37,99,235,.2); box-shadow: 0 0 0 2px rgba(37,99,235,.08); }
.ledger-card.archived { opacity: .55; }
.ledger-card.has-debt::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: #e11d48; border-radius: 4px 0 0 4px; }
.ledger-card.has-credit::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: #2563eb; border-radius: 4px 0 0 4px; }
.ledger-card.has-neutral::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: #cbd5e1; border-radius: 4px 0 0 4px; }
.ledger-card-inner { display: block; }
.ledger-type-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid;
}
.ledger-type-logo i { font-size: 18px; }
.ledger-type-logo.type-company {
  color: #2563eb;
  background: #eff6ff;
  border-color: #bfdbfe;
}
.ledger-type-logo.type-individual {
  color: #047857;
  background: #ecfdf5;
  border-color: #a7f3d0;
}
.ledger-type-logo.type-retail {
  color: #b45309;
  background: #fffbeb;
  border-color: #fde68a;
}
.ledger-card-main { flex: 1; min-width: 0; }
.ledger-card-top { display: flex; align-items: center; gap: 8px; }
.ledger-card-title-wrap { min-width: 0; flex: 1; }
.ledger-card-title-line { display: flex; align-items: center; gap: 7px; min-width: 0; }
.ledger-card-title { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; line-height: 1.32; font-weight: 700; color: #1e293b;
                     white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 90px; }
.ledger-card-middle { display: flex; align-items: center; gap: 6px; margin-top: 6px; min-width: 0; flex-wrap: wrap; }
.ledger-card-customer { display: flex; align-items: center; gap: 4px; min-width: 0; margin-top: 3px;
                        font-family: var(--font-sans); font-size: 12px; color: #64748b; }
.ledger-card-customer i { flex-shrink: 0; font-size: 14px; color: #94a3b8; }
.ledger-card-customer span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ledger-inline-contact { display: inline-flex; align-items: center; gap: 3px; flex-shrink: 0;
                         max-width: 116px; font-size: 11.5px; color: #64748b; font-variant-numeric: tabular-nums;
                         white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ledger-inline-contact i { font-size: 12px; color: #94a3b8; }
.contact-tag {
  min-height: 20px;
  padding: 1px 7px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: rgba(255,255,255,.6);
  font-family: var(--font-sans);
  cursor: pointer;
  transition: all .2s ease;
}
.contact-person {
  color: #2563eb;
  background: #eff6ff;
  border-color: #bfdbfe;
}
.contact-person i { color: #60a5fa; }
.contact-person:hover {
  background: #dbeafe;
  border-color: #93c5fd;
  color: #1e40af;
}
.contact-person:hover i { color: #2563eb; }
.contact-phone {
  color: #047857;
  background: #ecfdf5;
  border-color: #a7f3d0;
}
.contact-phone i { color: #34d399; }
.contact-phone:hover {
  background: #d1fae5;
  border-color: #6ee7b7;
  color: #065f46;
}
.contact-phone:hover i { color: #059669; }
.contact-tag.pv-muted {
  cursor: default;
  color: #cbd5e1;
  background: #fafafa;
}
.contact-tag.pv-muted:hover {
  border-color: #e2e8f0;
  color: #cbd5e1;
  background: #fafafa;
}
.ledger-card-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px;
                    padding-top: 7px; border-top: 1px solid #f1f5f9;
                    font-size: 12px; color: #64748b; }
.ledger-meta-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 22px; color: #64748b; font-weight: 600; font-family: var(--font-sans); }
.ledger-meta-chip i { font-size: 14px; color: #94a3b8; }
.ledger-card-amount { margin-left: auto; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex-shrink: 0; text-align: right; }
.ledger-card-amount-value { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 18px; line-height: 1.15; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ledger-status-pill { display: inline-flex; align-items: center; gap: 5px; padding: 1px 8px; border-radius: 999px;
                      font-family: var(--font-sans); font-size: 11px; font-weight: 600; white-space: nowrap; }
.ledger-status-pill.active { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
.ledger-status-pill.muted { background: #f1f5f9; color: #64748b; border: 1px solid #e2e8f0; }
.ledger-status-pill span { width: 6px; height: 6px; border-radius: 999px; background: currentColor; }
.ledger-customer-pill { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px;
                        font-size: 12px; font-weight: 600; white-space: nowrap; }
.ledger-customer-pill.inactive { background: #fef2f2; color: #b91c1c; }
.ledger-customer-pill i { font-size: 12px; }

/* Inline pane */
.inline-pane   { width: 600px; flex-shrink: 0; border-left: 1px solid #e2e8f0; background: #fff; display: flex; flex-direction: column; overflow: hidden; }
.ip-header     { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid #e2e8f0; }
.ip-header i   { color: #94a3b8; font-size: 16px; }
.ip-title      { flex: 1; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; font-weight: 600; color: #1e293b; }

.ip-info         { padding: 14px; border-bottom: 1px solid #e2e8f0; background: #f8fafc; }
.ip-info-top     { display: flex; align-items: stretch; justify-content: space-between; gap: 12px; }
.ip-identity     { flex: 1; min-width: 0; display: flex; align-items: flex-start; gap: 10px; padding-top: 2px; }
.ip-info-text    { flex: 1; min-width: 0; }
.ip-addr         { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 15px; line-height: 1.35; font-weight: 800; color: #1e293b;
                   white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ip-cust-line    { display: flex; align-items: center; gap: 8px; min-width: 0; margin-top: 6px; }
.ip-cust         { display: inline-flex; align-items: center; gap: 4px; min-width: 0;
                   font-family: var(--font-sans); font-size: 12.5px; color: #64748b; font-weight: 600; }
.ip-cust i       { flex-shrink: 0; font-size: 13px; color: #94a3b8; }
.ip-cust         { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ip-total        { min-width: 150px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 12px;
                   background: #fff; text-align: right; box-shadow: 0 1px 3px rgba(15, 23, 42, .04); }
.ip-total.debt   { border-color: #fecaca; background: #fff7f7; }
.ip-total.credit { border-color: #bfdbfe; background: #f8fbff; }
.ip-total.clear  { border-color: #bbf7d0; background: #f7fef9; }
.ip-total-label  { font-family: var(--font-sans); font-size: 11px; color: #64748b; font-weight: 700; }
.ip-total-value  { margin-top: 2px; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 24px; line-height: 1.1; font-weight: 700; font-variant-numeric: tabular-nums; }
.ip-contact-strip { display: flex; align-items: center; gap: 8px; min-width: 0; margin-top: 10px;
                    padding: 7px 9px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; }
.ip-contact-item { display: inline-flex; align-items: center; gap: 5px; min-width: 0; color: #64748b;
                   font-size: 12px; font-variant-numeric: tabular-nums; }
.ip-contact-item i { flex-shrink: 0; font-size: 13px; color: #94a3b8; }
.ip-contact-item span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ip-info-bottom  { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; margin-top: 10px; }
.ip-stats        { flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; font-variant-numeric: tabular-nums; }
.ip-stat-card    { min-width: 0; padding: 7px 9px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; }
.ip-stat-label   { display: block; font-family: var(--font-sans); font-size: 11px; line-height: 1.2; color: #94a3b8; font-weight: 700; }
.ip-stat-value   { display: block; margin-top: 3px; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 13px; line-height: 1.2; font-weight: 700; color: #334155;
                   white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ip-actions      { display: flex; gap: 6px; flex-shrink: 0; }
.ip-archived-note { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px;
                    border: 1px solid #e2e8f0; border-radius: 8px; color: #94a3b8;
                    font-family: var(--font-sans); font-size: 12px; font-weight: 500; background: #f8fafc; }
.ip-archived-note i { font-size: 13px; }

.ip-body         { flex: 1; overflow-y: auto; background: #fff; }
.inline-placeholder { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
                      gap: 12px; color: #94a3b8; font-family: var(--font-sans); font-size: 14px; background: rgba(255,255,255,.2); }
.inline-placeholder i { font-size: 40px; color: #cbd5e1; }
.ip-month        { padding: 8px 14px 6px 72px; font-family: var(--font-sans); font-size: 12px; font-weight: 600; color: #64748b; background: #f8fafc;
                   border-bottom: 1px solid #eef2f7; position: sticky; top: 0; z-index: 1; }
.ip-tx           { position: relative; display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 14px;
                   border-bottom: 1px solid #f1f5f9; transition: all .2s ease; }
.ip-tx:hover     { background: rgba(255,255,255,.4); }
.ip-tx::before   { content: ''; position: absolute; left: 63px; top: 0; bottom: 0; width: 2px; background: linear-gradient(to bottom, #e2e8f0, transparent); }
.tx-time         { position: relative; display: flex; align-items: center; gap: 8px; width: 58px; flex-shrink: 0; z-index: 0; }
.tx-date         { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 11px; color: #94a3b8; font-variant-numeric: tabular-nums; width: 38px; flex-shrink: 0; text-align: right; }
.tx-dot          { width: 10px; height: 10px; border-radius: 999px; border: 3px solid #fff; box-shadow: 0 0 0 2px #cbd5e1; background: #94a3b8; flex-shrink: 0; }
.ip-tx.tx-debt .tx-dot { background: #e11d48; box-shadow: 0 0 0 2px #e11d48; }
.ip-tx.tx-paid .tx-dot { background: #047857; box-shadow: 0 0 0 2px #047857; }
.tx-main         { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.tx-line         { display: flex; align-items: center; gap: 7px; min-width: 0; }
.tx-type         { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 999px;
                   font-family: var(--font-sans); font-size: 10px; font-weight: 700; white-space: nowrap; }
.tx-debt .tx-type { color: #e11d48; background: #fef2f2; border: 1px solid #fecdd3; }
.tx-paid .tx-type { color: #047857; background: #ecfdf5; border: 1px solid #d1fae5; }
.tx-meta         { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; font-weight: 700; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tx-sub          { min-width: 0; display: flex; }
.tx-remark       { font-family: var(--font-sans); font-size: 12px; color: #64748b; min-width: 0;
                   white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tx-empty        { color: #cbd5e1; }
.tx-money        { width: 108px; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex-shrink: 0; }
.tx-amount       { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 16px; line-height: 1.2; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tx-balance      { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 10px; color: #94a3b8; font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
.tx-actions      { width: 52px; display: inline-flex; align-items: center; justify-content: flex-end; gap: 2px; opacity: 0; pointer-events: none;
                   transition: opacity .2s ease; flex-shrink: 0; }
.ip-tx:hover .tx-actions { opacity: 1; pointer-events: auto; }
.tx-action       { width: 28px; height: 28px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff;
                   color: #2563eb; display: inline-flex; align-items: center; justify-content: center;
                   cursor: pointer; transition: all .2s ease; box-shadow: 0 1px 3px rgba(15,23,42,.06); }
.tx-action:hover { background: #eff6ff; color: #1d4ed8; transform: scale(1.1); }
.tx-action.danger:hover { background: #fef2f2; color: #e11d48; border-color: #fecdd3; }
.tx-action i     { font-size: 13px; }

/* Avatar */
.pv-fallback { color: #94a3b8; font-style: italic; }
.cust-avatar     { width: 28px; height: 28px; border-radius: 7px; color: #fff; font-weight: 700; font-size: 12px;
                   display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.cust-avatar.small { width: 22px; height: 22px; font-size: 11px; border-radius: 5px; }
.cust-avatar.lg    { width: 36px; height: 36px; font-size: 14px; border-radius: 8px; }

.num         { font-variant-numeric: tabular-nums; font-weight: 700; }
.num-debt    { color: #e11d48; }
.num-clear   { color: #047857; }
.num-credit  { color: #2563eb; }

/* ═══════════════════════════════════════════════════════════════
   Nordic Crisp – Workspace overrides
   ═══════════════════════════════════════════════════════════════ */
.ledger-workspace {
  --ledger-primary: #2563eb;
  --ledger-debt: #e11d48;
  --ledger-credit: #2563eb;
  --ledger-success: #047857;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  overflow: hidden;
  background: #fff;
  color: #1e293b;
  font-family: var(--font-sans);
}
.ledger-action-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-shrink: 0;
}
.ledger-action-bar > span { color: #1e293b; font-size: 14px; font-weight: 750; }
.ledger-page-actions { display: flex; align-items: center; gap: 8px; }
.ledger-page-actions :deep(.p-button) {
  min-height: 34px;
  padding: 0 16px;
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .05em;
  border-radius: 12px;
}
.ledger-page-actions :deep(.p-button .p-button-icon) {
  font-size: 14px;
}

/* Filter bar — glass card */
.ledger-workspace .pv-filter {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  height: auto;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  overflow: visible;
}
.status-segment,
.filter-segment {
  display: inline-flex;
  flex-shrink: 0;
  padding: 3px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: rgba(255,255,255,.4);
}
.ledger-zero-toggle { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 10px; border: 1px solid #e2e8f0; border-radius: 12px; background: rgba(255,255,255,.6); color: #64748b; font-family: var(--font-sans); font-size: 12px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.ledger-zero-toggle input { width: 14px; height: 14px; margin: 0; accent-color: var(--ledger-primary); cursor: pointer; }
.filter-segments { margin-left: auto; display: flex; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; }
.status-segment button,
.filter-segment button {
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #64748b;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: all .15s ease;
}
.status-segment button:hover,
.filter-segment button:hover { background: rgba(255,255,255,.6); color: #1e293b; }
.status-segment button.active,
.filter-segment button.active { background: var(--ledger-primary); color: #fff; box-shadow: 0 1px 4px rgba(37,99,235,.2); }
.type-segment button { min-width: 44px; padding: 0 10px; }
:deep(.sort-select) {
  width: 150px;
  flex-shrink: 0;
}
:deep(.sort-select.p-select) {
  height: 34px;
  border-color: #e2e8f0;
  border-radius: 12px;
}
:deep(.sort-select .p-select-label) {
  display: flex;
  align-items: center;
  padding-top: 0;
  padding-bottom: 0;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
  color: #1e293b;
}
.ledger-search-wrap { position: relative; display: inline-flex; align-items: center; flex: 1; max-width: 660px; }
.ledger-search-wrap > i { position: absolute; left: 10px; z-index: 1; color: #94a3b8; font-size: 16px; pointer-events: none; }
:deep(.ledger-search) { width: 100%; height: 34px; padding-left: 34px; padding-right: 58px; border-color: #e2e8f0; border-radius: 12px; font-family: var(--font-sans); font-size: 13px; background: rgba(255,255,255,.6); }
:deep(.ledger-search:focus) { box-shadow: 0 0 0 2px rgba(37,99,235,.15); border-color: #2563eb; }
.ledger-search-reset {
  position: absolute;
  right: 6px;
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: #f1f5f9;
  color: #64748b;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition: all .15s ease;
}
.ledger-search-reset:hover { background: #e2e8f0; color: #1e293b; }
.ledger-workspace .pv-count { margin-left: auto; color: #64748b; font-family: var(--font-sans); font-size: 12px; font-weight: 600; white-space: nowrap; letter-spacing: .05em; }

/* Split pane — left list + right detail */
.ledger-workspace .ledger-body {
  display: flex;
  flex: 1;
  gap: 24px;
  min-height: 0;
  overflow: hidden;
}
.ledger-workspace .ledger-list {
  width: 33.333%;
  min-width: 0;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  background: rgba(255,255,255,.7);
  backdrop-filter: blur(8px);
  box-shadow: 0 1px 3px rgba(15,23,42,.04);
  overflow: hidden;
}
.ledger-workspace .ledger-card-scroll { padding: 4px; }
.ledger-workspace .ledger-card-scroll::-webkit-scrollbar,
.ledger-workspace .ip-body::-webkit-scrollbar { width: 4px; }
.ledger-workspace .ledger-card-scroll::-webkit-scrollbar-thumb,
.ledger-workspace .ip-body::-webkit-scrollbar-thumb { border-radius: 999px; background: #cbd5e1; }
.ledger-workspace .ledger-card-list { gap: 4px; }
.ledger-workspace .ledger-card {
  padding: 16px;
  border: 1px solid rgba(148,163,184,.35);
  border-left-width: 4px;
  border-radius: 12px;
  background: rgba(255,255,255,.4);
  box-shadow: none;
  transition: all .2s ease;
}
.ledger-workspace .ledger-card::before { display: none; }
.ledger-workspace .ledger-card.has-debt { border-color: #e2e8f0; border-left-color: var(--ledger-debt); }
.ledger-workspace .ledger-card.has-credit { border-color: #e2e8f0; border-left-color: var(--ledger-primary); }
.ledger-workspace .ledger-card.has-neutral { border-color: #e2e8f0; border-left-color: #94a3b8; }
.ledger-workspace .ledger-card:hover {
  border-top-color: rgba(37,99,235,.3);
  border-right-color: rgba(37,99,235,.3);
  border-bottom-color: rgba(37,99,235,.3);
  background: rgba(255,255,255,.7);
  box-shadow: 0 4px 12px rgba(15, 23, 42, .08);
}
.ledger-workspace .ledger-card.selected {
  border-top-color: rgba(37,99,235,.2);
  border-right-color: rgba(37,99,235,.2);
  border-bottom-color: rgba(37,99,235,.2);
  background: rgba(37,99,235,.05);
  box-shadow: 0 0 0 2px rgba(37,99,235,.1), 0 4px 12px rgba(15, 23, 42, .06);
}
.ledger-workspace .ledger-card.archived { opacity: .55; filter: grayscale(.15); }
.ledger-workspace .ledger-card-inner { display: block; }
/* ledger-card-title and ledger-card-customer are now styled in the workspace overrides below */
.ledger-type-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  font-family: var(--font-sans);
  font-size: 10px;
  font-weight: 700;
}
.ledger-type-pill.type-company { color: #2563eb; background: #dbeafe; }
.ledger-type-pill.type-individual { color: #047857; background: #d1fae5; }
.ledger-type-pill.type-retail { color: #b45309; background: #fef3c7; }
.ledger-workspace .ledger-card-top { align-items: flex-start; gap: 12px; }
.ledger-workspace .ledger-card-title-wrap { min-width: 0; flex: 1; }
.ledger-workspace .ledger-card-title { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; line-height: 1.35; font-weight: 700; color: #1e293b; }
.ledger-workspace .ledger-card-middle { display: flex; align-items: center; gap: 8px; margin-top: 12px; flex-wrap: wrap; min-width: 0; }
.ledger-workspace .ledger-card-customer { margin-top: 5px; gap: 5px; font-family: var(--font-sans); font-size: 12px; font-weight: 600; color: #64748b; }
.ledger-workspace .ledger-card-customer .ledger-type-pill { margin-left: 3px; }
.ledger-workspace .ledger-card-amount { margin-left: auto; display: flex; align-items: flex-start; justify-content: flex-end; width: 112px; min-width: 112px; text-align: right; }
.ledger-workspace .ledger-card-amount-value { width: 100%; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 18px; font-weight: 700; line-height: 1.15; text-align: right; }
.ledger-workspace .ledger-card-meta { display: none; }
.ledger-workspace .ledger-meta-chip {
  min-height: 22px;
  padding: 3px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: rgba(255, 255, 255, .6);
  color: #64748b;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
}
.ledger-workspace .ledger-meta-chip i { font-size: 12px; color: #94a3b8; }
button.ledger-meta-chip { cursor: pointer; transition: all .15s ease; }
button.ledger-meta-chip:hover { background: #fff; border-color: #2563eb; color: #2563eb; }
button.ledger-meta-chip .ledger-copy-icon { margin-left: 2px; font-size: 11px; opacity: .55; }
button.ledger-meta-chip:hover .ledger-copy-icon { color: #2563eb; opacity: 1; }
.ledger-workspace .ledger-status-pill { margin-left: auto; padding: 3px 10px; border-radius: 999px; font-size: 10px; font-weight: 700; }
.ledger-workspace .ledger-status-pill.active { border: 1px solid #fde68a; background: #fffbeb; color: #b45309; }
.ledger-workspace .ledger-status-pill.muted { border: 1px solid #e2e8f0; background: #f1f5f9; color: #64748b; }

/* Right pane — glass card detail panel */
.ledger-workspace .inline-pane {
  width: auto;
  flex: 1;
  min-width: 0;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  background: rgba(255,255,255,.7);
  backdrop-filter: blur(8px);
  box-shadow: 0 1px 3px rgba(15, 23, 42, .04);
}
.ip-detail-header {
  display: flex;
  align-items: flex-start;
  gap: 18px;
  padding: 24px;
  border-bottom: 1px solid #e2e8f0;
  background: rgba(255,255,255,.4);
}
.ip-detail-identity { flex: 1; min-width: 0; padding-top: 2px; }
.ledger-type-logo.detail-logo {
  width: 64px;
  height: 64px;
  border-radius: 16px;
  box-shadow: 0 2px 6px rgba(15, 23, 42, .08);
}
.ledger-type-logo.detail-logo i { font-size: 32px; }
.ledger-workspace .ip-addr {
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 22px;
  line-height: 1.25;
  font-weight: 700;
  color: #1e293b;
}
.ledger-workspace .ip-cust-line { margin-top: 8px; }
.ledger-workspace .ip-cust { font-family: var(--font-sans); font-size: 14px; font-weight: 600; }
.ip-remark {
  min-width: 0;
  color: #94a3b8;
  font-family: var(--font-sans);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ip-detail-tags { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.ip-status-tag,
.ip-contact-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 26px;
  padding: 3px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: rgba(255,255,255,.6);
  color: #64748b;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
  transition: all .15s ease;
}
.ip-status-tag.active { border-color: var(--ledger-primary); background: var(--ledger-primary); color: #fff; box-shadow: 0 1px 4px rgba(37,99,235,.2); }
.ip-status-tag.archived { background: #e2e8f0; color: #64748b; }
.ip-contact-tag { cursor: pointer; }
.ip-contact-tag:hover { border-color: #2563eb; background: #fff; color: #2563eb; }
.ip-contact-tag.muted { color: #cbd5e1; }
.ip-detail-actions {
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  flex-shrink: 0;
}
.ip-detail-actions :deep(.p-button) {
  height: 34px;
  padding: 0 14px;
  border-radius: 12px;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
/* Balance & Actions row */
.ip-summary-row {
  display: flex;
  align-items: stretch;
  gap: 16px;
  padding: 16px 24px;
  border-bottom: 1px solid #e2e8f0;
  background: rgba(255,255,255,.2);
}
.ip-balance-card {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 16px;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  background: #f8fafc;
}
.ip-balance-card.debt { border-color: rgba(225,29,72,.2); background: rgba(254,205,211,.15); }
.ip-balance-card.credit { border-color: rgba(37,99,235,.15); background: rgba(219,234,254,.2); }
.ip-balance-card.clear { border-color: rgba(4,120,87,.15); background: rgba(209,250,229,.2); }
.ip-balance-card .ip-total-label {
  color: #64748b;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .05em;
  text-transform: uppercase;
}
.ip-balance-card.debt .ip-total-label { color: var(--ledger-debt); }
.ip-balance-card.credit .ip-total-label { color: var(--ledger-primary); }
.ip-balance-card.clear .ip-total-label { color: var(--ledger-success); }
.ip-balance-card .ip-total-value { margin-top: 4px; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 32px; line-height: 1; font-weight: 700; }
.ip-balance-card p { margin: 8px 0 0; color: #64748b; font-family: var(--font-sans); font-size: 11px; font-weight: 500; }
.ip-balance-stats { display: flex; flex-wrap: wrap; gap: 5px 18px; margin-top: 8px; color: #64748b; font-family: var(--font-sans); font-size: 11px; font-weight: 500; }
.ip-balance-stats span { display: inline-flex; align-items: center; gap: 5px; }
.ip-balance-stats strong { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 12px; font-weight: 700; }
/* Action buttons vertical stack */
.ledger-workspace .ip-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 160px;
  flex-shrink: 0;
  justify-content: center;
}
.ledger-workspace .ip-actions :deep(.p-button) {
  width: 100%;
  justify-content: center;
  border-radius: 12px;
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .05em;
}
.archive-action-wrap { display: block; min-height: 0; }
.archive-action-wrap :deep(.p-button) { width: 100%; }
.archive-action-wrap :deep(.p-button:not(:disabled)) {
  border-color: #e2e8f0;
  background: rgba(255,255,255,.6);
  color: #64748b;
}
.archive-action-wrap :deep(.p-button:not(:disabled):hover) {
  border-color: #cbd5e1;
  background: #fff;
  color: #1e293b;
}
.ledger-workspace .ip-actions :deep(.p-button:first-child) {
  border-color: var(--ledger-debt);
  background: var(--ledger-debt);
  color: #fff;
  box-shadow: 0 1px 4px rgba(225,29,72,.2);
}
.ledger-workspace .ip-actions :deep(.p-button:first-child:hover) {
  opacity: .9;
}
.ledger-workspace .ip-actions :deep(.p-button:nth-child(2)) {
  border-color: var(--ledger-success);
  background: var(--ledger-success);
  color: #fff;
  box-shadow: 0 1px 4px rgba(4,120,87,.2);
}
.ledger-workspace .ip-actions :deep(.p-button:nth-child(2):hover) {
  opacity: .9;
}
/* Transaction timeline */
.ledger-workspace .ip-body { padding: 0 24px 24px; background: rgba(255,255,255,.2); }
.ip-timeline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 0 14px;
}
.ip-timeline-header h3 { margin: 0; font-family: 'PingFangSC-Semibold', var(--font-sans); color: #1e293b; font-size: 16px; font-weight: 700; }
.ip-timeline-header p { margin: 2px 0 0; font-family: var(--font-sans); color: #94a3b8; font-size: 10px; letter-spacing: .05em; text-transform: uppercase; }
.ip-timeline-header > span { font-family: var(--font-sans); color: var(--ledger-primary); font-size: 12px; font-weight: 600; background: rgba(37,99,235,.05); padding: 4px 12px; border-radius: 999px; border: 1px solid rgba(37,99,235,.1); }
.ip-timeline { position: relative; padding-bottom: 6px; }
.ip-timeline::before {
  content: '';
  position: absolute;
  left: 64px;
  top: 43px;
  bottom: 14px;
  width: 2px;
  background: linear-gradient(to bottom, #e2e8f0 0%, transparent 100%);
}
.ledger-workspace .ip-month {
  position: relative;
  z-index: 1;
  padding: 10px 0 7px 92px;
  border: 0;
  background: transparent;
  color: #64748b;
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .04em;
}
.ledger-workspace .ip-tx {
  position: relative;
  z-index: 1;
  align-items: flex-start;
  gap: 12px;
  min-height: 68px;
  padding: 12px 0 0;
  border-bottom: 0;
}
.ledger-workspace .ip-tx:hover { background: transparent; }
.ledger-workspace .ip-tx::after { display: none; }
.ledger-workspace .ip-tx::before { display: none; }
.ledger-workspace .tx-time { width: 72px; justify-content: flex-end; gap: 10px; padding-top: 4px; }
.ledger-workspace .tx-date {
  position: static;
  display: block;
  width: 38px;
  margin-bottom: 0;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  color: #64748b;
  font-size: 11px;
  font-weight: 400;
  text-align: right;
  white-space: nowrap;
}
.ledger-workspace .tx-dot {
  width: 16px;
  height: 16px;
  border: 3px solid #fff;
  box-shadow: 0 0 0 2px #cbd5e1;
}
.ledger-workspace .ip-tx.tx-debt .tx-dot { background: var(--ledger-debt); box-shadow: 0 0 0 2px var(--ledger-debt); }
.ledger-workspace .ip-tx.tx-paid .tx-dot { background: var(--ledger-success); box-shadow: 0 0 0 2px var(--ledger-success); }
.ledger-workspace .tx-content {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: 14px;
  min-height: 60px;
  padding: 0 72px 14px 0;
  border-bottom: 1px solid #eef2f7;
}
.ledger-workspace .ip-tx:hover .tx-content { background: rgba(255,255,255,.4); border-radius: 12px; padding-left: 8px; margin-left: -8px; }
.ledger-workspace .tx-main { gap: 4px; padding-left: 0; padding-top: 1px; }
.ledger-workspace .tx-line { gap: 8px; }
.ledger-workspace .tx-type { order: 0; height: 20px; padding: 0 8px; border-radius: 999px; font-family: var(--font-sans); font-size: 10px; font-weight: 700; }
.ledger-workspace .tx-meta { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; font-weight: 700; color: #1e293b; }
.ledger-workspace .tx-remark { font-family: var(--font-sans); font-size: 12px; }
.ledger-workspace .tx-money { width: 125px; }
.ledger-workspace .tx-amount { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 16px; font-weight: 700; }
.ledger-workspace .tx-actions {
  position: absolute;
  right: 0;
  top: 50%;
  width: 68px;
  gap: 4px;
  flex-shrink: 0;
  transform: translateY(-50%);
}
.ledger-workspace .tx-action {
  width: 32px;
  height: 32px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #2563eb;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .06);
  transition: all .2s ease;
}
.ledger-workspace .tx-action:hover { transform: scale(1.1); background: #eff6ff; }
.ledger-workspace .tx-action i { font-size: 16px; }
.ip-timeline-end {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 16px;
  padding-top: 4px;
  color: #94a3b8;
  font-family: var(--font-sans);
  font-size: 11px;
  font-style: italic;
}
.ip-timeline-end span {
  width: 8px;
  height: 8px;
  margin-left: 60px;
  border-radius: 50%;
  border: 1px solid #e2e8f0;
  background: transparent;
  flex-shrink: 0;
}
.ledger-workspace .num-debt { color: var(--ledger-debt); }
.ledger-workspace .num-credit { color: var(--ledger-credit); }
.ledger-workspace .num-clear { color: var(--ledger-success); }

@media (max-width: 1180px) {
  .ledger-workspace { overflow-y: auto; }
.ledger-workspace .pv-filter { flex-wrap: wrap; }
  .filter-segments { margin-left: 0; flex-wrap: wrap; }
  .ledger-workspace .ledger-body {
    flex-direction: column;
    overflow: visible;
  }
  .ledger-workspace .ledger-list { width: 100%; min-height: 420px; }
  .ledger-workspace .inline-pane { min-height: 620px; }
  .ledger-card-top { gap: 12px; }
  .ledger-card-title-line { flex-wrap: wrap; row-gap: 3px; }
  .ledger-card-title { flex-basis: 100%; }
  .ledger-workspace .ledger-card-amount { width: 98px; min-width: 98px; justify-content: flex-end; text-align: right; }
  .ledger-workspace .ledger-card-amount-value { font-size: 15px; text-align: right; }
}

@media (max-width: 820px) {
.ledger-toolbar-row { flex-direction: column; }
  .ledger-actions-card { width: 100%; }
  .ledger-page-actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
  .ip-detail-header,
  .ip-summary-row { flex-direction: column; }
  .ip-detail-actions { align-self: flex-end; }
  .ledger-workspace .ip-info-top,
  .ledger-workspace .ip-info-bottom { flex-direction: column; align-items: stretch; }
  .ledger-workspace .ip-total,
  .ledger-workspace .ip-actions { width: 100%; flex-direction: row; }
}

</style>

