<script setup lang="ts">
import { reactive, ref, computed, onMounted, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Textarea from 'primevue/textarea'
import {
  getLedgers, getLedgerTransactions, createCustomer, createLedger, createDebtTransaction, updateDebtTransaction,
  deleteDebtTransaction, archiveLedger, debtOrderNoExists, avatarColor, customerInitial,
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

const STATUS_OPTIONS = [
  { label: '记账中', value: 'ACTIVE' as const },
  { label: '已归档', value: 'ARCHIVED' as const },
  { label: '全部',   value: '' as const },
]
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
const quickPreviewInitial = computed(() => customerInitial(quickPreviewName.value, 'RETAIL'))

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
  if (t === 'COMPANY') return 'ti ti-building-store'
  if (t === 'RETAIL') return 'ti ti-shopping-bag'
  return 'ti ti-user'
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
  <!-- Toolbar -->
  <div class="pv-toolbar">
    <Button icon="ti ti-plus" label="新建账本" size="small" @click="newLedgerVisible = true" />
    <Button icon="ti ti-bolt" label="零售客户快速建账" size="small" class="quick-ledger-btn" @click="openQuickLedger" />
    <Button icon="ti ti-file-export" label="导出" size="small" severity="secondary" outlined disabled />
    <span class="pv-spacer" />
    <span class="pv-count">共 {{ ledgers.length }} 个账本</span>
  </div>

  <!-- KPI summary row -->
  <div class="kpi-row">
    <div class="kpi-item c-danger">
      <i class="ti ti-cash"></i>
      <span class="kpi-val">{{ totalReceivable < 0 ? '结余 ¥' + Math.abs(totalReceivable).toLocaleString() : '¥' + totalReceivable.toLocaleString() }}</span>
      <span class="kpi-lbl">待收总额</span>
    </div>
    <div class="kpi-item c-warn">
      <i class="ti ti-alert-circle"></i>
      <span class="kpi-val">{{ debtLedgerCount }}</span>
      <span class="kpi-lbl">有欠款账本</span>
    </div>
    <div class="kpi-item c-primary">
      <i class="ti ti-book-2"></i>
      <span class="kpi-val">{{ activeLedgerCount }}</span>
      <span class="kpi-lbl">活跃账本</span>
    </div>
    <div class="kpi-item">
      <i class="ti ti-history"></i>
      <span class="kpi-val">{{ totalTxCount }}</span>
      <span class="kpi-lbl">流水总数</span>
    </div>
    <div class="kpi-item">
      <i class="ti ti-wallet"></i>
      <span class="kpi-val">{{ creditLedgerCount }}</span>
      <span class="kpi-lbl">客户结余</span>
    </div>
  </div>

  <!-- Filter bar -->
  <div class="pv-filter">
    <span class="pv-label">状态</span>
    <Select v-model="filters.status" :options="STATUS_OPTIONS" option-label="label" placeholder="全部" option-value="value" size="small" style="width:110px" />
    <span class="pv-label">类型</span>
    <Select v-model="filters.type" :options="TYPE_OPTIONS" option-label="label" placeholder="全部" option-value="value" size="small" style="width:100px" />
    <span class="pv-label">排序</span>
    <Select v-model="sortMode" :options="SORT_OPTIONS" option-label="label" option-value="value" size="small" style="width:140px" />
    <span class="pv-label">搜索</span>
    <InputText v-model="filters.search" placeholder="地址 / 客户名 / 电话…" size="small" style="width:260px" />
    <span class="pv-spacer" />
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
              <div class="ledger-type-logo card-avatar" :class="`type-${l.type.toLowerCase()}`">
                <i :class="typeIcon(l.type)"></i>
              </div>

              <div class="ledger-card-main">
                <div class="ledger-card-top">
                  <div class="ledger-card-title-wrap">
                    <div class="ledger-card-title-line">
                      <div class="ledger-card-title">{{ l.address }}</div>
                      <button
                        type="button"
                        class="ledger-inline-contact contact-tag contact-person"
                        :class="{ 'pv-fallback': !l.recipient }"
                        :title="`复制联系人：${l.recipient || l.customer}`"
                        @click.stop="copyLedgerText(l.recipient || l.customer, '联系人')"
                      >
                        <i class="ti ti-user"></i>{{ l.recipient || l.customer }}
                      </button>
                      <button
                        type="button"
                        class="ledger-inline-contact contact-tag contact-phone"
                        :class="{ 'pv-fallback': !l.recipientPhone, 'pv-muted': !l.recipientPhone && !l.phone }"
                        :title="`复制联系电话：${l.recipientPhone || l.phone || ''}`"
                        @click.stop="copyLedgerText(l.recipientPhone || l.phone, '联系电话')"
                      >
                        <i class="ti ti-phone"></i>{{ l.recipientPhone || l.phone || '—' }}
                      </button>
                    </div>
                    <div class="ledger-card-customer">
                      <i :class="typeIcon(l.type)"></i>
                      <span>{{ l.customer }}</span>
                    </div>
                  </div>

                  <div class="ledger-card-amount">
                    <span class="ledger-card-amount-label">{{ l.total < 0 ? '客户结余' : '当前欠款' }}</span>
                    <div class="ledger-card-amount-value num"
                         :class="{ 'num-debt': l.total > 0, 'num-credit': l.total < 0, 'pv-muted': l.total === 0 }">
                      ¥{{ Math.abs(l.total).toLocaleString() }}
                    </div>
                  </div>
                </div>

                <div class="ledger-card-meta">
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
      <div class="ip-header">
        <i class="ti ti-history"></i>
        <span class="ip-title">账目流水</span>
      </div>
      <template v-if="inlineLedger">
      <div class="ip-info">
        <div class="ip-info-top">
          <div class="ip-identity">
            <div class="cust-avatar lg" :style="{ background: avatarColor(inlineLedger.customerId) }">{{ customerInitial(inlineLedger.customer, inlineLedger.type) }}</div>
            <div class="ip-info-text">
              <div class="ip-addr">{{ inlineLedger.address }}</div>
              <div class="ip-cust-line">
                <span class="ip-cust"><i :class="typeIcon(inlineLedger.type)"></i>{{ inlineLedger.customer }}</span>
                <span class="ledger-status-pill" :class="inlineLedger.status === 'ACTIVE' ? 'active' : 'muted'">
                  <span></span>{{ statusLabel(inlineLedger.status) }}
                </span>
              </div>
            </div>
          </div>
          <div class="ip-total" :class="{ debt: inlineLedger.total > 0, credit: inlineLedger.total < 0, clear: inlineLedger.total === 0 }">
            <div class="ip-total-label">{{ inlineLedger.total < 0 ? '客户结余' : (inlineLedger.total === 0 ? '已结清' : '当前待收') }}</div>
            <div class="ip-total-value num"
                 :class="{ 'num-debt': inlineLedger.total > 0, 'num-credit': inlineLedger.total < 0, 'num-clear': inlineLedger.total === 0 }">
              ¥{{ Math.abs(inlineLedger.total).toLocaleString() }}
            </div>
          </div>
        </div>

        <div class="ip-contact-strip">
          <div class="ip-contact-item">
            <i class="ti ti-user"></i>
            <span :class="{ 'pv-fallback': !inlineLedger.recipient }">
              {{ inlineLedger.recipient || inlineLedger.customer }}
            </span>
          </div>
          <div class="ip-contact-item">
            <i class="ti ti-phone"></i>
            <span :class="{ 'pv-fallback': !inlineLedger.recipientPhone && !inlineLedger.phone }">
              {{ inlineLedger.recipientPhone || inlineLedger.phone || '—' }}
            </span>
          </div>
        </div>

        <div class="ip-info-bottom">
          <div class="ip-stats">
            <div class="ip-stat-card">
              <span class="ip-stat-label">累计欠款</span>
              <span class="ip-stat-value num-debt">¥{{ inlineAccDebt.toLocaleString() }}</span>
            </div>
            <div class="ip-stat-card">
              <span class="ip-stat-label">累计收款</span>
              <span class="ip-stat-value num-clear">¥{{ inlineAccPaid.toLocaleString() }}</span>
            </div>
            <div class="ip-stat-card">
              <span class="ip-stat-label">流水笔数</span>
              <span class="ip-stat-value">{{ inlineTx.length }} 条</span>
            </div>
          </div>
          <div class="ip-actions">
            <Button v-if="inlineLedger.status === 'ACTIVE'" icon="ti ti-plus" label="记欠款" size="small" @click="openTxForm('DEBT')" />
            <Button v-if="inlineLedger.status === 'ACTIVE'" icon="ti ti-cash" label="记收款" size="small" severity="secondary" outlined @click="openTxForm('PAYMENT')" />
            <Button v-if="isSettledAmount(inlineLedger.total) && inlineLedger.status === 'ACTIVE'"
                    icon="ti ti-archive" label="归档账本" size="small" severity="secondary"
                    outlined @click="onArchiveLedger" />
            <span v-if="inlineLedger.status === 'ARCHIVED'" class="ip-archived-note">
              <i class="ti ti-archive"></i>已归档，不可继续记账
            </span>
          </div>
        </div>
      </div>

      <div class="ip-body">
        <template v-for="g in inlineGroupedTx" :key="g.month">
          <div class="ip-month">{{ g.month }}</div>
          <div v-for="tx in g.items" :key="tx.id"
               class="ip-tx" :class="tx.type === 'DEBT' ? 'tx-debt' : 'tx-paid'">
            <div class="tx-time">
              <span class="tx-date">{{ tx.date.slice(5) }}</span>
              <span class="tx-dot"></span>
            </div>
            <div class="tx-main">
              <div class="tx-line">
                <span class="tx-type">{{ tx.type === 'DEBT' ? '欠款' : '收款' }}</span>
                <span class="tx-meta">{{ tx.type === 'DEBT' ? tx.orderNo : tx.method }}</span>
              </div>
              <div class="tx-sub">
                <span v-if="tx.remark" class="tx-remark">{{ tx.remark }}</span>
                <span v-else class="tx-remark tx-empty">无备注</span>
              </div>
            </div>
            <div class="tx-money">
              <span class="tx-amount num" :class="txAmountClass(tx)">
                {{ txAmountText(tx) }}
              </span>
              <span class="tx-balance">{{ tx.balance < 0 ? '结余 ¥' + Math.abs(tx.balance).toLocaleString() : '余 ¥' + tx.balance.toLocaleString() }}</span>
            </div>
            <div v-if="inlineLedger.status === 'ACTIVE'" class="tx-actions">
              <button type="button" class="tx-action" title="编辑" @click="openEditTx(tx)">
                <i class="ti ti-pencil"></i>
              </button>
              <button type="button" class="tx-action danger" title="删除" @click="onDeleteTx(tx)">
                <i class="ti ti-trash"></i>
              </button>
            </div>
          </div>
        </template>
        <div v-if="inlineTx.length === 0" class="pv-empty">暂无流水</div>
      </div>
      </template>
      <div v-else class="inline-placeholder">
        <i class="ti ti-book-2"></i>
        <span>选择左侧账本查看流水</span>
      </div>
    </aside>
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
        <div class="ql-preview-avatar" :style="{ background: avatarColor(0) }">{{ quickPreviewInitial }}</div>
        <div class="ql-preview-meta">
          <div class="ql-preview-name" :class="{ placeholder: !quickForm.name.trim() }">{{ quickPreviewName }}</div>
          <div class="ql-preview-sub">
            <span class="ql-chip"><i class="ti ti-shopping-bag"></i>零售客户</span>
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
            <InputText ref="quickPhoneInput" v-model="quickForm.phone" placeholder="13800138000" class="full has-icon"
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
.pv-filter     { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: #ebeef2; border-bottom: 1px solid #c0c0c0; flex-shrink: 0; }
.pv-label      { font-size: 12px; color: #555; }
.pv-spacer     { flex: 1; }
.pv-count      { font-size: 12px; color: #666; }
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
.ledger-card-inner { display: flex; align-items: flex-start; gap: 11px; }
.cust-avatar.card-avatar { width: 32px; height: 32px; border-radius: 8px; font-size: 12px; }
.ledger-type-logo.card-avatar {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid;
  margin-top: 1px;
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
.ledger-card-amount-label { font-size: 10px; color: #94a3b8; font-weight: 700; white-space: nowrap; }
.ledger-card-amount-value { font-size: 17px; line-height: 1.15; font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; }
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
  width: 40px; height: 40px; border-radius: 9px; color: #fff;
  display: flex; align-items: center; justify-content: center;
  font-size: 16px; font-weight: 800; flex-shrink: 0;
  box-shadow: 0 2px 6px rgba(0, 0, 0, .08);
}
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
  .ledger-card-top { gap: 12px; }
  .ledger-card-title-line { flex-wrap: wrap; row-gap: 3px; }
  .ledger-card-title { flex-basis: 100%; }
  .ledger-card-amount { min-width: 98px; }
  .ledger-card-amount-value { font-size: 16px; }
}
</style>
