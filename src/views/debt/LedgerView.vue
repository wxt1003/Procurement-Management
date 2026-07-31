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
import { getDeposits } from '../../services/depositService'
import LedgerFormModal from '../../components/debt/LedgerFormModal.vue'
import DebtTxFormModal from '../../components/debt/DebtTxFormModal.vue'
import LedgerKpiRow from '../../components/debt/LedgerKpiRow.vue'
import LedgerPrintSheets from '../../components/debt/LedgerPrintSheets.vue'
import QuickLedgerDialog from '../../components/debt/QuickLedgerDialog.vue'
import LedgerDepositPickerDialog from '../../components/debt/LedgerDepositPickerDialog.vue'
import type { QuickLedgerDraft } from '../../components/debt/QuickLedgerDialog.vue'
import { errMsg } from '../../utils/errors'
import { moneyToCents, sumMoney } from '../../utils/money'
import { copyTextToClipboard } from '../../utils/clipboard'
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
const hideSettledActiveLedgers = ref(false)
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
        return Math.abs(moneyToCents(b.total)) - Math.abs(moneyToCents(a.total)) || compareDate(a.lastTx, b.lastTx, true)
      case 'amountAsc':
        return Math.abs(moneyToCents(a.total)) - Math.abs(moneyToCents(b.total)) || compareDate(a.lastTx, b.lastTx, true)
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

const inlineAccDebt = computed(() => sumMoney(inlineTx.value.filter(t => t.type === 'DEBT').map(t => t.amount)))
const inlineAccPaid = computed(() => sumMoney(inlineTx.value.filter(t => t.type === 'PAYMENT').map(t => t.amount)))
const totalReceivable = computed(() => sumMoney(ledgers.value.map(l => l.total)))
const debtLedgerCount = computed(() => ledgers.value.filter(l => moneyToCents(l.total) > 0 && l.status === 'ACTIVE').length)
const activeLedgerCount = computed(() => ledgers.value.filter(l => l.status === 'ACTIVE').length)
const creditLedgerCount = computed(() => ledgers.value.filter(l => moneyToCents(l.total) < 0).length)
const totalTxCount = computed(() => ledgers.value.reduce((s, l) => s + l.txCount, 0))
const debtSummaryRows = computed(() => {
  return ledgers.value
    .filter(l => l.status === 'ACTIVE' && moneyToCents(l.total) > 0)
    .slice()
    .sort((a, b) => moneyToCents(b.total) - moneyToCents(a.total) || a.address.localeCompare(b.address))
})
const debtSummaryTotal = computed(() => sumMoney(debtSummaryRows.value.map(l => l.total)))
const debtSummaryTxCount = computed(() => debtSummaryRows.value.reduce((s, l) => s + l.txCount, 0))
function isSettledAmount(v: number) {
  return moneyToCents(v) === 0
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
const paymentPrefill = ref<{
  key: number
  amount: number
  method: string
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
  if (tx.sourceType === 'ACCOUNT_ENTRY') {
    showToast({ severity: 'info', summary: '请在资金流水中修改这笔收款', life: 2600 })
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
    depositId: row.id,
    expectedDepositVersion: row.version,
    remark: `定金ID：${row.id}\n定金抵扣：${row.orderNo}`,
  }
  depositPickerVisible.value = false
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
  if (tx.sourceType === 'ACCOUNT_ENTRY') {
    showToast({ severity: 'info', summary: '请在资金流水中删除这笔收款', life: 2600 })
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
    await copyTextToClipboard(text)
    showToast({ severity: 'success', summary: `已复制${label}`, detail: text, life: 1600 })
  } catch (error) {
    showToast({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2500 })
  }
}
function usesCustomerContact(ledger: Ledger) {
  return !ledger.recipient?.trim() && !ledger.recipientPhone?.trim()
}
function leftCardContactName(ledger: Ledger) {
  return usesCustomerContact(ledger) ? ledger.customer : (ledger.recipient || '')
}
function leftCardContactPhone(ledger: Ledger) {
  return usesCustomerContact(ledger) ? ledger.phone : (ledger.recipientPhone || '')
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
        <Button icon="ti ti-plus" label="已有客户建档" size="small" @click="newLedgerVisible = true" />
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
                      <span v-if="l.customerStatus === 'INACTIVE'" class="ledger-customer-pill inactive">
                        <i class="ti ti-user-off"></i>不活跃客户
                      </span>
                      <span class="ledger-status-pill" :class="l.status === 'ACTIVE' ? 'active' : 'muted'">
                        <span></span>{{ statusLabel(l.status) }}
                      </span>
                    </div>
                  </div>
                  <div class="ledger-card-amount">
                    <div class="ledger-card-amount-value num"
                         :class="{ 'num-debt': l.total > 0, 'num-credit': l.total < 0, 'pv-muted': l.total === 0 }">
                      {{ l.total < 0 ? `¥(${Math.abs(l.total).toLocaleString()})` : `¥${l.total.toLocaleString()}` }}
                    </div>
                  </div>
                </div>

                <div class="ledger-card-contact" :class="{ inherited: usesCustomerContact(l) }">
                  <span class="ledger-contact-source" :title="usesCustomerContact(l) ? '该地址未单独设置联系人，当前显示所属客户信息' : '该地址已单独设置联系人'">
                    <i :class="usesCustomerContact(l) ? 'ti ti-users' : 'ti ti-map-pin'"></i>
                    {{ usesCustomerContact(l) ? '客户联系人 · 沿用' : '地址联系人' }}
                  </span>
                  <div class="ledger-contact-values">
                    <button v-if="leftCardContactName(l)" type="button" class="ledger-meta-chip" title="复制联系人" aria-label="复制联系人"
                            @click.stop="copyLedgerText(leftCardContactName(l), '联系人')">
                      <i class="ti ti-user"></i>{{ leftCardContactName(l) }}<i class="ti ti-copy ledger-copy-icon"></i>
                    </button>
                    <button v-if="leftCardContactPhone(l)" type="button" class="ledger-meta-chip" title="复制联系电话" aria-label="复制联系电话"
                            @click.stop="copyLedgerText(leftCardContactPhone(l), '联系电话')">
                      <i class="ti ti-phone"></i>{{ leftCardContactPhone(l) }}<i class="ti ti-copy ledger-copy-icon"></i>
                    </button>
                    <span v-if="!leftCardContactPhone(l)" class="ledger-contact-empty">未填写电话</span>
                  </div>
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
      <div class="inline-pane-container">
        <section class="ip-overview">
          <div class="profile-summary-card">
          <div class="profile-identity-card">
            <div class="profile-identity-head">
              <div class="ledger-type-logo profile-logo" :class="`type-${inlineLedger.type.toLowerCase()}`">
                <i :class="typeIcon(inlineLedger.type)"></i>
              </div>
              <div class="profile-info-wrap">
                <h2 class="profile-addr" :title="inlineLedger.address">{{ inlineLedger.address }}</h2>
                <button type="button" class="profile-cust" aria-label="复制客户姓名" @click="copyLedgerText(inlineLedger.customer, '客户姓名')">
                  <i :class="typeIcon(inlineLedger.type)"></i>
                  <span>{{ inlineLedger.customer }}</span>
                  <i class="ti ti-copy profile-cust-copy"></i>
                </button>
              </div>
              <span class="profile-status-pill" :class="inlineLedger.status === 'ACTIVE' ? 'active' : 'archived'">
                <i :class="inlineLedger.status === 'ACTIVE' ? 'ti ti-circle-check-filled' : 'ti ti-archive'"></i>
                {{ statusLabel(inlineLedger.status) }}
              </span>
            </div>

            <div class="profile-info-list">
              <button type="button" class="profile-info-row" aria-label="复制联系电话" :class="{ muted: !inlineLedger.phone }"
                      @click="copyLedgerText(inlineLedger.phone, '联系电话')">
                <span class="info-label"><i class="ti ti-phone"></i>联系电话</span>
                <span class="info-value">{{ inlineLedger.phone || '暂无电话' }}</span>
                <i v-if="inlineLedger.phone" class="ti ti-copy copy-icon"></i>
              </button>
              <div class="profile-info-row" :class="{ muted: !inlineLedger.remark }">
                <span class="info-label"><i class="ti ti-notes"></i>账本备注</span>
                <span class="info-value">{{ inlineLedger.remark || '暂无备注' }}</span>
              </div>
            </div>
          </div>

          <div class="profile-balance-card" :class="{ debt: inlineLedger.total > 0, credit: inlineLedger.total < 0, clear: inlineLedger.total === 0 }">
            <div class="balance-heading">
              <span class="balance-label">{{ inlineLedger.total < 0 ? '客户结余' : (inlineLedger.total === 0 ? '账本已结清' : '当前欠款') }}</span>
              <span class="balance-records"><i class="ti ti-history"></i>{{ inlineTx.length }} 条流水</span>
            </div>
            <div class="balance-value num" :class="{ 'num-debt': inlineLedger.total > 0, 'num-credit': inlineLedger.total < 0, 'num-clear': inlineLedger.total === 0 }">
              ¥{{ Math.abs(inlineLedger.total).toLocaleString() }}
            </div>
            <div class="balance-last-tx">最近流水 {{ inlineLedger.lastTx || '暂无记录' }}</div>

            <div class="balance-stats-list">
              <div class="balance-stat-item">
                <span class="label"><i class="ti ti-trending-up"></i>累计欠款</span>
                <span class="value num-debt">¥{{ inlineAccDebt.toLocaleString() }}</span>
              </div>
              <div class="balance-stat-item">
                <span class="label"><i class="ti ti-trending-down"></i>累计收款</span>
                <span class="value num-clear">¥{{ inlineAccPaid.toLocaleString() }}</span>
              </div>
            </div>
          </div>
          </div>

          <div class="profile-action-card">
            <div class="profile-action-heading">
              <span>快捷记账</span>
              <small>{{ inlineLedger.status === 'ACTIVE' ? '记录本次往来' : '账本已归档' }}</small>
            </div>
            <div class="profile-actions">
              <Button v-if="inlineLedger.status === 'ACTIVE'" icon="ti ti-plus" label="记欠款" class="btn-debt" @click="openTxForm('DEBT')" />
              <Button v-if="inlineLedger.status === 'ACTIVE'" icon="ti ti-cash" label="记收款" class="btn-paid" @click="openTxForm('PAYMENT')" />
              <span v-if="inlineLedger.status === 'ACTIVE'" class="archive-action-wrap"
                    v-tooltip.top="isSettledAmount(inlineLedger.total) ? '归档账本' : '账本余额归零后才可归档'">
                <Button icon="ti ti-archive" label="归档账本" severity="secondary" outlined class="btn-archive"
                        :disabled="!isSettledAmount(inlineLedger.total)"
                        @click="onArchiveLedger" />
              </span>
              <span v-if="inlineLedger.status === 'ARCHIVED'" class="profile-archived-note">
                <i class="ti ti-archive"></i>已归档
              </span>
            </div>
          </div>
        </section>

        <!-- Right Sub-column: Ledger Transaction History -->
        <div class="ip-main-ledger">
          <div class="ledger-header">
            <div class="header-title-wrap">
              <div>
                <h3>账目流水</h3>
                <p>按时间查看该地址的欠款与收款记录</p>
              </div>
              <span class="record-count">{{ inlineTx.length }} 条记录</span>
            </div>
            <div class="header-actions">
              <Button icon="ti ti-file-type-pdf" label="打印对账单" severity="secondary" outlined class="pdf-export-btn" @click="exportCurrentLedgerPdf" />
            </div>
          </div>

      <div class="ip-body">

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
                    <span v-if="tx.sourceType === 'ACCOUNT_ENTRY'" class="tx-sync-source">资金流水同步</span>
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
                <div v-if="inlineLedger.status === 'ACTIVE' && tx.sourceType !== 'ACCOUNT_ENTRY'" class="tx-actions">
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

/* Workspace container */
.ledger-workspace {
  --ledger-primary: var(--pm-color-primary);
  --ledger-debt: #e11d48;
  --ledger-credit: var(--pm-color-primary);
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

/* Toolbar / filter */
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
.ledger-page-actions :deep(.quick-ledger-btn.p-button .p-button-icon) { font-size: 14px; }

.pv-filter { display: flex; align-items: center; gap: 10px; width: 100%; min-width: 0; height: auto; padding: 0; border: 0; background: transparent; overflow: visible; flex-shrink: 0; flex-wrap: wrap; }
.pv-count { margin-left: auto; color: #64748b; font-family: var(--font-sans); font-size: 12px; font-weight: 600; white-space: nowrap; letter-spacing: .05em; }
.pv-muted { color: #cbd5e1; }

.pv-empty { padding: 40px; text-align: center; color: #94a3b8; font-family: var(--font-sans); font-size: 13px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.pv-empty i { font-size: 32px; color: #cbd5e1; }
.pv-empty p { margin: 0; }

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
.tx-sync-source { padding: 2px 6px; border: 1px solid #bfdbfe; border-radius: 999px; background: #eff6ff; color: #1d4ed8; font-size: 10px; font-weight: 750; white-space: nowrap; }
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
  --ledger-primary: var(--pm-color-primary);
  --ledger-debt: #e11d48;
  --ledger-credit: var(--pm-color-primary);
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

.ledger-workspace .ledger-card { padding: 11px 15px; }
.ledger-workspace .ledger-card-top { position: relative; padding-right: 132px; }
.ledger-workspace .ledger-card-title {
  display: -webkit-box;
  overflow: hidden;
  color: #14243b;
  font-size: 15px;
  line-height: 1.42;
  white-space: normal;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.ledger-workspace .ledger-card-customer { margin-top: 6px; color: #8390a2; font-size: 11px; font-weight: 600; flex-wrap: wrap; }
.ledger-workspace .ledger-card-customer i { font-size: 12px; }
.ledger-workspace .ledger-card-customer .ledger-status-pill { flex: 0 0 auto; margin-left: 2px; padding: 2px 6px; font-size: 9.5px; }
.ledger-workspace .ledger-card-customer .ledger-customer-pill { flex: 0 0 auto; padding: 2px 6px; font-size: 9.5px; }
.ledger-workspace .ledger-card-amount { position: absolute; right: 0; bottom: 1px; width: 120px; min-width: 120px; margin-left: 0; align-items: flex-end; justify-content: flex-end; }
.ledger-workspace .ledger-card-amount-value { color: #172033; font-size: 19px; font-weight: 800; letter-spacing: -.02em; }
.ledger-workspace .ledger-card-contact {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid #edf1f6;
}
.ledger-workspace .ledger-contact-source {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: 5px;
  background: #eaf2ff;
  color: #315f9b;
  font-size: 10px;
  font-weight: 750;
  white-space: nowrap;
}
.ledger-workspace .ledger-contact-source i { font-size: 11px; }
.ledger-workspace .ledger-card-contact.inherited .ledger-contact-source { background: #f1effb; color: #67558e; }
.ledger-workspace .ledger-contact-values { min-width: 0; display: flex; align-items: center; justify-content: flex-end; gap: 8px; overflow: hidden; }
.ledger-workspace .ledger-card-contact .ledger-meta-chip {
  min-width: 0;
  min-height: 20px;
  overflow: hidden;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: #596a80;
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ledger-workspace .ledger-card-contact .ledger-meta-chip:hover { border-color: transparent; background: transparent; color: #245ba4; }
.ledger-workspace .ledger-card-contact .ledger-meta-chip i { flex: 0 0 auto; font-size: 12px; }
.ledger-workspace .ledger-contact-empty { color: #a4afbd; font-size: 11px; white-space: nowrap; }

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
  display: flex;
  flex-direction: column;
}

/* Inline Pane Layout: Two Columns */
.inline-pane-container {
  display: flex;
  height: 100%;
  align-items: stretch;
  overflow: hidden;
  flex: 1;
}

.ip-sidebar-profile {
  width: 240px;
  flex-shrink: 0;
  border-right: 1px solid #e2e8f0;
  background: rgba(248, 250, 252, 0.45);
  padding: 20px 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
}

.ip-main-ledger {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
}

/* Sidebar Profile Styles */
.profile-avatar-wrap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.ledger-type-logo.profile-logo {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
}
.ledger-type-logo.profile-logo i {
  font-size: 24px;
}

.profile-status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
}
.profile-status-pill.active {
  background: #ecfdf5;
  color: #047857;
  border: 1px solid #a7f3d0;
}
.profile-status-pill.archived {
  background: #f1f5f9;
  color: #64748b;
  border: 1px solid #e2e8f0;
}

.profile-info-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.profile-addr {
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 15px;
  line-height: 1.35;
  font-weight: 700;
  color: #1e293b;
  margin: 0;
  word-break: break-all;
}

.profile-cust {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: var(--font-sans);
  font-size: 12px;
  color: #64748b;
  font-weight: 600;
}
.profile-cust i {
  font-size: 13px;
  color: #94a3b8;
}

.profile-contacts {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.profile-contact-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #475569;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  transition: all 0.15s ease;
}
.profile-contact-chip:hover {
  border-color: #2563eb;
  color: #2563eb;
}
.profile-contact-chip i {
  font-size: 12px;
  color: #94a3b8;
}
.profile-contact-chip .text {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.profile-contact-chip .copy-icon {
  opacity: 0;
  font-size: 10px;
  transition: opacity 0.15s ease;
}
.profile-contact-chip:hover .copy-icon {
  opacity: 0.6;
}
.profile-contact-chip.muted {
  cursor: default;
  color: #cbd5e1;
  background: #fafafa;
}
.profile-contact-chip.muted:hover {
  border-color: #e2e8f0;
  color: #cbd5e1;
}

/* Balance Card */
.profile-balance-card {
  padding: 12px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.profile-balance-card.debt {
  border-color: rgba(225, 29, 72, 0.12);
  background: rgba(254, 205, 211, 0.1);
}
.profile-balance-card.credit {
  border-color: rgba(37, 99, 235, 0.12);
  background: rgba(219, 234, 254, 0.15);
}
.profile-balance-card.clear {
  border-color: rgba(4, 120, 87, 0.12);
  background: rgba(209, 250, 229, 0.12);
}

.profile-balance-card .balance-label {
  font-family: var(--font-sans);
  font-size: 10px;
  color: #64748b;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.02em;
}
.profile-balance-card.debt .balance-label { color: var(--ledger-debt); }
.profile-balance-card.credit .balance-label { color: var(--ledger-primary); }
.profile-balance-card.clear .balance-label { color: var(--ledger-success); }

.profile-balance-card .balance-value {
  margin-top: 4px;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 22px;
  line-height: 1.1;
  font-weight: 700;
}

.balance-stats-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgba(226, 232, 240, 0.8);
}
.balance-stat-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
}
.balance-stat-item .label {
  color: #64748b;
}
.balance-stat-item .value {
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-weight: 700;
}

/* Profile Remark */
.profile-remark-card {
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
}
.profile-remark-card .label {
  font-size: 10px;
  font-weight: 700;
  color: #64748b;
  display: flex;
  align-items: center;
  gap: 4px;
}
.profile-remark-card .content {
  margin: 4px 0 0;
  font-size: 11px;
  color: #475569;
  line-height: 1.4;
  word-break: break-all;
}

/* Sidebar Actions */
.profile-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: auto;
  padding-top: 12px;
}
.profile-actions :deep(.p-button) {
  width: 100%;
  height: 32px;
  justify-content: center;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
}
.profile-actions :deep(.p-button.btn-debt) {
  border-color: #e11d48 !important;
  background: #e11d48 !important;
  color: #fff !important;
  box-shadow: 0 2px 5px rgba(225, 29, 72, 0.22) !important;
}
.profile-actions :deep(.p-button.btn-debt:hover) {
  border-color: #be123c !important;
  background: #be123c !important;
  color: #fff !important;
}
.profile-actions :deep(.p-button.btn-paid) {
  border-color: #16a34a !important;
  background: #16a34a !important;
  color: #fff !important;
  box-shadow: 0 2px 5px rgba(22, 163, 74, 0.22) !important;
}
.profile-actions :deep(.p-button.btn-paid:hover) {
  border-color: #15803d !important;
  background: #15803d !important;
  color: #fff !important;
}
.profile-actions :deep(.p-button.btn-archive:not(:disabled)) {
  border-color: #d97706 !important;
  background: #d97706 !important;
  color: #fff !important;
  box-shadow: 0 2px 5px rgba(217, 119, 6, 0.2) !important;
}
.profile-actions :deep(.p-button.btn-archive:not(:disabled):hover) {
  border-color: #b45309 !important;
  background: #b45309 !important;
}

.profile-archived-note {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  color: #94a3b8;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
  background: #f8fafc;
}

/* Main Ledger Styles */
.ledger-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 20px;
  border-bottom: 1px solid #e2e8f0;
}
.ledger-header .header-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ledger-header h3 {
  margin: 0;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  color: #1e293b;
  font-size: 15px;
  font-weight: 700;
}
.ledger-header .record-count {
  font-family: var(--font-sans);
  color: var(--ledger-primary);
  font-size: 11px;
  font-weight: 600;
  background: rgba(37,99,235,.05);
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(37,99,235,.1);
}
.ledger-header .pdf-export-btn {
  height: 28px;
  padding: 0 10px;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
}
/* Transaction timeline */
.ledger-workspace .ip-body { min-height: 0; padding: 0 20px 16px; background: rgba(255,255,255,.2); }
.ip-timeline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 0 10px;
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

/* Right detail panel — compact overview with a full-width ledger */
.ledger-workspace .inline-pane {
  background: #f8fafc;
  border-color: #dfe5ee;
  box-shadow: 0 8px 24px rgba(15, 23, 42, .06);
  backdrop-filter: none;
}
.inline-pane-container {
  min-height: 0;
  flex-direction: column;
  background: #f8fafc;
}
.ip-overview {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 164px;
  gap: 12px;
  flex: 0 0 auto;
  padding: 8px 16px;
  border-bottom: 1px solid #e2e8f0;
  background: linear-gradient(180deg, #fff 0%, #f8fafc 100%);
}
.profile-summary-card,
.profile-action-card {
  min-width: 0;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
}
.profile-summary-card {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(220px, .8fr);
  overflow: hidden;
}
.profile-summary-card .profile-identity-card {
  min-width: 0;
  border: 0;
  border-radius: 0;
  background: #fff;
  box-shadow: none;
}
.ledger-workspace .profile-summary-card .profile-balance-card {
  min-width: 0;
  border-width: 0 0 0 1px;
  border-style: solid;
  border-radius: 0;
  box-shadow: none;
}
.profile-identity-card { padding: 8px 14px; }
.profile-identity-head {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) auto;
  align-items: center;
  gap: 11px;
}
.ledger-type-logo.profile-logo {
  width: 42px;
  height: 42px;
  border-radius: 11px;
  box-shadow: none;
}
.ledger-type-logo.profile-logo i { font-size: 21px; }
.profile-info-wrap { min-width: 0; gap: 1px; }
.profile-eyebrow {
  color: #94a3b8;
  font-size: 9px;
  font-weight: 750;
  letter-spacing: .12em;
}
.profile-addr {
  overflow: hidden;
  margin: 1px 0 0;
  color: #172033;
  font-size: 16px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-cust {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  width: fit-content;
  margin-top: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #64748b;
  font: 600 11.5px var(--font-sans);
  cursor: pointer;
}
.profile-cust i { font-size: 12px; }
.profile-cust span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.profile-cust-copy { flex: 0 0 auto; opacity: 0; transition: opacity .15s ease; }
.profile-cust:hover { color: var(--ledger-primary); }
.profile-cust:hover .profile-cust-copy { opacity: .65; }
.profile-info-list {
  display: grid;
  gap: 3px;
  margin-top: 34px;
}
.profile-info-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 28px;
  padding: 4px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: #475569;
  font: 500 11.5px var(--font-sans);
  text-align: left;
}
button.profile-info-row {
  cursor: pointer;
  transition: border-color .15s ease, background .15s ease, color .15s ease;
}
button.profile-info-row:hover {
  background: transparent;
  color: var(--ledger-primary);
}
.profile-info-row .info-label {
  display: inline-flex;
  flex: 0 0 72px;
  align-items: center;
  gap: 5px;
  color: #7c8aa0;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
.profile-info-row .info-label i { font-size: 12px; color: #94a3b8; }
.profile-info-row .info-value {
  flex: 1 1 0;
  min-width: 0;
  color: #475569;
  font-size: 11.5px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.profile-info-row .copy-icon { font-size: 10px; opacity: 0; transition: opacity .15s ease; }
.profile-info-row:hover .copy-icon { opacity: .65; }
.profile-info-row.muted .info-value { color: #a8b3c2; }
.profile-status-pill {
  gap: 4px;
  align-self: flex-start;
  margin-top: 2px;
  padding: 4px 7px;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}
.profile-status-pill i { font-size: 10px; }
.profile-contacts {
  flex-direction: row;
  gap: 7px;
  margin-top: 11px;
}
.profile-contact-chip {
  min-width: 0;
  height: 29px;
  padding: 0 9px;
  border-color: #e5eaf1;
  border-radius: 7px;
  background: #f8fafc;
  font-size: 10.5px;
}
.profile-contact-chip:hover {
  border-color: #b9c9e4;
  background: #f3f7fd;
  color: var(--ledger-primary);
}
.profile-contact-chip { flex: 0 1 210px; }
.profile-contact-chip .copy-icon { margin-left: auto; }
.profile-remark-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 9px;
  padding: 8px 9px;
  border: 0;
  border-radius: 7px;
  background: #f8fafc;
}
.profile-remark-card .label { flex: 0 0 auto; padding-top: 1px; font-size: 11px; }
.profile-remark-card .content {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  color: #64748b;
  font-size: 11px;
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.ledger-workspace .profile-balance-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 9px 14px;
}
.ledger-workspace .profile-balance-card.debt {
  border-color: #f7d4dc;
  background: linear-gradient(145deg, #fff 28%, #fff5f7 100%);
}
.ledger-workspace .profile-balance-card.credit {
  border-color: #d8e5f7;
  background: linear-gradient(145deg, #fff 28%, #f3f7fd 100%);
}
.ledger-workspace .profile-balance-card.clear {
  border-color: #cfe9de;
  background: linear-gradient(145deg, #fff 28%, #f1faf6 100%);
}
.balance-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.balance-records {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #94a3b8;
  font-size: 11px;
  white-space: nowrap;
}
.balance-records i { font-size: 11px; }
.profile-balance-card .balance-value { margin-top: 5px; font-size: 27px; letter-spacing: -.025em; }
.balance-last-tx { margin-top: 4px; color: #94a3b8; font-size: 11px; }
.balance-stats-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  margin-top: 4px;
  padding-top: 4px;
}
.balance-stat-item {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}
.balance-stat-item .label { display: inline-flex; align-items: center; gap: 3px; color: #94a3b8; font-size: 11px; }
.balance-stat-item .label i { font-size: 10px; }
.balance-stat-item .value { max-width: 100%; overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.profile-action-card {
  display: flex;
  flex-direction: column;
  padding: 9px 12px;
}
.profile-action-heading { display: flex; flex-direction: column; gap: 2px; }
.profile-action-heading span { color: #334155; font-size: 11px; font-weight: 750; }
.profile-action-heading small { color: #94a3b8; font-size: 11px; }
.profile-actions {
  gap: 6px;
  margin-top: auto;
  padding-top: 9px;
}
.profile-actions :deep(.p-button) { height: 30px; border-radius: 7px; font-size: 10.5px; }
.profile-actions :deep(.p-button-icon) { font-size: 12px; }
.profile-archived-note { height: 30px; border-radius: 7px; font-size: 10.5px; }
.ip-main-ledger {
  min-height: 0;
  background: #fff;
}
.ledger-header {
  flex: 0 0 auto;
  min-height: 54px;
  padding: 10px 18px;
  background: #fff;
}
.ledger-header .header-title-wrap { gap: 10px; }
.ledger-header .header-title-wrap > div { min-width: 0; }
.ledger-header h3 { color: #172033; font-size: 14px; }
.ledger-header p { margin: 2px 0 0; color: #94a3b8; font-size: 11px; }
.ledger-header .record-count { padding: 2px 7px; font-size: 11px; }
.ledger-header .pdf-export-btn { height: 29px; }
.ledger-workspace .ip-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 16px 16px;
  background: #fbfcfe;
}
.ledger-workspace .ip-timeline { padding: 0 2px 8px; }
.ledger-workspace .ip-timeline::before { left: 65px; top: 38px; bottom: 16px; width: 1px; background: #e1e7ef; }
.ledger-workspace .ip-month {
  padding: 12px 0 7px 88px;
  color: #7c8aa0;
  font-size: 10.5px;
  letter-spacing: .06em;
}
.ledger-workspace .ip-tx { min-height: 62px; padding-top: 0; }
.ledger-workspace .tx-time { width: 72px; padding-top: 15px; }
.ledger-workspace .tx-dot { width: 10px; height: 10px; border-width: 2px; }
.ledger-workspace .tx-content {
  min-height: 62px;
  align-items: center;
  margin: 0 0 0 2px;
  padding: 11px 70px 11px 9px;
  border: 0;
  border-bottom: 1px solid #e8edf3;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  transition: background .16s ease, border-color .16s ease;
}
.ledger-workspace .ip-tx:hover .tx-content {
  margin-left: 2px;
  padding-left: 9px;
  border-color: #d9e2ed;
  border-radius: 0;
  background: linear-gradient(90deg, rgba(240, 245, 251, .8) 0%, rgba(248, 250, 252, .35) 72%, transparent 100%);
  box-shadow: none;
  transform: none;
}
.ledger-workspace .tx-meta { font-size: 12.5px; }
.ledger-workspace .tx-remark { font-size: 10.5px; }
.ledger-workspace .tx-money { width: 110px; }
.ledger-workspace .tx-amount { font-size: 14px; }
.ledger-workspace .tx-actions { right: 5px; width: 58px; }
.ledger-workspace .tx-action { width: 27px; height: 27px; border-color: transparent; border-radius: 6px; background: transparent; box-shadow: none; }
.ledger-workspace .tx-action:hover { transform: none; border-color: transparent; box-shadow: none; }
.ledger-workspace .tx-action i { font-size: 13px; }
.ip-timeline-end { padding-top: 7px; }

@media (max-width: 1420px) {
  .ip-overview { grid-template-columns: minmax(260px, 1.2fr) minmax(210px, .8fr); }
  .profile-summary-card { grid-column: 1 / -1; }
  .profile-action-card { grid-column: 1 / -1; flex-direction: row; align-items: center; gap: 14px; padding: 9px 12px; }
  .profile-action-heading { min-width: 110px; }
  .profile-actions { flex: 1; flex-direction: row; margin-top: 0; padding-top: 0; }
  .profile-actions :deep(.p-button),
  .profile-actions .archive-action-wrap { flex: 1; }
  .profile-actions .archive-action-wrap :deep(.p-button) { width: 100%; }
}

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
  .ledger-workspace .ledger-card-top { padding-right: 108px; }
  .ledger-card-title-line { flex-wrap: wrap; row-gap: 3px; }
  .ledger-card-title { flex-basis: 100%; }
  .ledger-workspace .ledger-card-amount { width: 98px; min-width: 98px; justify-content: flex-end; text-align: right; }
  .ledger-workspace .ledger-card-amount-value { font-size: 15px; text-align: right; }
}

@media (max-width: 820px) {
  .ledger-toolbar-row { flex-direction: column; }
  .ledger-actions-card { width: 100%; }
  .ledger-page-actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
  .inline-pane-container { flex-direction: column; overflow-y: auto; }
  .ip-overview { grid-template-columns: minmax(0, 1fr); }
  .profile-summary-card { grid-column: 1; grid-template-columns: minmax(0, 1fr); }
  .ledger-workspace .profile-summary-card .profile-balance-card { border-width: 1px 0 0; }
  .profile-action-card { grid-column: 1; flex-direction: column; align-items: stretch; }
  .profile-action-heading { min-width: 0; }
  .profile-actions { flex-direction: column; }
  .ip-main-ledger { overflow: visible; }
}

</style>
