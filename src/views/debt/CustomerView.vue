<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import ToggleSwitch from 'primevue/toggleswitch'
import Select from 'primevue/select'
import {
  getCustomers,
  createCustomer,
  updateCustomer,
  createLedger,
  setCustomerActive,
  getLedgersByCustomer,
  getLedgerTransactions,
} from '../../services/debtService'
import CustomerFormModal from '../../components/debt/CustomerFormModal.vue'
import LedgerFormModal from '../../components/debt/LedgerFormModal.vue'
import CustomerDossierPane from '../../components/debt/CustomerDossierPane.vue'
import SearchBox from '../../components/common/SearchBox.vue'
import Pagination from '../../components/layout/Pagination.vue'
import { errMsg } from '../../utils/errors'
import { moneyToCents, sumMoney } from '../../utils/money'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import type {
  Customer,
  CreateCustomerDto,
  CustomerType,
  Ledger,
  DebtTransaction,
  CreateLedgerDto,
} from '../../types'

const router = useRouter()
const route = useRoute()
const toast = useToast()
const confirm = useConfirm()

// ── 客户列表核心状态 ─────────────────────────────────────────────────────────
const customers = ref<Customer[]>([])
const loading = ref(false)
const customersLoaded = ref(false)

type BalanceFilter = '' | 'debt' | 'settled' | 'credit'
type SortMode = '' | 'debt_desc' | 'debt_asc' | 'age_oldest' | 'age_newest'

const filters = ref<{
  type: CustomerType | ''
  search: string
  balance: BalanceFilter
  sort: SortMode
}>({
  type: '',
  search: '',
  balance: '',
  sort: '',
})

const showInactive = ref(false)
const page = ref(1)
const pageSize = ref(25)

// ── 选中客户与右侧全貌面板状态 ───────────────────────────────────────────────
const selectedCustomer = ref<Customer | null>(null)
const selectedCustomerLedgers = ref<Ledger[]>([])
const selectedCustomerTransactions = ref<DebtTransaction[]>([])
const dossierLoading = ref(false)
const dossierRefreshing = ref(false)

// ── 排序选项（客户类型改用分段控件，不再需要下拉选项表） ──────────────────────
const SORT_OPTIONS = [
  { label: '默认排序 (欠款降序)', value: '' as const },
  { label: '欠款金额：低到高',     value: 'debt_asc' as const },
  { label: '欠款时间：由远到近',   value: 'age_oldest' as const },
  { label: '欠款时间：由近到远',   value: 'age_newest' as const },
]

// ── 计算属性：过滤与分页 ─────────────────────────────────────────────────────
const filtered = computed(() => {
  const q = filters.value.search.trim().toLowerCase()
  const rows = customers.value.filter((c) => {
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

// ── 统计数据 ─────────────────────────────────────────────────────────────────
const totalDebt = computed(() => sumMoney(customers.value.map((c) => c.totalDebt)))
const debtCustomerCount = computed(() => customers.value.filter((c) => moneyToCents(c.totalDebt) > 0).length)
const settledCustomerCount = computed(() => customers.value.filter((c) => moneyToCents(c.totalDebt) === 0).length)
const creditCustomerCount = computed(() => customers.value.filter((c) => moneyToCents(c.totalDebt) < 0).length)
const activeLedgerCount = computed(() => customers.value.reduce((sum, c) => sum + c.activeLedgers, 0))
const typeCount = computed(() => ({
  COMPANY: customers.value.filter((c) => c.type === 'COMPANY').length,
  INDIVIDUAL: customers.value.filter((c) => c.type === 'INDIVIDUAL').length,
  RETAIL: customers.value.filter((c) => c.type === 'RETAIL').length,
}))

// ── 异步加载主客户列表 ───────────────────────────────────────────────────────
async function load(silent = false) {
  const showLoading = !silent || !customersLoaded.value
  if (showLoading) loading.value = true
  try {
    customers.value = await getCustomers({ includeInactive: showInactive.value })
    customersLoaded.value = true

    // 如果当前选中的客户仍在列表中，保持选中并同步最新数据
    if (selectedCustomer.value) {
      const refreshed = customers.value.find((c) => c.id === selectedCustomer.value!.id)
      if (refreshed) {
        selectedCustomer.value = refreshed
      }
    }
  } finally {
    if (showLoading) loading.value = false
  }
}

// ── 加载选中客户的关联账本与交易明细 ──────────────────────────────────────────
async function loadCustomerDetails(customer: Customer, silent = false) {
  if (!silent) dossierLoading.value = true
  else dossierRefreshing.value = true

  try {
    const ledgers = await getLedgersByCustomer(customer.id)
    selectedCustomerLedgers.value = ledgers

    // 并行获取该客户所有账本的往来交易流水
    const txPromises = ledgers.map((l) => getLedgerTransactions(l.id))
    const allTxArrays = await Promise.all(txPromises)
    const flattened = allTxArrays.flat()

    // 按交易日期降序排序
    flattened.sort((a, b) => {
      const dateA = new Date(`${a.date}T00:00:00`).getTime() || 0
      const dateB = new Date(`${b.date}T00:00:00`).getTime() || 0
      if (dateB !== dateA) return dateB - dateA
      return Number(b.id) - Number(a.id)
    })

    selectedCustomerTransactions.value = flattened
  } catch (error) {
    console.error('加载客户详细账务失败:', error)
  } finally {
    dossierLoading.value = false
    dossierRefreshing.value = false
  }
}

// ── 选中客户交互 ─────────────────────────────────────────────────────────────
function selectCustomer(customer: Customer) {
  selectedCustomer.value = customer
  loadCustomerDetails(customer)
}

function reloadCurrentCustomerDetails() {
  if (selectedCustomer.value) {
    loadCustomerDetails(selectedCustomer.value, true)
  }
}

// ── 客户初始自动选中策略 ─────────────────────────────────────────────────────
watch(
  [filtered, customersLoaded],
  () => {
    if (!customersLoaded.value) return
    if (filtered.value.length === 0) {
      selectedCustomer.value = null
      selectedCustomerLedgers.value = []
      selectedCustomerTransactions.value = []
      return
    }

    // 若当前选中项在过滤结果中，则保留；否则默认选中首项
    const existing = filtered.value.find((c) => c.id === selectedCustomer.value?.id)
    if (existing) {
      selectedCustomer.value = existing
    } else {
      selectCustomer(filtered.value[0])
    }
  },
  { immediate: false },
)

// ── 客户表单弹窗 ─────────────────────────────────────────────────────────────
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
        type: data.type,
        name: data.name,
        phone: data.phone,
        remark: data.remark,
      })
      toast.add({ severity: 'success', summary: '已更新客户资料', detail: updated.name, life: 2000 })
      modalVisible.value = false
      editingCustomer.value = null
      await load()
      const refreshed = customers.value.find((c) => c.id === updated.id)
      if (refreshed) selectCustomer(refreshed)
      return
    }

    const created = await createCustomer({
      type: data.type,
      name: data.name,
      phone: data.phone,
      remark: data.remark,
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
      toast.add({ severity: 'success', summary: '已新增客户档案', detail: created.name, life: 2000 })
    }
    modalVisible.value = false
    editingCustomer.value = null
    await load()
    const newCust = customers.value.find((c) => c.id === created.id)
    if (newCust) selectCustomer(newCust)
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
  }
}

// ── 新增账本弹窗 ─────────────────────────────────────────────────────────────
const ledgerModalVisible = ref(false)
const targetCustomerForLedger = ref<Customer | null>(null)

function openAddLedgerForCustomer(customer: Customer) {
  targetCustomerForLedger.value = customer
  ledgerModalVisible.value = true
}

async function onSaveLedger(data: CreateLedgerDto & { remark?: string }) {
  try {
    const created = await createLedger({
      ...data,
      customerId: targetCustomerForLedger.value?.id || data.customerId,
    })
    toast.add({ severity: 'success', summary: '已创建送货地址账本', detail: created.address, life: 2000 })
    ledgerModalVisible.value = false
    await load(true)
    if (selectedCustomer.value) {
      await loadCustomerDetails(selectedCustomer.value, true)
    }
  } catch (error) {
    toast.add({ severity: 'error', summary: '创建账本失败', detail: errMsg(error), life: 3500 })
  }
}

// ── 路由与跳转 ───────────────────────────────────────────────────────────────
function openCustomerLedgers(c: Customer) {
  router.push(`/debt/customer/${c.id}`)
}

function openLedgerDetail(l: Ledger) {
  router.push(`/debt/ledger?focus=${l.id}`)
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

// ── 客户活跃状态管理 ─────────────────────────────────────────────────────────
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

// ── 客户行操作菜单 ───────────────────────────────────────────────────────────
const customerActionItems = computed(() => [
  {
    label: '编辑资料',
    icon: 'edit',
    command: () => {
      if (actionCustomer.value) openEdit(actionCustomer.value)
    },
  },
  {
    label: '在独立完整页面查看',
    icon: 'arrow-up-right',
    command: () => {
      if (actionCustomer.value) openCustomerLedgers(actionCustomer.value)
    },
  },
  {
    separator: true,
  },
  {
    label: actionCustomer.value?.status === 'INACTIVE' ? '恢复活跃客户' : '设为不活跃客户',
    icon: actionCustomer.value?.status === 'INACTIVE' ? 'user-check' : 'user-off',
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

// ── 金额与账龄辅助 ───────────────────────────────────────────────────────────
function fmtAmount(v: number) {
  const num = Number(v || 0)
  const formatted = Math.abs(num).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return num < 0 ? `(¥${formatted})` : `¥${formatted}`
}

function fmtIntegerPart(v: number) {
  const num = Math.abs(Number(v || 0))
  const parts = num.toFixed(2).split('.')
  return Number(parts[0]).toLocaleString('zh-CN')
}

function fmtDecimalPart(v: number) {
  const num = Math.abs(Number(v || 0))
  const parts = num.toFixed(2).split('.')
  return parts[1] || '00'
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

function amountClass(v: number) {
  const kind = balanceKind(v)
  return {
    'amt-debt': kind === 'debt',
    'amt-settled': kind === 'settled',
    'amt-credit': kind === 'credit',
  }
}

function agingText(c: Customer): string {
  const kind = balanceKind(c.totalDebt)
  if (kind === 'debt') return `已欠款 ${debtDaysCount(c) ?? 0} 天`
  if (kind === 'credit') return '有预存结余'
  return '账目已结清'
}

function debtDaysCount(c: Customer): number | null {
  if (balanceKind(c.totalDebt) !== 'debt' || !c.debtSince) return null
  const debtDate = new Date(`${c.debtSince}T00:00:00`).getTime()
  if (!Number.isFinite(debtDate)) return null
  const now = Date.now()
  const diff = Math.floor((now - debtDate) / (1000 * 60 * 60 * 24))
  return diff >= 0 ? diff : 0
}

function debtAgeValue(c: Customer) {
  const raw = c.debtSince || c.createdAt
  const time = new Date(`${raw}T00:00:00`).getTime()
  return Number.isFinite(time) ? time : 0
}

function compareCustomers(a: Customer, b: Customer) {
  if (filters.value.sort === 'debt_desc' || filters.value.sort === '') {
    return b.totalDebt - a.totalDebt
  }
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

onMounted(async () => {
  await load()
  // 支持 URL 参数定位客户
  if (route.query.selected) {
    const found = customers.value.find((c) => String(c.id) === String(route.query.selected))
    if (found) selectCustomer(found)
  }
})

useDataSyncRefresh(['debt-customers', 'debt-ledgers'], () => load(true))
</script>

<template>
  <div class="customer-workspace" role="main" aria-label="客户档案与往来欠款管理">
    <!-- ── 1. 顶部 Fluent 2 导航与指标工具栏 (Command Bar & Metrics Strip) ── -->
    <header class="page-bar" role="region" aria-label="客户欠款看板与操作栏">
      <div class="page-heading">
        <h1>客户往来管理</h1>
        <p class="heading-desc">统一管理客户档案、送货账本及往来款项流水</p>
      </div>

      <!-- 中间：统一资金与指标看板 (紧凑分隔线样式) -->
      <div class="stat-chips">
        <div class="stat-chip" title="所有有欠款客户的待收款项总额">
          <span class="stat-label">待收欠款总额</span>
          <span class="stat-value danger tnum">
            <span class="currency-symbol">¥</span>{{ fmtIntegerPart(totalDebt) }}<span class="decimal-part">.{{ fmtDecimalPart(totalDebt) }}</span>
          </span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip" title="当前存在待收款项的客户数">
          <span class="stat-label">待收客户</span>
          <span class="stat-value tnum">{{ debtCustomerCount }}</span>
          <span class="stat-label">位</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip" title="档案库中客户总数">
          <span class="stat-label">客户总数</span>
          <span class="stat-value tnum">{{ customers.length }}</span>
          <span class="stat-label">位</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip" title="所有客户关联的活跃送货账本总数">
          <span class="stat-label">活跃账本</span>
          <span class="stat-value tnum">{{ activeLedgerCount }}</span>
          <span class="stat-label">个</span>
        </div>
      </div>

    </header>

    <!-- ── 2. 分面筛选条 (页面通栏宽度，不再挤在左栏里) ── -->
    <div class="sub-filter-strip">
      <!-- 搜索框 -->
      <div class="search-box-wrap">
        <SearchBox v-model="filters.search" placeholder="搜索客户姓名或电话..." />
      </div>

      <!-- 分流状态 Tab 按钮组 (Fluent 2 Segmented Control) -->
      <div class="facet-pill-tabs" role="tablist" aria-label="往来余额状态分面">
        <button
          type="button"
          role="tab"
          class="facet-tab-item"
          :class="{ active: filters.balance === '' }"
          :aria-selected="filters.balance === ''"
          @click="filters.balance = ''"
        >
          <span>全部客户</span>
          <span class="tab-badge tnum">{{ customers.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="facet-tab-item"
          :class="{ active: filters.balance === 'debt' }"
          :aria-selected="filters.balance === 'debt'"
          @click="filters.balance = 'debt'"
        >
          <span class="tab-dot danger"></span>
          <span>待收款</span>
          <span class="tab-badge danger tnum">{{ debtCustomerCount }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="facet-tab-item"
          :class="{ active: filters.balance === 'credit' }"
          :aria-selected="filters.balance === 'credit'"
          @click="filters.balance = 'credit'"
        >
          <span>有结余</span>
          <span class="tab-badge tnum">{{ creditCustomerCount }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="facet-tab-item"
          :class="{ active: filters.balance === 'settled' }"
          :aria-selected="filters.balance === 'settled'"
          @click="filters.balance = 'settled'"
        >
          <span>已结清</span>
          <span class="tab-badge tnum">{{ settledCustomerCount }}</span>
        </button>
      </div>

      <!-- 客户类型分段控件 -->
      <div class="facet-pill-tabs" role="tablist" aria-label="客户类型分面">
        <button
          type="button"
          role="tab"
          class="facet-tab-item"
          :class="{ active: filters.type === '' }"
          :aria-selected="filters.type === ''"
          @click="filters.type = ''"
        >
          <span>全部类型</span>
          <span class="tab-badge tnum">{{ customers.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="facet-tab-item"
          :class="{ active: filters.type === 'COMPANY' }"
          :aria-selected="filters.type === 'COMPANY'"
          @click="filters.type = 'COMPANY'"
        >
          <span>公司</span>
          <span class="tab-badge tnum">{{ typeCount.COMPANY }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="facet-tab-item"
          :class="{ active: filters.type === 'INDIVIDUAL' }"
          :aria-selected="filters.type === 'INDIVIDUAL'"
          @click="filters.type = 'INDIVIDUAL'"
        >
          <span>个人</span>
          <span class="tab-badge tnum">{{ typeCount.INDIVIDUAL }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="facet-tab-item"
          :class="{ active: filters.type === 'RETAIL' }"
          :aria-selected="filters.type === 'RETAIL'"
          @click="filters.type = 'RETAIL'"
        >
          <span>零售</span>
          <span class="tab-badge tnum">{{ typeCount.RETAIL }}</span>
        </button>
      </div>

      <!-- 排序下拉 -->
      <Select
        v-model="filters.sort"
        :options="SORT_OPTIONS"
        placeholder="默认排序 (欠款降序)"
        option-label="label"
        option-value="value"
        class="compact-select sort-select"
        aria-label="客户排序模式"
      />

      <!-- 显示不活跃客户开关 -->
      <label class="compact-inactive-switch" title="勾选显示已被标记为不活跃的客户档案">
        <ToggleSwitch v-model="showInactive" @change="onInactiveScopeChange" />
        <span>显示不活跃客户</span>
      </label>

      <!-- 添加客户主按钮 -->
      <Button
        class="fui-btn-primary filter-add-btn"
        @click="openAdd"
      >
        <FluentIcon name="person-add" :size="14" />
        <span>添加客户</span>
      </Button>
    </div>

    <!-- ── 3. 分体主从工作区 ── -->
    <div class="customer-split-container">
      <!-- ── 左侧: 客户卡片列表 ── -->
      <section class="master-table-pane" aria-label="客户档案列表">

        <!-- 紧凑可滚动客户卡片列表 -->
        <div class="list-scroll-wrap" tabindex="0" role="region" aria-label="客户卡片列表">
          <!-- 加载状态 -->
          <div v-if="loading && customers.length === 0" class="list-empty-state">
            <div class="empty-hint-flex">
              <FluentIcon name="sync" :size="20" class="spin" />
              <span>正在加载客户档案...</span>
            </div>
          </div>

          <!-- 空数据状态 -->
          <div v-else-if="pagedCustomers.length === 0" class="list-empty-state">
            <div class="empty-hint-flex">
              <FluentIcon name="people" :size="32" class="empty-icon" />
              <strong>暂无匹配的客户档案</strong>
              <span class="empty-sub-text">
                {{ customers.length ? '请尝试清除或调整上方的搜索或筛选条件。' : '尚未建立客户档案，点击上方添加客户。' }}
              </span>
            </div>
          </div>

          <!-- 客户卡片 -->
          <div v-else class="customer-card-list">
            <div
              v-for="c in pagedCustomers"
              :key="c.id"
              class="customer-card"
              :class="{
                'is-selected': selectedCustomer?.id === c.id,
                'is-inactive': c.status === 'INACTIVE',
              }"
              tabindex="0"
              @click="selectCustomer(c)"
              @keydown.enter.prevent="selectCustomer(c)"
            >
              <button
                type="button"
                class="card-more-btn"
                aria-label="更多操作"
                title="更多操作"
                @click.stop="openActionMenu($event, c)"
              >
                <FluentIcon name="more-horizontal" :size="14" />
              </button>

              <div class="customer-card-row1">
                <strong class="customer-name" :title="c.name">{{ c.name }}</strong>
                <span class="type-pill" :class="`type-${c.type.toLowerCase()}`">{{ typeLabel(c.type) }}</span>
                <span v-if="c.status === 'INACTIVE'" class="status-badge">不活跃</span>
                <span class="spacer"></span>
                <span class="customer-amount tnum" :class="amountClass(c.totalDebt)">{{ fmtAmount(c.totalDebt) }}</span>
              </div>

              <div class="customer-card-row2">
                <span class="ledger-tag">
                  <FluentIcon name="book" :size="11" />
                  <span class="tnum">{{ c.activeLedgers }}个账本</span>
                </span>
                <span class="dot-sep"></span>
                <span class="aging-text" :class="{ overdue: balanceKind(c.totalDebt) === 'debt' }">
                  {{ agingText(c) }}
                </span>
                <span v-if="c.phone" class="phone-text tnum">{{ c.phone }}</span>
                <span v-else class="phone-text phone-none">无电话</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 紧凑底部分页条 -->
        <footer class="master-pagination-footer">
          <Pagination
            :total="filtered.length"
            :page="page"
            :page-size="pageSize"
            @change="onPageChange"
            @update:page-size="onPageSizeChange"
          >
            <template #left>
              <div class="pg-summary-text">
                <span>共 <strong class="tnum">{{ filtered.length }}</strong> 位客户</span>
                <span class="summary-sep">/</span>
                <span class="tnum">待收欠款合计 <strong class="summary-debt tnum">{{ fmtAmount(totalDebt) }}</strong></span>
              </div>
            </template>
          </Pagination>
        </footer>
      </section>

      <!-- ── 第二/三栏: 账本列表 + 账本概况弹层 (Customer Dossier Pane) ── -->
      <CustomerDossierPane
        :customer="selectedCustomer"
        :loading="dossierLoading"
        :refreshing="dossierRefreshing"
        :ledgers="selectedCustomerLedgers"
        :transactions="selectedCustomerTransactions"
        @refresh="reloadCurrentCustomerDetails"
        @open-ledger="openLedgerDetail"
        @add-ledger="openAddLedgerForCustomer"
      />
    </div>
  </div>

  <!-- 行更多操作菜单 -->
  <Menu ref="actionMenu" :model="customerActionItems" popup class="customer-action-menu">
    <template #item="{ item, props }">
      <a v-bind="props.action" class="p-menu-item-link">
        <FluentIcon v-if="item.icon" :name="item.icon" :size="13" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>

  <!-- 新增/编辑客户档案弹窗 -->
  <CustomerFormModal
    :visible="modalVisible"
    :editing-customer="editingCustomer"
    @save="onSave"
    @close="modalVisible = false; editingCustomer = null"
  />

  <!-- 为客户新建送货地址账本弹窗 -->
  <LedgerFormModal
    :visible="ledgerModalVisible"
    :locked-customer="targetCustomerForLedger"
    @save="onSaveLedger"
    @close="ledgerModalVisible = false; targetCustomerForLedger = null"
  />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   MICROSOFT FLUENT 2 DESIGN SYSTEM SPECIFICATIONS
   Workspace: Customer & Receivables Master-Detail Management
   Standards: DESIGN/FLUENT2_SPECIFICATION.md
   ═══════════════════════════════════════════════════════════════ */

.customer-workspace {
  /* Brand Ramp */

  /* Neutral Background Hierarchy */

  /* Neutral Text & Foreground */

  /* Strokes & Borders */
  --fui-dialog-overlay: rgba(0, 0, 0, 0.32);

  /* Semantic Status Colors */




  /* Radii Ramp */
  --fui-radius-none: 0px;

  /* Elevation & Shadows */
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.12), 0 4px 8px rgba(0, 0, 0, 0.14);

  /* Fonts */
  --fui-font-base: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif);
  --fui-font-number: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
  user-select: none;
}

/* ── Dark Mode Token Mappings ── */
:global(.dark) .customer-workspace {



  --fui-dialog-overlay: rgba(0, 0, 0, 0.54);





  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.28), 0 1px 2px rgba(0, 0, 0, 0.32);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.28), 0 4px 8px rgba(0, 0, 0, 0.32);
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

/* ═══════════════════════════════════════════════════════════════
   1. PAGE COMMAND TOP BAR & METRICS STRIP
   ═══════════════════════════════════════════════════════════════ */
.page-bar {
  min-height: 52px;
  padding: 0 16px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 0 0 auto;
}

.page-heading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.page-heading h1 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  font-size: 11.5px;
  color: var(--fui-text-3);
  line-height: 1.2;
  white-space: nowrap;
}

/* ── 顶部统一资金与指标看板 (紧凑分隔线样式，对齐重设计稿 .topbar .stat-chips) ── */
.stat-chips {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 16px;
  padding-left: 20px;
  margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: 12.5px;
  overflow: hidden;
  min-width: 0;
}

.stat-chip {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.stat-label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.stat-value {
  font-family: var(--fui-font-number);
  font-size: 13px;
  font-weight: 700;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.stat-value.danger {
  font-size: 16px;
  color: var(--fui-danger-fg);
}

.currency-symbol {
  font-size: 12px;
  font-weight: 600;
  margin-right: 1px;
}

.decimal-part {
  font-size: 12.5px;
  font-weight: 600;
}

.stat-divider {
  width: 1px;
  height: 14px;
  background-color: var(--fui-stroke-1);
  flex-shrink: 0;
}

/* 搜索框：位于筛选条首位。用 flex 容器包裹，让内部 .pm-search-box 的
   flex:1 生效撑满设定宽度——否则它会按内容收缩，右侧空出一截，
   看起来像是和后面控件的间距比其他控件之间更大。 */
.search-box-wrap {
  display: flex;
  width: 280px;
  flex-shrink: 0;
}

/* ═══════════════════════════════════════════════════════════════
   2. MASTER-DETAIL SPLIT WORKSPACE
   ═══════════════════════════════════════════════════════════════ */
/* 三栏统一包在一个父卡片里：只有这一层有描边/圆角/阴影，
   栏与栏之间用发丝线分隔，各栏不再各自成块 */
.customer-split-container {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: row;
  overflow: hidden;
  margin: 0 12px 12px;
  background-color: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

/* ── 第一栏：客户卡片列表面板 (三栏按 4:3:3 弹性分配，合计占满父卡片)
   底色透明，直接用父卡片的表面色 ── */
.master-table-pane {
  flex: 4 1 0;
  min-width: 340px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--fui-stroke-2);
  background-color: transparent;
}

/* 次级分面工具栏 */
/* 筛选条：独立卡片，浮在页面底色之上 */
.sub-filter-strip {
  height: 52px;
  margin: 10px 12px;
  padding: 0 12px;
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 10px;
  overflow-x: auto;
}

/* 主操作按钮靠右端，与左侧筛选控件组分开 */
.filter-add-btn {
  margin-left: auto;
  flex-shrink: 0;
}

/* Fluent 2 Segmented Control (分段控制器) */
.facet-pill-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-4);
}

.facet-tab-item {
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-2);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease, box-shadow 0.12s ease;
  user-select: none;
}

.facet-tab-item:hover {
  color: var(--fui-text-1);
  background-color: var(--fui-neutral-hover);
}

.facet-tab-item.active {
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
  box-shadow: var(--fui-shadow-card);
}

.tab-badge {
  min-width: 16px;
  padding: 1px 5px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-3);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
}

.facet-tab-item.active .tab-badge {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.tab-badge.danger {
  background-color: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
}

.facet-tab-item.active .tab-badge.danger {
  background-color: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
}

.tab-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.tab-dot.danger {
  background-color: var(--fui-status-danger-fg);
}

.facet-pill-tabs,
.sort-select,
.compact-inactive-switch {
  flex-shrink: 0;
}

.sort-select {
  width: 200px;
  min-width: 200px;
}

.compact-inactive-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--fui-text-2);
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}

.compact-inactive-switch :deep(.p-toggleswitch) {
  width: 32px;
  height: 18px;
}

.compact-inactive-switch :deep(.p-toggleswitch-slider) {
  border-radius: var(--fui-radius-full);
}

/* ═══════════════════════════════════════════════════════════════
   3. 客户卡片列表 (对齐重设计稿 .col-customers / .customer-card)
   ═══════════════════════════════════════════════════════════════ */
.list-scroll-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  outline: none;
  padding: 10px;
}

.list-scroll-wrap:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.customer-card-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* ── 类型胶囊（固定柔和配色，不用状态告警色 token） ── */
.type-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: var(--fui-radius-full);
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}
.type-pill.type-company { background: #EBF3FC; color: #0F6CBD; border: 1px solid #B4D6FA; }
.type-pill.type-individual { background: #DFF6DD; color: #0E700E; border: 1px solid #A8E5A4; }
.type-pill.type-retail { background: #FFF4CE; color: #8A6600; border: 1px solid #FCE183; }

.status-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: var(--fui-radius-sm);
  font-size: 10px;
  line-height: 15px;
  font-weight: 500;
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-1);
  flex-shrink: 0;
}

.spacer { flex: 1 1 auto; }

.customer-card {
  position: relative;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  /* 左侧语义条：未选中时为中性灰，选中时切品牌色（不留透明缺口） */
  border-left: 3px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  padding: 10px 34px 10px 12px;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

.customer-card:hover {
  border-color: var(--fui-stroke-1);
  background-color: var(--fui-neutral-hover);
}

.customer-card.is-selected {
  border-left-color: var(--fui-brand);
  background-color: var(--fui-neutral-selected);
  border-top-color: var(--fui-brand-border);
  border-right-color: var(--fui-brand-border);
  border-bottom-color: var(--fui-brand-border);
}

.customer-card.is-inactive {
  opacity: 0.65;
}

.card-more-btn {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  border-radius: var(--fui-radius-sm);
  color: var(--fui-text-disabled);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.card-more-btn:hover {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-1);
}

.customer-card-row1 {
  display: flex;
  align-items: center;
  gap: 8px;
}

.customer-name {
  font-weight: 700;
  font-size: 13.5px;
  color: var(--fui-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.customer-amount {
  font-size: 15.5px;
  font-weight: 700;
  white-space: nowrap;
  flex-shrink: 0;
}

.customer-card-row2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--fui-text-3);
}

.ledger-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.dot-sep {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--fui-stroke-1);
  flex: none;
}

.aging-text {
  color: var(--fui-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.aging-text.overdue { color: var(--fui-warning-fg); }

.phone-text {
  margin-left: auto;
  color: var(--fui-text-disabled);
  white-space: nowrap;
  flex-shrink: 0;
}
.phone-text.phone-none { font-style: italic; }

/* ── 金额颜色（欠款红 / 已结清灰 / 结余品牌蓝） ── */
.amt-debt { color: var(--fui-danger-fg); }
.amt-settled { color: var(--fui-text-3); font-weight: 600; }
.amt-credit { color: var(--fui-brand); font-size: 12.5px; }

/* 空状态与加载状态 */
.list-empty-state {
  padding: 48px 16px;
  text-align: center;
}

.empty-hint-flex {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: var(--fui-text-3);
}

.empty-icon {
  opacity: 0.35;
  color: var(--fui-text-3);
}

.empty-sub-text {
  font-size: 12px;
  color: var(--fui-text-disabled);
}

/* 分页底栏 */
.master-pagination-footer {
  height: 44px;
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-1);
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

.pg-summary-text {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--fui-text-3);
}

.summary-sep {
  color: var(--fui-stroke-1);
}

.summary-debt {
  color: var(--fui-status-danger-fg);
}

/* ═══════════════════════════════════════════════════════════════
   4. CONTEXT MENU & DIALOG STYLING
   ═══════════════════════════════════════════════════════════════ */
/* ── 响应式适配 ── */
@media (max-width: 1160px) {
  .stat-chips {
    display: none;
  }
}

@media (max-width: 860px) {
  .customer-split-container {
    flex-direction: column;
  }
  .master-table-pane {
    flex: 1;
    width: 100%;
    border-right: none;
    border-bottom: 1px solid var(--fui-stroke-2);
  }
}
</style>
