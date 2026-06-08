<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import { getCustomers, getLedgersByCustomer, createLedger, updateLedger } from '../../services/debtService'
import LedgerFormModal from '../../components/debt/LedgerFormModal.vue'
import type { Customer, Ledger, LedgerStatus, CreateLedgerDto, CustomerType } from '../../types'

const router = useRouter()
const route   = useRoute()
const toast   = useToast()

const customer = ref<Customer | null>(null)
const ledgers  = ref<Ledger[]>([])
const loading  = ref(false)
const search   = ref('')
const statusFilter = ref<LedgerStatus | ''>('')

const STATUS_TABS = [
  { label: '全部',   value: '' as const },
  { label: '记账中', value: 'ACTIVE' as const },
  { label: '已归档', value: 'ARCHIVED' as const },
]

const customerId = computed(() => Number(route.params.id))

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return ledgers.value.filter(l => {
    if (statusFilter.value && l.status !== statusFilter.value) return false
    if (!q) return true
    return l.address.toLowerCase().includes(q)
        || (l.recipient || '').toLowerCase().includes(q)
        || (l.recipientPhone || '').includes(q)
  })
})

const activeCount    = computed(() => ledgers.value.filter(l => l.status === 'ACTIVE').length)
const archivedCount  = computed(() => ledgers.value.filter(l => l.status === 'ARCHIVED').length)
const totalTx        = computed(() => ledgers.value.reduce((s, l) => s + l.txCount, 0))
const lastActivity   = computed(() => {
  const dates = ledgers.value.map(l => l.lastTx).filter(Boolean).sort()
  return dates.length ? dates[dates.length - 1] : '—'
})

async function load() {
  loading.value = true
  try {
    const [all, ls] = await Promise.all([getCustomers({ includeInactive: true }), getLedgersByCustomer(customerId.value)])
    customer.value = all.find(c => c.id === customerId.value) ?? null
    ledgers.value = ls
  } finally {
    loading.value = false
  }
}

function back() { router.push('/debt/customer') }
function openLedger(l: Ledger) { router.push(`/debt/ledger?focus=${l.id}`) }
function onRowDoubleClick(e: DataTableRowClickEvent) { openLedger(e.data as Ledger) }

async function copyText(event: MouseEvent, value?: string | null) {
  event.stopPropagation()
  const text = String(value ?? '').trim()
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    toast.add({ severity: 'success', summary: '已复制电话', detail: text, life: 1600 })
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '复制失败', detail: e?.message || String(e), life: 2400 })
  }
}

function rowClass(l: Ledger) {
  return {
    'row-has-debt': l.total > 0,
    'row-has-credit': l.total < 0,
    'row-neutral': l.status === 'ARCHIVED' || l.total === 0,
    'row-archived': l.status === 'ARCHIVED',
  }
}

// ── Modal ───────────────────────────────────────────────────────────────
const modalVisible = ref(false)
const editingLedger = ref<Ledger | null>(null)
function openAdd() {
  editingLedger.value = null
  modalVisible.value = true
}
function openEditLedger(l: Ledger) {
  editingLedger.value = l
  modalVisible.value = true
}

async function onSave(data: CreateLedgerDto & { remark?: string }) {
  try {
    if (editingLedger.value) {
      const updated = await updateLedger(editingLedger.value.id, data)
      toast.add({ severity: 'success', summary: '送货地址已更新', detail: updated.address, life: 2000 })
      modalVisible.value = false
      editingLedger.value = null
      await load()
      return
    }
    const created = await createLedger(data)
    toast.add({ severity: 'success', summary: '已创建账本', detail: created.address, life: 2000 })
    modalVisible.value = false
    editingLedger.value = null
    await load()
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 3500 })
  }
}

function statusLabel(s: LedgerStatus) { return s === 'ACTIVE' ? '记账中' : '已归档' }
function fmtAmount(v: number) {
  return v < 0 ? '结余 ¥' + Math.abs(v).toLocaleString() : '¥' + v.toLocaleString()
}
function typeLabel() {
  if (customer.value?.type === 'COMPANY') return '公司'
  if (customer.value?.type === 'RETAIL') return '零售'
  return '个人'
}
function typeIcon(t: CustomerType) {
  if (t === 'COMPANY') return 'ti ti-building-community'
  if (t === 'RETAIL') return 'ti ti-shopping-cart'
  return 'ti ti-user'
}

watch(customerId, load)
onMounted(load)
</script>

<template>
  <div class="customer-ledgers-workspace">
    <nav class="breadcrumb">
      <button type="button" @click="back"><i class="ti ti-arrow-left"></i>客户档案</button>
      <i class="ti ti-chevron-right"></i>
      <strong>{{ customer?.name || '加载中...' }}</strong>
    </nav>

    <header v-if="customer" class="customer-profile">
      <div class="profile-identity">
        <div class="profile-avatar" :class="`type-${customer.type.toLowerCase()}`">
          <i :class="typeIcon(customer.type)"></i>
        </div>
        <div class="profile-meta">
          <div class="profile-name">
            {{ customer.name }}
            <span class="type-pill" :class="`type-${customer.type.toLowerCase()}`">{{ typeLabel() }}</span>
            <span class="status-pill" :class="{ inactive: customer.status === 'INACTIVE' }">
              <i></i>{{ customer.status === 'INACTIVE' ? '不活跃' : '活跃客户' }}
            </span>
          </div>
          <div class="profile-contact">
            <span :class="{ muted: !customer.phone }">
              <i class="ti ti-phone"></i>{{ customer.phone || '未填写电话' }}
              <button
                v-if="customer.phone"
                type="button"
                class="copy-phone-btn"
                title="复制电话"
                @click="copyText($event, customer.phone)"
              >
                <i class="ti ti-copy"></i>
              </button>
            </span>
            <span><i class="ti ti-calendar-event"></i>建档 {{ customer.createdAt }}</span>
            <span v-if="customer.remark"><i class="ti ti-note"></i>{{ customer.remark }}</span>
          </div>
        </div>
      </div>
      <div class="profile-balance">
        <span>{{ customer.totalDebt < 0 ? '客户结余 (Customer Credit)' : '待收总计 (Total Debt)' }}</span>
        <strong :class="{ debt: customer.totalDebt > 0, credit: customer.totalDebt < 0 }">
          {{ fmtAmount(customer.totalDebt) }}
        </strong>
      </div>
    </header>

    <section v-if="customer" class="kpi-grid">
      <article class="kpi-card kpi-ledgers">
        <div><span>累计账本<small>(Total Ledgers)</small></span><i class="ti ti-books"></i></div>
        <strong>{{ ledgers.length }}</strong>
        <p>该客户全部账本</p>
      </article>
      <article class="kpi-card kpi-active">
        <div><span>活跃账本<small>(Active Ledgers)</small></span><i class="ti ti-book-2"></i></div>
        <strong>{{ activeCount }}</strong>
        <p>{{ archivedCount }} 个账本已归档</p>
      </article>
      <article class="kpi-card kpi-transactions">
        <div><span>累计流水<small>(Transactions)</small></span><i class="ti ti-arrows-exchange"></i></div>
        <strong>{{ totalTx }}</strong>
        <p>全部账本流水记录</p>
      </article>
      <article class="kpi-card kpi-activity">
        <div><span>最近活动<small>(Last Activity)</small></span><i class="ti ti-clock"></i></div>
        <strong class="date-value">{{ lastActivity }}</strong>
        <p>最近一笔账目流水</p>
      </article>
    </section>

    <div class="action-toolbar">
      <Button icon="ti ti-plus" label="新建账本" class="new-ledger-btn" :disabled="!customer" @click="openAdd" />
      <span>为当前客户建立新的送货地址账本</span>
    </div>

    <div class="filter-bar">
      <label class="search-box">
        <i class="ti ti-search"></i>
        <InputText v-model="search" placeholder="按地址、收货人或电话搜索..." />
      </label>
      <div class="status-filter">
        <span>账本状态</span>
        <div class="status-segment">
          <button
            v-for="tab in STATUS_TABS"
            :key="tab.value || 'all'"
            type="button"
            :class="{ active: statusFilter === tab.value }"
            @click="statusFilter = tab.value"
          >{{ tab.label }}</button>
        </div>
      </div>
      <span class="result-count">显示 {{ filtered.length }} / {{ ledgers.length }} 个账本</span>
    </div>

    <div class="table-area">
      <div class="table-card">
        <DataTable :value="filtered" :loading="loading" data-key="id" scrollable scroll-height="flex"
                   :row-hover="true" :row-class="rowClass" class="ledger-table" @row-dblclick="onRowDoubleClick">
      <template #empty>
        <div class="empty-state">
          <i class="ti ti-mood-empty"></i>
          <strong>{{ search || statusFilter ? '没有匹配的账本' : '该客户暂无账本' }}</strong>
          <Button v-if="!search && !statusFilter" icon="ti ti-plus" label="创建首个账本" size="small" @click="openAdd" />
        </div>
      </template>
      <template #loading><div class="empty-state">加载账本中...</div></template>

      <Column field="address" header="送货地址" style="min-width:300px">
        <template #body="{ data }">
          <div class="address-cell">
            <div class="address-icon"><i class="ti ti-map-pin"></i></div>
            <div class="address-meta">
              <strong>{{ data.address }}</strong>
              <div>
                <span class="address-contact" :class="{ muted: !data.recipient }"><i class="ti ti-user"></i>{{ data.recipient || customer?.name }}</span>
                <span class="address-contact phone" :class="{ muted: !data.recipientPhone && !customer?.phone }">
                  <i class="ti ti-phone"></i>{{ data.recipientPhone || customer?.phone || '—' }}
                  <button
                    v-if="data.recipientPhone || customer?.phone"
                    type="button"
                    class="copy-phone-btn"
                    title="复制电话"
                    @click="copyText($event, data.recipientPhone || customer?.phone)"
                  >
                    <i class="ti ti-copy"></i>
                  </button>
                </span>
              </div>
            </div>
          </div>
        </template>
      </Column>
      <Column field="status" header="状态" style="width:110px">
        <template #body="{ data }">
          <span class="ledger-status" :class="{ archived: data.status === 'ARCHIVED' }"><i></i>{{ statusLabel(data.status) }}</span>
        </template>
      </Column>
      <Column field="txCount" header="流水" style="width:110px">
        <template #body="{ data }">
          <span class="transaction-count"><i class="ti ti-history"></i>{{ data.txCount }} 条流水</span>
        </template>
      </Column>
      <Column field="lastTx" header="最近活动" style="width:130px">
        <template #body="{ data }">
          <span class="last-activity">{{ data.lastTx || '—' }}</span>
        </template>
      </Column>
      <Column field="total" header="当前欠款" style="width:160px" header-class="amount-column" body-class="amount-column">
        <template #body="{ data }">
          <span class="amount" :class="{ debt: data.total > 0, credit: data.total < 0, zero: data.total === 0 }">
            {{ fmtAmount(data.total) }}
          </span>
        </template>
      </Column>
      <Column header="操作" header-style="width:92px;text-align:center" body-style="width:92px;text-align:center">
        <template #body="{ data }">
          <Button icon="ti ti-pencil" severity="secondary" text rounded
                  v-tooltip.top="'修改送货地址'" @click.stop="openEditLedger(data)" />
          <Button icon="ti ti-chevron-right" severity="secondary" text rounded
                  v-tooltip.top="'查看流水'" @click.stop="openLedger(data)" />
        </template>
      </Column>
        </DataTable>
      </div>
    </div>
  </div>

  <LedgerFormModal
    :visible="modalVisible"
    :locked-customer="customer"
    :editing-ledger="editingLedger"
    @save="onSave"
    @close="modalVisible = false; editingLedger = null"
  />
</template>

<style scoped>
/* ── Breadcrumb ──────────────────────────────────────────────────────── */
.cl-breadcrumb { display: flex; align-items: center; gap: 8px; padding: 8px 12px;
                 background: #fff; border-bottom: 1px solid #eef0f5; flex-shrink: 0; }
.cl-bc-back    { display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px;
                 background: transparent; border: none; border-radius: 6px;
                 color: #64748b; font-size: 12px; cursor: pointer; transition: all .15s;
                 font-family: inherit; }
.cl-bc-back:hover { background: #f1f5f9; color: #3b5998; }
.cl-bc-sep     { color: #cbd5e1; font-size: 12px; }
.cl-bc-current { font-size: 13px; font-weight: 600; color: #1f2937; }

/* ── Hero ────────────────────────────────────────────────────────────── */
.cl-hero        { display: flex; align-items: center; gap: 20px; padding: 14px 16px;
                  background: #fff; border-bottom: 1px solid #eef0f5; flex-shrink: 0; }
.cl-hero-left   { display: flex; align-items: center; gap: 16px; flex: 1; min-width: 0; }
.cl-avatar      { width: 48px; height: 48px; border-radius: 12px; color: #fff;
                  font-weight: 700; font-size: 18px;
                  display: flex; align-items: center; justify-content: center; flex-shrink: 0;
                  box-shadow: 0 4px 10px rgba(15, 23, 42, .1); }
.cl-hero-meta   { min-width: 0; }
.cl-hero-name   { display: flex; align-items: center; gap: 10px;
                  font-size: 18px; font-weight: 700; color: #111827; }
.cl-hero-tag    { transform: scale(.92); transform-origin: left center; }
.cl-hero-contact { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 6px; }
.cl-contact-item { display: inline-flex; align-items: center; gap: 4px;
                   font-size: 12px; color: #64748b; }
.cl-contact-item i { font-size: 13px; color: #94a3b8; }

.cl-hero-total  { text-align: right; padding-left: 20px; border-left: 1px solid #e5e7eb; }
.cl-total-label { font-size: 11px; color: #94a3b8; font-weight: 600;
                  text-transform: uppercase; letter-spacing: .8px; }
.cl-total-value { font-size: 26px; font-weight: 800; color: #1f2937;
                  font-variant-numeric: tabular-nums; line-height: 1.1; margin-top: 4px;
                  display: inline-flex; align-items: baseline; gap: 2px; }
.cl-total-cur   { font-size: 17px; font-weight: 600; opacity: .7; }
.cl-total-sub   { display: flex; gap: 6px; justify-content: flex-end; margin-top: 8px; }
.cl-pill        { display: inline-flex; align-items: center; gap: 4px;
                  padding: 3px 8px; background: #fff; border: 1px solid #e4e8f0;
                  border-radius: 999px; font-size: 11px; color: #3b5998; font-weight: 500; }
.cl-pill i      { font-size: 12px; }
.cl-pill-muted  { color: #94a3b8; }

/* ── KPI strip (inline, matches PurchaseView) ────────────────────────── */
.kpi-row       { display: flex; align-items: center; gap: 24px; padding: 8px 16px; background: #f8fafc;
                 border-bottom: 1px solid #eef0f5; flex-shrink: 0; flex-wrap: wrap; }
.kpi-item      { display: inline-flex; align-items: baseline; gap: 6px; font-size: 12px; color: #666; }
.kpi-item i    { font-size: 15px; color: #999; align-self: center; }
.kpi-val       { font-size: 15px; font-weight: 700; color: #1a2745; font-variant-numeric: tabular-nums; }
.kpi-val.mono  { font-size: 13px; font-weight: 600; color: #475569; }
.kpi-tail      { font-size: 12px; color: #cbd5e1; font-weight: 500; }
.kpi-lbl       { color: #888; }
.kpi-item.c-primary i, .kpi-item.c-primary .kpi-val { color: #3b5998; }
.kpi-item.c-warn    i, .kpi-item.c-warn    .kpi-val { color: #b56c00; }

/* ── Filter bar ──────────────────────────────────────────────────────── */
.pv-filter     { display: flex; align-items: center; gap: 8px; padding: 6px 10px;
                 background: #ebeef2; border-bottom: 1px solid #c0c0c0; flex-shrink: 0; }
.pv-label      { font-size: 12px; color: #555; }
.pv-spacer     { flex: 1; }

/* ── Table ───────────────────────────────────────────────────────────── */
.pv-table-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column;
                 padding: 6px 10px 10px; background: #fff; overflow: hidden; }
.pv-datatable  { flex: 1; min-height: 0; }
.pv-muted      { color: #bbb; }
.pv-mono       { font-variant-numeric: tabular-nums; color: #6b7280; font-size: 12px; }
.pv-fallback   { color: #94a3b8; font-style: italic; }

.pv-empty      { padding: 40px; text-align: center; color: #94a3b8; font-size: 13px;
                 display: flex; flex-direction: column; align-items: center; gap: 8px; }
.pv-empty i    { font-size: 32px; color: #cbd5e1; }
.pv-empty p    { margin: 0; }

/* Address cell */
.ldg-cell   { min-width: 0; }
.ldg-addr   { font-size: 13px; font-weight: 600; color: #1f2937;
              white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ldg-sub    { display: flex; align-items: center; gap: 14px; margin-top: 3px; font-size: 11px; color: #64748b; }
.ldg-sub span { display: inline-flex; align-items: center; gap: 4px; font-variant-numeric: tabular-nums; }
.ldg-sub i  { color: #94a3b8; font-size: 12px; }

.ledger-badge { display: inline-flex; align-items: center; gap: 4px; color: #475569; font-size: 12px; font-variant-numeric: tabular-nums; }
.ledger-badge i { color: #94a3b8; font-size: 14px; }

/* Amount — visual hero */
.num         { font-variant-numeric: tabular-nums; font-weight: 700; font-size: 14px; }
.num-debt    { color: #c62828; }
.num-credit  { color: #3b5998; }
.num-clear   { color: #94a3b8; }

/* Rows clickable; debt rows get left accent bar, archived dimmed */
.pv-datatable :deep(.p-datatable-tbody > tr) { cursor: pointer; }
.pv-datatable :deep(.p-datatable-tbody > tr.row-has-debt > td:first-child) { box-shadow: inset 3px 0 0 0 #c62828; }
.pv-datatable :deep(.p-datatable-tbody > tr.row-has-credit > td:first-child) { box-shadow: inset 3px 0 0 0 #3b5998; }
.pv-datatable :deep(.p-datatable-tbody > tr.row-neutral > td:first-child) { box-shadow: inset 3px 0 0 0 #cbd5e1; }
.pv-datatable :deep(.p-datatable-tbody > tr.row-archived) { opacity: .58; }

@media (max-width: 900px) {
  .cl-hero { flex-direction: column; align-items: flex-start; gap: 12px; }
  .cl-hero-total { text-align: left; padding-left: 0; border-left: none; }
  .cl-total-sub { justify-content: flex-start; }
}

.customer-ledgers-workspace {
  --primary: #00236f;
  --debt: #be123c;
  --credit: #0369a1;
  --success: #047857;
  --warning: #b45309;
  --heading: #0f172a;
  --body: #334155;
  --secondary: #505f76;
  --border: #e2e8f0;
  --muted-bg: #f8fafc;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
  color: var(--body);
}
.breadcrumb { display: flex; align-items: center; gap: 7px; padding: 8px 22px; border-bottom: 1px solid var(--border); background: #fff; flex-shrink: 0; color: #94a3b8; font-size: 11px; }
.breadcrumb button { display: inline-flex; align-items: center; gap: 5px; padding: 4px 7px; border: 0; border-radius: 6px; background: transparent; color: var(--secondary); font-family: inherit; font-size: 11px; cursor: pointer; }
.breadcrumb button:hover { color: var(--primary); background: #f1f5f9; }
.breadcrumb > i { font-size: 11px; }
.breadcrumb strong { color: var(--heading); font-size: 12px; }

.customer-profile { display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 13px 22px; border-bottom: 1px solid var(--border); background: #fff; flex-shrink: 0; }
.profile-identity { min-width: 0; display: flex; align-items: center; gap: 13px; }
.profile-avatar { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid; border-radius: 10px; box-shadow: 0 3px 8px rgba(15, 23, 42, .08); }
.profile-avatar i { font-size: 22px; }
.profile-avatar.type-company { color: var(--primary); background: #f0f4ff; border-color: #cbd8fa; }
.profile-avatar.type-individual { color: var(--success); background: #ecfdf5; border-color: #a7f3d0; }
.profile-avatar.type-retail { color: var(--warning); background: #fffbeb; border-color: #fde68a; }
.profile-meta { min-width: 0; }
.profile-name { display: flex; align-items: center; gap: 8px; overflow: hidden; color: var(--heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 17px; font-weight: 600; line-height: 1.3; white-space: nowrap; }
.type-pill { padding: 2px 7px; border: 1px solid transparent; border-radius: 5px; font-size: 9.5px; font-weight: 600; line-height: 1.25; letter-spacing: .02em; }
.type-pill.type-company { color: #1d4ed8; background: #dbeafe; }
.type-pill.type-individual { color: var(--success); background: #d1fae5; }
.type-pill.type-retail { color: var(--warning); background: #fef3c7; }
.status-pill { display: inline-flex; align-items: center; gap: 5px; color: var(--success); font-size: 10.5px; font-weight: 650; }
.status-pill i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.status-pill.inactive { color: #94a3b8; }
.profile-contact { display: flex; align-items: center; gap: 14px; margin-top: 7px; overflow: hidden; color: #526177; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 12px; font-weight: 600; line-height: 1.4; white-space: nowrap; }
.profile-contact span { display: inline-flex; align-items: center; gap: 5px; }
.profile-contact span > i { color: #7c8ca3; font-size: 14px; }
.profile-contact .muted { color: #8b98aa; font-weight: 500; }
.profile-balance { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; padding-left: 22px; border-left: 1px solid var(--border); white-space: nowrap; }
.profile-balance span { color: var(--secondary); font-size: 12px; font-weight: 600; }
.profile-balance strong { color: var(--heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 23px; font-weight: 600; font-variant-numeric: tabular-nums; -webkit-text-stroke: .2px currentColor; }
.profile-balance strong.debt { color: var(--debt); }
.profile-balance strong.credit { color: var(--credit); }

.kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; padding: 14px 22px; border-bottom: 1px solid var(--border); flex-shrink: 0; }
.kpi-card { min-width: 0; padding: 11px 14px; border: 1px solid var(--border); border-radius: 11px; background: var(--muted-bg); transition: transform .18s ease, border-color .18s ease, box-shadow .18s ease; }
.kpi-card:hover { transform: translateY(-2px); border-color: #cbd5e1; box-shadow: 0 7px 18px rgba(15, 23, 42, .08); }
.kpi-card > div { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--secondary); font-size: 12px; font-weight: 600; }
.kpi-card small { margin-left: 4px; color: #94a3b8; font-size: 9px; font-weight: 500; }
.kpi-card > div > i { font-size: 19px; }
.kpi-card strong { display: block; margin-top: 4px; color: var(--heading); font-size: 20px; line-height: 1.2; font-weight: 700; font-variant-numeric: tabular-nums; }
.kpi-card strong.date-value { font-size: 15px; line-height: 24px; }
.kpi-card p { margin: 4px 0 0; color: var(--secondary); font-size: 10px; }
.kpi-ledgers > div > i { color: var(--primary); }
.kpi-active > div > i { color: var(--warning); }
.kpi-transactions > div > i { color: var(--credit); }
.kpi-activity > div > i { color: var(--success); }

.action-toolbar { display: flex; align-items: center; gap: 10px; padding: 10px 22px; flex-shrink: 0; background: #fff; }
.action-toolbar > span { color: #94a3b8; font-size: 11px; }
.action-toolbar :deep(.new-ledger-btn.p-button) { height: 34px; padding: 0 13px; border-color: var(--primary); border-radius: 8px; background: var(--primary); font-size: 12px; font-weight: 650; box-shadow: 0 2px 5px rgba(0, 35, 111, .18); }

.filter-bar { min-height: 56px; display: flex; align-items: center; gap: 16px; padding: 9px 22px; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); background: var(--muted-bg); flex-shrink: 0; }
.search-box { position: relative; flex: 1; max-width: 430px; }
.search-box > i { position: absolute; z-index: 1; left: 11px; top: 50%; transform: translateY(-50%); color: #94a3b8; font-size: 17px; pointer-events: none; }
.search-box :deep(.p-inputtext) { width: 100%; height: 36px; padding: 0 12px 0 34px; border-color: var(--border); border-radius: 8px; color: var(--body); font-size: 12px; }
.search-box :deep(.p-inputtext:focus) { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(0, 35, 111, .1); }
.status-filter { display: flex; align-items: center; gap: 8px; color: var(--secondary); font-size: 11px; font-weight: 650; white-space: nowrap; }
.status-segment { display: inline-flex; padding: 3px; border: 1px solid var(--border); border-radius: 8px; background: #fff; }
.status-segment button { height: 28px; min-width: 48px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: #64748b; font-family: inherit; font-size: 11px; font-weight: 650; cursor: pointer; }
.status-segment button:hover { background: #f8fafc; color: var(--body); }
.status-segment button.active { background: var(--primary); color: #fff; box-shadow: 0 1px 3px rgba(0, 35, 111, .2); }
.result-count { margin-left: auto; color: var(--secondary); font-size: 10px; font-weight: 600; white-space: nowrap; }

.table-area { flex: 1; min-height: 0; display: flex; padding: 14px 22px 18px; overflow: hidden; background: #fff; }
.table-card { flex: 1; min-width: 0; min-height: 0; display: flex; overflow: hidden; border: 1px solid var(--border); border-radius: 12px; background: #fff; box-shadow: 0 1px 3px rgba(15, 23, 42, .06); }
.ledger-table { flex: 1; min-height: 0; }
.ledger-table :deep(.p-datatable-table-container) { border-radius: 12px; }
.ledger-table :deep(.p-datatable-thead > tr > th) { padding: 12px 18px; border-width: 0 0 1px; border-color: var(--border); background: var(--muted-bg); color: var(--secondary); font-size: 11px; font-weight: 700; letter-spacing: .04em; }
.ledger-table :deep(.p-datatable-tbody > tr) { cursor: pointer; transition: background-color .16s ease; }
.ledger-table :deep(.p-datatable-tbody > tr > td) { padding: 8px 18px; border-width: 0 0 1px; border-color: var(--border); color: var(--body); font-size: 12px; }
.ledger-table :deep(.p-datatable-tbody > tr:hover > td) { background: #f1f5f9; }
.ledger-table :deep(.p-datatable-tbody > tr.row-has-debt > td:first-child) { box-shadow: inset 3px 0 0 var(--debt); }
.ledger-table :deep(.p-datatable-tbody > tr.row-has-credit > td:first-child) { box-shadow: inset 3px 0 0 var(--credit); }
.ledger-table :deep(.p-datatable-tbody > tr.row-neutral > td:first-child) { box-shadow: inset 3px 0 0 #cbd5e1; }
.ledger-table :deep(.p-datatable-tbody > tr.row-archived > td) { background: #fafafa; color: #94a3b8; }
.ledger-table :deep(.p-datatable-tbody > tr.row-archived:hover > td) { background: #f1f5f9; }
.ledger-table :deep(.amount-column), .ledger-table :deep(.amount-column .p-datatable-column-header-content) { justify-content: center; text-align: center; }

.address-cell { display: flex; align-items: center; gap: 12px; min-width: 0; }
.address-icon { width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid #cbd8fa; border-radius: 8px; background: #f0f4ff; color: var(--primary); }
.address-icon i { font-size: 17px; }
.address-meta { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.address-meta > strong { overflow: hidden; color: var(--heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 13px; font-weight: 600; line-height: 1.35; text-overflow: ellipsis; white-space: nowrap; }
.address-meta > div { min-width: 0; display: flex; align-items: center; gap: 6px; overflow: hidden; white-space: nowrap; }
.address-contact { min-height: 20px; display: inline-flex; align-items: center; gap: 5px; padding: 1px 7px; border-radius: 5px; background: #f1f5f9; color: #526177; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 12px; font-weight: 600; line-height: 1.25; }
.address-contact > i { color: #7c8ca3; font-size: 13px; }
.address-contact.phone { font-variant-numeric: tabular-nums; }
.address-contact.muted { color: #8b98aa; font-weight: 500; }
.copy-phone-btn { width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; padding: 0; border: 0; border-radius: 5px; background: transparent; color: #64748b; cursor: pointer; }
.copy-phone-btn:hover { background: #e9eef9; color: var(--primary); }
.copy-phone-btn i { font-size: 13px; }
.ledger-status { display: inline-flex; align-items: center; gap: 6px; color: var(--success); font-weight: 650; }
.ledger-status i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.ledger-status.archived { color: #94a3b8; }
.transaction-count { display: inline-flex; align-items: center; gap: 5px; color: var(--secondary); font-weight: 600; white-space: nowrap; }
.transaction-count i { color: #64748b; font-size: 15px; }
.last-activity { color: var(--secondary); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.amount { color: var(--body); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; -webkit-text-stroke: .2px currentColor; }
.amount.debt { color: var(--debt); }
.amount.credit { color: var(--credit); }
.amount.zero { color: var(--body); }
.empty-state { min-height: 220px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: #94a3b8; font-size: 11px; }
.empty-state > i { color: #cbd5e1; font-size: 34px; }
.empty-state strong { color: var(--body); font-size: 12px; }

@media (max-width: 1050px) {
  .customer-ledgers-workspace { overflow-y: auto; }
  .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .table-area { min-height: 420px; }
}
@media (max-width: 760px) {
  .customer-profile { align-items: flex-start; flex-direction: column; }
  .profile-balance { align-items: flex-start; padding: 0; border: 0; }
  .profile-contact { flex-wrap: wrap; }
  .kpi-grid { gap: 8px; padding: 10px; }
  .kpi-card small, .kpi-card p { display: none; }
  .action-toolbar, .filter-bar { padding-left: 10px; padding-right: 10px; }
  .filter-bar { align-items: stretch; flex-wrap: wrap; }
  .search-box { max-width: none; flex-basis: 100%; }
  .result-count { margin-left: 0; align-self: center; }
  .table-area { padding: 10px; }
}
</style>
