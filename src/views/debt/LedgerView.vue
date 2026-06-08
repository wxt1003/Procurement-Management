<script setup lang="ts">
import { reactive, ref, computed, onMounted, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import {
  getLedgers, getLedgerTransactions, createCustomer, createLedger, createDebtTransaction, updateDebtTransaction,
  deleteDebtTransaction, archiveLedger, debtOrderNoExists,
} from '../../services/debtService'
import LedgerFormModal from '../../components/debt/LedgerFormModal.vue'
import DebtTxFormModal from '../../components/debt/DebtTxFormModal.vue'
import type { Ledger, LedgerStatus, DebtTransaction, DebtTxType, CreateLedgerDto, CreateDebtTxDto, CustomerType } from '../../types'

const route   = useRoute()
const toast   = useToast()
const confirm = useConfirm()

const ledgers = ref<Ledger[]>([])
const loading = ref(false)
const filters = ref<{ status: LedgerStatus | ''; type: CustomerType | ''; search: string }>({ status: 'ACTIVE', type: '', search: '' })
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
const quickForm = reactive({ name: '', phone: '', address: '', remark: '' })
const quickNameInput = ref<any>(null)
const quickPhoneInput = ref<any>(null)
const quickAddressInput = ref<any>(null)
const quickRemarkInput = ref<any>(null)
const canSaveQuickLedger = computed(() => !!quickForm.name.trim() && !!quickForm.address.trim())
const quickPreviewName = computed(() => quickForm.name.trim() || '零售客户')
const quickPreviewPhone = computed(() => quickForm.phone.trim() || '未填写电话')
function focusInput(inputRef: any) {
  const target = inputRef?.value
  const input = target?.$el?.querySelector?.('input, textarea')
    ?? target?.input
    ?? target?.$el
    ?? target
  input?.focus?.()
  input?.select?.()
}

function focusNextQuickInput(current: 'name' | 'phone' | 'address' | 'remark') {
  if (current === 'name') focusInput(quickPhoneInput)
  else if (current === 'phone') focusInput(quickAddressInput)
  else if (current === 'address') focusInput(quickRemarkInput)
  else focusInput(quickNameInput)
}

function openQuickLedger() {
  quickForm.name = ''
  quickForm.phone = ''
  quickForm.address = ''
  quickForm.remark = ''
  quickLedgerVisible.value = true
  nextTick(() => focusInput(quickNameInput))
}

async function onSaveLedger(data: CreateLedgerDto & { remark?: string }) {
  try {
    const created = await createLedger(data)
    toast.add({ severity: 'success', summary: '已创建账本', detail: created.address, life: 2000 })
    newLedgerVisible.value = false
    await load()
    openInline(created)
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 3500 })
  }
}

async function onSaveQuickLedger() {
  if (!canSaveQuickLedger.value) return
  try {
    const createdCustomer = await createCustomer({
      type: 'RETAIL',
      name: quickForm.name,
      phone: quickForm.phone,
      remark: quickForm.remark,
    })
    const created = await createLedger({
      customerId: createdCustomer.id,
      address: quickForm.address,
      recipient: quickForm.name,
      recipientPhone: quickForm.phone,
      remark: quickForm.remark,
    })
    toast.add({ severity: 'success', summary: '已快速建账', detail: created.address, life: 2000 })
    quickLedgerVisible.value = false
    await load()
    openInline(created)
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 3500 })
  }
}

const txModalVisible = ref(false)
const txModalMode    = ref<DebtTxType>('DEBT')
const txModalResetKey = ref(0)
const editingTx = ref<DebtTransaction | null>(null)
function openTxForm(mode: DebtTxType) {
  if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
    toast.add({ severity: 'warn', summary: '已归档账本不可记账', life: 2000 })
    return
  }
  editingTx.value = null
  txModalMode.value = mode
  txModalVisible.value = true
}
function openEditTx(tx: DebtTransaction) {
  if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
    toast.add({ severity: 'warn', summary: '已归档账本不可编辑', life: 2000 })
    return
  }
  editingTx.value = tx
  txModalMode.value = tx.type
  txModalVisible.value = true
}
async function onSaveTx(data: CreateDebtTxDto, options: { closeAfterSave: boolean } = { closeAfterSave: true }) {
  try {
    if (data.type === 'DEBT' && data.orderNo && !data.orderNo.startsWith('[')) {
      const exists = await debtOrderNoExists(data.orderNo, editingTx.value?.id)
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
      await updateDebtTransaction(editingTx.value.id, data)
      toast.add({ severity: 'success', summary: '流水已更新', life: 2000 })
      editingTx.value = null
    } else {
      await createDebtTransaction(data)
      toast.add({ severity: 'success', summary: data.type === 'DEBT' ? '已记欠款' : '已记收款', life: 2000 })
    }
    if (options.closeAfterSave) txModalVisible.value = false
    await load()
    if (inlineLedger.value) {
      const refreshed = ledgers.value.find(l => l.id === inlineLedger.value!.id)
      if (refreshed) openInline(refreshed)
    }
    if (!options.closeAfterSave) txModalResetKey.value += 1
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 3500 })
  }
}

async function onDeleteTx(tx: DebtTransaction) {
  if (!inlineLedger.value || inlineLedger.value.status === 'ARCHIVED') {
    toast.add({ severity: 'warn', summary: '已归档账本不可删除流水', life: 2000 })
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
        toast.add({ severity: 'success', summary: '流水已删除', life: 2000 })
        await load()
        if (inlineLedger.value) {
          const refreshed = ledgers.value.find(l => l.id === inlineLedger.value!.id)
          if (refreshed) openInline(refreshed)
        }
      } catch (e: any) {
        toast.add({ severity: 'error', summary: '删除失败', detail: e?.message || String(e), life: 3500 })
      }
    },
  })
}

async function onArchiveLedger() {
  if (!inlineLedger.value) return
  try {
    const archivedAddress = inlineLedger.value.address
    await archiveLedger(inlineLedger.value.id)
    toast.add({ severity: 'success', summary: '账本已归档', detail: archivedAddress, life: 2000 })
    closeInline()
    await load()
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '归档失败', detail: e?.message || String(e), life: 3500 })
  }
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

async function copyLedgerText(value: string | undefined, label: string) {
  const text = (value || '').trim()
  if (!text) {
    toast.add({ severity: 'warn', summary: `${label}为空`, life: 1500 })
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
    toast.add({ severity: 'success', summary: `已复制${label}`, detail: text, life: 1600 })
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '复制失败', detail: e?.message || String(e), life: 2500 })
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

  <!-- KPI summary row -->
  <div class="kpi-row">
    <div class="kpi-item c-danger">
      <span class="kpi-lbl">待收总额 (Total Receivable)</span>
      <span class="kpi-val">{{ totalReceivable < 0 ? '结余 ¥' + Math.abs(totalReceivable).toLocaleString() : '¥' + totalReceivable.toLocaleString() }}</span>
      <span class="kpi-sub">全部账本当前余额汇总</span>
      <i class="ti ti-trending-up"></i>
    </div>
    <div class="kpi-item c-warn">
      <span class="kpi-lbl">有欠款账本 (Debt Ledgers)</span>
      <span class="kpi-val">{{ debtLedgerCount }}</span>
      <span class="kpi-sub">当前需要跟进收款</span>
      <i class="ti ti-folder-exclamation"></i>
    </div>
    <div class="kpi-item c-primary">
      <span class="kpi-lbl">活跃账本 (Active Ledgers)</span>
      <span class="kpi-val">{{ activeLedgerCount }}</span>
      <span class="kpi-sub">当前处于记账状态</span>
      <i class="ti ti-books"></i>
    </div>
    <div class="kpi-item">
      <span class="kpi-lbl">流水总数 (Transactions)</span>
      <span class="kpi-val">{{ totalTxCount }}</span>
      <span class="kpi-sub">已记录欠款与收款</span>
      <i class="ti ti-arrows-exchange"></i>
    </div>
    <div class="kpi-item">
      <span class="kpi-lbl">客户结余 (Credit Ledgers)</span>
      <span class="kpi-val">{{ creditLedgerCount }}</span>
      <span class="kpi-sub">存在预收或多付款</span>
      <i class="ti ti-wallet"></i>
    </div>
  </div>

  <!-- Filter bar -->
  <div class="ledger-toolbar-row">
    <section class="ledger-filter-card">
      <div class="pv-filter">
        <span class="ledger-search-wrap">
          <i class="ti ti-search"></i>
          <InputText v-model="filters.search" placeholder="&#25628;&#32034;&#22320;&#22336;&#12289;&#23458;&#25143;&#25110;&#30005;&#35805;..." class="ledger-search" />
        </span>
        <div class="filter-segments">
          <div class="status-segment">
            <button type="button" :class="{ active: filters.status === 'ACTIVE' }" @click="filters.status = 'ACTIVE'">&#35760;&#36134;&#20013;</button>
            <button type="button" :class="{ active: filters.status === 'ARCHIVED' }" @click="filters.status = 'ARCHIVED'">&#24050;&#24402;&#26723;</button>
            <button type="button" :class="{ active: filters.status === '' }" @click="filters.status = ''">&#20840;&#37096;</button>
          </div>
          <div class="filter-segment type-segment" aria-label="&#23458;&#25143;&#31867;&#22411;">
            <button
              v-for="option in TYPE_OPTIONS"
              :key="option.value || 'all'"
              type="button"
              :class="{ active: filters.type === option.value }"
              @click="filters.type = option.value"
            >{{ option.label }}</button>
          </div>
          <div class="filter-segment sort-segment" aria-label="&#25490;&#24207;&#26041;&#24335;">
            <button
              v-for="option in SORT_OPTIONS"
              :key="option.value"
              type="button"
              :class="{ active: sortMode === option.value }"
              @click="sortMode = option.value"
            >{{ option.label }}</button>
          </div>
        </div>
        <span class="pv-count">&#20849; {{ filtered.length }} / {{ ledgers.length }} &#20010;&#36134;&#26412;</span>
      </div>
    </section>

    <section class="ledger-actions-card">
      <div class="ledger-page-actions">
        <Button icon="ti ti-bolt" label="&#38646;&#21806;&#23458;&#25143;&#24555;&#36895;&#24314;&#26723;" size="small" severity="secondary" outlined class="quick-ledger-btn" @click="openQuickLedger" />
        <Button icon="ti ti-plus" label="&#26032;&#24314;&#36134;&#26412;" size="small" @click="newLedgerVisible = true" />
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

                <div class="ledger-card-meta">
                  <button type="button" class="ledger-meta-chip" :class="{ 'pv-fallback': !l.recipient }" title="复制联系人"
                          @click.stop="copyLedgerText(l.recipient || l.customer, '联系人')">
                    <i class="ti ti-user"></i>{{ l.recipient || l.customer }}<i class="ti ti-copy ledger-copy-icon"></i>
                  </button>
                  <button type="button" class="ledger-meta-chip" :class="{ 'pv-muted': !l.recipientPhone && !l.phone }" title="复制联系电话"
                          @click.stop="copyLedgerText(l.recipientPhone || l.phone, '联系电话')">
                    <i class="ti ti-phone"></i>{{ l.recipientPhone || l.phone || '—' }}<i class="ti ti-copy ledger-copy-icon"></i>
                  </button>
                  <span class="ledger-meta-chip"><i class="ti ti-history"></i>{{ l.txCount }} 条流水</span>
                  <span class="ledger-meta-chip"><i class="ti ti-clock"></i>{{ l.lastTx || '暂无流水' }}</span>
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
            <span class="ip-type-tag"><i :class="typeIcon(inlineLedger.type)"></i>{{ typeLabel(inlineLedger.type) }}</span>
            <button type="button" class="ip-contact-tag" @click="copyLedgerText(inlineLedger.recipient || inlineLedger.customer, '联系人')">
              <i class="ti ti-user"></i>{{ inlineLedger.recipient || inlineLedger.customer }}
            </button>
            <button type="button" class="ip-contact-tag" :class="{ muted: !inlineLedger.recipientPhone && !inlineLedger.phone }"
                    @click="copyLedgerText(inlineLedger.recipientPhone || inlineLedger.phone, '联系电话')">
              <i class="ti ti-phone"></i>{{ inlineLedger.recipientPhone || inlineLedger.phone || '—' }}
            </button>
          </div>
        </div>
        <button type="button" class="ip-more-btn" title="账本信息"><i class="ti ti-dots-vertical"></i></button>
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
            <i class="ti ti-archive"></i>已归档，不可继续记账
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
                <span class="tx-dot"></span>
              </div>
              <div class="tx-main">
                <span class="tx-date">{{ tx.date }}</span>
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
                <button type="button" class="tx-action" title="编辑" @click="openEditTx(tx)"><i class="ti ti-pencil"></i></button>
                <button type="button" class="tx-action danger" title="删除" @click="onDeleteTx(tx)"><i class="ti ti-trash"></i></button>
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

  <LedgerFormModal :visible="newLedgerVisible" @save="onSaveLedger" @close="newLedgerVisible = false" />
  <Dialog
    :visible="quickLedgerVisible"
    @update:visible="v => { if (!v) quickLedgerVisible = false }"
    modal
    class="ql-dialog"
    :style="{ width: '520px' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      header: { class: 'ql-dlg-header' },
      content: { class: 'ql-dlg-content' },
      footer: { class: 'ql-dlg-footer' },
    }"
  >
    <template #header>
      <div class="ql-header">
        <div class="ql-header-icon"><i class="ti ti-bolt"></i></div>
        <div class="ql-header-text">
          <div class="ql-header-title">快速建账</div>
          <div class="ql-header-sub">为一次性零售客户快速创建客户档案和地址账本</div>
        </div>
      </div>
    </template>

    <div class="quick-form">
      <div class="ql-preview">
        <div class="ql-preview-avatar type-retail"><i :class="typeIcon('RETAIL')"></i></div>
        <div class="ql-preview-meta">
          <div class="ql-preview-name" :class="{ placeholder: !quickForm.name.trim() }">{{ quickPreviewName }}</div>
          <div class="ql-preview-sub">
            <span class="ql-chip"><i :class="typeIcon('RETAIL')"></i>零售客户</span>
            <span class="ql-preview-phone" :class="{ muted: !quickForm.phone.trim() }">
              <i class="ti ti-phone"></i>{{ quickPreviewPhone }}
            </span>
          </div>
        </div>
      </div>

      <div class="field-row">
        <div class="field">
          <label class="lbl">姓名 <span class="req">*</span></label>
          <span class="p-input-icon-left full">
            <i class="ti ti-user in-icon"></i>
            <InputText ref="quickNameInput" v-model="quickForm.name" placeholder="例：张先生" class="full has-icon" autofocus
                       @keydown.enter.prevent="focusNextQuickInput('name')" />
          </span>
        </div>
        <div class="field">
          <label class="lbl">电话</label>
          <span class="p-input-icon-left full">
            <i class="ti ti-phone in-icon"></i>
            <InputText ref="quickPhoneInput" v-model="quickForm.phone" placeholder="请输入联系电话" class="full has-icon"
                       @keydown.enter.prevent="focusNextQuickInput('phone')" />
          </span>
        </div>
      </div>
      <div class="field">
        <label class="lbl">地址 <span class="req">*</span></label>
        <span class="p-input-icon-left full">
          <i class="ti ti-map-pin in-icon"></i>
          <InputText ref="quickAddressInput" v-model="quickForm.address" placeholder="送货地址" class="full has-icon"
                     @keydown.enter.prevent="focusNextQuickInput('address')" />
        </span>
      </div>
      <div class="field">
        <label class="lbl">备注</label>
        <Textarea ref="quickRemarkInput" v-model="quickForm.remark" placeholder="账期 / 说明，例如：2天账期" rows="3" auto-resize class="full"
                  @keydown.enter.prevent="focusNextQuickInput('remark')" />
      </div>
    </div>
    <template #footer>
      <div class="ql-footer">
        <div class="ql-footer-tip">
          <i class="ti ti-info-circle"></i>
          <span>创建后自动打开右侧流水</span>
        </div>
        <div class="ql-footer-actions">
          <Button label="取消" severity="secondary" text @click="quickLedgerVisible = false" />
          <Button label="创建零售账本" icon="ti ti-device-floppy" :disabled="!canSaveQuickLedger" @click="onSaveQuickLedger" />
        </div>
      </div>
    </template>
  </Dialog>
  <DebtTxFormModal :visible="txModalVisible" :mode="txModalMode" :ledger="inlineLedger"
                   :editing-tx="editingTx" :reset-key="txModalResetKey"
                   @save="onSaveTx" @close="txModalVisible = false; editingTx = null" />
</template>

<style scoped>
/* Toolbar / filter — match SupplierView, GoodsView, CustomerView */
.pv-toolbar    { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: #f5f7fa; border-bottom: 1px solid #d0d8e4; flex-shrink: 0; }
.ledger-toolbar-row { display: flex; align-items: stretch; gap: 12px; padding: 0 10px; flex-shrink: 0; }
.ledger-filter-card,
.ledger-actions-card { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
.ledger-filter-card { flex: 1; min-width: 0; }
.ledger-actions-card { flex-shrink: 0; }
.ledger-page-actions { display: flex; align-items: center; gap: 7px; }
.ledger-page-actions :deep(.p-button) { height: 34px; padding: 0 12px; border-radius: 7px; font-size: 11px; font-weight: 700; }
.pv-filter     { display: flex; align-items: center; gap: 10px; width: 100%; min-width: 0; height: auto; padding: 0; border: 0; background: transparent; overflow: visible; flex-shrink: 0; }
.pv-label      { font-size: 12px; color: #555; }
.pv-spacer     { flex: 1; }
.pv-count      { margin-left: auto; color: #505f76; font-size: 11px; font-weight: 600; white-space: nowrap; }
.pv-muted      { color: #bbb; }

:deep(.quick-ledger-btn.p-button) {
  background: #1f3f77;
  border-color: #1f3f77;
  color: #fff;
  font-weight: 700;
  box-shadow: 0 2px 6px rgba(31, 63, 119, .18);
}
:deep(.quick-ledger-btn.p-button:hover) {
  background: #17345f;
  border-color: #17345f;
}
:deep(.quick-ledger-btn.p-button .p-button-icon) {
  font-size: 14px;
}

/* KPI row — match PurchaseView inline KPI style */
.kpi-row       { display: flex; align-items: center; gap: 20px; padding: 8px 12px; background: #fff; border-bottom: 1px solid #e5e9ef; flex-shrink: 0; flex-wrap: wrap; }
.kpi-item      { display: inline-flex; align-items: baseline; gap: 6px; font-size: 12px; color: #666; }
.kpi-item i    { font-size: 15px; color: #999; align-self: center; }
.kpi-val       { font-size: 15px; font-weight: 700; color: #1a2745; font-variant-numeric: tabular-nums; }
.kpi-lbl       { color: #888; }
.kpi-item.c-primary i, .kpi-item.c-primary .kpi-val { color: #3b5998; }
.kpi-item.c-warn    i, .kpi-item.c-warn    .kpi-val { color: #b56c00; }
.kpi-item.c-danger  i, .kpi-item.c-danger  .kpi-val { color: #c62828; }
.kpi-item.c-danger .kpi-val { font-size: 17px; }

.pv-empty      { padding: 40px; text-align: center; color: #94a3b8; font-size: 13px;
                 display: flex; flex-direction: column; align-items: center; gap: 8px; }
.pv-empty i    { font-size: 32px; color: #cbd5e1; }
.pv-empty p    { margin: 0; }

.ledger-body   { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.ledger-list   { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 8px 10px 10px; background: #fff; overflow: hidden; }
.ledger-card-scroll { flex: 1; min-height: 0; overflow: auto; }
.ledger-card-list { display: flex; flex-direction: column; }

/* Address cards: compact business rows with clearer information hierarchy */
.ledger-card { position: relative; border: 1px solid transparent; border-bottom: 1px solid #eef0f5; background: #fff;
               padding: 8px 13px; cursor: pointer; transition: background .15s ease, border-color .15s ease, box-shadow .15s ease; }
.ledger-card:hover { background: #f8fafc; border-color: #e2e8f0; }
.ledger-card.selected { background: #f3f6fb; border-color: #b8c9e6; box-shadow: inset 0 0 0 1px #c5d3ea; }
.ledger-card.archived { opacity: .55; }
.ledger-card.has-debt::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 5px; background: #c62828; }
.ledger-card.has-credit::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 5px; background: #3b5998; }
.ledger-card.has-neutral::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 5px; background: #cbd5e1; }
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
  color: #1d4ed8;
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
.ledger-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; }
.ledger-card-title-wrap { min-width: 0; flex: 1; }
.ledger-card-title-line { display: flex; align-items: center; gap: 7px; min-width: 0; }
.ledger-card-title { font-size: 14px; line-height: 1.32; font-weight: 750; color: #111827;
                     white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 90px; }
.ledger-card-customer { display: flex; align-items: center; gap: 4px; min-width: 0; margin-top: 3px;
                        font-size: 12px; color: #64748b; }
.ledger-card-customer i { flex-shrink: 0; font-size: 13px; color: #94a3b8; }
.ledger-card-customer span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ledger-inline-contact { display: inline-flex; align-items: center; gap: 3px; flex-shrink: 0;
                         max-width: 116px; font-size: 11.5px; color: #64748b; font-variant-numeric: tabular-nums;
                         white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ledger-inline-contact i { font-size: 12px; color: #94a3b8; }
.contact-tag {
  min-height: 20px;
  padding: 1px 7px;
  border: 1px solid #dbeafe;
  border-radius: 999px;
  background: #eff6ff;
  font-family: inherit;
  cursor: pointer;
  transition: background .15s ease, border-color .15s ease, color .15s ease;
}
.contact-person {
  color: #1d4ed8;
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
.ledger-card-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 5px;
                    font-size: 12px; color: #64748b; }
.ledger-meta-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 20px; color: #64748b; }
.ledger-meta-chip i { font-size: 13px; color: #94a3b8; }
.ledger-card-amount { min-width: 112px; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex-shrink: 0; text-align: right; }
.ledger-card-amount-value { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 20px; line-height: 1.15; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; -webkit-text-stroke: .2px currentColor; }
.ledger-status-pill { display: inline-flex; align-items: center; gap: 5px; padding: 1px 8px; border-radius: 999px;
                      font-size: 12px; font-weight: 600; white-space: nowrap; }
.ledger-status-pill.active { background: #fffbeb; color: #b45309; }
.ledger-status-pill.muted { background: #f1f5f9; color: #64748b; }
.ledger-status-pill span { width: 6px; height: 6px; border-radius: 999px; background: currentColor; }
.ledger-customer-pill { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px;
                        font-size: 12px; font-weight: 600; white-space: nowrap; }
.ledger-customer-pill.inactive { background: #fef2f2; color: #b91c1c; }
.ledger-customer-pill i { font-size: 12px; }

/* Inline pane */
.inline-pane   { width: 600px; flex-shrink: 0; border-left: 1px solid #e5e7eb; background: #fff; display: flex; flex-direction: column; overflow: hidden; }
.ip-header     { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid #e4e8f0; }
.ip-header i   { color: #94a3b8; font-size: 16px; }
.ip-title      { flex: 1; font-size: 14px; font-weight: 600; color: #1f2937; }

.ip-info         { padding: 14px; border-bottom: 1px solid #e5e7eb; background: #f8fafc; }
.ip-info-top     { display: flex; align-items: stretch; justify-content: space-between; gap: 12px; }
.ip-identity     { flex: 1; min-width: 0; display: flex; align-items: flex-start; gap: 10px; padding-top: 2px; }
.ip-info-text    { flex: 1; min-width: 0; }
.ip-addr         { font-size: 15px; line-height: 1.35; font-weight: 800; color: #111827;
                   white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ip-cust-line    { display: flex; align-items: center; gap: 8px; min-width: 0; margin-top: 6px; }
.ip-cust         { display: inline-flex; align-items: center; gap: 4px; min-width: 0;
                   font-size: 12.5px; color: #475569; font-weight: 600; }
.ip-cust i       { flex-shrink: 0; font-size: 13px; color: #94a3b8; }
.ip-cust         { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ip-total        { min-width: 150px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px;
                   background: #fff; text-align: right; box-shadow: 0 1px 2px rgba(15, 23, 42, .04); }
.ip-total.debt   { border-color: #fecaca; background: #fff7f7; }
.ip-total.credit { border-color: #bfdbfe; background: #f8fbff; }
.ip-total.clear  { border-color: #bbf7d0; background: #f7fef9; }
.ip-total-label  { font-size: 11px; color: #64748b; font-weight: 700; }
.ip-total-value  { margin-top: 2px; font-size: 24px; line-height: 1.1; font-weight: 850; font-variant-numeric: tabular-nums; }
.ip-contact-strip { display: flex; align-items: center; gap: 8px; min-width: 0; margin-top: 10px;
                    padding: 7px 9px; border: 1px solid #e7ebf1; border-radius: 8px; background: #fff; }
.ip-contact-item { display: inline-flex; align-items: center; gap: 5px; min-width: 0; color: #64748b;
                   font-size: 12px; font-variant-numeric: tabular-nums; }
.ip-contact-item i { flex-shrink: 0; font-size: 13px; color: #94a3b8; }
.ip-contact-item span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ip-info-bottom  { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; margin-top: 10px; }
.ip-stats        { flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; font-variant-numeric: tabular-nums; }
.ip-stat-card    { min-width: 0; padding: 7px 9px; border: 1px solid #e7ebf1; border-radius: 8px; background: #fff; }
.ip-stat-label   { display: block; font-size: 11px; line-height: 1.2; color: #94a3b8; font-weight: 700; }
.ip-stat-value   { display: block; margin-top: 3px; font-size: 13px; line-height: 1.2; font-weight: 800; color: #334155;
                   white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ip-actions      { display: flex; gap: 6px; flex-shrink: 0; }
.ip-archived-note { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px;
                    border: 1px solid #e2e8f0; border-radius: 8px; color: #94a3b8;
                    font-size: 12px; font-weight: 500; background: #f8fafc; }
.ip-archived-note i { font-size: 13px; }

.ip-body         { flex: 1; overflow-y: auto; background: #fff; }
.inline-placeholder { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
                      gap: 8px; color: #94a3b8; font-size: 13px; background: #fff; }
.inline-placeholder i { font-size: 34px; color: #cbd5e1; }
.ip-month        { padding: 8px 14px 6px 72px; font-size: 11px; font-weight: 700; color: #64748b; background: #f8fafc;
                   border-bottom: 1px solid #eef2f7; position: sticky; top: 0; z-index: 1; }
.ip-tx           { position: relative; display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 14px;
                   border-bottom: 1px solid #f1f5f9; transition: background .15s ease; }
.ip-tx:hover     { background: #f8fafc; }
.ip-tx::before   { content: ''; position: absolute; left: 63px; top: 0; bottom: 0; width: 1px; background: #e2e8f0; }
.tx-time         { position: relative; display: flex; align-items: center; gap: 8px; width: 58px; flex-shrink: 0; z-index: 0; }
.tx-date         { font-size: 11px; color: #94a3b8; font-variant-numeric: tabular-nums; width: 38px; flex-shrink: 0; text-align: right; }
.tx-dot          { width: 9px; height: 9px; border-radius: 999px; border: 2px solid #fff; box-shadow: 0 0 0 1px #cbd5e1; background: #94a3b8; flex-shrink: 0; }
.ip-tx.tx-debt .tx-dot { background: #c62828; box-shadow: 0 0 0 1px #fca5a5; }
.ip-tx.tx-paid .tx-dot { background: #047857; box-shadow: 0 0 0 1px #86efac; }
.tx-main         { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.tx-line         { display: flex; align-items: center; gap: 7px; min-width: 0; }
.tx-type         { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 999px;
                   font-size: 11px; font-weight: 700; white-space: nowrap; }
.tx-debt .tx-type { color: #b91c1c; background: #fef2f2; border: 1px solid #fee2e2; }
.tx-paid .tx-type { color: #047857; background: #ecfdf5; border: 1px solid #d1fae5; }
.tx-meta         { font-size: 13px; font-weight: 650; color: #1f2937; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tx-sub          { min-width: 0; display: flex; }
.tx-remark       { font-size: 12px; color: #64748b; min-width: 0;
                   white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tx-empty        { color: #cbd5e1; }
.tx-money        { width: 108px; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex-shrink: 0; }
.tx-amount       { font-size: 15px; line-height: 1.2; font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tx-balance      { font-size: 10px; color: #94a3b8; font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
.tx-actions      { width: 52px; display: inline-flex; align-items: center; justify-content: flex-end; gap: 2px; opacity: 0; pointer-events: none;
                   transition: opacity .15s ease; flex-shrink: 0; }
.ip-tx:hover .tx-actions { opacity: 1; pointer-events: auto; }
.tx-action       { width: 24px; height: 24px; border: none; border-radius: 6px; background: transparent;
                   color: #94a3b8; display: inline-flex; align-items: center; justify-content: center;
                   cursor: pointer; transition: background .15s ease, color .15s ease; }
.tx-action:hover { background: #eef2f9; color: #3b5998; }
.tx-action.danger:hover { background: #fef2f2; color: #c62828; }
.tx-action i     { font-size: 13px; }

/* Avatar */
.pv-fallback { color: #94a3b8; font-style: italic; }
.cust-avatar     { width: 28px; height: 28px; border-radius: 7px; color: #fff; font-weight: 700; font-size: 12px;
                   display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.cust-avatar.small { width: 22px; height: 22px; font-size: 11px; border-radius: 5px; }
.cust-avatar.lg    { width: 36px; height: 36px; font-size: 14px; border-radius: 8px; }

.num         { font-variant-numeric: tabular-nums; font-weight: 700; }
.num-debt    { color: #c62828; }
.num-clear   { color: #047857; }
.num-credit  { color: #3b5998; }

/* Prototype-aligned ledger workspace */
.ledger-workspace {
  --ledger-primary: #00236f;
  --ledger-debt: #be123c;
  --ledger-credit: #0369a1;
  --ledger-success: #047857;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  overflow: hidden;
  background: #f8fafc;
  color: #334155;
}
.ledger-action-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-shrink: 0;
}
.ledger-action-bar > span { color: #0f172a; font-size: 14px; font-weight: 750; }
.ledger-page-actions { display: flex; align-items: center; gap: 8px; }
.ledger-page-actions :deep(.p-button) {
  min-height: 32px;
  padding: 0 14px;
  font-size: 12px;
  font-weight: 700;
}
.ledger-page-actions :deep(.p-button .p-button-icon) {
  font-size: 13px;
}

.ledger-workspace .kpi-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
  padding: 0;
  border: 0;
  background: transparent;
}
.ledger-workspace .kpi-item {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "label icon"
    "value icon"
    "sub icon";
  gap: 2px 12px;
  padding: 14px 16px;
  border: 1px solid #e2e8f0;
  border-left: 4px solid #757682;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .06);
  transition: box-shadow .18s ease, transform .18s ease;
}
.ledger-workspace .kpi-item:hover {
  transform: translateY(-1px);
  box-shadow: 0 8px 18px rgba(15, 23, 42, .1);
}
.ledger-workspace .kpi-item i {
  grid-area: icon;
  align-self: start;
  color: #64748b;
  font-size: 25px;
  opacity: .55;
}
.ledger-workspace .kpi-lbl {
  grid-area: label;
  min-width: 0;
  color: #64748b;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: .04em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ledger-workspace .kpi-val {
  grid-area: value;
  min-width: 0;
  color: #0f172a;
  font-size: 20px;
  line-height: 1.2;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-text-stroke: .35px currentColor;
}
.ledger-workspace .kpi-sub {
  grid-area: sub;
  color: #94a3b8;
  font-size: 10.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ledger-workspace .kpi-item.c-danger { border-left-color: var(--ledger-debt); }
.ledger-workspace .kpi-item.c-danger i,
.ledger-workspace .kpi-item.c-danger .kpi-val { color: var(--ledger-debt); }
.ledger-workspace .kpi-item.c-warn { border-left-color: #b45309; }
.ledger-workspace .kpi-item.c-warn i { color: #b45309; }
.ledger-workspace .kpi-item.c-primary { border-left-color: var(--ledger-credit); }
.ledger-workspace .kpi-item.c-primary i,
.ledger-workspace .kpi-item.c-primary .kpi-val { color: var(--ledger-credit); }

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
  border-radius: 8px;
  background: #fff;
}
.filter-segments { margin-left: auto; display: flex; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; }
.status-segment button,
.filter-segment button {
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  font-family: inherit;
  font-size: 11px;
  font-weight: 650;
  cursor: pointer;
  white-space: nowrap;
}
.status-segment button:hover,
.filter-segment button:hover { background: #f8fafc; color: #334155; }
.status-segment button.active,
.filter-segment button.active { background: var(--ledger-primary); color: #fff; box-shadow: 0 1px 3px rgba(31, 63, 119, .2); }
.type-segment button { min-width: 44px; padding: 0 10px; }
.sort-segment { max-width: min(600px, 45vw); overflow-x: auto; scrollbar-width: thin; }
.sort-segment button { padding: 0 10px; font-size: 11px; }
.ledger-search-wrap { position: relative; display: inline-flex; align-items: center; flex: 1; max-width: 430px; }
.ledger-search-wrap > i { position: absolute; left: 10px; z-index: 1; color: #94a3b8; font-size: 15px; pointer-events: none; }
:deep(.ledger-search) { width: 100%; height: 34px; padding-left: 32px; border-color: #e2e8f0; border-radius: 7px; font-size: 11px; }
.ledger-workspace .pv-count { margin-left: auto; color: #505f76; font-size: 11px; font-weight: 600; white-space: nowrap; }

.ledger-workspace .ledger-body {
  display: grid;
  grid-template-columns: minmax(400px, 9fr) minmax(500px, 11fr);
  gap: 16px;
  min-height: 0;
  overflow: hidden;
}
.ledger-workspace .ledger-list {
  min-width: 0;
  padding: 0 4px 0 0;
  background: transparent;
}
.ledger-workspace .ledger-card-scroll { padding-right: 5px; }
.ledger-workspace .ledger-card-scroll::-webkit-scrollbar,
.ledger-workspace .ip-body::-webkit-scrollbar { width: 4px; }
.ledger-workspace .ledger-card-scroll::-webkit-scrollbar-thumb,
.ledger-workspace .ip-body::-webkit-scrollbar-thumb { border-radius: 999px; background: #cbd5e1; }
.ledger-workspace .ledger-card-list { gap: 10px; }
.ledger-workspace .ledger-card {
  padding: 10px 14px;
  border: 1px solid #e2e8f0;
  border-left: 4px solid #cbd5e1;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .05);
  transition: box-shadow .18s ease, border-color .18s ease, background .18s ease;
}
.ledger-workspace .ledger-card::before { display: none; }
.ledger-workspace .ledger-card.has-debt { border-left-color: var(--ledger-debt); }
.ledger-workspace .ledger-card.has-credit { border-left-color: var(--ledger-credit); }
.ledger-workspace .ledger-card.has-neutral { border-left-color: #94a3b8; }
.ledger-workspace .ledger-card:hover {
  border-top-color: #cbd5e1;
  border-right-color: #cbd5e1;
  border-bottom-color: #cbd5e1;
  background: #fff;
  box-shadow: 0 8px 18px rgba(15, 23, 42, .09);
}
.ledger-workspace .ledger-card.selected {
  border-top-color: #90a8ff;
  border-right-color: #90a8ff;
  border-bottom-color: #90a8ff;
  background: #f8faff;
  box-shadow: 0 0 0 2px rgba(0, 35, 111, .08), 0 8px 18px rgba(15, 23, 42, .08);
}
.ledger-workspace .ledger-card.archived { opacity: .62; filter: grayscale(.2); }
.ledger-workspace .ledger-card-inner { display: block; }
.ledger-workspace .ledger-card-title { font-size: 14px; font-weight: 750; color: #0f172a; }
.ledger-workspace .ledger-card-customer { margin-top: 3px; gap: 6px; font-size: 12px; }
.ledger-type-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 750;
}
.ledger-type-pill.type-company { color: #1d4ed8; background: #dbeafe; }
.ledger-type-pill.type-individual { color: #047857; background: #d1fae5; }
.ledger-type-pill.type-retail { color: #b45309; background: #fef3c7; }
.ledger-workspace .ledger-card-amount { min-width: 120px; }
.ledger-workspace .ledger-card-amount-value { font-size: 21px; }
.ledger-workspace .ledger-card-meta { gap: 6px; margin-top: 8px; }
.ledger-workspace .ledger-meta-chip {
  min-height: 20px;
  padding: 1px 7px;
  border: 0;
  border-radius: 999px;
  background: #f8fafc;
  color: #64748b;
  font-family: inherit;
  font-size: 11px;
}
button.ledger-meta-chip { cursor: pointer; }
button.ledger-meta-chip:hover { background: #eef2f7; color: var(--ledger-primary); }
button.ledger-meta-chip .ledger-copy-icon { margin-left: 2px; font-size: 11px; opacity: .55; }
button.ledger-meta-chip:hover .ledger-copy-icon { color: var(--ledger-primary); opacity: 1; }
.ledger-workspace .ledger-status-pill { margin-left: auto; }

.ledger-workspace .inline-pane {
  width: auto;
  min-width: 0;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 6px 20px rgba(15, 23, 42, .08);
}
.ip-detail-header {
  display: flex;
  align-items: flex-start;
  gap: 18px;
  padding: 20px 22px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
}
.ip-detail-identity { flex: 1; min-width: 0; padding-top: 2px; }
.ledger-type-logo.detail-logo {
  width: 76px;
  height: 76px;
  border-radius: 14px;
  box-shadow: 0 4px 10px rgba(15, 23, 42, .12);
}
.ledger-type-logo.detail-logo i { font-size: 34px; }
.ledger-workspace .ip-addr {
  font-size: 20px;
  line-height: 1.25;
  font-weight: 800;
  color: #0f172a;
}
.ledger-workspace .ip-cust-line { margin-top: 7px; }
.ledger-workspace .ip-cust { font-size: 13px; }
.ip-remark {
  min-width: 0;
  color: #94a3b8;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ip-detail-tags { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 13px; }
.ip-status-tag,
.ip-type-tag,
.ip-contact-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 25px;
  padding: 3px 9px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #fff;
  color: #64748b;
  font-family: inherit;
  font-size: 11px;
  font-weight: 650;
}
.ip-status-tag.active { border-color: var(--ledger-primary); background: var(--ledger-primary); color: #fff; }
.ip-status-tag.archived { background: #e2e8f0; color: #64748b; }
.ip-type-tag { color: var(--ledger-credit); }
.ip-contact-tag { cursor: pointer; }
.ip-contact-tag:hover { border-color: #cbd5e1; background: #f1f5f9; color: var(--ledger-primary); }
.ip-contact-tag.muted { color: #cbd5e1; }
.ip-more-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #64748b;
  cursor: default;
}
.ip-more-btn:hover { background: #e9e7ef; }

.ip-summary-row {
  display: flex;
  align-items: stretch;
  gap: 18px;
  padding: 14px 22px;
  border-bottom: 1px solid #e2e8f0;
  background: #fff;
}
.ip-balance-card {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 12px 16px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #f8fafc;
}
.ip-balance-card.debt { border-color: #fecdd3; background: rgba(255, 218, 214, .25); }
.ip-balance-card.credit { border-color: #bae6fd; background: #f0f9ff; }
.ip-balance-card.clear { border-color: #bbf7d0; background: #f0fdf4; }
.ip-balance-card .ip-total-label {
  color: #64748b;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: .08em;
  text-transform: uppercase;
}
.ip-balance-card.debt .ip-total-label { color: var(--ledger-debt); }
.ip-balance-card.credit .ip-total-label { color: var(--ledger-credit); }
.ip-balance-card.clear .ip-total-label { color: var(--ledger-success); }
.ip-balance-card .ip-total-value { margin-top: 4px; font-size: 29px; line-height: 1; }
.ip-balance-card p { margin: 6px 0 0; color: #94a3b8; font-size: 10.5px; }
.ip-balance-stats { display: flex; flex-wrap: wrap; gap: 5px 18px; margin-top: 6px; color: #64748b; font-size: 10.5px; }
.ip-balance-stats span { display: inline-flex; align-items: center; gap: 5px; }
.ip-balance-stats strong { font-weight: 800; }
.ledger-workspace .ip-actions {
  display: grid;
  grid-template-rows: repeat(3, minmax(0, 1fr));
  gap: 6px;
  width: 152px;
  flex-shrink: 0;
}
.ledger-workspace .ip-actions :deep(.p-button) {
  width: 100%;
  height: 100%;
  min-height: 0;
  justify-content: center;
}
.archive-action-wrap { display: block; min-height: 0; }
.archive-action-wrap :deep(.p-button) { width: 100%; height: 100%; }
.archive-action-wrap :deep(.p-button:not(:disabled)) {
  border-color: #64748b;
  background: #64748b;
  color: #fff;
}
.archive-action-wrap :deep(.p-button:not(:disabled):hover) {
  border-color: #475569;
  background: #475569;
  color: #fff;
}
.ledger-workspace .ip-actions :deep(.p-button:first-child) {
  border-color: var(--ledger-debt);
  background: var(--ledger-debt);
}
.ledger-workspace .ip-actions :deep(.p-button:nth-child(2)) {
  border-color: var(--ledger-credit);
  background: var(--ledger-credit);
  color: #fff;
}
.ledger-workspace .ip-actions :deep(.p-button:nth-child(2):hover) {
  border-color: #075985;
  background: #075985;
}
.ledger-workspace .ip-body { padding: 0 22px 22px; }
.ip-timeline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 0 14px;
}
.ip-timeline-header h3 { margin: 0; color: #0f172a; font-size: 14px; font-weight: 800; }
.ip-timeline-header p { margin: 2px 0 0; color: #94a3b8; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; }
.ip-timeline-header > span { color: var(--ledger-primary); font-size: 11px; font-weight: 700; }
.ip-timeline { position: relative; padding-bottom: 6px; }
.ip-timeline::before {
  content: '';
  position: absolute;
  left: 10px;
  top: 43px;
  bottom: 14px;
  width: 2px;
  background: #e2e8f0;
}
.ledger-workspace .ip-month {
  position: relative;
  z-index: 1;
  padding: 10px 0 7px 38px;
  border: 0;
  background: #fff;
  color: #475569;
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: .04em;
}
.ledger-workspace .ip-tx {
  position: relative;
  z-index: 1;
  align-items: flex-start;
  gap: 14px;
  min-height: 82px;
  padding: 8px 4px 18px 0;
  border-bottom: 0;
}
.ledger-workspace .ip-tx:hover { background: transparent; }
.ledger-workspace .ip-tx::after {
  content: '';
  position: absolute;
  z-index: -1;
  left: 34px;
  right: 0;
  top: 2px;
  bottom: 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  transition: background .15s ease, border-color .15s ease;
}
.ledger-workspace .ip-tx:hover::after {
  border-color: #dbe3ee;
  background: #eef2f7;
}
.ledger-workspace .ip-tx::before { display: none; }
.ledger-workspace .tx-time { width: 22px; justify-content: center; padding-top: 4px; }
.ledger-workspace .tx-date {
  position: static;
  display: block;
  width: auto;
  margin-bottom: 4px;
  color: #64748b;
  font-size: 10.5px;
  font-weight: 650;
  text-align: left;
  white-space: nowrap;
}
.ledger-workspace .tx-dot {
  width: 20px;
  height: 20px;
  border: 6px solid #fff;
  box-shadow: 0 0 0 2px #cbd5e1;
}
.ledger-workspace .ip-tx.tx-debt .tx-dot { background: var(--ledger-debt); box-shadow: 0 0 0 2px var(--ledger-debt); }
.ledger-workspace .ip-tx.tx-paid .tx-dot { background: var(--ledger-success); box-shadow: 0 0 0 2px var(--ledger-success); }
.ledger-workspace .tx-main { gap: 3px; padding-left: 4px; }
.ledger-workspace .tx-line { gap: 8px; }
.ledger-workspace .tx-type { order: 2; height: 20px; padding: 0 7px; font-size: 10px; }
.ledger-workspace .tx-meta { font-size: 13.5px; font-weight: 750; color: #0f172a; }
.ledger-workspace .tx-remark { font-size: 11px; }
.ledger-workspace .tx-money { width: 125px; }
.ledger-workspace .tx-amount { font-size: 16px; }
.ip-timeline-end {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 18px;
  padding-top: 2px;
  color: #94a3b8;
  font-size: 10.5px;
  font-style: italic;
}
.ip-timeline-end span {
  width: 10px;
  height: 10px;
  margin-left: 6px;
  border-radius: 50%;
  background: #cbd5e1;
  box-shadow: 0 0 0 4px #fff;
  flex-shrink: 0;
}
.ledger-workspace .num-debt { color: var(--ledger-debt); }
.ledger-workspace .num-credit { color: var(--ledger-credit); }
.ledger-workspace .num-clear { color: var(--ledger-success); }

:deep(.ql-dlg-header) { padding: 0 !important; border-bottom: 1px solid #eef0f5; }
:deep(.ql-dlg-content) { padding: 18px 22px 6px !important; background: #fff; }
:deep(.ql-dlg-footer) { padding: 12px 18px !important; border-top: 1px solid #eef0f5; background: #fafbfc; }

.ql-header { display: flex; align-items: center; gap: 12px; padding: 16px 22px 14px; width: 100%; }
.ql-header-icon {
  width: 38px; height: 38px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  background: #1f3f77; color: #fff; font-size: 18px; flex-shrink: 0;
  box-shadow: 0 4px 10px rgba(31, 63, 119, .22);
}
.ql-header-title { font-size: 15px; font-weight: 700; color: #111827; line-height: 1.2; }
.ql-header-sub { font-size: 11.5px; color: #94a3b8; margin-top: 3px; line-height: 1.35; }

.quick-form { display: flex; flex-direction: column; gap: 14px; }
.ql-preview {
  display: flex; align-items: center; gap: 12px; padding: 12px 14px;
  border: 1px solid #e4e8f0; border-radius: 8px;
  background: linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%);
}
.ql-preview-avatar {
  width: 40px; height: 40px; border: 1px solid; border-radius: 9px;
  display: flex; align-items: center; justify-content: center;
  font-size: 16px; font-weight: 800; flex-shrink: 0;
  box-shadow: 0 2px 6px rgba(0, 0, 0, .08);
}
.ql-preview-avatar.type-retail { color: #b45309; background: #fffbeb; border-color: #fde68a; }
.ql-preview-avatar i { font-size: 21px; }
.ql-preview-meta { flex: 1; min-width: 0; }
.ql-preview-name {
  font-size: 14px; font-weight: 700; color: #1f2937;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.ql-preview-name.placeholder { color: #cbd5e1; font-weight: 600; font-style: italic; }
.ql-preview-sub { display: flex; align-items: center; gap: 8px; margin-top: 5px; font-size: 11px; }
.ql-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px;
  border-radius: 999px; color: #3b5998; background: #eef2f9; border: 1px solid #d8e1f0;
  font-size: 11px; font-weight: 700; white-space: nowrap;
}
.ql-chip i { font-size: 11px; }
.ql-preview-phone { display: inline-flex; align-items: center; gap: 4px; color: #64748b; font-variant-numeric: tabular-nums; }
.ql-preview-phone.muted { color: #cbd5e1; }
.ql-preview-phone i { font-size: 12px; }

.field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.lbl { font-size: 11.5px; font-weight: 600; color: #475569; letter-spacing: .2px; }
.req { color: #dc2626; margin-left: 2px; }
.full { width: 100%; }
:deep(.has-icon) { padding-left: 32px !important; }
.p-input-icon-left { position: relative; display: block; }
.in-icon {
  position: absolute; left: 10px; top: 50%; transform: translateY(-50%);
  color: #94a3b8; font-size: 14px; pointer-events: none; z-index: 1;
}

.ql-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; }
.ql-footer-tip { display: inline-flex; align-items: center; gap: 5px; color: #94a3b8; font-size: 11px; }
.ql-footer-tip i { font-size: 13px; color: #cbd5e1; }
.ql-footer-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }

@media (max-width: 1180px) {
  .ledger-workspace { overflow-y: auto; }
  .ledger-workspace .kpi-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .ledger-workspace .pv-filter { flex-wrap: wrap; }
  .filter-segments { margin-left: 0; flex-wrap: wrap; }
  .ledger-workspace .ledger-body {
    grid-template-columns: 1fr;
    overflow: visible;
  }
  .ledger-workspace .ledger-list { min-height: 420px; }
  .ledger-workspace .inline-pane { min-height: 620px; }
  .ledger-card-top { gap: 12px; }
  .ledger-card-title-line { flex-wrap: wrap; row-gap: 3px; }
  .ledger-card-title { flex-basis: 100%; }
  .ledger-card-amount { min-width: 98px; }
  .ledger-card-amount-value { font-size: 18px; }
}

@media (max-width: 820px) {
  .ledger-workspace .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ledger-toolbar-row { flex-direction: column; }
  .ledger-actions-card { width: 100%; }
  .ledger-page-actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
  .ip-detail-header,
  .ip-summary-row { flex-direction: column; }
  .ip-more-btn { position: absolute; align-self: flex-end; }
  .ledger-workspace .ip-info-top,
  .ledger-workspace .ip-info-bottom { flex-direction: column; align-items: stretch; }
  .ledger-workspace .ip-total,
  .ledger-workspace .ip-actions { width: 100%; }
}
</style>
