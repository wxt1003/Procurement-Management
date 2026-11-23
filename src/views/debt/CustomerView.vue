<script setup lang="ts">
/* ─── 客户往来管理（ERPNext 列表视图规范重构） ────────────────────────────────
   设计哲学：
   1. Frappe Books / ERPNext 规范：白底工作台、细边框分区、信息密集、克制用色；
   2. 左侧分组栏（Sidebar Group-By）：将顶部切片与多重筛选收拢为左侧 220px 栏目；
      整合待收总额 KPI、账龄分档、账户状态（默认「有欠款」催收视角）、客户类型；
   3. 状态标识（ERPNext Indicator）：圆点 + 浅底文字胶囊，大面积中性，消除 50 条彩色进度条；
   4. 严格财务排版：待收欠款绝对靠右对齐、等宽数字（tnum）、千分位严丝合缝；
   5. 交互：整行点击抽屉联动、行内一键复制电话反馈、快捷键（/ 搜索，Esc 关闭）。
   配色全部走 fluent-tokens.css 的 --fui-* 语义层。 */

import { computed, ref, onMounted, watch, onBeforeUnmount } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import {
  getCustomers,
  getLedgers,
  setCustomerActive,
  getLedgersByCustomer,
  getLedgerTransactions,
} from '../../services/debtService'
import QuickCustomerDialog from '../../components/customer/QuickCustomerDialog.vue'
import CustomerDetailDrawer from '../../components/debt/CustomerDetailDrawer.vue'
import SearchBox from '../../components/common/SearchBox.vue'
import Pagination from '../../components/layout/Pagination.vue'
import { copyTextToClipboard } from '../../utils/clipboard'
import { errMsg } from '../../utils/errors'
import { moneyToCents, sumMoney } from '../../utils/money'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import {
  AGING_BUCKETS,
  bucketOf,
  daysSince,
  type AgingBucketKey,
} from '../../utils/debtAging'
import type { IconMenuItem, IconName } from '../../components/common/icons'
import type {
  Customer,
  CustomerType,
  Ledger,
  DebtTransaction,
} from '../../types'

const router = useRouter()
const route = useRoute()
const toast = useToast()
const confirm = useConfirm()

// ── 客户列表核心状态 ─────────────────────────────────────────────────────────
const customers = ref<Customer[]>([])
const allLedgers = ref<Ledger[]>([])
const loading = ref(false)
const customersLoaded = ref(false)

type StatusScope = 'debt' | 'all' | 'settled' | 'credit' | 'inactive'
type SortField = 'debt' | 'age' | 'recent' | 'name'
type SortDir = 'desc' | 'asc'

const filters = ref<{
  search: string
  bucket: AgingBucketKey | ''
  status: StatusScope
  type: CustomerType | ''
}>({
  search: '',
  bucket: '',
  status: 'debt', // ERPNext 默认催收视角：有欠款
  type: '',
})

const sortKey = ref<SortField>('debt')
const sortDir = ref<SortDir>('desc')
const page = ref(1)
const pageSize = ref(25)
const copiedPhone = ref<string>('')
const searchBoxRef = ref<{ focus?: () => void } | null>(null)

// ── 抽屉与所选客户 ───────────────────────────────────────────────────────────
const selectedCustomer = ref<Customer | null>(null)
const selectedCustomerLedgers = ref<Ledger[]>([])
const selectedCustomerTransactions = ref<DebtTransaction[]>([])
const dossierLoading = ref(false)
const dossierRefreshing = ref(false)
const drawerRef = ref<InstanceType<typeof CustomerDetailDrawer> | null>(null)
let printAfterLoad = false

// ── 账龄与总体统计计算 ───────────────────────────────────────────────────────
const activeCustomers = computed(() => customers.value.filter((c) => c.status !== 'INACTIVE'))
const debtors = computed(() =>
  activeCustomers.value
    .filter((c) => moneyToCents(c.totalDebt) > 0)
    .map((c) => ({ customer: c, days: daysSince(c.debtSince) })),
)

const totalDebt = computed(() => sumMoney(debtors.value.map((d) => d.customer.totalDebt)))
const debtCustomerCount = computed(() => debtors.value.length)
const activeLedgerCount = computed(() => customers.value.reduce((sum, c) => sum + c.activeLedgers, 0))

// 账龄分档统计（左侧分组使用）
const bucketStats = computed(() => {
  return AGING_BUCKETS.map((bucket) => {
    const hits = debtors.value.filter((d) => bucketOf(d.customer.totalDebt, d.days)?.key === bucket.key)
    const amount = sumMoney(hits.map((d) => d.customer.totalDebt))
    return {
      ...bucket,
      count: hits.length,
      amount,
    }
  })
})

// 状态分档统计
const statusCounts = computed(() => {
  const all = customers.value
  return {
    debt: debtors.value.length,
    all: activeCustomers.value.length,
    settled: activeCustomers.value.filter((c) => moneyToCents(c.totalDebt) === 0).length,
    credit: activeCustomers.value.filter((c) => moneyToCents(c.totalDebt) < 0).length,
    inactive: all.filter((c) => c.status === 'INACTIVE').length,
  }
})

// 客户类型分档统计
const typeCounts = computed(() => {
  const list = filters.value.status === 'inactive'
    ? customers.value.filter((c) => c.status === 'INACTIVE')
    : activeCustomers.value
  return {
    all: list.length,
    COMPANY: list.filter((c) => c.type === 'COMPANY').length,
    INDIVIDUAL: list.filter((c) => c.type === 'INDIVIDUAL').length,
    RETAIL: list.filter((c) => c.type === 'RETAIL').length,
  }
})

// ── 按工地地址 / 收货人检索 ─────────────────────────────────────────────────
const ledgersByCustomer = computed(() => {
  const map = new Map<number, Ledger[]>()
  for (const l of allLedgers.value) {
    const list = map.get(l.customerId)
    if (list) list.push(l)
    else map.set(l.customerId, [l])
  }
  return map
})

const searchQuery = computed(() => filters.value.search.trim().toLowerCase())

function directHit(c: Customer, q: string) {
  return c.name.toLowerCase().includes(q) || (c.phone || '').includes(q)
}

function matchedLedger(c: Customer, q: string): Ledger | null {
  if (!q) return null
  return (
    ledgersByCustomer.value.get(c.id)?.find(
      (l) =>
        l.address.toLowerCase().includes(q) ||
        (l.recipient || '').toLowerCase().includes(q) ||
        (l.recipientPhone || '').includes(q),
    ) ?? null
  )
}

// ── ERPNext 状态胶囊 (Indicator) 计算 ─────────────────────────────────────────
function customerIndicator(c: Customer) {
  if (c.status === 'INACTIVE') {
    return { text: '不活跃', cls: 'ind-gray' }
  }
  const cents = moneyToCents(c.totalDebt)
  if (cents < 0) {
    return { text: '有结余', cls: 'ind-blue' }
  }
  if (cents === 0) {
    return { text: '已结清', cls: 'ind-green' }
  }
  const days = daysSince(c.debtSince)
  const bk = bucketOf(c.totalDebt, days)
  if (!bk) {
    return { text: '欠款', cls: 'ind-orange' }
  }
  const toneMap: Record<AgingBucketKey, string> = {
    b1: 'ind-gray',
    b2: 'ind-orange',
    b3: 'ind-red',
    b4: 'ind-red',
  }
  return {
    text: `${days ?? 0} 天 · ${bk.name}`,
    cls: toneMap[bk.key] || 'ind-orange',
  }
}

// ── 过滤、排序与分页 ─────────────────────────────────────────────────────────
const filtered = computed(() => {
  const q = searchQuery.value
  const { status, bucket, type } = filters.value

  const rows = customers.value.filter((c) => {
    // 状态过滤
    if (status === 'inactive') {
      if (c.status !== 'INACTIVE') return false
    } else {
      if (c.status === 'INACTIVE') return false
      if (status === 'debt' && moneyToCents(c.totalDebt) <= 0) return false
      if (status === 'settled' && moneyToCents(c.totalDebt) !== 0) return false
      if (status === 'credit' && moneyToCents(c.totalDebt) >= 0) return false
    }

    // 类型过滤
    if (type && c.type !== type) return false

    // 账龄过滤
    if (bucket) {
      const b = bucketOf(c.totalDebt, daysSince(c.debtSince))
      if (b?.key !== bucket) return false
    }

    // 搜索过滤
    if (!q) return true
    return directHit(c, q) || !!matchedLedger(c, q)
  })

  // 排序
  const dir = sortDir.value === 'desc' ? -1 : 1
  return rows.slice().sort((a, b) => {
    if (sortKey.value === 'age') {
      const aDays = moneyToCents(a.totalDebt) > 0 ? (daysSince(a.debtSince) ?? 0) : -1
      const bDays = moneyToCents(b.totalDebt) > 0 ? (daysSince(b.debtSince) ?? 0) : -1
      return dir * (aDays - bDays)
    }
    if (sortKey.value === 'recent') {
      const aDate = a.lastDebtDate || ''
      const bDate = b.lastDebtDate || ''
      return dir * aDate.localeCompare(bDate)
    }
    if (sortKey.value === 'name') {
      return dir * a.name.localeCompare(b.name, 'zh-CN')
    }
    // 默认待收欠款排序
    return dir * (a.totalDebt - b.totalDebt)
  })
})

const filteredTotal = computed(() => sumMoney(filtered.value.map((c) => c.totalDebt)))
const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))

const pagedRows = computed(() => {
  const start = (page.value - 1) * pageSize.value
  const q = searchQuery.value
  return filtered.value.slice(start, start + pageSize.value).map((c, i) => ({
    customer: c,
    rank: String(start + i + 1).padStart(2, '0'),
    indicator: customerIndicator(c),
    matched: q && !directHit(c, q) ? matchedLedger(c, q) : null,
  }))
})

// 抽屉上下翻页
const selectedIndex = computed(() =>
  selectedCustomer.value ? filtered.value.findIndex((c) => c.id === selectedCustomer.value!.id) : -1,
)
const prevCustomer = computed(() => (selectedIndex.value > 0 ? filtered.value[selectedIndex.value - 1] : null))
const nextCustomer = computed(() =>
  selectedIndex.value !== -1 && selectedIndex.value < filtered.value.length - 1
    ? filtered.value[selectedIndex.value + 1]
    : null,
)

const hasActiveFilter = computed(
  () =>
    Boolean(
      filters.value.bucket ||
        filters.value.type ||
        filters.value.status !== 'debt' ||
        filters.value.search.trim(),
    ),
)

function clearAllFilters() {
  filters.value.search = ''
  filters.value.bucket = ''
  filters.value.type = ''
  filters.value.status = 'debt'
}

function setBucket(key: AgingBucketKey) {
  filters.value.bucket = filters.value.bucket === key ? '' : key
}

function setStatus(st: StatusScope) {
  filters.value.status = filters.value.status === st && st !== 'debt' ? 'debt' : st
}

function setType(t: CustomerType | '') {
  filters.value.type = filters.value.type === t ? '' : t
}

function toggleSort(key: SortField) {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === 'desc' ? 'asc' : 'desc'
    return
  }
  sortKey.value = key
  sortDir.value = 'desc'
}

// ── 数据加载 ─────────────────────────────────────────────────────────────────
async function load(silent = false) {
  const showLoading = !silent || !customersLoaded.value
  if (showLoading) loading.value = true
  try {
    const [customerList, ledgerList] = await Promise.all([
      getCustomers({ includeInactive: true }),
      getLedgers(),
    ])
    customers.value = customerList
    allLedgers.value = ledgerList
    customersLoaded.value = true

    if (selectedCustomer.value) {
      const refreshed = customers.value.find((c) => c.id === selectedCustomer.value!.id)
      selectedCustomer.value = refreshed ?? null
    }
  } catch (error) {
    console.error('加载客户与账本列表失败:', error)
    toast.add({ severity: 'error', summary: '加载客户档案失败', detail: errMsg(error), life: 3500 })
  } finally {
    if (showLoading) loading.value = false
  }
}

async function loadCustomerDetails(customer: Customer, silent = false) {
  if (silent) dossierRefreshing.value = true
  else dossierLoading.value = true

  try {
    const ledgers = await getLedgersByCustomer(customer.id)
    const allTxArrays = await Promise.all(ledgers.map((l) => getLedgerTransactions(l.id)))
    if (selectedCustomer.value?.id !== customer.id) return
    selectedCustomerLedgers.value = ledgers

    const flattened = allTxArrays.flat()
    flattened.sort((a, b) => {
      const dateA = new Date(`${a.date}T00:00:00`).getTime() || 0
      const dateB = new Date(`${b.date}T00:00:00`).getTime() || 0
      if (dateB !== dateA) return dateB - dateA
      return Number(b.id) - Number(a.id)
    })

    selectedCustomerTransactions.value = flattened
    if (silent) toast.add({ severity: 'success', summary: '已同步最新账本流水', life: 1600 })
    if (printAfterLoad) {
      printAfterLoad = false
      drawerRef.value?.openPrintDialog()
    }
  } catch (error) {
    console.error('加载客户详细账务失败:', error)
    toast.add({ severity: 'error', summary: '加载客户账务失败', detail: errMsg(error), life: 3500 })
  } finally {
    if (selectedCustomer.value?.id === customer.id) {
      dossierLoading.value = false
      dossierRefreshing.value = false
    }
  }
}

function openCustomer(customer: Customer) {
  printAfterLoad = false
  selectedCustomer.value = customer
  selectedCustomerLedgers.value = []
  selectedCustomerTransactions.value = []
  dossierRefreshing.value = false
  loadCustomerDetails(customer)
}

function closeDrawer() {
  printAfterLoad = false
  selectedCustomer.value = null
}

function reloadCurrentCustomerDetails() {
  if (selectedCustomer.value) loadCustomerDetails(selectedCustomer.value, true)
}

function navigateCustomer(customer: Customer) {
  openCustomer(customer)
}

async function copyRowPhone(phone: string) {
  try {
    await copyTextToClipboard(phone)
    copiedPhone.value = phone
    toast.add({ severity: 'success', summary: '已复制客户电话', detail: phone, life: 1600 })
    setTimeout(() => {
      if (copiedPhone.value === phone) copiedPhone.value = ''
    }, 1500)
  } catch (error) {
    toast.add({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2400 })
  }
}

// ── 新建与行菜单 ─────────────────────────────────────────────────────────────
const quickVisible = ref(false)
const actionMenu = ref()
const actionCustomer = ref<Customer | null>(null)

function openQuickCreate() {
  quickVisible.value = true
}

async function onQuickCreated(ledger: Ledger) {
  quickVisible.value = false
  await load(true)
  const created = customers.value.find((c) => c.id === ledger.customerId)
  if (created) openCustomer(created)
}

function openProfilePage(customer?: Customer, query = '') {
  closeDrawer()
  router.push(`/debt/customer-profile${customer ? `/${customer.id}` : ''}${query}`)
}

function openCustomerLedgers(c: Customer) {
  router.push(`/debt/customer/${c.id}`)
}

function openLedgerDetail(l: Ledger) {
  router.push(`/debt/ledger?focus=${l.id}`)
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
    await load(true)
  } catch (error) {
    toast.add({ severity: 'error', summary: '操作失败', detail: errMsg(error), life: 3500 })
  }
}

function confirmSetCustomerInactive(c: Customer) {
  confirm.require({
    message: `确认将客户「${c.name}」设为不活跃账户？`,
    header: '设为不活跃账户',
    rejectLabel: '取消',
    acceptLabel: '确认',
    acceptClass: 'p-button-warning',
    accept: () => setCustomerInactive(c, true),
  })
}

const customerActionItems = computed<IconMenuItem[]>(() => [
  {
    label: '编辑客户资料',
    icon: 'edit',
    command: () => {
      if (actionCustomer.value) openProfilePage(actionCustomer.value)
    },
  },
  {
    label: '打印往来对账单',
    icon: 'print',
    command: () => {
      if (!actionCustomer.value) return
      openCustomer(actionCustomer.value)
      printAfterLoad = true
    },
  },
  {
    label: '在独立完整页面查看',
    icon: 'arrow-up-right',
    command: () => {
      if (actionCustomer.value) openCustomerLedgers(actionCustomer.value)
    },
  },
  { separator: true },
  {
    label: actionCustomer.value?.status === 'INACTIVE' ? '恢复为活跃客户' : '设为不活跃客户',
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

function amountClass(v: number) {
  const cents = moneyToCents(v)
  return {
    'amt-debt': cents > 0,
    'amt-settled': cents === 0,
    'amt-credit': cents < 0,
  }
}

// 快捷键支持：按下 "/" 聚焦搜索框
function onKeyDown(e: KeyboardEvent) {
  if (e.key === '/' && (e.target as HTMLElement)?.tagName !== 'INPUT') {
    e.preventDefault()
    searchBoxRef.value?.focus?.()
  }
}

watch(filters, () => {
  page.value = 1
}, { deep: true })

watch([sortKey, sortDir], () => {
  page.value = 1
})

watch([() => filtered.value.length, pageSize], () => {
  if (page.value > totalPages.value) page.value = totalPages.value
})

onMounted(async () => {
  await load()
  window.addEventListener('keydown', onKeyDown)
  if (route.query.selected) {
    const found = customers.value.find((c) => String(c.id) === String(route.query.selected))
    if (found) openCustomer(found)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
})

useDataSyncRefresh(['debt-customers', 'debt-ledgers'], () => load(true))
</script>

<template>
  <div class="erp-workspace" role="main" aria-label="客户往来管理">
    <!-- ── 1. 顶部页头 (Page Header) ── -->
    <header class="erp-page-head">
      <div class="head-title-wrap">
        <h1 class="head-title">客户往来管理</h1>
        <span class="head-desc">客户档案、送货工地账本及应收账龄核对</span>
      </div>

      <div class="head-actions">
        <Button
          size="small"
          severity="secondary"
          outlined
          :loading="loading"
          title="刷新列表数据"
          @click="load(true)"
        >
          <FluentIcon name="sync" :size="14" />
          <span>刷新</span>
        </Button>
        <Button
          size="small"
          class="fui-btn-primary"
          title="登记新的客户档案"
          @click="openQuickCreate"
        >
          <FluentIcon name="flash" :size="14" />
          <span>新建客户档案</span>
        </Button>
      </div>
    </header>

    <!-- ── 2. ERPNext 双栏布局（左侧侧边栏 + 右侧主数据区） ── -->
    <div class="erp-body-grid">
      <!-- ── 左侧侧边栏 (Sidebar · Group By) ── -->
      <aside class="erp-sidebar" aria-label="分类与筛选">
        <!-- 待收指标总览 -->
        <div class="sidebar-kpi-card">
          <div class="kpi-label">
            <FluentIcon name="warning" :size="13" class="kpi-warn-icon" />
            <span>待收欠款总额</span>
          </div>
          <div class="kpi-amount tnum">{{ fmtAmount(totalDebt) }}</div>
          <div class="kpi-meta">
            <span>待收客户 <b class="tnum">{{ debtCustomerCount }}</b> 位</span>
            <span class="kpi-sep">·</span>
            <span>账本 <b class="tnum">{{ activeLedgerCount }}</b> 个</span>
          </div>
        </div>

        <!-- 账龄分档群组 -->
        <div class="sidebar-group">
          <h6 class="group-heading">账龄分档</h6>
          <div class="group-list">
            <button
              v-for="bk in bucketStats"
              :key="bk.key"
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.bucket === bk.key }"
              @click="setBucket(bk.key)"
            >
              <span class="dot-indicator" :class="`dot-${bk.key}`"></span>
              <span class="side-btn-label">{{ bk.label }} · {{ bk.name }}</span>
              <span class="side-btn-amt tnum">{{ fmtAmount(bk.amount) }}</span>
              <span class="side-btn-count tnum">{{ bk.count }}</span>
            </button>
          </div>
        </div>

        <!-- 账户状态群组 -->
        <div class="sidebar-group">
          <h6 class="group-heading">账户状态</h6>
          <div class="group-list">
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'debt' }"
              @click="setStatus('debt')"
            >
              <span class="side-btn-label">仅看欠款</span>
              <span class="side-btn-count tnum">{{ statusCounts.debt }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'all' }"
              @click="setStatus('all')"
            >
              <span class="side-btn-label">全部客户</span>
              <span class="side-btn-count tnum">{{ statusCounts.all }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'settled' }"
              @click="setStatus('settled')"
            >
              <span class="side-btn-label">往来已结清</span>
              <span class="side-btn-count tnum">{{ statusCounts.settled }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'credit' }"
              @click="setStatus('credit')"
            >
              <span class="side-btn-label">预存结余</span>
              <span class="side-btn-count tnum">{{ statusCounts.credit }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'inactive' }"
              @click="setStatus('inactive')"
            >
              <span class="side-btn-label">不活跃账户</span>
              <span class="side-btn-count tnum">{{ statusCounts.inactive }}</span>
            </button>
          </div>
        </div>

        <!-- 客户类型群组 -->
        <div class="sidebar-group">
          <h6 class="group-heading">客户类型</h6>
          <div class="group-list">
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.type === '' }"
              @click="setType('')"
            >
              <span class="side-btn-label">全部类型</span>
              <span class="side-btn-count tnum">{{ typeCounts.all }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.type === 'COMPANY' }"
              @click="setType('COMPANY')"
            >
              <span class="side-btn-label">公司</span>
              <span class="side-btn-count tnum">{{ typeCounts.COMPANY }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.type === 'INDIVIDUAL' }"
              @click="setType('INDIVIDUAL')"
            >
              <span class="side-btn-label">个人</span>
              <span class="side-btn-count tnum">{{ typeCounts.INDIVIDUAL }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.type === 'RETAIL' }"
              @click="setType('RETAIL')"
            >
              <span class="side-btn-label">零售</span>
              <span class="side-btn-count tnum">{{ typeCounts.RETAIL }}</span>
            </button>
          </div>
        </div>

        <!-- 清除全部筛选 -->
        <button
          v-if="hasActiveFilter"
          type="button"
          class="sidebar-clear-btn"
          @click="clearAllFilters"
        >
          <FluentIcon name="filter-dismiss" :size="13" />
          <span>清除筛选</span>
        </button>
      </aside>

      <!-- ── 右侧主数据区 (Main Content) ── -->
      <main class="erp-main">
        <!-- ── 工具筛选栏 (Filter Bar) ── -->
        <div class="erp-filter-bar">
          <div class="filter-search-box">
            <SearchBox
              ref="searchBoxRef"
              v-model="filters.search"
              placeholder="搜索客户姓名、电话、工地地址或收货人… (按 / 聚焦)"
            />
          </div>

          <div class="filter-spacer"></div>

          <!-- 汇总与排序 -->
          <div class="filter-summary-info">
            <span class="summary-text tnum">
              共 {{ filtered.length }} 位客户 · 合计 {{ fmtAmount(filteredTotal) }}
            </span>
          </div>
        </div>

        <!-- ── 白卡片列表 (Frappe Books Card Table) ── -->
        <section class="erp-card-table" aria-label="客户档案表格">
          <div class="table-scroll" tabindex="0">
            <table class="erp-table">
              <thead>
                <tr>
                  <th class="col-rank">#</th>
                  <th class="col-name">客户名称 / 联系电话</th>
                  <th class="col-type">类型 / 工地</th>
                  <th class="col-age">
                    <button
                      type="button"
                      class="th-sort-btn"
                      :class="{ 'is-active': sortKey === 'age' }"
                      @click="toggleSort('age')"
                    >
                      <span>账龄状态</span>
                      <span class="sort-icon">{{ sortKey === 'age' ? (sortDir === 'desc' ? '↓' : '↑') : '↕' }}</span>
                    </button>
                  </th>
                  <th class="col-debt">
                    <button
                      type="button"
                      class="th-sort-btn align-right"
                      :class="{ 'is-active': sortKey === 'debt' }"
                      @click="toggleSort('debt')"
                    >
                      <span>待收欠款</span>
                      <span class="sort-icon">{{ sortKey === 'debt' ? (sortDir === 'desc' ? '↓' : '↑') : '↕' }}</span>
                    </button>
                  </th>
                  <th class="col-since">
                    <button
                      type="button"
                      class="th-sort-btn"
                      :class="{ 'is-active': sortKey === 'recent' }"
                      @click="toggleSort('recent')"
                    >
                      <span>最近赊销</span>
                      <span class="sort-icon">{{ sortKey === 'recent' ? (sortDir === 'desc' ? '↓' : '↑') : '↕' }}</span>
                    </button>
                  </th>
                  <th class="col-actions">操作</th>
                </tr>
              </thead>

              <tbody>
                <tr
                  v-for="row in pagedRows"
                  :key="row.customer.id"
                  class="erp-row"
                  :class="{
                    'is-selected': selectedCustomer?.id === row.customer.id,
                    'is-inactive': row.customer.status === 'INACTIVE',
                  }"
                  tabindex="0"
                  @click="openCustomer(row.customer)"
                  @keydown.enter.prevent="openCustomer(row.customer)"
                >
                  <td class="col-rank tnum">{{ row.rank }}</td>

                  <td class="col-name">
                    <div class="row-customer-cell">
                      <div class="row-name-line">
                        <span class="row-name-text" :title="row.customer.name">{{ row.customer.name }}</span>
                        <span v-if="row.customer.status === 'INACTIVE'" class="ind-badge-gray">不活跃</span>
                      </div>
                      <div class="row-sub-line">
                        <button
                          v-if="row.customer.phone"
                          type="button"
                          class="phone-copy-btn tnum"
                          :class="{ 'is-copied': copiedPhone === row.customer.phone }"
                          title="点击复制联系电话"
                          @click.stop="copyRowPhone(row.customer.phone)"
                        >
                          <span v-if="copiedPhone === row.customer.phone" class="copy-success-text">已复制 ✓</span>
                          <span v-else>{{ row.customer.phone }}</span>
                          <FluentIcon name="copy" :size="11" class="copy-ic" />
                        </button>
                        <span v-else class="tnum muted-text">未填写电话</span>
                        <span v-if="row.matched" class="match-site-chip" :title="row.matched.address">
                          <FluentIcon name="location" :size="11" />
                          <span>工地：{{ row.matched.address }}</span>
                        </span>
                      </div>
                    </div>
                  </td>

                  <td class="col-type">
                    <div class="type-cell">
                      <span class="type-name-label">{{ typeLabel(row.customer.type) }}</span>
                      <span class="type-ledger-count tnum">{{ row.customer.activeLedgers }} 个送货工地</span>
                    </div>
                  </td>

                  <!-- ERPNext 经典 Indicator 胶囊（圆点 + 文字） -->
                  <td class="col-age">
                    <span class="erp-indicator" :class="row.indicator.cls">
                      <span class="indicator-dot"></span>
                      <span class="indicator-text">{{ row.indicator.text }}</span>
                    </span>
                  </td>

                  <!-- 纯财务等宽数字严格右对齐 -->
                  <td class="col-debt">
                    <span class="row-debt-amt tnum" :class="amountClass(row.customer.totalDebt)">
                      {{ fmtAmount(row.customer.totalDebt) }}
                    </span>
                  </td>

                  <td class="col-since tnum">
                    {{ row.customer.lastDebtDate || '—' }}
                  </td>

                  <td class="col-actions">
                    <button
                      type="button"
                      class="erp-more-btn"
                      aria-label="操作菜单"
                      title="操作菜单"
                      @click.stop="openActionMenu($event, row.customer)"
                    >
                      <FluentIcon name="more-horizontal" :size="15" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- 加载与空状态 -->
            <div v-if="loading && customers.length === 0" class="erp-table-state">
              <FluentIcon name="sync" :size="20" class="spin-icon" />
              <span>正在加载客户档案…</span>
            </div>

            <div v-else-if="pagedRows.length === 0" class="erp-table-state">
              <FluentIcon name="people" :size="32" class="empty-icon" />
              <strong>没有符合当前条件的客户档案</strong>
              <span class="empty-sub">
                {{ customers.length ? '请尝试清除筛选条件或调整左侧的分组选择。' : '当前尚未登记客户档案，点击右上角新建客户。' }}
              </span>
              <button
                v-if="hasActiveFilter"
                type="button"
                class="state-clear-btn"
                @click="clearAllFilters"
              >
                <FluentIcon name="filter-dismiss" :size="13" />
                <span>清除全部筛选条件</span>
              </button>
            </div>
          </div>

          <!-- 分页底栏 -->
          <footer class="erp-table-footer">
            <Pagination
              :total="filtered.length"
              :page="page"
              :page-size="pageSize"
              :compact="true"
              @change="onPageChange"
              @update:page-size="onPageSizeChange"
            />
          </footer>
        </section>
      </main>
    </div>

    <!-- ── 详情抽屉 (Customer Detail Drawer) ── -->
    <CustomerDetailDrawer
      ref="drawerRef"
      :customer="selectedCustomer"
      :loading="dossierLoading"
      :refreshing="dossierRefreshing"
      :ledgers="selectedCustomerLedgers"
      :transactions="selectedCustomerTransactions"
      :prev-customer="prevCustomer"
      :next-customer="nextCustomer"
      @close="closeDrawer"
      @refresh="reloadCurrentCustomerDetails"
      @navigate="navigateCustomer"
      @open-ledger="openLedgerDetail"
      @add-ledger="openProfilePage($event, '?add=1')"
    />

    <!-- 操作菜单 -->
    <Menu ref="actionMenu" :model="customerActionItems" popup class="customer-action-menu">
      <template #item="{ item, props: itemProps }">
        <a v-bind="itemProps.action" class="p-menu-item-link">
          <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="14" class="p-menu-item-icon" />
          <span class="p-menu-item-label">{{ item.label }}</span>
        </a>
      </template>
    </Menu>

    <!-- 快速建档弹窗 -->
    <QuickCustomerDialog
      :visible="quickVisible"
      @created="onQuickCreated"
      @close="quickVisible = false"
    />
  </div>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   ERPNext 风格客户往来管理
   严格遵从 DESIGN/DESIGN.md（Frappe Books、无阴影、信息密集、Token 规范）
   ═══════════════════════════════════════════════════════════════ */

.erp-workspace {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--fui-page-bg);
  color: var(--fui-text-1);
}

.tnum {
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum';
}

/* ── 1. 顶栏 Header ── */
.erp-page-head {
  min-height: 48px;
  padding: 8px 20px;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: none;
}

.head-title-wrap {
  display: flex;
  align-items: baseline;
  gap: 12px;
  min-width: 0;
}

.head-title {
  margin: 0;
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: var(--fui-text-1);
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.head-desc {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  white-space: nowrap;
}

.head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

/* ── 2. ERPNext 双栏布局 Grid ── */
.erp-body-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 16px;
  padding: 12px 20px 16px;
  overflow: hidden;
}

/* ── 左侧侧边栏 Sidebar (Group By) ── */
.erp-sidebar {
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  min-height: 0;
}

/* 待收总揽卡片 */
.sidebar-kpi-card {
  padding: 12px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.kpi-label {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  font-weight: 500;
}

.kpi-warn-icon {
  color: var(--fui-danger-fg);
}

.kpi-amount {
  font-size: var(--fui-fs-display);
  font-weight: 600;
  line-height: 1.2;
  color: var(--fui-danger-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kpi-meta {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  display: flex;
  gap: 6px;
  align-items: baseline;
}

.kpi-meta b {
  color: var(--fui-text-2);
  font-weight: 600;
}

.kpi-sep {
  color: var(--fui-stroke-1);
}

/* 分组群组列表 */
.sidebar-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.group-heading {
  margin: 0;
  padding: 0 8px;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
  letter-spacing: 0.04em;
}

.group-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.side-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-base);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.side-btn:hover {
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.side-btn.is-active {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 600;
}

.side-btn-label {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.side-btn-amt {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.side-btn-count {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  font-weight: 500;
}

.side-btn.is-active .side-btn-count {
  color: var(--fui-brand);
}

/* 账龄圆点指示器 */
.dot-indicator {
  width: 6px;
  height: 6px;
  border-radius: var(--fui-radius-full);
  flex: none;
}
.dot-b1 { background-color: var(--fui-text-disabled); }
.dot-b2 { background-color: var(--fui-warning-fg); }
.dot-b3 { background-color: var(--fui-danger-fg); }
.dot-b4 { background-color: var(--fui-danger-fg); }

.sidebar-clear-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.sidebar-clear-btn:hover {
  background-color: var(--fui-brand-subtle-hover);
}

/* ── 右侧主区域 Main ── */
.erp-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
}

/* 过滤工具条 Filter Bar */
.erp-filter-bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-height: 32px;
}

.filter-search-box {
  width: 360px;
  flex: none;
  display: flex;
}

.filter-search-box :deep(.pm-search-box) {
  width: 100%;
  max-width: none;
}

.filter-spacer {
  flex: 1;
}

.filter-summary-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.summary-text {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  white-space: nowrap;
}

/* ── 表格卡片 List Card ── */
.erp-card-table {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
}

.table-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  outline: none;
}

.erp-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: var(--fui-fs-base);
}

.erp-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--fui-table-header-bg);
  padding: 8px 12px;
  text-align: left;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  border-bottom: 1px solid var(--fui-stroke-2);
  white-space: nowrap;
}

.th-sort-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  padding: 0;
  cursor: pointer;
  font: inherit;
  color: inherit;
}

.th-sort-btn:hover,
.th-sort-btn.is-active {
  color: var(--fui-brand);
}

.th-sort-btn.align-right {
  width: 100%;
  justify-content: flex-end;
}

.sort-icon {
  font-size: var(--fui-fs-xs);
  min-width: 10px;
}

.erp-table td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: middle;
}

.erp-row {
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.erp-row:hover {
  background-color: var(--fui-neutral-hover);
}

.erp-row.is-selected {
  background-color: var(--fui-brand-subtle);
}

.erp-row.is-inactive {
  opacity: 0.65;
}

/* 列宽定义 */
.col-rank {
  width: 44px;
  text-align: center;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-disabled);
}

.col-name {
  width: 28%;
}

.col-type {
  width: 14%;
}

.col-age {
  width: 18%;
}

.col-debt {
  width: 18%;
  text-align: right;
}

.col-since {
  width: 12%;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}

.col-actions {
  width: 60px;
  text-align: center;
}

/* 客户主单元格排版 */
.row-customer-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.row-name-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.row-name-text {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.erp-row:hover .row-name-text {
  color: var(--fui-brand);
}

.row-sub-line {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.phone-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  padding: 2px 4px;
  margin-left: -4px;
  border-radius: var(--fui-radius-sm);
  color: var(--fui-text-2);
  cursor: pointer;
  transition: all 0.12s ease;
}

.phone-copy-btn:hover {
  background: var(--fui-neutral-bg-3);
  color: var(--fui-brand);
}

.copy-ic {
  opacity: 0;
  transition: opacity 0.12s ease;
}

.phone-copy-btn:hover .copy-ic {
  opacity: 1;
}

.copy-success-text {
  color: var(--fui-success-fg);
  font-weight: 500;
}

.match-site-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 类型单元格 */
.type-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.type-name-label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
}

.type-ledger-count {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

/* ── ERPNext 经典 Indicator（圆点 + 浅色胶囊，取代 50 根彩色进度条） ── */
.erp-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
}

.indicator-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--fui-radius-full);
  background-color: currentColor;
  flex: none;
}

.ind-gray {
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
}

.ind-orange {
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.ind-red {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-weight: 600;
}

.ind-green {
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.ind-blue {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.ind-badge-gray {
  display: inline-flex;
  align-items: center;
  padding: 0 4px;
  border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  flex: none;
}

/* 待收欠款金额（纯文字严谨右对齐） */
.row-debt-amt {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  white-space: nowrap;
}

.amt-debt {
  color: var(--fui-danger-fg);
}

.amt-settled {
  color: var(--fui-text-disabled);
  font-weight: 500;
}

.amt-credit {
  color: var(--fui-brand);
}

/* 行操作按钮 */
.erp-more-btn {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  border-radius: var(--fui-radius-sm);
  color: var(--fui-text-3);
  cursor: pointer;
  transition: all 0.12s ease;
}

.erp-more-btn:hover {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-1);
}

/* 状态展示与空状态 */
.erp-table-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 48px 20px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.empty-icon {
  opacity: 0.35;
}

.empty-sub {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-disabled);
}

.state-clear-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: none;
  background: transparent;
  font-size: var(--fui-fs-sm);
  color: var(--fui-brand);
  cursor: pointer;
  border-radius: var(--fui-radius-md);
}

.state-clear-btn:hover {
  background-color: var(--fui-brand-subtle);
}

.spin-icon {
  animation: table-spin 1s linear infinite;
}

@keyframes table-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 底部分页条 */
.erp-table-footer {
  flex: none;
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-table-footer-bg);
}

.erp-table-footer :deep(.pg-bar) {
  border-top: none;
}

/* ── 响应式适配 ── */
@media (max-width: 1080px) {
  .erp-body-grid {
    grid-template-columns: 200px minmax(0, 1fr);
    gap: 12px;
    padding: 10px 16px 12px;
  }
  .col-since {
    display: none;
  }
}

@media (max-width: 860px) {
  .erp-body-grid {
    grid-template-columns: 1fr;
  }
  .erp-sidebar {
    display: none; /* 极窄屏收起侧栏，由顶栏工具条承担 */
  }
  .col-type {
    display: none;
  }
}
</style>
