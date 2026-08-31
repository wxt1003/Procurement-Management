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
  { label: '全部客户', value: '' as const },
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
    icon: 'edit',
    command: () => {
      if (actionCustomer.value) openEdit(actionCustomer.value)
    },
  },
  {
    label: '查看账本',
    icon: 'book',
    command: () => {
      if (actionCustomer.value) openCustomerLedgers(actionCustomer.value)
    },
  },
  {
    separator: true,
  },
  {
    label: actionCustomer.value?.status === 'INACTIVE' ? '恢复活跃客户' : '设为不活跃客户',
    icon: actionCustomer.value?.status === 'INACTIVE' ? 'person-available' : 'person-delete',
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
  const num = Number(v || 0)
  const formatted = Math.abs(num).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return num < 0 ? `(¥${formatted})` : `¥${formatted}`
}

function typeLabel(t: CustomerType) {
  if (t === 'COMPANY') return '公司客户'
  if (t === 'RETAIL') return '零售客户'
  return '个人客户'
}
function typeIcon(t: CustomerType) {
  if (t === 'COMPANY') return 'building-community'
  if (t === 'RETAIL') return 'shopping-cart'
  return 'person'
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
  <div class="customer-workspace" role="main" aria-label="客户与往来欠款管理">
    <!-- ── 1. KPI Metrics Section ── -->
    <section class="kpi-grid" role="region" aria-label="客户与欠款数据概览">
      <KpiCard
        title="欠款总额"
        subtitle="(Total Debt)"
        :value="fmtAmount(totalDebt)"
        description="当前客户待收总额"
        icon="cash"
        tone="danger"
      />
      <KpiCard
        title="欠款客户"
        subtitle="(Debtor Count)"
        :value="debtCustomerCount"
        description="当前存在欠款的客户"
        icon="warning"
        tone="warning"
      />
      <KpiCard
        title="客户总数"
        subtitle="(Total Customers)"
        :value="customers.length"
        description="当前已载入客户数量"
        icon="people"
        tone="info"
      />
      <KpiCard
        title="活跃账本"
        subtitle="(Active Ledgers)"
        :value="activeLedgerCount"
        description="正在使用的账本"
        icon="book-2"
        tone="primary"
      />
    </section>

    <!-- ── 2. Toolbar & Filter Row ── -->
    <div class="customer-toolbar-row">
      <section class="filter-card" role="search" aria-label="客户筛选与排序">
        <div class="filter-bar">
          <SearchBox v-model="filters.search" placeholder="按客户名称或电话搜索..." />

          <!-- 客户类型 Segment -->
          <div class="filter-group">
            <div class="type-segment" role="group" aria-label="客户类型">
              <button
                v-for="option in TYPE_OPTIONS"
                :key="option.value || 'all'"
                type="button"
                :class="{ active: filters.type === option.value }"
                @click="filters.type = option.value"
              >
                {{ option.label }}
              </button>
            </div>
          </div>

          <!-- 余额状态 Segment -->
          <div class="filter-group">
            <div class="type-segment" role="group" aria-label="余额状态">
              <button
                v-for="option in BALANCE_OPTIONS"
                :key="option.value || 'balance-all'"
                type="button"
                :class="{ active: filters.balance === option.value }"
                @click="filters.balance = option.value"
              >
                {{ option.label }}
              </button>
            </div>
          </div>

          <!-- 排序选择 -->
          <div class="sort-control">
            <Select
              v-model="filters.sort"
              :options="SORT_OPTIONS"
              placeholder="默认排序"
              option-label="label"
              option-value="value"
              class="customer-sort"
              aria-label="客户排序"
            />
          </div>

          <!-- 显示不活跃客户开关 -->
          <label class="inactive-switch">
            <ToggleSwitch v-model="showInactive" @change="onInactiveScopeChange" />
            <span>显示不活跃客户</span>
          </label>

          <span class="result-count tnum">显示 {{ pagedCustomers.length }} / {{ filtered.length }} 位客户</span>
        </div>
      </section>

      <!-- 操作按钮栏 -->
      <section class="customer-actions-card" role="toolbar" aria-label="客户快捷操作">
        <div class="customer-page-actions">
          <Button
            size="small"
            class="add-customer-btn fui-btn-primary"
            @click="openAdd"
          >
            <FluentIcon name="add" :size="14" />
            <span>添加客户</span>
          </Button>
          <Button
            size="small"
            severity="secondary"
            outlined
            disabled
            class="fui-btn-secondary"
          >
            <FluentIcon name="arrow-download" :size="14" />
            <span>导入</span>
          </Button>
          <Button
            size="small"
            severity="secondary"
            outlined
            disabled
            class="fui-btn-secondary"
          >
            <FluentIcon name="arrow-upload" :size="14" />
            <span>导出</span>
          </Button>
        </div>
      </section>
    </div>

    <!-- ── 3. Table / Directory List Area ── -->
    <div class="table-area" role="region" aria-label="客户列表">
      <div class="table-card">
        <div class="directory-head" aria-hidden="true">
          <span>客户档案</span>
          <span>往来概况</span>
          <span class="align-right">往来余额</span>
          <span class="align-right">操作</span>
        </div>

        <div v-if="loading" class="empty-state directory-state">
          <FluentIcon name="sync" :size="24" class="loading-icon spin" />
          <strong>正在加载客户数据</strong>
        </div>

        <div v-else-if="pagedCustomers.length === 0" class="empty-state directory-state">
          <FluentIcon name="users-group" :size="32" />
          <strong>暂无匹配客户</strong>
          <span>{{ customers.length ? '尝试调整搜索或筛选条件。' : '添加客户后，可在这里管理客户账本。' }}</span>
          <Button
            v-if="customers.length === 0"
            size="small"
            class="fui-btn-primary"
            @click="openAdd"
          >
            <FluentIcon name="add" :size="14" />
            <span>添加客户</span>
          </Button>
        </div>

        <div v-else class="customer-directory-scroll" role="list">
          <article
            v-for="data in pagedCustomers"
            :key="data.id"
            class="customer-row"
            :class="rowClass(data)"
            role="listitem"
            tabindex="0"
            :aria-label="`查看 ${data.name} 的客户账本`"
            @click="openCustomerLedgers(data)"
            @keydown.enter.prevent="openCustomerLedgers(data)"
          >
            <!-- 客户主体档案 -->
            <div class="customer-cell">
              <div class="customer-type-icon" :class="`type-${data.type.toLowerCase()}`">
                <FluentIcon :name="typeIcon(data.type)" :size="16" />
              </div>
              <div class="customer-meta">
                <div class="customer-name-line">
                  <span class="customer-name">{{ data.name }}</span>
                  <span class="type-pill" :class="`type-${data.type.toLowerCase()}`">
                    {{ typeLabel(data.type) }}
                  </span>
                  <span class="customer-status" :class="{ inactive: data.status === 'INACTIVE' }">
                    <i></i>{{ data.status === 'INACTIVE' ? '不活跃' : '活跃' }}
                  </span>
                </div>
                <div class="customer-detail">
                  <span class="customer-phone tnum" :class="{ muted: !data.phone }">
                    <FluentIcon name="phone" :size="12" />{{ data.phone || '未填写电话' }}
                  </span>
                  <button
                    v-if="data.phone"
                    type="button"
                    class="copy-phone-btn"
                    :title="`复制 ${data.name} 的电话`"
                    :aria-label="`复制 ${data.name} 的电话`"
                    @click="copyPhone($event, data)"
                  >
                    <FluentIcon name="copy" :size="12" />
                  </button>
                  <span v-if="data.remark" class="customer-remark"><i></i>{{ data.remark }}</span>
                </div>
              </div>
            </div>

            <!-- 往来账本概况 -->
            <div class="relationship-cell">
              <button
                type="button"
                class="ledger-count"
                :title="`查看 ${data.name} 的全部账本`"
                @click.stop="openCustomerLedgers(data)"
              >
                <FluentIcon name="book-2" :size="14" />
                <strong class="tnum">{{ data.activeLedgers }}</strong> 个账本
              </button>
              <span class="relationship-date tnum" :class="{ debt: balanceKind(data.totalDebt) === 'debt' }">
                <FluentIcon :name="balanceKind(data.totalDebt) === 'debt' ? 'calendar-dollar' : 'calendar'" :size="12" />
                {{ relationshipDate(data) }}
              </span>
            </div>

            <!-- 往来余额 -->
            <div class="balance-cell">
              <span class="balance-label">{{ balanceLabel(data.totalDebt) }}</span>
              <span
                class="amount tnum"
                :class="{
                  debt: balanceKind(data.totalDebt) === 'debt',
                  credit: balanceKind(data.totalDebt) === 'credit',
                  zero: balanceKind(data.totalDebt) === 'settled',
                }"
              >
                {{ fmtAmount(data.totalDebt) }}
              </span>
            </div>

            <!-- 操作按钮 -->
            <div class="row-actions">
              <button
                type="button"
                class="ledger-open-link"
                title="查看该客户的账本"
                @click.stop="openCustomerLedgers(data)"
              >
                查看账本<FluentIcon name="chevron-right" :size="12" />
              </button>
              <Button
                severity="secondary"
                text
                rounded
                class="row-menu-btn"
                aria-label="更多操作"
                title="更多操作"
                @click.stop="openActionMenu($event, data)"
              >
                <FluentIcon name="more-vertical" :size="14" />
              </Button>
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

  <Menu ref="actionMenu" :model="customerActionItems" popup class="customer-action-menu">
    <template #item="{ item, props }">
      <a v-bind="props.action" class="p-menu-item-link">
        <FluentIcon v-if="item.icon" :name="item.icon" :size="14" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>

  <CustomerFormModal
    :visible="modalVisible"
    :editing-customer="editingCustomer"
    @save="onSave"
    @close="modalVisible = false; editingCustomer = null"
  />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   FLUENT 2 DESIGN TOKENS & SYSTEM SPECIFICATION
   Workspace: Customer Directory & Debt Management
═══════════════════════════════════════════════════ */

.customer-workspace {
  /* Brand Ramp */
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-subtle-hover: #CFE4FA;
  --fui-brand-border: #B4D6FA;
  --fui-brand-foreground: #0F6CBD;
  --fui-on-brand: #FFFFFF;

  /* Neutral Backgrounds */
  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, 0.035);
  --fui-neutral-pressed: rgba(0, 0, 0, 0.06);
  --fui-neutral-selected: #EBF3FC;

  /* Text & Foreground */
  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  /* Strokes & Borders */
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E5E5E5;
  --fui-stroke-subtle: #F0F0F0;
  --fui-stroke-focus-1: #000000;
  --fui-stroke-focus-2: #FFFFFF;

  /* Status Colors */
  --fui-status-success-bg: #DFF6DD;
  --fui-status-success-fg: #0E700E;
  --fui-status-success-stroke: #B1E5AF;

  --fui-status-warning-bg: #FFF4CE;
  --fui-status-warning-fg: #835B00;
  --fui-status-warning-stroke: #FFE17B;

  --fui-status-danger-bg: #FDF3F4;
  --fui-status-danger-fg: #BC1010;
  --fui-status-danger-stroke: #F8B6BC;

  --fui-status-info-bg: #EFF6FC;
  --fui-status-info-fg: #0F6CBD;
  --fui-status-info-stroke: #B8D9F8;

  /* Feather-light clean elevation */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.06), 0 16px 32px rgba(0, 0, 0, 0.08);

  /* Corner Radii */
  --fui-radius-none: 0px;
  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-xl: 12px;
  --fui-radius-full: 9999px;

  /* Fonts */
  --fui-font-base: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif);
  --fui-font-number: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--fui-neutral-bg-3);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
  -webkit-font-smoothing: antialiased;
}

/* ── Dark Theme Overrides ── */
:global(.dark) .customer-workspace,
:global([data-theme="dark"]) .customer-workspace {
  --fui-brand: #115EA3;
  --fui-brand-hover: #0F6CBD;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #0E2942;
  --fui-brand-subtle-hover: #12385C;
  --fui-brand-border: #1E4976;
  --fui-brand-foreground: #479EF5;
  --fui-on-brand: #FFFFFF;

  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-bg-5: #2E2E2E;
  --fui-neutral-hover: rgba(255, 255, 255, 0.05);
  --fui-neutral-pressed: rgba(255, 255, 255, 0.08);
  --fui-neutral-selected: #0E2942;

  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;

  --fui-stroke-1: #525252;
  --fui-stroke-2: #383838;
  --fui-stroke-subtle: #292929;
  --fui-stroke-focus-1: #FFFFFF;
  --fui-stroke-focus-2: #000000;

  --fui-status-success-bg: #0B2912;
  --fui-status-success-fg: #54B054;
  --fui-status-success-stroke: #1B5E28;

  --fui-status-warning-bg: #2B2004;
  --fui-status-warning-fg: #FCE183;
  --fui-status-warning-stroke: #6B531D;

  --fui-status-danger-bg: #381316;
  --fui-status-danger-fg: #F8727E;
  --fui-status-danger-stroke: #782229;

  --fui-status-info-bg: #0A243D;
  --fui-status-info-fg: #6EB3F7;
  --fui-status-info-stroke: #164877;

  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.36), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.28), 0 16px 32px rgba(0, 0, 0, 0.36);
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

/* ═══════════════════════════════════════════════════
   1. KPI GRID
═══════════════════════════════════════════════════ */
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  padding: 16px 20px 0;
  flex-shrink: 0;
}

/* ═══════════════════════════════════════════════════
   2. TOOLBAR & FILTER ROW
═══════════════════════════════════════════════════ */
.customer-toolbar-row {
  display: flex;
  align-items: stretch;
  gap: 12px;
  padding: 12px 20px;
  flex-shrink: 0;
}

.filter-card,
.customer-actions-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.filter-card {
  flex: 1;
  min-width: 0;
}

.customer-actions-card {
  flex-shrink: 0;
}

.filter-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  overflow: visible;
}

/* SearchBox styling integration */
.filter-bar :deep(.pm-search-box) {
  max-width: 300px;
}

.filter-group,
.sort-control {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  white-space: nowrap;
}

/* ── Fluent 2 Segmented Control ── */
.type-segment {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-4);
  gap: 2px;
}

.type-segment button {
  min-width: 44px;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease, box-shadow 0.12s ease;
  user-select: none;
}

.type-segment button:hover {
  color: var(--fui-text-1);
  background-color: var(--fui-neutral-hover);
}

.type-segment button.active {
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
}

.type-segment button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
}

/* ── Select Dropdown ── */
.customer-sort {
  width: 172px;
  height: 32px;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
}

.customer-sort:hover {
  border-color: var(--fui-text-3) !important;
}

.customer-sort:focus-within,
.customer-sort.p-focus {
  border-color: var(--fui-brand) !important;
  outline: none !important;
}

.customer-sort :deep(.p-select-label) {
  display: flex;
  align-items: center;
  height: 100%;
  padding: 0 8px;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

.customer-sort :deep(.p-select-label.p-placeholder),
.customer-sort :deep(.p-placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3) !important;
}

:deep(.p-select-option),
:global(.p-select-overlay .p-select-option) {
  font-family: var(--fui-font-base) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

.customer-sort :deep(.p-select-dropdown) {
  width: 28px;
  color: var(--fui-text-3);
}

/* ── Inactive Switch ── */
.inactive-switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}

.inactive-switch :deep(.p-toggleswitch) {
  width: 36px;
  height: 20px;
}

.inactive-switch :deep(.p-toggleswitch-slider) {
  background: var(--fui-neutral-bg-5);
  border: 1px solid var(--fui-stroke-1);
}

.inactive-switch :deep(.p-toggleswitch-slider::before) {
  width: 14px;
  height: 14px;
  margin-top: -7px;
  background: #FFFFFF;
}

.inactive-switch :deep(.p-toggleswitch-checked .p-toggleswitch-slider) {
  background: var(--fui-brand) !important;
  border-color: var(--fui-brand) !important;
}

.result-count {
  margin-left: auto;
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

@media (max-width: 1280px) {
  .result-count { margin-left: 0; }
}

/* ── Actions Buttons (Fluent 2) ── */
.customer-page-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

:deep(.fui-btn-primary.p-button) {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand) !important;
  border: 1px solid var(--fui-brand) !important;
  color: var(--fui-on-brand) !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

:deep(.fui-btn-primary.p-button:hover:not(:disabled)) {
  background: var(--fui-brand-hover) !important;
  border-color: var(--fui-brand-hover) !important;
}

:deep(.fui-btn-primary.p-button:active:not(:disabled)) {
  background: var(--fui-brand-pressed) !important;
  border-color: var(--fui-brand-pressed) !important;
}

:deep(.fui-btn-secondary.p-button) {
  height: 32px;
  padding: 0 12px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1) !important;
  border: 1px solid var(--fui-stroke-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

:deep(.fui-btn-secondary.p-button:hover:not(:disabled)) {
  background: var(--fui-neutral-hover) !important;
  border-color: var(--fui-text-3) !important;
}

:deep(.p-button:focus-visible) {
  outline: 2px solid var(--fui-stroke-focus-1) !important;
  outline-offset: 1px !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2) !important;
}

:deep(.p-button.p-disabled) {
  opacity: 0.45 !important;
}

/* ═══════════════════════════════════════════════════
   3. TABLE AREA & DIRECTORY LIST
═══════════════════════════════════════════════════ */
.table-area {
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 0 20px 16px;
  overflow: hidden;
  background-color: var(--fui-neutral-bg-3);
}

.table-card {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.directory-head,
.customer-row {
  display: grid;
  grid-template-columns: minmax(300px, 1.5fr) minmax(200px, 0.72fr) minmax(150px, 0.5fr) 132px;
  align-items: center;
  gap: 20px;
}

.directory-head {
  flex: 0 0 auto;
  padding: 8px 20px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 600;
}

.directory-head .align-right {
  text-align: right;
}

.customer-directory-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.customer-row {
  position: relative;
  min-height: 62px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background-color: var(--fui-neutral-bg-1);
  cursor: pointer;
  outline: none;
  transition: background-color 0.12s ease;
}

.customer-row:last-child {
  border-bottom-color: transparent;
}

.customer-row:hover {
  background-color: var(--fui-neutral-hover);
}

.customer-row:focus-visible {
  z-index: 1;
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
  box-shadow: 0 0 0 2px var(--fui-stroke-focus-2);
}

.customer-row.row-inactive {
  background-color: var(--fui-neutral-bg-2);
  opacity: 0.68;
}

.customer-row.row-inactive:hover {
  background-color: var(--fui-neutral-hover);
  opacity: 0.88;
}

/* ── Customer Identity Cell ── */
.customer-cell {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.customer-type-icon {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid;
  border-radius: var(--fui-radius-md);
}

.customer-type-icon i {
  font-size: 18px;
}

.customer-type-icon.type-company {
  color: var(--fui-status-info-fg);
  background-color: var(--fui-status-info-bg);
  border-color: var(--fui-status-info-stroke);
}

.customer-type-icon.type-individual {
  color: var(--fui-status-success-fg);
  background-color: var(--fui-status-success-bg);
  border-color: var(--fui-status-success-stroke);
}

.customer-type-icon.type-retail {
  color: var(--fui-status-warning-fg);
  background-color: var(--fui-status-warning-bg);
  border-color: var(--fui-status-warning-stroke);
}

.customer-meta {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.customer-name-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.customer-name {
  overflow: hidden;
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.type-pill {
  flex: 0 0 auto;
  padding: 1px 7px;
  border-radius: var(--fui-radius-full);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
}

.type-pill.type-company {
  color: var(--fui-status-info-fg);
  background-color: var(--fui-status-info-bg);
  border: 1px solid var(--fui-status-info-stroke);
}

.type-pill.type-individual {
  color: var(--fui-status-success-fg);
  background-color: var(--fui-status-success-bg);
  border: 1px solid var(--fui-status-success-stroke);
}

.type-pill.type-retail {
  color: var(--fui-status-warning-fg);
  background-color: var(--fui-status-warning-bg);
  border: 1px solid var(--fui-status-warning-stroke);
}

.customer-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  color: var(--fui-status-success-fg);
  font-size: 11px;
  font-weight: 500;
}

.customer-status i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.customer-status.inactive {
  color: var(--fui-text-disabled);
}

.customer-detail {
  min-width: 0;
  min-height: 18px;
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 400;
  line-height: 1.3;
  white-space: nowrap;
}

.customer-phone {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  font-size: 12px;
  color: var(--fui-text-2);
}

.customer-phone > i {
  color: var(--fui-text-3);
  font-size: 12px;
}

.copy-phone-btn {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 0;
  border: 0;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.copy-phone-btn:hover {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.copy-phone-btn i {
  font-size: 12px;
}

.customer-detail .muted {
  color: var(--fui-text-disabled);
}

.customer-remark {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.customer-remark i {
  width: 3px;
  height: 3px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--fui-stroke-1);
}

/* ── Relationship Cell ── */
.relationship-cell {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.ledger-count {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.12s ease;
}

.ledger-count i {
  color: var(--fui-text-3);
  font-size: 14px;
}

.ledger-count strong {
  color: var(--fui-text-1);
  font-size: 12px;
  font-weight: 600;
}

.ledger-count:hover,
.ledger-count:hover strong,
.ledger-count:hover i {
  color: var(--fui-brand);
}

.relationship-date {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  max-width: 100%;
  color: var(--fui-text-3);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.relationship-date i {
  flex: 0 0 auto;
  font-size: 12px;
}

.relationship-date.debt {
  color: var(--fui-status-danger-fg);
  font-weight: 500;
}

/* ── Balance Cell ── */
.balance-cell {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  text-align: right;
}

.balance-label {
  color: var(--fui-text-3);
  font-size: 11px;
  font-weight: 500;
}

.amount {
  color: var(--fui-text-2);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}

.amount.debt {
  color: var(--fui-status-danger-fg);
}

.amount.credit {
  color: var(--fui-brand);
}

.amount.zero {
  color: var(--fui-text-3);
}

/* ── Row Actions ── */
.row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.ledger-open-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.ledger-open-link i {
  font-size: 12px;
  transition: transform 0.12s ease;
}

.ledger-open-link:hover {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.ledger-open-link:hover i {
  transform: translateX(2px);
}

:deep(.row-menu-btn.p-button) {
  width: 28px !important;
  height: 28px !important;
  color: var(--fui-text-3) !important;
  border-radius: var(--fui-radius-md) !important;
  box-shadow: none !important;
}

:deep(.row-menu-btn.p-button:hover) {
  color: var(--fui-brand) !important;
  background-color: var(--fui-brand-subtle) !important;
}

:deep(.row-menu-btn.p-button .p-button-icon) {
  font-size: 15px;
}

/* ── Empty & Loading State ── */
.empty-state {
  min-height: 230px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: 12px;
}

.directory-state {
  flex: 1;
  min-height: 0;
}

.empty-state > i {
  font-size: 34px;
  color: var(--fui-stroke-1);
}

.empty-state strong {
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 600;
}

.loading-icon {
  animation: customer-spin 1s linear infinite;
  color: var(--fui-brand) !important;
}

@keyframes customer-spin {
  to { transform: rotate(360deg); }
}

/* ── Pagination ── */
.customer-pagination {
  flex-shrink: 0;
}

.customer-pagination :deep(.pg-bar) {
  justify-content: flex-end;
  padding: 6px 16px;
  background-color: var(--fui-neutral-bg-1);
  border-top: 1px solid var(--fui-stroke-2);
}

.customer-pagination :deep(.pg-info) {
  margin-right: auto;
  color: var(--fui-text-3);
  font-size: 12px;
}

.customer-pagination :deep(.pg-size) {
  margin-left: 10px;
}

/* ── Action Menu Popup ── */
:deep(.customer-action-menu) {
  min-width: 140px;
  background-color: var(--fui-neutral-bg-1) !important;
  border: 1px solid var(--fui-stroke-2) !important;
  border-radius: var(--fui-radius-lg) !important;
  box-shadow: var(--fui-shadow-flyout) !important;
  padding: 4px !important;
}

:deep(.customer-action-menu .p-menu-item-content) {
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-1);
  transition: background-color 0.1s ease;
}

:deep(.customer-action-menu .p-menu-item-content:hover) {
  background-color: var(--fui-neutral-hover);
}

:deep(.customer-action-menu .p-menu-item-link) {
  gap: 8px;
  padding: 7px 10px;
  font-size: 13px;
  color: var(--fui-text-1);
}

:deep(.customer-action-menu .p-menu-item-icon) {
  font-size: 15px;
  color: var(--fui-text-2);
}

:deep(.customer-action-menu .p-menu-separator) {
  margin: 4px 0;
  border-top: 1px solid var(--fui-stroke-subtle);
}

/* ═══════════════════════════════════════════════════
   4. REDUCED MOTION & RESPONSIVE BREAKPOINTS
═══════════════════════════════════════════════════ */
@media (prefers-reduced-motion: reduce) {
  .customer-row,
  .type-segment button,
  .ledger-open-link,
  .copy-phone-btn,
  :deep(.p-button) {
    transition-duration: 0.01ms !important;
  }
}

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
  .relationship-cell { grid-area: relationship; flex-direction: row; align-items: center; gap: 12px; padding-left: 48px; }
  .balance-cell { grid-area: balance; align-self: center; }
  .row-actions { grid-area: actions; }
}

@media (max-width: 1050px) {
  .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 760px) {
  .kpi-grid { gap: 8px; padding: 10px 10px 0; }
  .customer-toolbar-row { flex-direction: column; padding: 0 10px; }
  .customer-page-actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
  .customer-actions-card { width: 100%; }
  .filter-bar { align-items: stretch; flex-wrap: wrap; }
  .filter-group,
  .sort-control { flex: 1 1 auto; flex-wrap: wrap; }
  .customer-sort { flex: 1; min-width: 170px; }
  .filter-bar :deep(.pm-search-box) { max-width: none; flex-basis: 100%; }
  .result-count { margin-left: 0; align-self: center; }
  .table-area { padding: 0 10px 10px; }
  .customer-row { grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; }
  .relationship-cell { padding-left: 0; }
  .relationship-date { display: none; }
  .ledger-open-link { font-size: 0; }
  .ledger-open-link i { font-size: 13px; }
}
</style>
