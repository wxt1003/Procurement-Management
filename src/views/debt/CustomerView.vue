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
import ToggleSwitch from 'primevue/toggleswitch'
import { getCustomers, createCustomer, updateCustomer, createLedger, setCustomerActive } from '../../services/debtService'
import CustomerFormModal from '../../components/debt/CustomerFormModal.vue'
import type { Customer, CreateCustomerDto, CustomerType } from '../../types'

const router = useRouter()
const toast = useToast()
const confirm = useConfirm()

const customers = ref<Customer[]>([])
const loading = ref(false)
type AmountSort = '' | 'debt_desc' | 'debt_asc'
type DebtAgeSort = '' | 'age_desc' | 'age_asc'
const filters = ref<{ type: CustomerType | ''; search: string; amountSort: AmountSort; debtAgeSort: DebtAgeSort }>({
  type: '',
  search: '',
  amountSort: '',
  debtAgeSort: '',
})
const showInactive = ref(false)

const TYPE_OPTIONS = [
  { label: '客户类型', value: '' as const },
  { label: '公司',     value: 'COMPANY' as const },
  { label: '个人',     value: 'INDIVIDUAL' as const },
  { label: '零售',     value: 'RETAIL' as const },
]
const AMOUNT_SORT_OPTIONS = [
  { label: '欠款金额', value: '' as const },
  { label: '金额高->低', value: 'debt_desc' as const },
  { label: '金额低->高', value: 'debt_asc' as const },
]
const DEBT_AGE_SORT_OPTIONS = [
  { label: '欠款时间', value: '' as const },
  { label: '由远到近', value: 'age_desc' as const },
  { label: '由近到远', value: 'age_asc' as const },
]
const filtered = computed(() => {
  const q = filters.value.search.trim().toLowerCase()
  const rows = customers.value.filter(c => {
    if (filters.value.type && c.type !== filters.value.type) return false
    if (!q) return true
    return c.name.toLowerCase().includes(q) || (c.phone || '').includes(q)
  })
  return rows.sort((a, b) => {
    const amountDelta = compareAmount(a, b)
    if (amountDelta !== 0) return amountDelta
    return compareDebtAge(a, b)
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

async function onInactiveScopeChange() {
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

async function copyPhone(event: MouseEvent, customer: Customer) {
  event.stopPropagation()
  const phone = customer.phone?.trim()
  if (!phone) return
  try {
    await navigator.clipboard.writeText(phone)
    toast.add({ severity: 'success', summary: '已复制电话', detail: phone, life: 1600 })
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '复制失败', detail: e?.message || String(e), life: 2400 })
  }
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
  return v < 0 ? `¥(${Math.abs(v).toLocaleString()})` : `¥${v.toLocaleString()}`
}

function typeLabel(t: CustomerType) {
  if (t === 'COMPANY') return '公司客户'
  if (t === 'RETAIL') return '零售客户'
  return '个人客户'
}
function typeIcon(t: CustomerType) {
  if (t === 'COMPANY') return 'ti ti-building-community'
  if (t === 'RETAIL') return 'ti ti-shopping-cart'
  return 'ti ti-user'
}

function compareAmount(a: Customer, b: Customer) {
  if (!filters.value.amountSort) return 0
  const delta = a.totalDebt - b.totalDebt
  return filters.value.amountSort === 'debt_desc' ? -delta : delta
}

function debtAgeValue(c: Customer) {
  const raw = c.debtSince || c.createdAt
  const time = new Date(`${raw}T00:00:00`).getTime()
  return Number.isFinite(time) ? time : 0
}

function compareDebtAge(a: Customer, b: Customer) {
  if (!filters.value.debtAgeSort) return 0
  const aHasDebt = a.totalDebt > 0
  const bHasDebt = b.totalDebt > 0
  if (aHasDebt !== bHasDebt) return aHasDebt ? -1 : 1
  const delta = debtAgeValue(a) - debtAgeValue(b)
  return filters.value.debtAgeSort === 'age_desc' ? delta : -delta
}

onMounted(load)
</script>

<template>
  <div class="customer-workspace">

    <section class="kpi-grid">
      <article class="kpi-card kpi-debt">
        <div class="kpi-head">
          <span>欠款总额<small>(Total Debt)</small></span>
          <i class="ti ti-cash"></i>
        </div>
        <strong>{{ fmtAmount(totalDebt) }}</strong>
        <p><i class="ti ti-trending-up"></i> 当前客户待收总额</p>
      </article>
      <article class="kpi-card kpi-warning">
        <div class="kpi-head">
          <span>欠款客户<small>(Debtor Count)</small></span>
          <i class="ti ti-alert-triangle"></i>
        </div>
        <strong>{{ debtCustomerCount }}</strong>
        <p>当前存在欠款的客户</p>
      </article>
      <article class="kpi-card kpi-customers">
        <div class="kpi-head">
          <span>客户总数<small>(Total Customers)</small></span>
          <i class="ti ti-users"></i>
        </div>
        <strong>{{ customers.length }}</strong>
        <p>当前已载入客户数量</p>
      </article>
      <article class="kpi-card kpi-ledgers">
        <div class="kpi-head">
          <span>活跃账本<small>(Active Ledgers)</small></span>
          <i class="ti ti-book-2"></i>
        </div>
        <strong>{{ activeLedgerCount }}</strong>
        <p>正在使用的账本</p>
      </article>
    </section>

    <div class="customer-toolbar-row">
      <section class="filter-card">
        <div class="filter-bar">
          <label class="search-box">
            <i class="ti ti-search"></i>
            <InputText v-model="filters.search" placeholder="按客户名称或电话搜索..." />
          </label>
          <div class="type-filter">
            <div class="type-segment" aria-label="客户类型">
              <button
                v-for="option in TYPE_OPTIONS"
                :key="option.value || 'all'"
                type="button"
                :class="{ active: filters.type === option.value }"
                @click="filters.type = option.value"
              >{{ option.label }}</button>
            </div>
          </div>
          <div class="type-filter">
            <div class="type-segment" aria-label="金额排序">
              <button
                v-for="option in AMOUNT_SORT_OPTIONS"
                :key="option.value || 'amount-default'"
                type="button"
                :class="{ active: filters.amountSort === option.value }"
                @click="filters.amountSort = option.value"
              >{{ option.label }}</button>
            </div>
          </div>
          <div class="type-filter">
            <div class="type-segment" aria-label="欠款时间排序">
              <button
                v-for="option in DEBT_AGE_SORT_OPTIONS"
                :key="option.value || 'age-default'"
                type="button"
                :class="{ active: filters.debtAgeSort === option.value }"
                @click="filters.debtAgeSort = option.value"
              >{{ option.label }}</button>
            </div>
          </div>
          <label class="inactive-switch">
            <ToggleSwitch v-model="showInactive" @change="onInactiveScopeChange" />
            <span>显示不活跃客户</span>
          </label>
          <span class="result-count">显示 {{ filtered.length }} / {{ customers.length }} 位客户</span>
        </div>
      </section>

      <section class="customer-actions-card">
        <div class="customer-page-actions">
          <Button icon="ti ti-plus" label="添加客户" size="small" class="add-customer-btn" @click="openAdd" />
          <Button icon="ti ti-file-import" label="导入" size="small" severity="secondary" outlined disabled />
          <Button icon="ti ti-file-export" label="导出" size="small" severity="secondary" outlined disabled />
        </div>
      </section>
    </div>

    <div class="table-area">
      <div class="table-card">
        <DataTable
          :value="filtered"
          :loading="loading"
          data-key="id"
          scrollable
          scroll-height="flex"
          :row-hover="true"
          :row-class="rowClass"
          class="customer-table"
          @row-dblclick="onRowDoubleClick"
        >
          <template #empty>
            <div class="empty-state">
              <i class="ti ti-users-group"></i>
              <strong>暂无客户</strong>
              <span>添加客户后，可在这里管理客户账本。</span>
              <Button icon="ti ti-plus" label="添加客户" size="small" @click="openAdd" />
            </div>
          </template>
          <template #loading><div class="empty-state">正在加载客户...</div></template>

          <Column field="name" header="客户" style="min-width: 280px">
            <template #body="{ data }">
              <div class="customer-cell">
                <div class="customer-type-icon" :class="`type-${data.type.toLowerCase()}`">
                  <i :class="typeIcon(data.type)"></i>
                </div>
                <div class="customer-meta">
                  <span class="customer-name">{{ data.name }}</span>
                  <div class="customer-detail">
                    <span class="type-pill" :class="`type-${data.type.toLowerCase()}`">{{ typeLabel(data.type) }}</span>
                    <span class="customer-phone" :class="{ muted: !data.phone }">
                      <i class="ti ti-phone"></i>{{ data.phone || '未填写电话' }}
                      <button
                        v-if="data.phone"
                        type="button"
                        class="copy-phone-btn"
                        title="复制电话"
                        @click="copyPhone($event, data)"
                      >
                        <i class="ti ti-copy"></i>
                      </button>
                    </span>
                    <span class="customer-remark" :class="{ muted: !data.remark }">{{ data.remark || '暂无备注' }}</span>
                  </div>
                </div>
              </div>
            </template>
          </Column>
          <Column field="status" header="状态" style="width: 120px">
            <template #body="{ data }">
              <span class="status-label" :class="{ inactive: data.status === 'INACTIVE' }">
                <i></i>{{ data.status === 'INACTIVE' ? '不活跃' : '活跃' }}
              </span>
            </template>
          </Column>
          <Column field="activeLedgers" header="账本" style="width: 130px">
            <template #body="{ data }">
              <span class="ledger-count"><i class="ti ti-book-2"></i>{{ data.activeLedgers }} 个账本</span>
            </template>
          </Column>
          <Column
            field="totalDebt"
            header="欠款总额"
            style="width: 170px"
            header-style="text-align: center"
            body-style="text-align: center"
            header-class="amount-column"
            body-class="amount-column"
          >
            <template #body="{ data }">
              <span
                class="amount"
                :class="{ debt: data.totalDebt > 0, credit: data.totalDebt < 0, zero: data.totalDebt === 0 }"
              >
                {{ fmtAmount(data.totalDebt) }}
              </span>
            </template>
          </Column>
          <Column field="createdAt" header="创建时间" style="width: 130px">
            <template #body="{ data }"><span class="created-at">{{ data.createdAt }}</span></template>
          </Column>
          <Column header="操作" header-style="width: 76px; text-align: center" body-style="width: 76px; text-align: center">
            <template #body="{ data }">
              <Button
                icon="ti ti-dots-vertical"
                severity="secondary"
                text
                rounded
                class="row-menu-btn"
                v-tooltip.top="'操作'"
                @click.stop="openActionMenu($event, data)"
              />
            </template>
          </Column>
        </DataTable>
      </div>
    </div>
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
.customer-workspace {
  --primary: #00236f;
  --debt: #be123c;
  --credit: #0369a1;
  --success: #047857;
  --warning: #b45309;
  --heading: #0f172a;
  --body: #334155;
  --secondary: #505f76;
  --border: #e2e8f0;
  --muted: #f8fafc;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
  color: var(--body);
}

.customer-page-actions { display: flex; align-items: center; gap: 8px; }
.customer-page-actions :deep(.p-button) { height: 34px; min-height: 34px; padding: 0 12px; border-radius: 7px; box-shadow: none; font-size: 11px; font-weight: 700; }
.customer-page-actions :deep(.p-button .p-button-icon) { font-size: 13px; }
.customer-page-actions :deep(.add-customer-btn.p-button) {
  border-color: var(--primary);
  background: var(--primary);
  box-shadow: none;
}
.customer-page-actions :deep(.p-button.p-disabled) { opacity: .48; }

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 18px;
  padding: 18px 22px;
  flex-shrink: 0;
}
.kpi-card {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "label icon"
    "value icon"
    "sub icon";
  gap: 2px 12px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-left: 4px solid #cbd5e1;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .06);
  transition: transform .18s ease, box-shadow .18s ease, border-color .18s ease;
}
.kpi-card:hover { transform: translateY(-1px); border-color: #cbd5e1; box-shadow: 0 8px 18px rgba(15, 23, 42, .1); }
.kpi-head { display: contents; }
.kpi-head span { grid-area: label; min-width: 0; color: #64748b; font-size: 10.5px; font-weight: 700; letter-spacing: .04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-head small { margin-left: 5px; color: #94a3b8; font-size: 10.5px; font-weight: 500; }
.kpi-head > i { grid-area: icon; align-self: start; color: #64748b; font-size: 25px; opacity: .55; }
.kpi-card strong { grid-area: value; min-width: 0; overflow: hidden; color: var(--heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 20px; font-weight: 900; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; -webkit-text-stroke: .35px currentColor; }
.kpi-card p { grid-area: sub; display: flex; align-items: center; gap: 4px; margin: 0; overflow: hidden; color: #94a3b8; font-size: 10.5px; text-overflow: ellipsis; white-space: nowrap; }
.kpi-debt .kpi-head > i, .kpi-debt strong { color: var(--debt); }
.kpi-debt { border-left-color: var(--debt); }
.kpi-debt:hover { border-left-color: var(--debt); }
.kpi-warning .kpi-head > i { color: var(--warning); }
.kpi-warning { border-left-color: var(--warning); }
.kpi-warning:hover { border-left-color: var(--warning); }
.kpi-customers .kpi-head > i { color: var(--credit); }
.kpi-customers { border-left-color: var(--credit); }
.kpi-customers:hover { border-left-color: var(--credit); }
.kpi-ledgers .kpi-head > i { color: var(--primary); }
.kpi-ledgers { border-left-color: var(--primary); }
.kpi-ledgers:hover { border-left-color: var(--primary); }
.kpi-debt p i { color: var(--success); }

.type-segment { display: inline-flex; padding: 3px; border: 1px solid var(--border); border-radius: 8px; background: #fff; }
.type-segment button { min-width: 44px; height: 28px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: #64748b; font-family: inherit; font-size: 11px; font-weight: 650; cursor: pointer; white-space: nowrap; }
.type-segment button:hover { background: #f8fafc; color: var(--body); }
.type-segment button.active { background: var(--primary); color: #fff; box-shadow: none; }

.customer-toolbar-row {
  display: flex;
  align-items: stretch;
  gap: 12px;
  padding: 0 32px;
  flex-shrink: 0;
}
.filter-card,
.customer-actions-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .04);
}
.filter-card { flex: 1; min-width: 0; }
.customer-actions-card { flex-shrink: 0; }

.filter-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: auto;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  overflow: visible;
}
.search-box { position: relative; display: inline-flex; align-items: center; flex: 1; max-width: 430px; }
.search-box > i { position: absolute; z-index: 1; left: 10px; color: #94a3b8; font-size: 15px; pointer-events: none; }
.search-box :deep(.p-inputtext) { width: 100%; height: 34px; padding: 0 12px 0 32px; border-color: var(--border); border-radius: 7px; background: #fff; box-shadow: none; color: var(--body); font-size: 11px; line-height: 34px; }
.search-box :deep(.p-inputtext:focus) { border-color: var(--primary); box-shadow: none; }
.type-filter { display: flex; align-items: center; gap: 8px; color: var(--secondary); font-size: 12px; font-weight: 600; white-space: nowrap; }
.inactive-switch { display: inline-flex; align-items: center; gap: 8px; color: var(--secondary); font-size: 11.5px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.inactive-switch :deep(.p-toggleswitch) { width: 36px; height: 20px; }
.inactive-switch :deep(.p-toggleswitch-slider::before) { width: 14px; height: 14px; margin-top: -7px; }
.inactive-switch :deep(.p-toggleswitch-checked .p-toggleswitch-slider) { background: var(--primary); }
.result-count { margin-left: auto; color: var(--secondary); font-size: 11px; font-weight: 600; white-space: nowrap; }
@media (max-width: 1280px) {
  .result-count { margin-left: 0; }
}

.table-area { flex: 1; min-height: 0; display: flex; padding: 8px 22px 20px; overflow: hidden; background: #fff; }
.table-card { flex: 1; min-width: 0; min-height: 0; display: flex; overflow: hidden; border: 1px solid var(--border); border-radius: 12px; background: #fff; box-shadow: 0 1px 3px rgba(15, 23, 42, .06); }
.customer-table { flex: 1; min-height: 0; }
.customer-table :deep(.p-datatable-table-container) { border-radius: 12px; }
.customer-table :deep(.p-datatable-thead > tr > th) {
  padding: 12px 18px;
  border-width: 0 0 1px;
  border-color: var(--border);
  background: var(--muted);
  color: var(--secondary);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .06em;
}
.customer-table :deep(.p-datatable-tbody > tr) { cursor: pointer; transition: background-color .16s ease; }
.customer-table :deep(.p-datatable-tbody > tr > td) { padding: 12px 18px; border-width: 0 0 1px; border-color: var(--border); color: var(--body); font-size: 12px; }
.customer-table :deep(.p-datatable-tbody > tr:hover > td) { background: #f1f5f9; }
.customer-table :deep(.p-datatable-tbody > tr.row-has-debt > td:first-child) { box-shadow: inset 3px 0 0 var(--debt); }
.customer-table :deep(.p-datatable-tbody > tr.row-has-credit > td:first-child) { box-shadow: inset 3px 0 0 var(--credit); }
.customer-table :deep(.p-datatable-tbody > tr.row-neutral > td:first-child) { box-shadow: inset 3px 0 0 #cbd5e1; }
.customer-table :deep(.p-datatable-tbody > tr.row-inactive > td) { background: #fafafa; color: #94a3b8; }
.customer-table :deep(.p-datatable-tbody > tr.row-inactive:hover > td) { background: #f1f5f9; }
.customer-table :deep(.amount-column),
.customer-table :deep(.amount-column .p-datatable-column-header-content) { justify-content: center; text-align: center; }

.customer-cell { display: flex; align-items: center; gap: 13px; min-width: 0; }
.customer-type-icon { width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid; border-radius: 9px; }
.customer-type-icon i { font-size: 20px; }
.customer-type-icon.type-company { color: var(--primary); background: #f0f4ff; border-color: #cbd8fa; }
.customer-type-icon.type-individual { color: var(--success); background: #ecfdf5; border-color: #a7f3d0; }
.customer-type-icon.type-retail { color: var(--warning); background: #fffbeb; border-color: #fde68a; }
.customer-meta { min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.customer-name { overflow: hidden; color: var(--heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.customer-detail { min-width: 0; min-height: 21px; display: flex; align-items: center; gap: 8px; overflow: hidden; color: #526177; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 12px; font-weight: 600; line-height: 1.35; white-space: nowrap; }
.type-pill { padding: 2px 8px; border: 1px solid transparent; border-radius: 5px; font-size: 11px; font-weight: 600; line-height: 1.25; letter-spacing: .02em; }
.type-pill.type-company { color: #1d4ed8; background: #dbeafe; }
.type-pill.type-individual { color: #047857; background: #d1fae5; }
.type-pill.type-retail { color: #b45309; background: #fef3c7; }
.customer-phone { display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0; font-size: 12px; font-variant-numeric: tabular-nums; }
.customer-phone > i { color: #7c8ca3; font-size: 13px; }
.copy-phone-btn { width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; padding: 0; border: 0; border-radius: 5px; background: transparent; color: #64748b; cursor: pointer; }
.copy-phone-btn:hover { background: #e9eef9; color: var(--primary); }
.copy-phone-btn i { font-size: 13px; }
.customer-detail .muted { color: #8b98aa; font-weight: 500; }
.customer-remark { position: relative; overflow: hidden; padding-left: 9px; color: #718096; font-size: 12px; font-weight: 500; text-overflow: ellipsis; }
.customer-remark::before { content: ''; position: absolute; left: 0; top: 50%; width: 1px; height: 11px; background: #cbd5e1; transform: translateY(-50%); }
.status-label { display: inline-flex; align-items: center; gap: 6px; color: var(--success); font-weight: 650; }
.status-label i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.status-label.inactive { color: #94a3b8; }
.ledger-count { display: inline-flex; align-items: center; gap: 6px; color: var(--secondary); font-weight: 600; white-space: nowrap; }
.ledger-count i { color: #64748b; font-size: 16px; }
.amount { color: var(--body); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; -webkit-text-stroke: .2px currentColor; }
.amount.debt { color: var(--debt); }
.amount.credit { color: var(--credit); }
.amount.zero { color: var(--body); }
.created-at { color: var(--secondary); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.empty-state { min-height: 230px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: #94a3b8; font-size: 12px; }
.empty-state > i { font-size: 34px; color: #cbd5e1; }
.empty-state strong { color: var(--body); font-size: 13px; }

:deep(.row-menu-btn.p-button) { width: 30px; height: 30px; color: #64748b; }
:deep(.row-menu-btn.p-button:hover) { color: var(--primary); background: #e9eef9; }
:deep(.row-menu-btn.p-button .p-button-icon) { font-size: 16px; }
:deep(.customer-action-menu) { min-width: 132px; }
:deep(.customer-action-menu .p-menu-item-content) { border-radius: 6px; }
:deep(.customer-action-menu .p-menu-item-link) { gap: 8px; padding: 8px 10px; font-size: 13px; }
:deep(.customer-action-menu .p-menu-item-icon) { font-size: 15px; }

@media (max-width: 1050px) {
  .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kpi-card { padding: 11px 14px; }
  .kpi-card strong { font-size: 20px; }
}
@media (max-width: 760px) {
  .kpi-grid { gap: 8px; padding: 10px; }
  .kpi-head small, .kpi-card p { display: none; }
  .customer-toolbar-row { flex-direction: column; padding: 0 10px; }
  .customer-page-actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
  .customer-actions-card { width: 100%; }
  .filter-bar { align-items: stretch; flex-wrap: wrap; }
  .search-box { max-width: none; flex-basis: 100%; }
  .result-count { margin-left: 0; align-self: center; }
  .table-area { padding: 10px; }
}
</style>
