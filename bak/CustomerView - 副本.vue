<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Menu from 'primevue/menu'
import Select from 'primevue/select'
import Tag from 'primevue/tag'
import { getCustomers, createCustomer, updateCustomer, createLedger, setCustomerActive } from '../../services/debtService'
import CustomerFormModal from '../../components/debt/CustomerFormModal.vue'
import type { Customer, CreateCustomerDto, CustomerType } from '../../types'

const router = useRouter()
const toast = useToast()
const confirm = useConfirm()

const customers = ref<Customer[]>([])
const loading = ref(false)
const filters = ref<{ type: CustomerType | ''; search: string }>({ type: '', search: '' })
const showInactive = ref(false)

const TYPE_OPTIONS = [
  { label: '全部类型', value: '' as const },
  { label: '公司',     value: 'COMPANY' as const },
  { label: '个人',     value: 'INDIVIDUAL' as const },
  { label: '零售',     value: 'RETAIL' as const },
]

const filtered = computed(() => {
  const q = filters.value.search.trim().toLowerCase()
  return customers.value.filter(c => {
    if (filters.value.type && c.type !== filters.value.type) return false
    if (!q) return true
    return c.name.toLowerCase().includes(q) || (c.phone || '').includes(q)
  })
})

const totalDebt = computed(() => customers.value.reduce((sum, c) => sum + c.totalDebt, 0))
const debtCustomerCount = computed(() => customers.value.filter(c => c.totalDebt > 0).length)
const activeLedgerCount = computed(() => customers.value.reduce((sum, c) => sum + c.activeLedgers, 0))

async function load() {
  loading.value = true
  try {
    customers.value = await getCustomers({ includeInactive: showInactive.value })
  } finally {
    loading.value = false
  }
}

// ── Modal ───────────────────────────────────────────────────────────────
const modalVisible = ref(false)
const editingCustomer = ref<Customer | null>(null)
const actionMenu = ref()
const actionCustomer = ref<Customer | null>(null)
function openAdd() {
  editingCustomer.value = null
  modalVisible.value = true
}
function openEdit(c: Customer) {
  editingCustomer.value = c
  modalVisible.value = true
}

async function onSave(data: CreateCustomerDto & { withLedger: boolean; address?: string; recipient?: string; recipientPhone?: string }) {
  try {
    if (editingCustomer.value) {
      const updated = await updateCustomer(editingCustomer.value.id, {
        type: data.type, name: data.name, phone: data.phone, remark: data.remark,
      })
      toast.add({ severity: 'success', summary: '已更新客户', detail: updated.name, life: 2000 })
      modalVisible.value = false
      editingCustomer.value = null
      await load()
      return
    }
    const created = await createCustomer({
      type: data.type, name: data.name, phone: data.phone, remark: data.remark,
    })
    if (data.withLedger && data.address) {
      await createLedger({
        customerId: created.id,
        address: data.address,
        recipient: data.recipient,
        recipientPhone: data.recipientPhone,
      })
      toast.add({ severity: 'success', summary: '已新增客户与首个账本', detail: created.name, life: 2000 })
    } else {
      toast.add({ severity: 'success', summary: '已新增客户', detail: created.name, life: 2000 })
    }
    modalVisible.value = false
    editingCustomer.value = null
    await load()
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 3500 })
  }
}

function openCustomerLedgers(c: Customer) {
  router.push(`/debt/customer/${c.id}`)
}

async function toggleInactiveCustomers() {
  showInactive.value = !showInactive.value
  await load()
}

async function setCustomerInactive(c: Customer, inactive: boolean) {
  try {
    const updated = await setCustomerActive(c.id, !inactive)
    toast.add({
      severity: 'success',
      summary: inactive ? '已设为不活跃客户' : '已恢复活跃客户',
      detail: updated.name,
      life: 2000,
    })
    await load()
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '操作失败', detail: e?.message || String(e), life: 3500 })
  }
}

function confirmSetCustomerInactive(c: Customer) {
  confirm.require({
    message: `确认将客户「${c.name}」设为不活跃账户？`,
    header: '设为不活跃账户',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: '取消',
    acceptLabel: '确认',
    acceptClass: 'p-button-warning',
    accept: () => setCustomerInactive(c, true),
  })
}

const customerActionItems = computed(() => [
  {
    label: '编辑',
    icon: 'ti ti-pencil',
    command: () => {
      if (actionCustomer.value) openEdit(actionCustomer.value)
    },
  },
  {
    label: '查看账本',
    icon: 'ti ti-book-2',
    command: () => {
      if (actionCustomer.value) openCustomerLedgers(actionCustomer.value)
    },
  },
  {
    separator: true,
  },
  {
    label: actionCustomer.value?.status === 'INACTIVE' ? '恢复活跃客户' : '设为不活跃客户',
    icon: actionCustomer.value?.status === 'INACTIVE' ? 'ti ti-user-check' : 'ti ti-user-off',
    command: () => {
      if (!actionCustomer.value) return
      if (actionCustomer.value.status === 'INACTIVE') {
        setCustomerInactive(actionCustomer.value, false)
        return
      }
      confirmSetCustomerInactive(actionCustomer.value)
    },
  },
])

function openActionMenu(event: MouseEvent, c: Customer) {
  actionCustomer.value = c
  actionMenu.value?.toggle(event)
}

function onRowDoubleClick(e: DataTableRowClickEvent) {
  openCustomerLedgers(e.data as Customer)
}

function rowClass(data: Customer) {
  return {
    'row-has-debt': data.totalDebt > 0,
    'row-has-credit': data.totalDebt < 0,
    'row-neutral': data.totalDebt === 0,
    'row-inactive': data.status === 'INACTIVE',
  }
}

function fmtAmount(v: number) {
  return v < 0 ? '结余 ¥' + Math.abs(v).toLocaleString() : '¥' + v.toLocaleString()
}

function typeLabel(t: CustomerType) {
  if (t === 'COMPANY') return '公司'
  if (t === 'RETAIL') return '零售'
  return '个人'
}
function typeSeverity(t: CustomerType): 'info' | 'success' | 'warn' {
  if (t === 'COMPANY') return 'info'
  if (t === 'RETAIL') return 'warn'
  return 'success'
}
function typeIcon(t: CustomerType) {
  if (t === 'COMPANY') return 'ti ti-building-store'
  if (t === 'RETAIL') return 'ti ti-shopping-bag'
  return 'ti ti-user'
}

onMounted(load)
</script>

<template>
  <!-- Toolbar -->
  <div class="pv-toolbar">
    <Button icon="ti ti-plus" label="添加客户" size="small" @click="openAdd" />
    <Button icon="ti ti-file-import" label="导入" size="small" severity="secondary" outlined disabled />
    <Button icon="ti ti-file-export" label="导出" size="small" severity="secondary" outlined disabled />
    <Button :icon="showInactive ? 'ti ti-eye-off' : 'ti ti-eye'"
            :label="showInactive ? '隐藏不活跃客户' : '显示不活跃客户'"
            size="small" severity="secondary" outlined @click="toggleInactiveCustomers" />
    <span class="pv-spacer" />
    <span class="pv-count">共 {{ customers.length }} 位客户</span>
  </div>

  <!-- KPI summary row -->
  <div class="kpi-row">
    <div class="kpi-item c-danger">
      <i class="ti ti-cash"></i>
      <span class="kpi-val">{{ fmtAmount(totalDebt) }}</span>
      <span class="kpi-lbl">待收总额</span>
    </div>
    <div class="kpi-item c-warn">
      <i class="ti ti-alert-circle"></i>
      <span class="kpi-val">{{ debtCustomerCount }}</span>
      <span class="kpi-lbl">户待收</span>
    </div>
    <div class="kpi-item c-primary">
      <i class="ti ti-users"></i>
      <span class="kpi-val">{{ customers.length }}</span>
      <span class="kpi-lbl">客户总数</span>
    </div>
    <div class="kpi-item">
      <i class="ti ti-book-2"></i>
      <span class="kpi-val">{{ activeLedgerCount }}</span>
      <span class="kpi-lbl">活跃账本</span>
    </div>
  </div>

  <!-- Filter bar -->
  <div class="pv-filter">
    <span class="pv-label">类型</span>
    <Select v-model="filters.type" :options="TYPE_OPTIONS" option-label="label" option-value="value"
            placeholder="全部类型" size="small" style="width:130px" />
    <span class="pv-label">搜索</span>
    <InputText v-model="filters.search" placeholder="客户名 / 电话…" size="small" style="width:240px" />
    <span class="pv-spacer" />
    <span class="pv-count">显示 {{ filtered.length }} / {{ customers.length }}</span>
  </div>

  <!-- DataTable -->
  <div class="pv-table-wrap">
    <DataTable :value="filtered" :loading="loading" data-key="id" size="small"
               striped-rows scrollable scroll-height="flex" :row-hover="true"
               :row-class="rowClass" class="pv-datatable" @row-dblclick="onRowDoubleClick">
      <template #empty>
        <div class="pv-empty">
          <i class="ti ti-users-group"></i>
          <p>暂无客户</p>
          <Button icon="ti ti-plus" label="添加客户" size="small" @click="openAdd" />
        </div>
      </template>
      <template #loading><div class="pv-empty">加载中…</div></template>

      <Column field="name" header="客户" style="min-width:260px">
        <template #body="{ data }">
          <div class="cust-cell">
            <div class="cust-type-logo" :class="`type-${data.type.toLowerCase()}`">
              <i :class="typeIcon(data.type)"></i>
            </div>
            <div class="cust-meta">
              <div class="cust-line">
                <span class="cust-name">{{ data.name }}</span>
                <Tag :value="typeLabel(data.type)" :severity="typeSeverity(data.type)" />
                <Tag v-if="data.status === 'INACTIVE'" value="不活跃" severity="secondary" />
              </div>
              <div class="cust-sub">
                <span :class="{ 'pv-muted': !data.phone }"><i class="ti ti-phone"></i>{{ data.phone || '未填写电话' }}</span>
                <span v-if="data.remark"><i class="ti ti-note"></i>{{ data.remark }}</span>
              </div>
            </div>
          </div>
        </template>
      </Column>
      <Column field="activeLedgers" header="账本" style="width:110px">
        <template #body="{ data }">
          <span class="ledger-badge"><i class="ti ti-book-2"></i>{{ data.activeLedgers }} 个活跃</span>
        </template>
      </Column>
      <Column field="totalDebt" header="待收总计" style="width:150px" body-style="text-align:right">
        <template #body="{ data }">
          <span class="num"
                :class="{ 'num-debt': data.totalDebt > 0, 'num-credit': data.totalDebt < 0, 'pv-muted': data.totalDebt === 0 }">
            {{ fmtAmount(data.totalDebt) }}
          </span>
        </template>
      </Column>
      <Column field="createdAt" header="创建时间" style="width:120px">
        <template #body="{ data }">
          <span class="pv-mono">{{ data.createdAt }}</span>
        </template>
      </Column>
      <Column header="操作" header-style="width:70px" body-style="width:70px;text-align:center">
        <template #body="{ data }">
          <Button icon="ti ti-dots-vertical" severity="secondary" text rounded size="small"
                  class="row-menu-btn" v-tooltip.top="'操作'"
                  @click.stop="openActionMenu($event, data)" />
        </template>
      </Column>
    </DataTable>
  </div>

  <Menu ref="actionMenu" :model="customerActionItems" popup class="customer-action-menu" />

  <CustomerFormModal
    :visible="modalVisible"
    :editing-customer="editingCustomer"
    @save="onSave"
    @close="modalVisible = false; editingCustomer = null"
  />
</template>

<style scoped>
/* Toolbar / filter / table — match SupplierView & GoodsView */
.pv-toolbar    { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: #f5f7fa; border-bottom: 1px solid #d0d8e4; flex-shrink: 0; }
.pv-filter     { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: #ebeef2; border-bottom: 1px solid #c0c0c0; flex-shrink: 0; }
.pv-label      { font-size: 12px; color: #555; }
.pv-spacer     { flex: 1; }
.pv-count      { font-size: 12px; color: #666; }
.pv-table-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 6px 10px 10px; background: #fff; overflow: hidden; }
.pv-datatable  { flex: 1; min-height: 0; }
.pv-muted      { color: #bbb; }
.pv-mono       { font-variant-numeric: tabular-nums; color: #6b7280; font-size: 12px; }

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

/* Empty state */
.pv-empty      { padding: 40px; text-align: center; color: #94a3b8; font-size: 13px;
                 display: flex; flex-direction: column; align-items: center; gap: 8px; }
.pv-empty i    { font-size: 32px; color: #cbd5e1; }
.pv-empty p    { margin: 0; }

/* Customer cell */
.cust-cell   { display: flex; align-items: center; gap: 10px; min-width: 0; }
.cust-type-logo { width: 34px; height: 34px; border-radius: 8px;
                  display: flex; align-items: center; justify-content: center; flex-shrink: 0;
                  border: 1px solid; }
.cust-type-logo i { font-size: 18px; }
.cust-type-logo.type-company { color: #1d4ed8; background: #eff6ff; border-color: #bfdbfe; }
.cust-type-logo.type-individual { color: #047857; background: #ecfdf5; border-color: #a7f3d0; }
.cust-type-logo.type-retail { color: #b45309; background: #fffbeb; border-color: #fde68a; }
.cust-meta   { min-width: 0; }
.cust-line   { display: flex; align-items: center; gap: 8px; min-width: 0; }
.cust-name   { font-weight: 650; color: #1f2937; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cust-sub    { display: flex; align-items: center; gap: 12px; margin-top: 3px; font-size: 11px; color: #64748b; min-width: 0; }
.cust-sub span { display: inline-flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cust-sub i  { color: #94a3b8; font-size: 12px; }
.ledger-badge { display: inline-flex; align-items: center; gap: 4px; color: #475569; font-size: 12px; font-variant-numeric: tabular-nums; }
.ledger-badge i { color: #94a3b8; font-size: 14px; }

/* Amount — the visual hero */
.num         { font-variant-numeric: tabular-nums; font-weight: 700; font-size: 14px; }
.num-debt    { color: #c62828; }
.num-credit  { color: #3b5998; }

/* Rows are clickable; debt rows get a left accent bar */
.pv-datatable :deep(.p-datatable-tbody > tr) { cursor: pointer; }
.pv-datatable :deep(.p-datatable-tbody > tr.row-has-debt > td:first-child) { box-shadow: inset 3px 0 0 0 #c62828; }
.pv-datatable :deep(.p-datatable-tbody > tr.row-has-credit > td:first-child) { box-shadow: inset 3px 0 0 0 #3b5998; }
.pv-datatable :deep(.p-datatable-tbody > tr.row-neutral > td:first-child) { box-shadow: inset 3px 0 0 0 #cbd5e1; }
.pv-datatable :deep(.p-datatable-tbody > tr.row-inactive) { opacity: .58; }

:deep(.row-menu-btn.p-button) { width: 30px; height: 30px; }
:deep(.row-menu-btn.p-button .p-button-icon) { font-size: 16px; }
:deep(.customer-action-menu) { min-width: 132px; }
:deep(.customer-action-menu .p-menu-item-content) { border-radius: 6px; }
:deep(.customer-action-menu .p-menu-item-link) { gap: 8px; padding: 8px 10px; font-size: 13px; }
:deep(.customer-action-menu .p-menu-item-icon) { font-size: 15px; }
</style>
