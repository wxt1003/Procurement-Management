<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import ToggleSwitch from 'primevue/toggleswitch'
import Select from 'primevue/select'
import { getCustomers, createCustomer, updateCustomer, createLedger, setCustomerActive } from '../../services/debtService'
import CustomerFormModal from '../../components/debt/CustomerFormModal.vue'
import KpiCard from '../../components/common/KpiCard.vue'
import SearchBox from '../../components/common/SearchBox.vue'
import Pagination from '../../components/layout/Pagination.vue'
import { errMsg } from '../../utils/errors'
import { moneyToCents, sumMoney } from '../../utils/money'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import type { Customer, CreateCustomerDto, CustomerType } from '../../types'

const router = useRouter()
const toast = useToast()
const confirm = useConfirm()

const customers = ref<Customer[]>([])
const loading = ref(false)
const customersLoaded = ref(false)
type BalanceFilter = '' | 'debt' | 'settled' | 'credit'
type SortMode = '' | 'debt_desc' | 'debt_asc' | 'age_oldest' | 'age_newest'
const filters = ref<{ type: CustomerType | ''; search: string; balance: BalanceFilter; sort: SortMode }>({
  type: '',
  search: '',
  balance: '',
  sort: '',
})
const showInactive = ref(false)
const page = ref(1)
const pageSize = ref(25)

const TYPE_OPTIONS = [
  { label: '全部',     value: '' as const },
  { label: '公司',     value: 'COMPANY' as const },
  { label: '个人',     value: 'INDIVIDUAL' as const },
  { label: '零售',     value: 'RETAIL' as const },
]
const BALANCE_OPTIONS = [
  { label: '全部余额', value: '' as const },
  { label: '有欠款', value: 'debt' as const },
  { label: '已结清', value: 'settled' as const },
  { label: '有结余', value: 'credit' as const },
]
const SORT_OPTIONS = [
  { label: '默认排序', value: '' as const },
  { label: '欠款金额：高到低', value: 'debt_desc' as const },
  { label: '欠款金额：低到高', value: 'debt_asc' as const },
  { label: '欠款时间：由远到近', value: 'age_oldest' as const },
  { label: '欠款时间：由近到远', value: 'age_newest' as const },
]
const filtered = computed(() => {
  const q = filters.value.search.trim().toLowerCase()
  const rows = customers.value.filter(c => {
    if (filters.value.type && c.type !== filters.value.type) return false
    if (filters.value.balance && balanceKind(c.totalDebt) !== filters.value.balance) return false
    if (!q) return true
    return c.name.toLowerCase().includes(q) || (c.phone || '').includes(q)
  })
  return rows.sort(compareCustomers)
})
const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))
const pagedCustomers = computed(() => {
  const start = (page.value - 1) * pageSize.value
  return filtered.value.slice(start, start + pageSize.value)
})

const totalDebt = computed(() => sumMoney(customers.value.map(c => c.totalDebt)))
const debtCustomerCount = computed(() => customers.value.filter(c => moneyToCents(c.totalDebt) > 0).length)
const activeLedgerCount = computed(() => customers.value.reduce((sum, c) => sum + c.activeLedgers, 0))

async function load(silent = false) {
  const showLoading = !silent || !customersLoaded.value
  if (showLoading) loading.value = true
  try {
    customers.value = await getCustomers({ includeInactive: showInactive.value })
    customersLoaded.value = true
  } finally {
    if (showLoading) loading.value = false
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
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
  }
}

function openCustomerLedgers(c: Customer) {
  router.push(`/debt/customer/${c.id}`)
}

async function onInactiveScopeChange() {
  page.value = 1
  await load()
}

function onPageChange(nextPage: number) {
  page.value = nextPage
}

function onPageSizeChange(nextPageSize: number) {
  pageSize.value = nextPageSize
  page.value = 1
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
  } catch (error) {
    toast.add({ severity: 'error', summary: '操作失败', detail: errMsg(error), life: 3500 })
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
  } catch (error) {
    toast.add({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2400 })
  }
}

function rowClass(data: Customer) {
  return {
    'row-has-debt': balanceKind(data.totalDebt) === 'debt',
    'row-has-credit': balanceKind(data.totalDebt) === 'credit',
    'row-neutral': balanceKind(data.totalDebt) === 'settled',
    'row-inactive': data.status === 'INACTIVE',
  }
}

function fmtAmount(v: number) {
  return v < 0 ? `(¥${Math.abs(v).toLocaleString()})` : `¥${v.toLocaleString()}`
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

function balanceKind(value: number): Exclude<BalanceFilter, ''> {
  const cents = moneyToCents(value)
  if (cents === 0) return 'settled'
  return cents > 0 ? 'debt' : 'credit'
}

function balanceLabel(value: number) {
  const kind = balanceKind(value)
  if (kind === 'debt') return '待收款'
  if (kind === 'credit') return '客户结余'
  return '已结清'
}

function relationshipDate(c: Customer) {
  if (balanceKind(c.totalDebt) === 'debt' && c.debtSince) return `欠款始于 ${c.debtSince}`
  return `建档于 ${c.createdAt}`
}

function debtAgeValue(c: Customer) {
  const raw = c.debtSince || c.createdAt
  const time = new Date(`${raw}T00:00:00`).getTime()
  return Number.isFinite(time) ? time : 0
}

function compareCustomers(a: Customer, b: Customer) {
  if (filters.value.sort === 'debt_desc') return b.totalDebt - a.totalDebt
  if (filters.value.sort === 'debt_asc') return a.totalDebt - b.totalDebt
  if (filters.value.sort !== 'age_oldest' && filters.value.sort !== 'age_newest') return 0
  const aHasDebt = a.totalDebt > 0
  const bHasDebt = b.totalDebt > 0
  if (aHasDebt !== bHasDebt) return aHasDebt ? -1 : 1
  const delta = debtAgeValue(a) - debtAgeValue(b)
  return filters.value.sort === 'age_oldest' ? delta : -delta
}

watch(filters, () => {
  page.value = 1
}, { deep: true })

watch([() => filtered.value.length, pageSize], () => {
  if (page.value > totalPages.value) page.value = totalPages.value
})

onMounted(load)
useDataSyncRefresh(['debt-customers', 'debt-ledgers'], () => load(true))
</script>

<template>
  <div class="customer-workspace">

    <section class="kpi-grid">
      <KpiCard title="欠款总额" subtitle="(Total Debt)" :value="fmtAmount(totalDebt)" description="当前客户待收总额" icon="ti ti-cash" tone="danger" />
      <KpiCard title="欠款客户" subtitle="(Debtor Count)" :value="debtCustomerCount" description="当前存在欠款的客户" icon="ti ti-alert-triangle" tone="warning" />
      <KpiCard title="客户总数" subtitle="(Total Customers)" :value="customers.length" description="当前已载入客户数量" icon="ti ti-users" tone="info" />
      <KpiCard title="活跃账本" subtitle="(Active Ledgers)" :value="activeLedgerCount" description="正在使用的账本" icon="ti ti-book-2" tone="primary" />
    </section>

    <div class="customer-toolbar-row">
      <section class="filter-card">
        <div class="filter-bar">
          <SearchBox v-model="filters.search" placeholder="按客户名称或电话搜索..." />
          <div class="filter-group">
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
          <div class="filter-group">
            <div class="type-segment" aria-label="余额状态">
              <button
                v-for="option in BALANCE_OPTIONS"
                :key="option.value || 'balance-all'"
                type="button"
                :class="{ active: filters.balance === option.value }"
                @click="filters.balance = option.value"
              >{{ option.label }}</button>
            </div>
          </div>
          <label class="sort-control">
            <Select
              v-model="filters.sort"
              :options="SORT_OPTIONS"
              placeholder="默认排序"
              option-label="label"
              option-value="value"
              class="customer-sort"
              aria-label="客户排序"
            />
          </label>
          <label class="inactive-switch">
            <ToggleSwitch v-model="showInactive" @change="onInactiveScopeChange" />
            <span>显示不活跃客户</span>
          </label>
          <span class="result-count">显示 {{ pagedCustomers.length }} / {{ filtered.length }} 位客户</span>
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
        <div class="directory-head" aria-hidden="true">
          <span>客户档案</span>
          <span>往来概况</span>
          <span class="align-right">往来余额</span>
          <span class="align-right">操作</span>
        </div>

        <div v-if="loading" class="empty-state directory-state">
          <i class="ti ti-loader-2 loading-icon"></i>
          <strong>正在加载客户</strong>
        </div>

        <div v-else-if="pagedCustomers.length === 0" class="empty-state directory-state">
          <i class="ti ti-users-group"></i>
          <strong>暂无匹配客户</strong>
          <span>{{ customers.length ? '尝试调整搜索或筛选条件。' : '添加客户后，可在这里管理客户账本。' }}</span>
          <Button v-if="customers.length === 0" icon="ti ti-plus" label="添加客户" size="small" @click="openAdd" />
        </div>

        <div v-else class="customer-directory-scroll" role="list">
          <article
            v-for="data in pagedCustomers"
            :key="data.id"
            class="customer-row"
            :class="rowClass(data)"
            role="listitem"
            tabindex="0"
            :aria-label="`查看${data.name}的客户账本`"
            @click="openCustomerLedgers(data)"
            @keydown.enter.prevent="openCustomerLedgers(data)"
          >
            <div class="customer-cell">
              <div class="customer-type-icon" :class="`type-${data.type.toLowerCase()}`">
                <i :class="typeIcon(data.type)"></i>
              </div>
              <div class="customer-meta">
                <div class="customer-name-line">
                  <span class="customer-name">{{ data.name }}</span>
                  <span class="type-pill" :class="`type-${data.type.toLowerCase()}`">{{ typeLabel(data.type) }}</span>
                  <span class="customer-status" :class="{ inactive: data.status === 'INACTIVE' }">
                    <i></i>{{ data.status === 'INACTIVE' ? '不活跃' : '活跃' }}
                  </span>
                </div>
                <div class="customer-detail">
                  <span class="customer-phone" :class="{ muted: !data.phone }">
                    <i class="ti ti-phone"></i>{{ data.phone || '未填写电话' }}
                  </span>
                  <button
                    v-if="data.phone"
                    type="button"
                    class="copy-phone-btn"
                    :title="`复制${data.name}的电话`"
                    :aria-label="`复制${data.name}的电话`"
                    @click="copyPhone($event, data)"
                  >
                    <i class="ti ti-copy"></i>
                  </button>
                  <span v-if="data.remark" class="customer-remark"><i></i>{{ data.remark }}</span>
                </div>
              </div>
            </div>

            <div class="relationship-cell">
              <button type="button" class="ledger-count" @click.stop="openCustomerLedgers(data)">
                <i class="ti ti-book-2"></i>
                <strong>{{ data.activeLedgers }}</strong> 个账本
              </button>
              <span class="relationship-date" :class="{ debt: balanceKind(data.totalDebt) === 'debt' }">
                <i :class="balanceKind(data.totalDebt) === 'debt' ? 'ti ti-calendar-dollar' : 'ti ti-calendar' "></i>
                {{ relationshipDate(data) }}
              </span>
            </div>

            <div class="balance-cell">
              <span class="balance-label">{{ balanceLabel(data.totalDebt) }}</span>
              <span
                class="amount"
                :class="{
                  debt: balanceKind(data.totalDebt) === 'debt',
                  credit: balanceKind(data.totalDebt) === 'credit',
                  zero: balanceKind(data.totalDebt) === 'settled',
                }"
              >{{ fmtAmount(data.totalDebt) }}</span>
            </div>

            <div class="row-actions">
              <button type="button" class="ledger-open-link" @click.stop="openCustomerLedgers(data)">
                查看账本<i class="ti ti-chevron-right"></i>
              </button>
              <Button
                icon="ti ti-dots-vertical"
                severity="secondary"
                text
                rounded
                class="row-menu-btn"
                v-tooltip.top="'更多操作'"
                @click.stop="openActionMenu($event, data)"
              />
            </div>
          </article>
        </div>

        <footer class="customer-pagination">
          <Pagination
            :total="filtered.length"
            :page="page"
            :pageSize="pageSize"
            @change="onPageChange"
            @update:pageSize="onPageSizeChange"
          />
        </footer>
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
  --primary: var(--color-primary, #ff4f00);
  --debt: var(--status-danger-solid, #dc2626);
  --credit: var(--color-primary, #ff4f00);
  --success: var(--status-success-solid, #16a34a);
  --warning: var(--status-warning-text, #b06000);
  --heading: var(--color-ink, #201515);
  --body: var(--color-body, #605d52);
  --secondary: var(--color-body-mid, #939084);
  --border: var(--color-mute, #d8d3c5);
  --muted: var(--color-canvas-soft, #f4efe9);
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-canvas, #f8f6f0);
  color: var(--body);
}

.customer-page-actions { display: flex; align-items: center; gap: 8px; }
.customer-page-actions :deep(.p-button) { height: 34px; min-height: 34px; padding: 0 12px; border-radius: var(--radius-md, 7px); box-shadow: none; font-size: 11px; font-weight: 700; }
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
.type-segment { display: inline-flex; padding: 3px; border: 1px solid var(--border); border-radius: var(--radius-md, 8px); background: var(--color-canvas-soft, #f4efe9); }
.type-segment button { min-width: 42px; height: 28px; padding: 0 9px; border: 0; border-radius: var(--radius-sm, 6px); background: transparent; color: var(--secondary); font-family: inherit; font-size: 11px; font-weight: 650; cursor: pointer; white-space: nowrap; }
.type-segment button:hover { background: #fff; color: var(--heading); }
.type-segment button.active { background: var(--primary); color: #fff; box-shadow: none; }

.customer-toolbar-row {
  display: flex;
  align-items: stretch;
  gap: 12px;
  padding: 0 22px;
  flex-shrink: 0;
}
.filter-card,
.customer-actions-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 10px);
  background: #fff;
  box-shadow: var(--shadow-card);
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
.filter-group,
.sort-control { display: inline-flex; align-items: center; gap: 7px; min-width: 0; white-space: nowrap; }
.filter-label { color: var(--secondary); font-size: 10.5px; font-weight: 750; letter-spacing: .04em; white-space: nowrap; }
.customer-sort { width: 168px; height: 36px; }
.customer-sort :deep(.p-select-label) { display: flex; align-items: center; padding: 0 10px; color: var(--body); font-size: 11px; font-weight: 650; }
.customer-sort :deep(.p-select-dropdown) { width: 30px; color: var(--secondary); }
.inactive-switch { display: inline-flex; align-items: center; gap: 8px; color: var(--secondary); font-size: 11.5px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.inactive-switch :deep(.p-toggleswitch) { width: 36px; height: 20px; }
.inactive-switch :deep(.p-toggleswitch-slider::before) { width: 14px; height: 14px; margin-top: -7px; }
.inactive-switch :deep(.p-toggleswitch-checked .p-toggleswitch-slider) { background: var(--primary); }
.result-count { margin-left: auto; color: var(--secondary); font-size: 11px; font-weight: 600; white-space: nowrap; }
@media (max-width: 1280px) {
  .result-count { margin-left: 0; }
}

.table-area { flex: 1; min-height: 0; display: flex; padding: 8px 22px 20px; overflow: hidden; background: var(--color-canvas, #f8f6f0); }
.table-card { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); background: #fff; box-shadow: var(--shadow-card); }
.directory-head,
.customer-row {
  display: grid;
  grid-template-columns: minmax(300px, 1.5fr) minmax(200px, .72fr) minmax(150px, .5fr) 132px;
  align-items: center;
  gap: 24px;
}
.directory-head {
  flex: 0 0 auto;
  padding: 11px 20px 10px 23px;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--secondary);
  font-size: 10.5px;
  font-weight: 750;
  letter-spacing: .07em;
}
.directory-head .align-right { text-align: right; }
.customer-directory-scroll { flex: 1; min-height: 0; overflow: auto; }
.customer-row {
  position: relative;
  min-height: 68px;
  padding: 9px 20px;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
  border-left: 3px solid transparent;
  background: #fff;
  cursor: pointer;
  outline: none;
  transition: all .16s ease;
}
.customer-row:last-child { border-bottom-color: transparent; }
.customer-row.row-has-debt { border-left-color: var(--debt); }
.customer-row.row-has-credit { border-left-color: var(--credit); }
.customer-row.row-neutral { border-left-color: var(--color-mute, #d8d3c5); }
.customer-row:hover { background: #faf7f2; }
.customer-row:focus-visible { z-index: 1; box-shadow: inset 0 0 0 2px rgba(255, 79, 0, .24); }
.customer-row.row-inactive { background: var(--color-canvas-soft, #f4efe9); opacity: .66; }
.customer-row.row-inactive:hover { background: var(--color-canvas-soft, #f4efe9); opacity: .82; }
.customer-pagination { flex-shrink: 0; }
.customer-pagination :deep(.pg-bar) { justify-content: flex-end; padding: 7px 12px; background: var(--color-canvas-soft, #f4efe9); border-color: var(--border); }
.customer-pagination :deep(.pg-info) { margin-right: auto; color: var(--secondary); }
.customer-pagination :deep(.pg-size) { margin-left: 10px; }

.customer-cell { display: flex; align-items: center; gap: 12px; min-width: 0; }
.customer-type-icon { width: 38px; height: 38px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid; border-radius: var(--radius-md, 10px); box-shadow: none; }
.customer-type-icon i { font-size: 19px; }
.customer-type-icon.type-company { color: var(--status-info-solid, #2563eb); background: var(--status-info-bg, #eff6ff); border-color: var(--status-info-border, #bfdbfe); }
.customer-type-icon.type-individual { color: var(--status-success-solid, #16a34a); background: var(--status-success-bg, #f0fdf4); border-color: var(--status-success-border, #bbf7d0); }
.customer-type-icon.type-retail { color: var(--status-warning-text, #b06000); background: var(--status-warning-bg, #fef8eb); border-color: var(--status-warning-border, #f9e2af); }
.customer-meta { width: 100%; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.customer-name-line { display: flex; align-items: center; gap: 7px; min-width: 0; }
.customer-name { overflow: hidden; color: var(--heading); font-family: inherit; font-size: 13px; font-weight: 750; text-overflow: ellipsis; white-space: nowrap; }
.customer-detail { min-width: 0; min-height: 18px; display: flex; align-items: center; gap: 6px; overflow: hidden; color: var(--secondary); font-size: 11px; font-weight: 500; line-height: 1.3; white-space: nowrap; }
.type-pill { flex: 0 0 auto; padding: 2px 7px; border: 0; border-radius: var(--radius-sm, 5px); font-size: 9.5px; font-weight: 750; line-height: 1.35; }
.type-pill.type-company { color: var(--status-info-text, #1e40af); background: var(--status-info-bg, #eff6ff); }
.type-pill.type-individual { color: var(--status-success-solid, #16a34a); background: var(--status-success-bg, #f0fdf4); }
.type-pill.type-retail { color: var(--status-warning-text, #b06000); background: var(--status-warning-bg, #fef8eb); }
.customer-status { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; color: var(--success); font-size: 10px; font-weight: 700; }
.customer-status i { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.customer-status.inactive { color: var(--color-ink-faint, #b8b4a8); }
.customer-phone { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; font-size: 11px; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.customer-phone > i { color: var(--secondary); font-size: 12px; }
.copy-phone-btn { width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; padding: 0; border: 0; border-radius: var(--radius-sm, 5px); background: transparent; color: var(--secondary); cursor: pointer; }
.copy-phone-btn:hover { background: var(--color-primary-soft, #fff3ec); color: var(--primary); }
.copy-phone-btn i { font-size: 12px; }
.customer-detail .muted { color: var(--color-ink-faint, #b8b4a8); font-weight: 500; }
.customer-remark { display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; color: var(--secondary); font-size: 10.5px; font-style: normal; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.customer-remark i { width: 3px; height: 3px; flex: 0 0 auto; border-radius: 50%; background: var(--color-mute, #d8d3c5); }
.relationship-cell { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 5px; }
.ledger-count { display: inline-flex; align-items: center; gap: 5px; padding: 0; border: 0; background: transparent; color: var(--body); font-family: inherit; font-size: 11.5px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.ledger-count i { color: var(--secondary); font-size: 14px; }
.ledger-count strong { color: var(--heading); font-size: 12px; font-weight: 750; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.ledger-count:hover,
.ledger-count:hover strong,
.ledger-count:hover i { color: var(--primary); }
.relationship-date { display: inline-flex; align-items: center; gap: 4px; overflow: hidden; max-width: 100%; color: var(--secondary); font-size: 10.5px; font-family: var(--font-mono); font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }
.relationship-date i { flex: 0 0 auto; font-size: 11px; }
.relationship-date.debt { color: var(--status-danger-solid, #dc2626); }
.balance-cell { min-width: 0; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; text-align: right; }
.balance-label { color: var(--secondary); font-size: 10px; font-weight: 650; }
.amount { color: var(--secondary); font-family: var(--font-mono); font-size: 18px; font-weight: 750; font-variant-numeric: tabular-nums; line-height: 1.15; white-space: nowrap; }
.amount.debt { color: var(--debt); }
.amount.credit { color: var(--credit); }
.amount.zero { color: var(--secondary); }
.row-actions { display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
.ledger-open-link { display: inline-flex; align-items: center; gap: 3px; height: 28px; padding: 0 7px; border: 0; border-radius: var(--radius-sm, 6px); background: transparent; color: var(--secondary); font-family: inherit; font-size: 10.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.ledger-open-link i { font-size: 11px; transition: transform .15s ease; }
.ledger-open-link:hover { background: var(--color-primary-soft, #fff3ec); color: var(--primary); }
.ledger-open-link:hover i { transform: translateX(2px); }
.empty-state { min-height: 230px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--secondary); font-size: 12px; }
.directory-state { flex: 1; min-height: 0; }
.empty-state > i { font-size: 34px; color: var(--color-mute, #d8d3c5); }
.empty-state strong { color: var(--body); font-size: 13px; }
.loading-icon { animation: customer-spin 1s linear infinite; }
@keyframes customer-spin { to { transform: rotate(360deg); } }

:deep(.row-menu-btn.p-button) { width: 30px; height: 30px; color: var(--secondary); }
:deep(.row-menu-btn.p-button:hover) { color: var(--primary); background: var(--color-primary-soft, #fff3ec); }
:deep(.row-menu-btn.p-button .p-button-icon) { font-size: 16px; }
:deep(.customer-action-menu) { min-width: 132px; }
:deep(.customer-action-menu .p-menu-item-content) { border-radius: var(--radius-md, 6px); }
:deep(.customer-action-menu .p-menu-item-link) { gap: 8px; padding: 8px 10px; font-size: 13px; }
:deep(.customer-action-menu .p-menu-item-icon) { font-size: 15px; }

@media (max-width: 1900px) {
  .filter-bar { flex-wrap: wrap; }
  .result-count { margin-left: 0; }
}

@media (max-width: 1180px) {
  .directory-head { display: none; }
  .customer-row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "identity balance"
      "relationship actions";
    gap: 7px 18px;
    min-height: 86px;
    padding: 10px 14px;
  }
  .customer-cell { grid-area: identity; }
  .relationship-cell { grid-area: relationship; flex-direction: row; align-items: center; gap: 12px; padding-left: 50px; }
  .balance-cell { grid-area: balance; align-self: center; }
  .row-actions { grid-area: actions; }
}

@media (max-width: 1050px) {
  .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 760px) {
  .kpi-grid { gap: 8px; padding: 10px; }
  .customer-toolbar-row { flex-direction: column; padding: 0 10px; }
  .customer-page-actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
  .customer-actions-card { width: 100%; }
  .filter-bar { align-items: stretch; flex-wrap: wrap; }
  .filter-group,
  .sort-control { flex: 1 1 auto; flex-wrap: wrap; }
  .customer-sort { flex: 1; min-width: 170px; }
  .pm-search-box { max-width: none; flex-basis: 100%; }
  .result-count { margin-left: 0; align-self: center; }
  .table-area { padding: 10px; }
  .customer-row { grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; }
  .relationship-cell { padding-left: 0; }
  .relationship-date { display: none; }
  .ledger-open-link { font-size: 0; }
  .ledger-open-link i { font-size: 13px; }
}
</style>
