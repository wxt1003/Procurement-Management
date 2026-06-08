<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import SelectButton from 'primevue/selectbutton'
import Tag from 'primevue/tag'
import { getCustomers, getLedgersByCustomer, createLedger, updateLedger, avatarColor, customerInitial } from '../../services/debtService'
import LedgerFormModal from '../../components/debt/LedgerFormModal.vue'
import type { Customer, Ledger, LedgerStatus, CreateLedgerDto } from '../../types'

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
function statusSeverity(s: LedgerStatus): 'warn' | 'secondary' { return s === 'ACTIVE' ? 'warn' : 'secondary' }
function fmtAmount(v: number) {
  return v < 0 ? '结余 ¥' + Math.abs(v).toLocaleString() : '¥' + v.toLocaleString()
}

watch(customerId, load)
onMounted(load)
</script>

<template>
  <!-- Breadcrumb bar -->
  <nav class="cl-breadcrumb">
    <button class="cl-bc-back" @click="back">
      <i class="ti ti-arrow-left"></i>
      <span>客户档案</span>
    </button>
    <i class="ti ti-chevron-right cl-bc-sep"></i>
    <span class="cl-bc-current">{{ customer?.name || '加载中…' }}</span>
  </nav>

  <!-- Hero card -->
  <header v-if="customer" class="cl-hero">
    <div class="cl-hero-left">
      <div class="cl-avatar" :style="{ background: avatarColor(customer.id) }">{{ customerInitial(customer.name, customer.type) }}</div>
      <div class="cl-hero-meta">
        <div class="cl-hero-name">
          {{ customer.name }}
          <Tag :value="customer.type === 'COMPANY' ? '公司' : customer.type === 'RETAIL' ? '零售' : '个人'"
               :severity="customer.type === 'COMPANY' ? 'info' : customer.type === 'RETAIL' ? 'warn' : 'success'"
               class="cl-hero-tag" />
        </div>
        <div class="cl-hero-contact">
          <span class="cl-contact-item" :class="{ 'pv-muted': !customer.phone }">
            <i class="ti ti-phone"></i>{{ customer.phone || '未填写电话' }}
          </span>
          <span class="cl-contact-item">
            <i class="ti ti-calendar-event"></i>建档 {{ customer.createdAt }}
          </span>
          <span v-if="customer.remark" class="cl-contact-item">
            <i class="ti ti-note"></i>{{ customer.remark }}
          </span>
        </div>
      </div>
    </div>

    <!-- Big total -->
    <div class="cl-hero-total">
      <div class="cl-total-label">{{ customer.totalDebt < 0 ? '客户结余' : '待收总计' }}</div>
      <div class="cl-total-value"
           :class="{ 'num-debt': customer.totalDebt > 0, 'num-credit': customer.totalDebt < 0, 'num-clear': customer.totalDebt === 0 }">
        <span class="cl-total-cur">¥</span>{{ Math.abs(customer.totalDebt).toLocaleString() }}
      </div>
      <div class="cl-total-sub">
        <span class="cl-pill">
          <i class="ti ti-book-2"></i>{{ activeCount }} 个活跃账本
        </span>
        <span v-if="archivedCount" class="cl-pill cl-pill-muted">
          <i class="ti ti-archive"></i>{{ archivedCount }} 已归档
        </span>
      </div>
    </div>
  </header>

  <!-- KPI strip -->
  <div v-if="customer" class="kpi-row">
    <div class="kpi-item c-primary">
      <i class="ti ti-book-2"></i>
      <span class="kpi-val">{{ ledgers.length }}</span>
      <span class="kpi-lbl">累计账本</span>
    </div>
    <div class="kpi-item">
      <i class="ti ti-history"></i>
      <span class="kpi-val">{{ totalTx }}</span>
      <span class="kpi-lbl">累计流水</span>
    </div>
    <div class="kpi-item c-warn">
      <i class="ti ti-flame"></i>
      <span class="kpi-val">{{ activeCount }} <span class="kpi-tail">/ {{ ledgers.length }}</span></span>
      <span class="kpi-lbl">活跃账本</span>
    </div>
    <div class="kpi-item">
      <i class="ti ti-clock"></i>
      <span class="kpi-val mono">{{ lastActivity }}</span>
      <span class="kpi-lbl">最近活动</span>
    </div>
  </div>

  <!-- Filter bar -->
  <div class="pv-filter">
    <SelectButton v-model="statusFilter" :options="STATUS_TABS" option-label="label" option-value="value"
                  size="small" :allow-empty="false" />
    <span class="pv-label">搜索</span>
    <InputText v-model="search" placeholder="地址 / 收货人 / 电话…" size="small" style="width:240px" />
    <span class="pv-spacer" />
    <Button icon="ti ti-plus" label="新建账本" size="small" :disabled="!customer" @click="openAdd" />
  </div>

  <!-- Ledger table -->
  <div class="pv-table-wrap">
    <DataTable :value="filtered" :loading="loading" data-key="id" size="small"
               striped-rows scrollable scroll-height="flex" :row-hover="true"
               :row-class="rowClass" class="pv-datatable" @row-dblclick="onRowDoubleClick">
      <template #empty>
        <div class="pv-empty">
          <i class="ti ti-mood-empty"></i>
          <p>{{ search || statusFilter ? '没有匹配的账本' : '该客户暂无账本' }}</p>
          <Button v-if="!search && !statusFilter" icon="ti ti-plus" label="创建首个账本" size="small" @click="openAdd" />
        </div>
      </template>
      <template #loading><div class="pv-empty">加载账本中…</div></template>

      <Column field="address" header="送货地址" style="min-width:280px">
        <template #body="{ data }">
          <div class="ldg-cell">
            <div class="ldg-addr">{{ data.address }}</div>
            <div class="ldg-sub">
              <span :class="{ 'pv-fallback': !data.recipient }">
                <i class="ti ti-user"></i>{{ data.recipient || customer?.name }}
              </span>
              <span :class="{ 'pv-fallback': !data.recipientPhone && !customer?.phone }">
                <i class="ti ti-phone"></i>{{ data.recipientPhone || customer?.phone || '—' }}
              </span>
            </div>
          </div>
        </template>
      </Column>
      <Column field="txCount" header="流水" style="width:90px">
        <template #body="{ data }">
          <span class="ledger-badge"><i class="ti ti-history"></i>{{ data.txCount }} 条</span>
        </template>
      </Column>
      <Column field="lastTx" header="最近活动" style="width:120px">
        <template #body="{ data }">
          <span class="pv-mono">{{ data.lastTx || '—' }}</span>
        </template>
      </Column>
      <Column field="status" header="状态" style="width:100px">
        <template #body="{ data }">
          <Tag :value="statusLabel(data.status)" :severity="statusSeverity(data.status)" />
        </template>
      </Column>
      <Column field="total" header="当前欠款" style="width:150px" body-style="text-align:right">
        <template #body="{ data }">
          <span class="num" :class="{ 'num-debt': data.total > 0, 'num-credit': data.total < 0, 'pv-muted': data.total === 0 }">
            {{ fmtAmount(data.total) }}
          </span>
        </template>
      </Column>
      <Column header="操作" header-style="width:92px" body-style="width:92px;text-align:center">
        <template #body="{ data }">
          <Button icon="ti ti-pencil" severity="secondary" text rounded size="small"
                  v-tooltip.top="'修改送货地址'" @click.stop="openEditLedger(data)" />
          <Button icon="ti ti-chevron-right" severity="secondary" text rounded size="small"
                  v-tooltip.top="'查看流水'" @click.stop="openLedger(data)" />
        </template>
      </Column>
    </DataTable>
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
</style>
