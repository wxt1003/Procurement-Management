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
  createDebtTransaction,
} from '../../services/debtService'
import CustomerFormModal from '../../components/debt/CustomerFormModal.vue'
import LedgerFormModal from '../../components/debt/LedgerFormModal.vue'
import DebtTxFormModal from '../../components/debt/DebtTxFormModal.vue'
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
  CreateDebtTxDto,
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
type SortMode = '' | 'debt_desc' | 'debt_asc' | 'age_oldest' | 'age_newest' | 'name_asc'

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

// ── 筛选与排序选项 ───────────────────────────────────────────────────────────
const TYPE_OPTIONS = [
  { label: '所有客户类型', value: '' as const },
  { label: '公司客户',     value: 'COMPANY' as const },
  { label: '个人客户',     value: 'INDIVIDUAL' as const },
  { label: '零售客户',     value: 'RETAIL' as const },
]

const SORT_OPTIONS = [
  { label: '默认排序 (欠款降序)', value: '' as const },
  { label: '欠款金额：低到高',     value: 'debt_asc' as const },
  { label: '欠款时间：由远到近',   value: 'age_oldest' as const },
  { label: '欠款时间：由近到远',   value: 'age_newest' as const },
  { label: '按客户名称拼音',       value: 'name_asc' as const },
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

// ── 登记还款弹窗 ─────────────────────────────────────────────────────────────
const txModalVisible = ref(false)
const txModalLedger = ref<Ledger | null>(null)

function openRecordPayment(customer: Customer, preferredLedger?: Ledger) {
  if (preferredLedger) {
    txModalLedger.value = preferredLedger
    txModalVisible.value = true
    return
  }

  if (selectedCustomerLedgers.value.length > 0) {
    const active = selectedCustomerLedgers.value.find((l) => l.status === 'ACTIVE' && l.total > 0) || selectedCustomerLedgers.value[0]
    txModalLedger.value = active
    txModalVisible.value = true
  } else {
    toast.add({
      severity: 'warn',
      summary: '未找到送货账本',
      detail: '该客户尚未创建送货账本，请先为其建立账本以记录款项流水。',
      life: 3000,
    })
    openAddLedgerForCustomer(customer)
  }
}

async function onSaveTx(dto: CreateDebtTxDto) {
  try {
    await createDebtTransaction(dto)
    toast.add({
      severity: 'success',
      summary: '登记还款成功',
      detail: `已入账 ¥${Number(dto.amount).toFixed(2)}`,
      life: 2000,
    })
    txModalVisible.value = false
    await load(true)
    if (selectedCustomer.value) {
      const refreshed = customers.value.find((c) => c.id === selectedCustomer.value!.id)
      if (refreshed) selectedCustomer.value = refreshed
      await loadCustomerDetails(selectedCustomer.value, true)
    }
  } catch (error) {
    toast.add({ severity: 'error', summary: '登记还款失败', detail: errMsg(error), life: 3500 })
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
  if (filters.value.sort === 'name_asc') return a.name.localeCompare(b.name, 'zh-CN')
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

      <!-- 中间：统一资金与指标看板 (Fluent 2 Surface Stat Panel) -->
      <div class="top-stat-surface">
        <div class="stat-surface-item is-danger" title="所有有欠款客户的待收款项总额">
          <span class="stat-surface-label">待收欠款总额</span>
          <div class="stat-surface-value tnum">
            <span class="currency-symbol">¥</span>{{ fmtIntegerPart(totalDebt) }}<span class="decimal-part">.{{ fmtDecimalPart(totalDebt) }}</span>
          </div>
        </div>

        <div class="stat-surface-divider"></div>

        <div class="stat-surface-item" title="当前存在待收款项的客户数">
          <span class="stat-surface-label">待收客户</span>
          <div class="stat-surface-meta tnum">
            <strong>{{ debtCustomerCount }}</strong><span class="unit">位</span>
          </div>
        </div>

        <div class="stat-surface-divider"></div>

        <div class="stat-surface-item" title="档案库中客户总数">
          <span class="stat-surface-label">客户总数</span>
          <div class="stat-surface-meta tnum">
            <strong>{{ customers.length }}</strong><span class="unit">位</span>
          </div>
        </div>

        <div class="stat-surface-divider"></div>

        <div class="stat-surface-item" title="所有客户关联的活跃送货账本总数">
          <span class="stat-surface-label">活跃账本</span>
          <div class="stat-surface-meta tnum">
            <strong>{{ activeLedgerCount }}</strong><span class="unit">个</span>
          </div>
        </div>
      </div>

      <!-- 右侧：全局搜索与添加客户主按钮 -->
      <div class="toolbar-actions">
        <div class="search-box-wrap">
          <SearchBox v-model="filters.search" placeholder="搜索客户姓名或电话..." />
        </div>

        <Button
          class="fui-btn-primary"
          @click="openAdd"
        >
          <FluentIcon name="person-add" :size="14" />
          <span>添加客户</span>
        </Button>
      </div>
    </header>

    <!-- ── 2. 分体主从工作区 (左侧主表格 65% / 右侧客户全貌 35%) ── -->
    <div class="customer-split-container">
      <!-- ── 左侧 65%: 高密度客户数据表格与分面筛选条 ── -->
      <section class="master-table-pane" aria-label="客户档案列表">
        <!-- 次级分面工具栏 -->
        <div class="sub-filter-strip">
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

          <!-- 右侧控件：客户类型、排序与不活跃开关 -->
          <div class="sub-filter-controls">
            <!-- 客户类型下拉 -->
            <Select
              v-model="filters.type"
              :options="TYPE_OPTIONS"
              option-label="label"
              option-value="value"
              class="compact-select type-select"
              aria-label="按客户类型筛选"
            />

            <!-- 排序下拉 -->
            <Select
              v-model="filters.sort"
              :options="SORT_OPTIONS"
              placeholder="默认排序"
              option-label="label"
              option-value="value"
              class="compact-select sort-select"
              aria-label="客户排序模式"
            />

            <!-- 显示不活跃客户开关 -->
            <label class="compact-inactive-switch" title="勾选显示已被标记为不活跃的客户档案">
              <ToggleSwitch v-model="showInactive" @change="onInactiveScopeChange" />
              <span>显示不活跃</span>
            </label>
          </div>
        </div>

        <!-- 紧凑可滚动表格区域 -->
        <div class="table-scroll-wrap" tabindex="0" role="region" aria-label="客户数据表格">
          <table class="high-density-table" aria-label="客户欠款与往来列表">
            <thead>
              <tr>
                <th scope="col" class="th-customer">客户档案</th>
                <th scope="col" class="th-ledger">送货账本</th>
                <th scope="col" class="th-age">欠款时间 / 账龄</th>
                <th scope="col" class="th-balance">待收余额</th>
                <th scope="col" class="th-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              <!-- 加载状态 -->
              <tr v-if="loading && customers.length === 0">
                <td colspan="5" class="table-empty-row">
                  <div class="empty-hint-flex">
                    <FluentIcon name="sync" :size="20" class="spin" />
                    <span>正在加载客户档案...</span>
                  </div>
                </td>
              </tr>

              <!-- 空数据状态 -->
              <tr v-else-if="pagedCustomers.length === 0">
                <td colspan="5" class="table-empty-row">
                  <div class="empty-hint-flex">
                    <FluentIcon name="people" :size="32" class="empty-icon" />
                    <strong>暂无匹配的客户档案</strong>
                    <span class="empty-sub-text">
                      {{ customers.length ? '请尝试清除或调整上方的搜索或筛选条件。' : '尚未建立客户档案，点击上方添加客户。' }}
                    </span>
                  </div>
                </td>
              </tr>

              <!-- 数据行 -->
              <tr
                v-for="c in pagedCustomers"
                :key="c.id"
                class="customer-row"
                :class="{
                  'is-selected': selectedCustomer?.id === c.id,
                  'is-inactive': c.status === 'INACTIVE',
                  'has-debt-row': c.totalDebt > 0,
                }"
                tabindex="0"
                @click="selectCustomer(c)"
                @keydown.enter.prevent="selectCustomer(c)"
              >
                <!-- 1. 客户主体 (无头像高密度排版) -->
                <td class="td-customer">
                  <div class="customer-info-cell">
                    <div class="cust-name-line">
                      <strong class="cust-name-text" :title="c.name">{{ c.name }}</strong>
                      <span class="fui-status-pill" :class="`fui-status-pill--${c.type.toLowerCase()}`">
                        {{ typeLabel(c.type) }}
                      </span>
                      <span v-if="c.status === 'INACTIVE'" class="fui-status-pill fui-status-pill--neutral">不活跃</span>
                    </div>
                    <div class="cust-phone-line">
                      <span v-if="c.phone" class="phone-link tnum">
                        <span>{{ c.phone }}</span>
                        <button
                          type="button"
                          class="copy-btn-inline"
                          title="复制电话"
                          @click="copyPhone($event, c)"
                        >
                          <FluentIcon name="copy" :size="11" />
                        </button>
                      </span>
                      <span v-else class="phone-none">无电话</span>
                      <span v-if="c.remark" class="cust-remark-snippet" :title="c.remark">
                        · {{ c.remark }}
                      </span>
                    </div>
                  </div>
                </td>

                <!-- 3. 往来账本 -->
                <td class="td-ledger">
                  <span class="ledger-tag-pill" :title="`${c.name} 共有 ${c.activeLedgers} 个送货账本`">
                    <FluentIcon name="book" :size="12" />
                    <span class="tnum">{{ c.activeLedgers }} 个账本</span>
                  </span>
                </td>

                <!-- 4. 欠款时间 / 账龄 -->
                <td class="td-age">
                  <div class="age-info-cell">
                    <template v-if="balanceKind(c.totalDebt) === 'debt'">
                      <div class="overdue-tag">
                        <FluentIcon name="clock" :size="11" />
                        <span>已欠款 {{ debtDaysCount(c) ?? 0 }} 天</span>
                      </div>
                      <span class="since-date tnum" :title="c.debtSince || ''">
                        始于 {{ c.debtSince || c.createdAt }}
                      </span>
                    </template>
                    <template v-else-if="balanceKind(c.totalDebt) === 'credit'">
                      <span class="credit-tag">有预存结余</span>
                      <span class="since-date tnum">建档 {{ c.createdAt }}</span>
                    </template>
                    <template v-else>
                      <div class="settled-tag">
                        <FluentIcon name="checkmark-circle" :size="11" />
                        <span>账目已结清</span>
                      </div>
                    </template>
                  </div>
                </td>

                <!-- 5. 待收余额 -->
                <td class="td-balance">
                  <div class="balance-cell">
                    <div
                      class="balance-sum tnum"
                      :class="{
                        'is-debt': balanceKind(c.totalDebt) === 'debt',
                        'is-credit': balanceKind(c.totalDebt) === 'credit',
                        'is-settled': balanceKind(c.totalDebt) === 'settled',
                      }"
                    >
                      {{ fmtAmount(c.totalDebt) }}
                    </div>
                    <div class="balance-kind-sub">
                      {{ balanceLabel(c.totalDebt) }}
                    </div>
                  </div>
                </td>

                <!-- 6. 操作 -->
                <td class="td-actions" @click.stop>
                  <div class="row-actions-group">
                    <span
                      v-if="selectedCustomer?.id === c.id"
                      class="inspecting-indicator"
                      title="正在速览此客户账本"
                    >
                      <span>检视中</span>
                      <FluentIcon name="chevron-right" :size="11" />
                    </span>
                    <button
                      v-else
                      type="button"
                      class="inspect-action-btn"
                      title="点击在右侧速览该客户档案与账本"
                      @click="selectCustomer(c)"
                    >
                      <span>账本</span>
                      <FluentIcon name="chevron-right" :size="11" />
                    </button>

                    <Button
                      severity="secondary"
                      text
                      rounded
                      class="more-menu-btn"
                      aria-label="更多操作"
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

      <!-- ── 右侧 35%: 客户全貌与账本速览面板 (Customer Dossier Pane) ── -->
      <CustomerDossierPane
        :customer="selectedCustomer"
        :loading="dossierLoading"
        :refreshing="dossierRefreshing"
        :ledgers="selectedCustomerLedgers"
        :transactions="selectedCustomerTransactions"
        @refresh="reloadCurrentCustomerDetails"
        @open-full-page="openCustomerLedgers"
        @open-ledger="openLedgerDetail"
        @add-ledger="openAddLedgerForCustomer"
        @edit-customer="openEdit"
        @record-payment="openRecordPayment"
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

  <!-- 登记还款交易弹窗 (mode='PAYMENT') -->
  <DebtTxFormModal
    :visible="txModalVisible"
    mode="PAYMENT"
    :ledger="txModalLedger"
    @save="onSaveTx"
    @close="txModalVisible = false; txModalLedger = null"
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
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-subtle-hover: #CFE4FA;
  --fui-brand-border: #B4D6FA;
  --fui-brand-foreground: #0F6CBD;
  --fui-on-brand: #FFFFFF;

  /* Neutral Background Hierarchy */
  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, 0.04);
  --fui-neutral-pressed: rgba(0, 0, 0, 0.07);
  --fui-neutral-selected: #EBF3FC;

  /* Neutral Text & Foreground */
  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  /* Strokes & Borders */
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E0E0E0;
  --fui-stroke-subtle: #F0F0F0;
  --fui-stroke-focus-1: #000000;
  --fui-stroke-focus-2: #FFFFFF;
  --fui-dialog-overlay: rgba(0, 0, 0, 0.32);

  /* Semantic Status Colors */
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

  /* Radii Ramp */
  --fui-radius-none: 0px;
  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-xl: 12px;
  --fui-radius-full: 9999px;

  /* Elevation & Shadows */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.12), 0 4px 8px rgba(0, 0, 0, 0.14);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.12), 0 16px 32px rgba(0, 0, 0, 0.16);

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
  --fui-neutral-hover: rgba(255, 255, 255, 0.06);
  --fui-neutral-pressed: rgba(255, 255, 255, 0.09);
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
  --fui-dialog-overlay: rgba(0, 0, 0, 0.54);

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
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.28), 0 1px 2px rgba(0, 0, 0, 0.32);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.28), 0 4px 8px rgba(0, 0, 0, 0.32);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.28), 0 16px 32px rgba(0, 0, 0, 0.36);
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

/* ── 顶部统一资金与指标聚合看板 (Fluent 2 Surface Card) ── */
.top-stat-surface {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  padding: 4px 16px;
  height: 36px;
  background-color: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  box-sizing: border-box;
}

:global(.dark) .top-stat-surface {
  background-color: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-2);
}

.stat-surface-item {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.stat-surface-label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.stat-surface-value {
  font-family: var(--fui-font-number);
  font-size: 16px;
  font-weight: 700;
  color: var(--fui-status-danger-fg);
  line-height: 1;
  white-space: nowrap;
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

.stat-surface-meta {
  font-family: var(--fui-font-number);
  font-size: 13px;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.stat-surface-meta strong {
  font-weight: 600;
  color: var(--fui-text-1);
}

.stat-surface-meta .unit {
  font-size: 11px;
  color: var(--fui-text-3);
  margin-left: 2px;
}

.stat-surface-divider {
  width: 1px;
  height: 16px;
  background-color: var(--fui-stroke-2);
  flex-shrink: 0;
}

/* ── 右侧操作区 ── */
.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.search-box-wrap {
  width: 220px;
}

:deep(.search-box-wrap .pm-search-box .p-inputtext) {
  height: 32px;
  background-color: var(--fui-neutral-bg-1) !important;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  padding: 0 10px 0 32px !important;
  transition: border-color 0.12s ease;
}

:deep(.search-box-wrap .pm-search-box .p-inputtext:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.search-box-wrap .pm-search-box .p-inputtext:focus) {
  border-color: var(--fui-brand) !important;
  outline: none !important;
  box-shadow: none !important;
}

:deep(.search-box-wrap .pm-search-box .p-inputtext::placeholder) {
  color: var(--fui-text-3) !important;
  font-size: 13px !important;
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

/* ═══════════════════════════════════════════════════════════════
   2. MASTER-DETAIL SPLIT WORKSPACE
   ═══════════════════════════════════════════════════════════════ */
.customer-split-container {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: row;
  overflow: hidden;
}

/* ── 左侧 60% 主控表格面板 ── */
.master-table-pane {
  flex: 0 0 60%;
  width: 60%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-1);
}

/* 次级分面工具栏 */
.sub-filter-strip {
  height: 44px;
  padding: 0 12px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  gap: 10px;
  overflow-x: auto;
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

/* 右侧控制控件 */
.sub-filter-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

:deep(.compact-select.p-select) {
  height: 32px;
  border-radius: var(--fui-radius-md, 4px) !important;
  border: 1px solid var(--fui-stroke-1) !important;
  background-color: var(--fui-neutral-bg-1) !important;
  display: inline-flex;
  align-items: center;
  transition: border-color 0.12s ease, background-color 0.12s ease;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.compact-select.p-select:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.compact-select.p-select:focus),
:deep(.compact-select.p-select:focus-visible),
:deep(.compact-select.p-select.p-focus),
:deep(.compact-select.p-select:focus-within) {
  border-color: var(--fui-brand) !important;
  background-color: var(--fui-neutral-bg-1) !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.compact-select .p-select-label) {
  display: flex;
  align-items: center;
  padding: 0 4px 0 10px;
  font-size: 12.5px !important;
  font-weight: 500;
  color: var(--fui-text-1) !important;
  line-height: 30px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

:deep(.compact-select .p-select-label.p-placeholder),
:deep(.compact-select .p-placeholder) {
  color: var(--fui-text-3) !important;
  font-weight: 400;
}

:deep(.compact-select .p-select-dropdown) {
  width: 26px;
  color: var(--fui-text-3);
  display: flex;
  align-items: center;
  justify-content: center;
}

.type-select {
  width: 142px;
  min-width: 142px;
}

.sort-select {
  width: 200px;
  min-width: 200px;
}

/* 下拉展开浮层 (Fluent 2 Flyout Specification) */
:deep(.p-select-overlay),
:global(.p-select-overlay) {
  border-radius: var(--fui-radius-md, 4px) !important;
  border: 1px solid var(--fui-stroke-2) !important;
  background-color: var(--fui-neutral-bg-1) !important;
  box-shadow: var(--fui-shadow-flyout) !important;
  padding: 4px !important;
  font-family: var(--fui-font-base) !important;
}

:deep(.p-select-option),
:global(.p-select-overlay .p-select-option) {
  height: 30px !important;
  padding: 0 10px !important;
  border-radius: var(--fui-radius-sm, 2px) !important;
  font-size: 12.5px !important;
  font-weight: 400 !important;
  color: var(--fui-text-1) !important;
  display: flex !important;
  align-items: center !important;
  cursor: pointer !important;
  transition: background-color 0.12s ease !important;
}

:deep(.p-select-option:hover),
:global(.p-select-overlay .p-select-option:hover) {
  background-color: var(--fui-neutral-hover) !important;
  color: var(--fui-text-1) !important;
}

:deep(.p-select-option.p-select-option-selected),
:global(.p-select-overlay .p-select-option.p-select-option-selected) {
  background-color: var(--fui-brand-subtle) !important;
  color: var(--fui-brand-foreground) !important;
  font-weight: 600 !important;
}

:deep(.p-select-option.p-select-option-selected:hover),
:global(.p-select-overlay .p-select-option.p-select-option-selected:hover) {
  background-color: var(--fui-brand-subtle-hover, #CFE4FA) !important;
}

.compact-inactive-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--fui-text-2);
  cursor: pointer;
  white-space: nowrap;
}

.compact-inactive-switch :deep(.p-toggleswitch) {
  width: 32px;
  height: 18px;
}

.compact-inactive-switch :deep(.p-toggleswitch-slider) {
  border-radius: var(--fui-radius-full);
}

/* ═══════════════════════════════════════════════════════════════
   3. HIGH DENSITY DATA TABLE
   ═══════════════════════════════════════════════════════════════ */
.table-scroll-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  outline: none;
}

.table-scroll-wrap:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

table.high-density-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  table-layout: fixed;
}

table.high-density-table thead {
  position: sticky;
  top: 0;
  background-color: var(--fui-neutral-bg-4);
  border-bottom: 1px solid var(--fui-stroke-2);
  z-index: 2;
}

table.high-density-table tr {
  height: 48px;
  max-height: 48px;
  box-sizing: border-box;
}

table.high-density-table th {
  height: 34px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-2);
  white-space: nowrap;
  line-height: 34px;
  box-sizing: border-box;
}

table.high-density-table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: middle;
  font-size: 13px;
  color: var(--fui-text-1);
  height: 48px;
  max-height: 48px;
  box-sizing: border-box;
}

/* ── 表格列宽体系 ── */
.th-customer, .td-customer {
  /* 允许客户档案列分配合理剩余空间，首列增加舒适内边距 */
  min-width: 170px;
  padding-left: 14px !important;
  overflow: hidden;
  box-sizing: border-box;
}

.th-ledger, .td-ledger {
  width: 95px;
  min-width: 95px;
  max-width: 95px;
  text-align: center;
  box-sizing: border-box;
}

.th-age, .td-age {
  width: 135px;
  min-width: 135px;
  max-width: 135px;
  box-sizing: border-box;
}

.th-balance, .td-balance {
  width: 120px;
  min-width: 120px;
  max-width: 120px;
  text-align: right;
  box-sizing: border-box;
}

.th-actions, .td-actions {
  width: 125px;
  min-width: 125px;
  max-width: 125px;
  text-align: right;
  padding: 0 12px 0 4px !important;
  white-space: nowrap;
  box-sizing: border-box;
}

.customer-row {
  cursor: pointer;
  background-color: var(--fui-neutral-bg-1);
  transition: background-color 0.12s ease;
}

.customer-row:hover {
  background-color: var(--fui-neutral-hover);
}

.customer-row.is-selected {
  background-color: var(--fui-neutral-selected) !important;
  box-shadow: inset 3px 0 0 var(--fui-brand);
}

.customer-row.is-inactive {
  opacity: 0.65;
  background-color: var(--fui-neutral-bg-2);
}

/* 客户主体档案（无头像高密度排版） */
.customer-info-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.cust-name-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.cust-name-text {
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 状态胶囊 (Fluent 2 Status Pill) */
.fui-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 18px;
  padding: 0 6px;
  border-radius: var(--fui-radius-full);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
}

.fui-status-pill--company {
  background-color: var(--fui-status-info-bg);
  color: var(--fui-status-info-fg);
  border: 1px solid var(--fui-status-info-stroke);
}

.fui-status-pill--individual {
  background-color: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
  border: 1px solid var(--fui-status-success-stroke);
}

.fui-status-pill--retail {
  background-color: var(--fui-status-warning-bg);
  color: var(--fui-status-warning-fg);
  border: 1px solid var(--fui-status-warning-stroke);
}

.fui-status-pill--neutral {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-2);
}

.cust-phone-line {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--fui-text-3);
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
}

.phone-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-text-2);
  flex-shrink: 0;
}

.copy-btn-inline {
  border: none;
  background: transparent;
  padding: 1px 3px;
  border-radius: var(--fui-radius-sm);
  color: var(--fui-text-disabled);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  transition: all 0.12s ease;
}

.copy-btn-inline:hover {
  color: var(--fui-brand-foreground);
  background-color: var(--fui-brand-subtle);
}

.phone-none {
  color: var(--fui-text-disabled);
  font-style: italic;
  flex-shrink: 0;
}

.cust-remark-snippet {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fui-text-disabled);
}

/* 往来账本列 */
.ledger-tag-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-4);
  border: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}

/* 账龄与欠款时间 */
.age-info-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  white-space: nowrap;
}

.overdue-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-status-danger-fg);
  font-size: 11.5px;
  font-weight: 600;
}

.since-date {
  font-size: 10.5px;
  color: var(--fui-text-disabled);
}

.settled-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-status-success-fg);
  font-size: 11.5px;
  font-weight: 500;
}

.credit-tag {
  color: var(--fui-brand-foreground);
  font-size: 11.5px;
  font-weight: 600;
}

/* 待收余额列 */
.balance-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  white-space: nowrap;
}

.balance-sum {
  font-size: 13.5px;
  font-weight: 700;
  line-height: 1.2;
}

.balance-sum.is-debt {
  color: var(--fui-status-danger-fg);
}

.balance-sum.is-credit {
  color: var(--fui-brand-foreground);
}

.balance-sum.is-settled {
  color: var(--fui-text-3);
  font-weight: 500;
}

.balance-kind-sub {
  font-size: 10.5px;
  color: var(--fui-text-3);
}

/* 操作按钮列：严格等高尺寸锁定，杜绝状态切换抖动 */
.row-actions-group {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  height: 24px;
  max-height: 24px;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
  vertical-align: middle;
}

.inspect-action-btn,
.inspecting-indicator {
  height: 24px;
  min-height: 24px;
  max-height: 24px;
  box-sizing: border-box;
  font-size: 11.5px;
  font-weight: 600;
  padding: 0 8px;
  border-radius: var(--fui-radius-sm);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  white-space: nowrap;
  flex-shrink: 0;
  user-select: none;
  line-height: 22px;
}

.inspect-action-btn {
  border: 1px solid var(--fui-stroke-1);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand-foreground);
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.inspect-action-btn:hover {
  background-color: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
}

.inspecting-indicator {
  border: 1px solid var(--fui-brand-border);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
  cursor: default;
}

:global(.dark) .inspect-action-btn {
  border-color: var(--fui-stroke-1);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand-foreground);
}

:global(.dark) .inspect-action-btn:hover {
  background-color: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
}

:global(.dark) .inspecting-indicator {
  border-color: var(--fui-brand-border);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
}

:deep(.more-menu-btn.p-button) {
  width: 24px !important;
  height: 24px !important;
  min-width: 24px !important;
  min-height: 24px !important;
  max-width: 24px !important;
  max-height: 24px !important;
  padding: 0 !important;
  border-radius: var(--fui-radius-sm) !important;
  color: var(--fui-text-3) !important;
  flex-shrink: 0 !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  box-sizing: border-box !important;
}

:deep(.more-menu-btn.p-button:hover) {
  background-color: var(--fui-neutral-hover) !important;
  color: var(--fui-text-1) !important;
}

/* 空状态与加载状态 */
.table-empty-row {
  padding: 48px 16px !important;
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
:deep(.customer-action-menu.p-menu) {
  border-radius: var(--fui-radius-lg);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
  padding: 4px;
  min-width: 170px;
}

:deep(.customer-action-menu .p-menu-item-link) {
  height: 32px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-1);
  font-size: 12.5px;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: background-color 0.12s ease;
}

:deep(.customer-action-menu .p-menu-item-link:hover) {
  background-color: var(--fui-neutral-hover);
}

:deep(.customer-action-menu .p-menu-item-icon) {
  color: var(--fui-text-2);
}

/* ── 响应式适配 ── */
@media (max-width: 1160px) {
  .top-stat-surface {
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
