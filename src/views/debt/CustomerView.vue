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
  { label: '所有客户类型', value: '' as const },
  { label: '公司客户',     value: 'COMPANY' as const },
  { label: '个人客户',     value: 'INDIVIDUAL' as const },
  { label: '零售客户',     value: 'RETAIL' as const },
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
const settledCustomerCount = computed(() => customers.value.filter(c => moneyToCents(c.totalDebt) === 0).length)
const creditCustomerCount = computed(() => customers.value.filter(c => moneyToCents(c.totalDebt) < 0).length)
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
    label: '编辑资料',
    icon: 'edit',
    command: () => {
      if (actionCustomer.value) openEdit(actionCustomer.value)
    },
  },
  {
    label: '查看账本明细',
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

function fmtAmount(v: number) {
  const num = Number(v || 0)
  const formatted = Math.abs(num).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return num < 0 ? `(¥${formatted})` : `¥${formatted}`
}

function typeLabel(t: CustomerType) {
  if (t === 'COMPANY') return '公司'
  if (t === 'RETAIL') return '零售'
  return '个人'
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

function debtDaysCount(c: Customer): number | null {
  if (balanceKind(c.totalDebt) !== 'debt' || !c.debtSince) return null
  const debtDate = new Date(`${c.debtSince}T00:00:00`).getTime()
  if (!Number.isFinite(debtDate)) return null
  const now = new Date().getTime()
  const diff = Math.floor((now - debtDate) / (1000 * 60 * 60 * 24))
  return diff >= 0 ? diff : 0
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
    <!-- ── 1. 顶部极简资金与客户看板 (Hero Summary Bar) ── -->
    <header class="customer-hero-bar" role="region" aria-label="客户欠款概览">
      <div class="hero-left">
        <div class="hero-debt-stat">
          <span class="hero-label">客户欠款总额 (Total Debt)</span>
          <span class="hero-value tnum">{{ fmtAmount(totalDebt) }}</span>
        </div>
        <div class="hero-metric-pills">
          <div class="hero-pill warning" :class="{ active: filters.balance === 'debt' }" @click="filters.balance = filters.balance === 'debt' ? '' : 'debt'">
            <span class="dot warning"></span>
            <span>有欠款客户:</span>
            <strong class="tnum">{{ debtCustomerCount }} 位</strong>
          </div>
          <div class="hero-pill" :class="{ active: filters.balance === '' }" @click="filters.balance = ''">
            <span>客户总计:</span>
            <strong class="tnum">{{ customers.length }} 位</strong>
          </div>
          <div class="hero-pill">
            <span>活跃账本:</span>
            <strong class="tnum">{{ activeLedgerCount }} 个</strong>
          </div>
        </div>
      </div>
      <div class="hero-right">
        <Button
          size="small"
          class="fui-btn-primary add-cust-btn"
          @click="openAdd"
        >
          <FluentIcon name="add" :size="14" />
          <span>添加客户</span>
        </Button>
      </div>
    </header>

    <!-- ── 2. 分流 Tab 与轻量工具栏 ── -->
    <div class="customer-filter-toolbar" role="search" aria-label="客户分面筛选与排序">
      <!-- 业务分面 Tab -->
      <div class="customer-facet-tabs" role="tablist" aria-label="按往来余额状态筛选">
        <button
          type="button"
          role="tab"
          class="facet-tab-btn"
          :class="{ active: filters.balance === '' }"
          :aria-selected="filters.balance === ''"
          @click="filters.balance = ''"
        >
          <span>全部客户</span>
          <span class="facet-badge">{{ customers.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="facet-tab-btn"
          :class="{ active: filters.balance === 'debt' }"
          :aria-selected="filters.balance === 'debt'"
          @click="filters.balance = 'debt'"
        >
          <span class="dot danger"></span>
          <span>有欠款</span>
          <span class="facet-badge danger">{{ debtCustomerCount }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="facet-tab-btn"
          :class="{ active: filters.balance === 'credit' }"
          :aria-selected="filters.balance === 'credit'"
          @click="filters.balance = 'credit'"
        >
          <span>有结余</span>
          <span class="facet-badge">{{ creditCustomerCount }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="facet-tab-btn"
          :class="{ active: filters.balance === 'settled' }"
          :aria-selected="filters.balance === 'settled'"
          @click="filters.balance = 'settled'"
        >
          <span>已结清</span>
          <span class="facet-badge">{{ settledCustomerCount }}</span>
        </button>
      </div>

      <!-- 工具栏检索、分类与排序 -->
      <div class="customer-filter-controls">
        <SearchBox v-model="filters.search" placeholder="按客户名称或电话搜索..." />

        <!-- 客户类型下拉 -->
        <Select
          v-model="filters.type"
          :options="TYPE_OPTIONS"
          option-label="label"
          option-value="value"
          class="fui-dropdown-select"
          aria-label="筛选客户类型"
        />

        <!-- 排序选择下拉 -->
        <Select
          v-model="filters.sort"
          :options="SORT_OPTIONS"
          placeholder="默认排序"
          option-label="label"
          option-value="value"
          class="fui-dropdown-select sort-select"
          aria-label="客户排序"
        />

        <!-- 显示不活跃客户开关 -->
        <label class="inactive-switch-box" title="勾选显示已被标记为不活跃的客户档案">
          <ToggleSwitch v-model="showInactive" @change="onInactiveScopeChange" />
          <span>不活跃</span>
        </label>
      </div>
    </div>

    <!-- ── 3. 专业双行财务表格 ── -->
    <div class="customer-table-area" role="region" aria-label="客户列表">
      <div class="table-card">
        <div class="customer-table-wrap">
          <table class="fui-debt-table" aria-label="客户欠款与往来列表">
            <thead>
              <tr>
                <th scope="col" style="min-width: 260px">客户档案</th>
                <th scope="col" style="width: 140px">往来账本</th>
                <th scope="col" style="width: 210px">欠款时间 / 账龄</th>
                <th scope="col" style="width: 170px; text-align: right">待收余额</th>
                <th scope="col" style="width: 130px; text-align: center">操作</th>
              </tr>
            </thead>
            <tbody>
              <!-- 加载状态 -->
              <tr v-if="loading && customers.length === 0">
                <td colspan="5" class="table-empty-cell">
                  <div class="empty-flex-box">
                    <FluentIcon name="sync" :size="24" class="spin loading-icon" />
                    <span>正在加载客户账务档案...</span>
                  </div>
                </td>
              </tr>

              <!-- 空数据状态 -->
              <tr v-else-if="pagedCustomers.length === 0">
                <td colspan="5" class="table-empty-cell">
                  <div class="empty-flex-box">
                    <FluentIcon name="people" :size="32" style="opacity: 0.4" />
                    <strong>暂无匹配客户</strong>
                    <span style="color: var(--fui-text-3); font-size: 12px">
                      {{ customers.length ? '尝试清除或调整上方的搜索与筛选条件。' : '尚未录入客户档案，点击上方按钮添加首个客户。' }}
                    </span>
                    <Button
                      v-if="customers.length === 0"
                      size="small"
                      class="fui-btn-primary"
                      style="margin-top: 6px"
                      @click="openAdd"
                    >
                      <FluentIcon name="add" :size="14" />
                      <span>添加首个客户</span>
                    </Button>
                  </div>
                </td>
              </tr>

              <!-- 客户数据行 -->
              <tr
                v-for="c in pagedCustomers"
                :key="c.id"
                class="customer-table-row"
                :class="{ 'is-inactive': c.status === 'INACTIVE' }"
                tabindex="0"
                @click="openCustomerLedgers(c)"
                @keydown.enter.prevent="openCustomerLedgers(c)"
              >
                <!-- 1. 客户主体 (双行排版) -->
                <td>
                  <div class="cust-main-cell">
                    <div class="cust-primary-line">
                      <strong class="cust-title" :title="c.name">{{ c.name }}</strong>
                      <span class="cust-tag" :class="`tag-${c.type.toLowerCase()}`">
                        {{ typeLabel(c.type) }}
                      </span>
                      <span v-if="c.status === 'INACTIVE'" class="inactive-badge">不活跃</span>
                    </div>
                    <div class="cust-secondary-line">
                      <span v-if="c.phone" class="cust-phone-wrap tnum">
                        <FluentIcon name="phone" :size="11" />
                        <span>{{ c.phone }}</span>
                        <button
                          type="button"
                          class="phone-copy-btn"
                          title="复制电话"
                          @click="copyPhone($event, c)"
                        >
                          <FluentIcon name="copy" :size="11" />
                        </button>
                      </span>
                      <span v-else class="cust-phone-empty">未填写电话</span>
                      <span v-if="c.remark" class="cust-remark-text" :title="c.remark">
                        · {{ c.remark }}
                      </span>
                    </div>
                  </div>
                </td>

                <!-- 2. 往来账本 -->
                <td>
                  <button
                    type="button"
                    class="ledger-count-badge"
                    :title="`查看 ${c.name} 的 ${c.activeLedgers} 个账本`"
                    @click.stop="openCustomerLedgers(c)"
                  >
                    <FluentIcon name="book" :size="13" />
                    <strong class="tnum">{{ c.activeLedgers }}</strong>
                    <span>个账本</span>
                  </button>
                </td>

                <!-- 3. 欠款时间与账龄 -->
                <td>
                  <div class="age-cell-wrap">
                    <template v-if="balanceKind(c.totalDebt) === 'debt'">
                      <span
                        v-if="debtDaysCount(c) !== null"
                        class="age-pill"
                        :class="debtDaysCount(c)! >= 60 ? 'critical' : (debtDaysCount(c)! >= 30 ? 'warning' : 'normal')"
                      >
                        <span v-if="debtDaysCount(c)! >= 60">⚠️</span>
                        <span>已欠款 {{ debtDaysCount(c) }} 天</span>
                      </span>
                      <span class="age-sub-date tnum" :title="c.debtSince || ''">
                        始于 {{ c.debtSince || c.createdAt }}
                      </span>
                    </template>
                    <template v-else-if="balanceKind(c.totalDebt) === 'credit'">
                      <span class="age-sub-date tnum">建档于 {{ c.createdAt }}</span>
                      <span class="credit-hint-tag">有预存结余</span>
                    </template>
                    <template v-else>
                      <span class="settled-clean-tag">
                        <FluentIcon name="checkmark-circle" :size="12" />
                        <span>账目已结清</span>
                      </span>
                    </template>
                  </div>
                </td>

                <!-- 4. 往来余额 (醒目大字) -->
                <td style="text-align: right">
                  <div class="balance-cell-wrap">
                    <div
                      class="balance-value-text tnum"
                      :class="{
                        debt: balanceKind(c.totalDebt) === 'debt',
                        credit: balanceKind(c.totalDebt) === 'credit',
                        settled: balanceKind(c.totalDebt) === 'settled',
                      }"
                    >
                      {{ fmtAmount(c.totalDebt) }}
                    </div>
                    <div class="balance-sub-label">
                      {{ balanceLabel(c.totalDebt) }}
                    </div>
                  </div>
                </td>

                <!-- 5. 操作列 -->
                <td style="text-align: center" @click.stop>
                  <div class="table-action-group">
                    <button
                      type="button"
                      class="action-detail-btn"
                      title="打开账本查看明细"
                      @click="openCustomerLedgers(c)"
                    >
                      <span>账本</span>
                      <FluentIcon name="chevron-right" :size="11" />
                    </button>
                    <Button
                      severity="secondary"
                      text
                      rounded
                      class="action-more-btn"
                      aria-label="更多客户操作"
                      title="更多操作"
                      @click="openActionMenu($event, c)"
                    >
                      <FluentIcon name="more-horizontal" :size="14" />
                    </Button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- 分页底部 -->
        <footer class="customer-pagination-bar">
          <Pagination
            :total="filtered.length"
            :page="page"
            :page-size="pageSize"
            @change="onPageChange"
            @update:page-size="onPageSizeChange"
          />
        </footer>
      </div>
    </div>
  </div>

  <!-- 操作菜单 -->
  <Menu ref="actionMenu" :model="customerActionItems" popup class="customer-action-menu">
    <template #item="{ item, props }">
      <a v-bind="props.action" class="p-menu-item-link">
        <FluentIcon v-if="item.icon" :name="item.icon" :size="14" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>

  <!-- 新增/编辑客户弹窗 -->
  <CustomerFormModal
    :visible="modalVisible"
    :editing-customer="editingCustomer"
    @save="onSave"
    @close="modalVisible = false; editingCustomer = null"
  />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   FLUENT 2 CUSTOMER VIEW STYLING SPECIFICATION
═══════════════════════════════════════════════════ */

.customer-workspace {
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, 0.035);
  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #8A8886;
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E5E5E5;
  --fui-stroke-subtle: #F0F0F0;
  --fui-status-success-bg: #DFF6DD;
  --fui-status-success-fg: #0E700E;
  --fui-status-warning-bg: #FFF4CE;
  --fui-status-warning-fg: #835B00;
  --fui-status-danger-bg: #FDF3F4;
  --fui-status-danger-fg: #C42B1C;
  --fui-radius-sm: 3px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-font-base: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", -apple-system, sans-serif);

  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--fui-neutral-bg-3);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
}

.tnum {
  font-variant-numeric: tabular-nums;
}

/* ── 1. 顶部极简资金与客户看板 (Hero Bar) ── */
.customer-hero-bar {
  padding: 12px 20px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
}

.hero-left {
  display: flex;
  align-items: baseline;
  gap: 28px;
}

.hero-debt-stat {
  display: flex;
  flex-direction: column;
}

.hero-label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--fui-text-3);
  margin-bottom: 2px;
}

.hero-value {
  font-size: 24px;
  font-weight: 700;
  color: var(--fui-status-danger-fg);
  line-height: 1.1;
  letter-spacing: -0.5px;
}

.hero-metric-pills {
  display: flex;
  align-items: center;
  gap: 10px;
}

.hero-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background-color: var(--fui-neutral-bg-3);
  border: 1px solid var(--fui-stroke-2);
  padding: 4px 10px;
  border-radius: 16px;
  font-size: 12px;
  color: var(--fui-text-2);
  cursor: pointer;
  transition: all 0.12s ease;
  user-select: none;
}

.hero-pill:hover {
  background-color: var(--fui-neutral-bg-4);
  border-color: var(--fui-stroke-1);
}

.hero-pill.active {
  background-color: var(--fui-brand-subtle);
  border-color: var(--fui-brand);
  color: var(--fui-brand);
  font-weight: 600;
}

.hero-pill strong {
  color: var(--fui-text-1);
}

.hero-pill.warning strong {
  color: var(--fui-status-warning-fg);
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.dot.warning { background: var(--fui-status-warning-fg); }
.dot.danger { background: var(--fui-status-danger-fg); }

.hero-right {
  display: flex;
  align-items: center;
}

:deep(.add-cust-btn.p-button) {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand) !important;
  border: 1px solid var(--fui-brand) !important;
  color: #fff !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
  transition: background-color 0.12s ease;
}

:deep(.add-cust-btn.p-button:hover) {
  background: var(--fui-brand-hover) !important;
}

/* ── 2. 分流 Tab 与轻量工具栏 ── */
.customer-filter-toolbar {
  padding: 8px 20px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-shrink: 0;
  gap: 12px;
}

.customer-facet-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
}

.facet-tab-btn {
  padding: 5px 12px;
  border-radius: var(--fui-radius-md);
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--fui-text-2);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 0.15s ease;
  user-select: none;
}

.facet-tab-btn:hover {
  background-color: var(--fui-neutral-hover);
}

.facet-tab-btn.active {
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
  font-weight: 600;
  border-color: var(--fui-stroke-2);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
}

.facet-badge {
  background-color: var(--fui-neutral-bg-4);
  padding: 1px 6px;
  border-radius: 10px;
  font-size: 11px;
  color: var(--fui-text-2);
}

.facet-tab-btn.active .facet-badge {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.facet-badge.danger {
  background-color: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
  font-weight: 600;
}

.customer-filter-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}

.customer-filter-controls :deep(.pm-search-box) {
  width: 220px;
}

.fui-dropdown-select {
  height: 32px;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  box-shadow: none !important;
  font-size: 12.5px !important;
}

.fui-dropdown-select.sort-select {
  width: 172px;
}

.fui-dropdown-select :deep(.p-select-label) {
  padding: 0 8px;
  font-size: 12.5px !important;
  color: var(--fui-text-1) !important;
}

.inactive-switch-box {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
}

.inactive-switch-box :deep(.p-toggleswitch) {
  width: 32px;
  height: 18px;
}

.inactive-switch-box :deep(.p-toggleswitch-slider::before) {
  width: 12px;
  height: 12px;
  margin-top: -6px;
}

/* ── 3. 专业双行财务表格 ── */
.customer-table-area {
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
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
}

.customer-table-wrap {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}

table.fui-debt-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}

table.fui-debt-table thead {
  position: sticky;
  top: 0;
  background: #f8fafc;
  border-bottom: 1px solid var(--fui-stroke-1);
  z-index: 2;
}

table.fui-debt-table th {
  padding: 9px 16px;
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-2);
  white-space: nowrap;
}

table.fui-debt-table td {
  padding: 9px 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: middle;
}

.customer-table-row {
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.customer-table-row:hover {
  background-color: #f4f8fc;
}

.customer-table-row.is-inactive {
  opacity: 0.65;
  background-color: #fafafa;
}

/* 客户主体 */
.cust-main-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.cust-primary-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.cust-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--fui-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cust-tag {
  flex-shrink: 0;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 3px;
  font-weight: 500;
}

.cust-tag.tag-company {
  background: #e8f3ff;
  color: #005fb8;
  border: 1px solid #c7e0f4;
}

.cust-tag.tag-individual {
  background: #eef8ee;
  color: #107c10;
  border: 1px solid #b1e5af;
}

.cust-tag.tag-retail {
  background: #fff4e5;
  color: #b26b00;
  border: 1px solid #ffe17b;
}

.inactive-badge {
  font-size: 10.5px;
  color: var(--fui-text-disabled);
  background: #eee;
  padding: 1px 5px;
  border-radius: 3px;
}

.cust-secondary-line {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--fui-text-3);
  min-width: 0;
}

.cust-phone-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-2);
}

.phone-copy-btn {
  border: none;
  background: none;
  padding: 2px;
  cursor: pointer;
  color: var(--fui-text-3);
  display: inline-flex;
  border-radius: 2px;
}

.phone-copy-btn:hover {
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.cust-phone-empty {
  color: var(--fui-text-disabled);
  font-style: italic;
}

.cust-remark-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fui-text-3);
}

/* 账本列 */
.ledger-count-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #fff;
  border: 1px solid var(--fui-stroke-1);
  padding: 3px 8px;
  border-radius: var(--fui-radius-md);
  font-size: 12px;
  color: var(--fui-text-2);
  cursor: pointer;
  transition: all 0.12s;
}

.ledger-count-badge:hover {
  border-color: var(--fui-brand);
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.ledger-count-badge strong {
  color: var(--fui-text-1);
}

/* 账龄与欠款时长 */
.age-cell-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.age-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  width: fit-content;
}

.age-pill.critical {
  background: #fee;
  color: #c42b1c;
  font-weight: 600;
  border: 1px solid #f8b6bc;
}

.age-pill.warning {
  background: #fff4ce;
  color: #835b00;
  font-weight: 600;
  border: 1px solid #ffe17b;
}

.age-pill.normal {
  background: #f5f5f5;
  color: var(--fui-text-2);
}

.age-sub-date {
  font-size: 11px;
  color: var(--fui-text-3);
}

.credit-hint-tag {
  font-size: 11px;
  color: var(--fui-brand);
  font-weight: 500;
}

.settled-clean-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: var(--fui-status-success-fg);
  font-weight: 500;
}

/* 余额列 */
.balance-cell-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.balance-value-text {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.2;
}

.balance-value-text.debt {
  color: var(--fui-status-danger-fg);
}

.balance-value-text.credit {
  color: var(--fui-brand);
}

.balance-value-text.settled {
  color: var(--fui-text-3);
  font-weight: 500;
  font-size: 13.5px;
}

.balance-sub-label {
  font-size: 11px;
  color: var(--fui-text-3);
}

/* 操作列 */
.table-action-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.action-detail-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: #fff;
  color: var(--fui-brand);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s;
}

.action-detail-btn:hover {
  background: var(--fui-brand-subtle);
  border-color: var(--fui-brand);
}

:deep(.action-more-btn.p-button) {
  width: 26px !important;
  height: 26px !important;
  color: var(--fui-text-3) !important;
  border-radius: var(--fui-radius-md) !important;
  box-shadow: none !important;
}

:deep(.action-more-btn.p-button:hover) {
  color: var(--fui-text-1) !important;
  background-color: var(--fui-neutral-bg-4) !important;
}

/* 空状态与分页 */
.table-empty-cell {
  padding: 48px 16px !important;
  text-align: center;
}

.empty-flex-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-2);
}

.loading-icon {
  color: var(--fui-brand);
}

.customer-pagination-bar {
  flex-shrink: 0;
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-1);
}

.customer-pagination-bar :deep(.pg-bar) {
  padding: 6px 16px;
}

/* 响应式调整 */
@media (max-width: 1200px) {
  .hero-metric-pills { display: none; }
}

@media (max-width: 860px) {
  .customer-hero-bar { flex-direction: column; align-items: stretch; gap: 10px; }
  .customer-filter-toolbar { flex-direction: column; align-items: stretch; }
  .customer-filter-controls { flex-wrap: wrap; }
}
</style>
