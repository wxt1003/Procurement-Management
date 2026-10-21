<script setup lang="ts">
/* ─── 客户往来管理（表格优先 · 账龄看板） ────────────────────────────────
   版式见 specs/002-inventory/prototypes/customer-view-v1.html。
   顶部四张账龄分档卡既是看板也是筛选器；「待收客户」统计与工具栏的「仅看欠款客户」
   是同一个开关；搜索除了客户姓名 / 电话，还能按工地地址、收货人、收货电话找到客户
   （命中账本时行内标出匹配的工地）。客户详情在右侧抽屉里，抽屉内可上下切换客户。

   配色全部走 fluent-tokens.css 的 --fui-* 语义层。 */

import { computed, ref, onMounted, watch } from 'vue'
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
import FilterBar from '../../components/common/FilterBar.vue'
import SegFilter from '../../components/common/SegFilter.vue'
import FilterToggle from '../../components/common/FilterToggle.vue'
import Pagination from '../../components/layout/Pagination.vue'
import { copyTextToClipboard } from '../../utils/clipboard'
import { errMsg } from '../../utils/errors'
import { moneyToCents, sumMoney } from '../../utils/money'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import {
  AGING_BUCKETS,
  AGING_BAR_CAP_DAYS,
  agingChip,
  barWidth,
  bucketOf,
  daysSince,
  type AgingBucketKey,
} from '../../utils/debtAging'
import type { IconName, IconMenuItem } from '../../components/common/icons'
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
// 全部送货账本：只用来按工地地址 / 收货人检索客户
const allLedgers = ref<Ledger[]>([])
const loading = ref(false)
const customersLoaded = ref(false)

type SortKey = 'debt' | 'age'
type SortDir = 'desc' | 'asc'

const filters = ref<{
  type: CustomerType | ''
  search: string
  bucket: AgingBucketKey | ''
  onlyDebt: boolean
}>({
  type: '',
  search: '',
  bucket: '',
  onlyDebt: false,
})

const sortKey = ref<SortKey>('debt')
const sortDir = ref<SortDir>('desc')
const showInactive = ref(false)
const page = ref(1)
const pageSize = ref(25)

// ── 抽屉与所选客户 ───────────────────────────────────────────────────────────
const selectedCustomer = ref<Customer | null>(null)
const selectedCustomerLedgers = ref<Ledger[]>([])
const selectedCustomerTransactions = ref<DebtTransaction[]>([])
const dossierLoading = ref(false)
const dossierRefreshing = ref(false)
const drawerRef = ref<InstanceType<typeof CustomerDetailDrawer> | null>(null)
// 从行菜单点「打印往来对账单」：抽屉数据到齐后再弹打印预览
let printAfterLoad = false

/* 类型筛选做成分段控件，数量单独作为小字挂在文案右侧，避免选项宽度随数据跳动。 */
const TYPE_OPTIONS = computed(() => [
  { label: '全部', value: '' as const, count: customers.value.length },
  { label: '公司', value: 'COMPANY' as const, count: typeCount.value.COMPANY },
  { label: '个人', value: 'INDIVIDUAL' as const, count: typeCount.value.INDIVIDUAL },
  { label: '零售', value: 'RETAIL' as const, count: typeCount.value.RETAIL },
])

// ── 账龄看板统计 ─────────────────────────────────────────────────────────────
/* 看板只统计活跃的待收客户：不活跃客户即便有余额也不该拉高「本月要催多少」，
   有结余 / 已结清的客户不属于任何账龄档。 */
const debtors = computed(() =>
  customers.value
    .filter((c) => c.status !== 'INACTIVE' && moneyToCents(c.totalDebt) > 0)
    .map((c) => ({ customer: c, days: daysSince(c.debtSince) })),
)

const totalDebt = computed(() => sumMoney(debtors.value.map((d) => d.customer.totalDebt)))
const debtCustomerCount = computed(() => debtors.value.length)
const activeLedgerCount = computed(() => customers.value.reduce((sum, c) => sum + c.activeLedgers, 0))

const typeCount = computed(() => ({
  COMPANY: customers.value.filter((c) => c.type === 'COMPANY').length,
  INDIVIDUAL: customers.value.filter((c) => c.type === 'INDIVIDUAL').length,
  RETAIL: customers.value.filter((c) => c.type === 'RETAIL').length,
}))

const bucketStats = computed(() => {
  const total = totalDebt.value
  return AGING_BUCKETS.map((bucket) => {
    const hit = debtors.value.filter((d) => bucketOf(d.customer.totalDebt, d.days)?.key === bucket.key)
    const amount = sumMoney(hit.map((d) => d.customer.totalDebt))
    return {
      ...bucket,
      count: hit.length,
      amount,
      // 占待收总额的比例：条形与百分比都按金额而非人数，一位大额陈欠比五位小额更该显眼
      pct: total > 0 ? `${((amount / total) * 100).toFixed(1)}%` : '0%',
      width: barWidth(amount, total),
    }
  })
})

// 条形归一化基准：所有待收客户里的最大欠款 / 最长账龄
const maxDebt = computed(() => Math.max(0, ...debtors.value.map((d) => d.customer.totalDebt)))
const maxDays = computed(() =>
  Math.max(0, ...debtors.value.map((d) => Math.min(d.days ?? 0, AGING_BAR_CAP_DAYS))),
)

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
  return ledgersByCustomer.value.get(c.id)?.find((l) =>
    l.address.toLowerCase().includes(q)
    || (l.recipient || '').toLowerCase().includes(q)
    || (l.recipientPhone || '').includes(q),
  ) ?? null
}

// ── 过滤、排序与分页 ─────────────────────────────────────────────────────────
const filtered = computed(() => {
  const q = searchQuery.value
  const rows = customers.value.filter((c) => {
    if (filters.value.type && c.type !== filters.value.type) return false
    if (filters.value.onlyDebt && moneyToCents(c.totalDebt) <= 0) return false
    if (filters.value.bucket) {
      const bucket = bucketOf(c.totalDebt, daysSince(c.debtSince))
      if (bucket?.key !== filters.value.bucket) return false
    }
    if (!q) return true
    return directHit(c, q) || !!matchedLedger(c, q)
  })

  const dir = sortDir.value === 'desc' ? 1 : -1
  return rows.slice().sort((a, b) => {
    if (sortKey.value === 'age') {
      // 无欠款者没有账龄可言，按账龄排序时一律沉底
      const aDebt = moneyToCents(a.totalDebt) > 0
      const bDebt = moneyToCents(b.totalDebt) > 0
      if (aDebt !== bDebt) return aDebt ? -1 : 1
      return dir * ((daysSince(b.debtSince) ?? 0) - (daysSince(a.debtSince) ?? 0))
    }
    return dir * (b.totalDebt - a.totalDebt)
  })
})

const filteredTotal = computed(() => sumMoney(filtered.value.map((c) => c.totalDebt)))
const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))

const pagedRows = computed(() => {
  const start = (page.value - 1) * pageSize.value
  const q = searchQuery.value
  return filtered.value.slice(start, start + pageSize.value).map((c, i) => {
    const days = daysSince(c.debtSince)
    return {
      customer: c,
      // 序号跨页连续：第 2 页第 1 行是 26 而不是 01
      rank: String(start + i + 1).padStart(2, '0'),
      days,
      chip: agingChip(c.totalDebt, days),
      ageWidth: barWidth(Math.min(days ?? 0, AGING_BAR_CAP_DAYS), maxDays.value),
      debtWidth: barWidth(c.totalDebt, maxDebt.value),
      // 姓名 / 电话没命中、是靠工地或收货人找到的，行内标出是哪个工地
      matched: q && !directHit(c, q) ? matchedLedger(c, q) : null,
    }
  })
})

// 抽屉里的上一位 / 下一位：按当前筛选与排序后的整张列表走，不受分页限制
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
  () => !!(filters.value.bucket || filters.value.type || filters.value.onlyDebt || filters.value.search.trim()),
)

const activeFilterText = computed(() => {
  const parts: string[] = []
  if (filters.value.bucket) {
    parts.push(AGING_BUCKETS.find((b) => b.key === filters.value.bucket)?.label ?? '')
  }
  if (filters.value.type) parts.push(typeLabel(filters.value.type))
  if (filters.value.onlyDebt) parts.push('仅欠款')
  const q = filters.value.search.trim()
  if (q) parts.push(`“${q}”`)
  return parts.filter(Boolean).join(' / ')
})

function clearFilters() {
  filters.value.bucket = ''
  filters.value.type = ''
  filters.value.search = ''
  filters.value.onlyDebt = false
}

function toggleBucket(key: AgingBucketKey) {
  filters.value.bucket = filters.value.bucket === key ? '' : key
}

function toggleOnlyDebt() {
  filters.value.onlyDebt = !filters.value.onlyDebt
}

function toggleSort(key: SortKey) {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === 'desc' ? 'asc' : 'desc'
    return
  }
  sortKey.value = key
  sortDir.value = 'desc'
}

function sortArrow(key: SortKey) {
  if (sortKey.value !== key) return ''
  return sortDir.value === 'desc' ? '↓' : '↑'
}

function ariaSort(key: SortKey) {
  if (sortKey.value !== key) return 'none'
  return sortDir.value === 'desc' ? 'descending' : 'ascending'
}

// ── 数据加载 ─────────────────────────────────────────────────────────────────
async function load(silent = false) {
  const showLoading = !silent || !customersLoaded.value
  if (showLoading) loading.value = true
  try {
    const [customerList, ledgerList] = await Promise.all([
      getCustomers({ includeInactive: showInactive.value }),
      getLedgers(),
    ])
    customers.value = customerList
    allLedgers.value = ledgerList
    customersLoaded.value = true

    // 抽屉开着时同步最新数据；客户若已不在列表里（改为不活跃、被过滤掉）则关闭抽屉
    if (selectedCustomer.value) {
      const refreshed = customers.value.find((c) => c.id === selectedCustomer.value!.id)
      selectedCustomer.value = refreshed ?? null
    }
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
    // 加载途中已切到别的客户：丢掉这份结果，免得把上一位的流水填进新客户的抽屉
    if (selectedCustomer.value?.id !== customer.id) return
    selectedCustomerLedgers.value = ledgers

    const flattened = allTxArrays.flat()

    // 按交易日期降序；同日再按 id 降序，保证同一天多笔的先后稳定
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

// 抽屉里切换到上一位 / 下一位：翻过当前页时表格也跟着翻页，选中行始终可见
function navigateCustomer(customer: Customer) {
  const index = filtered.value.findIndex((c) => c.id === customer.id)
  if (index !== -1) page.value = Math.floor(index / pageSize.value) + 1
  openCustomer(customer)
}

async function copyRowPhone(phone: string) {
  try {
    await copyTextToClipboard(phone)
    toast.add({ severity: 'success', summary: '已复制客户电话', detail: phone, life: 1600 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2400 })
  }
}

// ── 新建客户只走快速建档弹窗；编辑资料、加送货地址才进详细建档页 ──────────────────────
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
  // 本页是 keep-alive 的：不先关抽屉，从详细建档页返回时它还开着
  closeDrawer()
  router.push(`/debt/customer-profile${customer ? `/${customer.id}` : ''}${query}`)
}

// ── 路由跳转 ─────────────────────────────────────────────────────────────────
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

// ── 金额与文案辅助 ───────────────────────────────────────────────────────────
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

function typeClass(t: CustomerType) {
  if (t === 'COMPANY') return 'type-company'
  if (t === 'RETAIL') return 'type-retail'
  return 'type-individual'
}

function amountClass(v: number) {
  const cents = moneyToCents(v)
  return {
    'amt-debt': cents > 0,
    'amt-settled': cents === 0,
    'amt-credit': cents < 0,
  }
}

// 筛选条件一变就回到第一页，否则会停在一个已经不存在的页码上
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
  // 支持 URL 参数直达某位客户
  if (route.query.selected) {
    const found = customers.value.find((c) => String(c.id) === String(route.query.selected))
    if (found) openCustomer(found)
  }
})

useDataSyncRefresh(['debt-customers', 'debt-ledgers'], () => load(true))
</script>

<template>
  <div class="customer-workspace" role="main" aria-label="客户档案与往来欠款管理">
    <!-- ── 1. 标题栏与总额 ── -->
    <header class="page-bar" role="region" aria-label="客户往来指标概览">
      <div class="page-heading">
        <h1>客户往来管理</h1>
        <p class="heading-desc">统一管理客户档案、工地送货账本及往来款项流水</p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip" title="活跃客户的待收款项总额">
          <span class="stat-label">待收欠款总额</span>
          <span class="stat-value is-amount tnum">{{ fmtAmount(totalDebt) }}</span>
        </div>

        <div class="stat-divider"></div>

        <button
          type="button"
          class="stat-chip is-secondary is-clickable"
          :class="{ 'is-active': filters.onlyDebt }"
          :aria-pressed="filters.onlyDebt"
          title="点击快速过滤有欠款的客户"
          @click="toggleOnlyDebt"
        >
          <span class="stat-label">待收客户</span>
          <span class="stat-value tnum">{{ debtCustomerCount }}</span>
          <span class="stat-label">位</span>
        </button>

        <div class="stat-chip is-secondary" title="档案库中的客户总数">
          <span class="stat-label">客户总数</span>
          <span class="stat-value tnum">{{ customers.length }}</span>
          <span class="stat-label">位</span>
        </div>

        <div class="stat-chip is-secondary" title="记账中的送货地址账本数">
          <span class="stat-label">送货工地账本</span>
          <span class="stat-value tnum">{{ activeLedgerCount }}</span>
          <span class="stat-label">个</span>
        </div>
      </div>

      <div class="create-actions">
        <Button size="small" class="fui-btn-primary add-btn" @click="openQuickCreate">
          <FluentIcon name="flash" :size="14" />
          <span>新建客户档案</span>
        </Button>
      </div>
    </header>

    <!-- ── 2. 账龄分档看板（既是看板，也是筛选器） ── -->
    <div class="aging-strip" role="group" aria-label="账龄分档筛选">
      <button
        v-for="bk in bucketStats"
        :key="bk.key"
        type="button"
        class="aging-card"
        :class="[`bk-${bk.key}`, { active: filters.bucket === bk.key }]"
        :aria-pressed="filters.bucket === bk.key"
        :title="`${bk.label} · ${bk.count} 位客户 · ${fmtAmount(bk.amount)}（点击筛选）`"
        @click="toggleBucket(bk.key)"
      >
        <span class="aging-card-head">
          <span class="aging-dot"></span>
          <span class="aging-label">{{ bk.label }}</span>
          <span class="aging-name">{{ bk.name }}</span>
          <span class="aging-pct tnum">{{ bk.pct }}</span>
        </span>
        <span class="aging-card-body">
          <span class="aging-amount tnum">{{ fmtAmount(bk.amount) }}</span>
          <span class="aging-count tnum">{{ bk.count }} 位客户</span>
        </span>
        <span class="aging-track">
          <span class="aging-fill" :style="{ width: bk.width }"></span>
        </span>
      </button>
    </div>

    <!-- ── 3. 过滤栏（FilterBar，2026-10-16 全站统一）── -->
    <FilterBar class="customer-fbar" aria-label="客户筛选" :clearable="hasActiveFilter" :clear-title="`清除：${activeFilterText}`" @clear="clearFilters">
      <SegFilter :model-value="filters.type" :options="TYPE_OPTIONS" label="客户类型" @update:model-value="value => (filters.type = value as typeof filters.type)" />
      <!-- 「仅看欠款客户」和顶部「待收客户」统计是同一个开关 -->
      <FilterToggle v-model="filters.onlyDebt" label="仅看欠款客户" title="只看当前有待收欠款余额的客户" />
      <FilterToggle
        :model-value="showInactive" label="显示不活跃" title="打开后一并载入已标记为不活跃的客户档案"
        @update:model-value="value => { showInactive = value; void onInactiveScopeChange() }"
      />
      <span class="customer-filters-summary tnum">
        共 {{ filtered.length }} 位客户 · 合计 {{ fmtAmount(filteredTotal) }}
      </span>
      <template #search>
        <SearchBox v-model="filters.search" placeholder="搜索客户姓名、电话、工地地址或收货人…" />
      </template>
    </FilterBar>

    <!-- ── 4. 客户主表格 + 分页（同一张卡片：页面里只留这一个「面」） ── -->
    <section class="list-card" aria-label="客户档案列表">
      <div class="table-scroll" role="region" aria-label="客户列表" tabindex="0">
        <table class="customer-table">
          <thead>
            <tr>
              <th class="col-rank">#</th>
              <th class="col-name">客户名称 / 联系电话</th>
              <th class="col-type">类型 / 关联工地</th>
              <th class="col-age" :aria-sort="ariaSort('age')">
                <button
                  type="button"
                  class="sort-btn"
                  :class="{ 'is-sorted': sortKey === 'age' }"
                  @click="toggleSort('age')"
                >
                  账龄分档 <span class="sort-arrow">{{ sortArrow('age') }}</span>
                </button>
              </th>
              <th class="col-debt" :aria-sort="ariaSort('debt')">
                <button
                  type="button"
                  class="sort-btn align-right"
                  :class="{ 'is-sorted': sortKey === 'debt' }"
                  @click="toggleSort('debt')"
                >
                  待收欠款 <span class="sort-arrow">{{ sortArrow('debt') }}</span>
                </button>
              </th>
              <th class="col-since">最近赊销</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>

          <tbody>
            <tr
              v-for="row in pagedRows"
              :key="row.customer.id"
              class="customer-row"
              :class="{
                selected: selectedCustomer?.id === row.customer.id,
                inactive: row.customer.status === 'INACTIVE',
              }"
              tabindex="0"
              @click="openCustomer(row.customer)"
              @keydown.enter.prevent="openCustomer(row.customer)"
            >
              <td class="col-rank tnum">{{ row.rank }}</td>

              <td class="col-name">
                <div class="row-name">
                  <span class="row-name-text" :title="row.customer.name">{{ row.customer.name }}</span>
                  <span v-if="row.customer.status === 'INACTIVE'" class="inactive-badge">不活跃</span>
                </div>
                <div class="row-sub">
                  <button
                    v-if="row.customer.phone"
                    type="button"
                    class="row-phone-copy tnum"
                    title="点击复制电话"
                    @click.stop="copyRowPhone(row.customer.phone)"
                  >
                    <span>{{ row.customer.phone }}</span>
                    <FluentIcon name="copy" :size="11" class="copy-icon" />
                  </button>
                  <span v-else class="tnum">未填写电话</span>
                </div>
                <div v-if="row.matched" class="match-tag" :title="row.matched.address">
                  <FluentIcon name="location" :size="11" />
                  <span>匹配工地：{{ row.matched.address }}<template v-if="row.matched.recipient">（{{ row.matched.recipient }}）</template></span>
                </div>
              </td>

              <td class="col-type">
                <span class="type-pill" :class="typeClass(row.customer.type)">
                  {{ typeLabel(row.customer.type) }}
                </span>
                <div class="row-addr tnum">{{ row.customer.activeLedgers }} 个送货地址</div>
              </td>

              <td class="col-age">
                <div class="bar-cell">
                  <span class="age-chip" :class="row.chip.cls">{{ row.chip.text }}</span>
                  <span class="bar-track">
                    <span class="bar-fill" :class="row.chip.cls" :style="{ width: row.ageWidth }"></span>
                  </span>
                </div>
              </td>

              <td class="col-debt">
                <div class="bar-cell debt-cell">
                  <span class="bar-track">
                    <span
                      class="bar-fill align-end"
                      :class="row.chip.cls"
                      :style="{ width: row.debtWidth }"
                    ></span>
                  </span>
                  <span class="row-amount tnum" :class="amountClass(row.customer.totalDebt)">
                    {{ fmtAmount(row.customer.totalDebt) }}
                  </span>
                </div>
              </td>

              <td class="col-since tnum">{{ row.customer.lastDebtDate || '—' }}</td>

              <td class="col-actions">
                <span class="row-actions">
                  <button
                    type="button"
                    class="more-btn view-btn"
                    aria-label="查看客户详情"
                    title="查看客户详情"
                    @click.stop="openCustomer(row.customer)"
                  >
                    <FluentIcon name="eye" :size="15" />
                  </button>
                  <button
                    type="button"
                    class="more-btn"
                    aria-label="更多操作"
                    title="更多操作"
                    @click.stop="openActionMenu($event, row.customer)"
                  >
                    <FluentIcon name="more-horizontal" :size="15" />
                  </button>
                </span>
              </td>
            </tr>
          </tbody>
        </table>

        <!-- 加载 / 空状态 -->
        <div v-if="loading && customers.length === 0" class="table-state">
          <FluentIcon name="sync" :size="20" class="spin" />
          <span>正在加载客户档案…</span>
        </div>

        <div v-else-if="pagedRows.length === 0" class="table-state">
          <FluentIcon name="people" :size="32" class="state-icon" />
          <strong>没有符合当前筛选条件的客户</strong>
          <span class="state-sub">
            {{ customers.length ? '请尝试清除或调整上方的账龄分档、类型或搜索关键词。' : '尚未建立客户档案，点击右上角添加客户。' }}
          </span>
          <button v-if="hasActiveFilter" type="button" class="state-clear" @click="clearFilters">
            <FluentIcon name="filter-dismiss" :size="13" />
            <span>清除全部筛选条件</span>
          </button>
        </div>
      </div>

      <!-- ── 5. 分页 ── -->
      <footer class="table-footer">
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
  </div>

  <!-- ── 客户详情抽屉 ── -->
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

  <!-- 行更多操作菜单 -->
  <Menu ref="actionMenu" :model="customerActionItems" popup class="customer-action-menu">
    <template #item="{ item, props }">
      <a v-bind="props.action" class="p-menu-item-link">
        <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="14" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>

  <!-- 快速建档（唯一的弹窗式新建客户入口） -->
  <QuickCustomerDialog :visible="quickVisible" @created="onQuickCreated" @close="quickVisible = false" />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   客户往来管理 —— 版式见 prototypes/customer-view-v1.html
   本页不自带 --fui-* 定义，统一取自 src/styles/fluent-tokens.css
   ═══════════════════════════════════════════════════════════════ */

/* 画布留白与其余工作台页面一致（0 20px 16px）：标题栏与账龄看板用负外边距
   抵消它回到通栏，工具栏落在画布上，列表则收进唯一一张卡片里。 */
.customer-workspace {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0 20px 16px;
  background-color: var(--fui-page-bg);
  color: var(--fui-text-1);
  -webkit-font-smoothing: antialiased;
  user-select: none;
}

.tnum {
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum';
}

/* ── 1. 顶部通栏标题栏与统计条 ── */
.page-bar {
  min-height: 54px;
  margin: 0 -20px;
  padding: 0 20px;
  background: var(--fui-neutral-bg-1);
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
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  line-height: 1.2;
  white-space: nowrap;
}

.stat-chips {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 12px;
  padding-left: 20px;
  margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  overflow: hidden;
  min-width: 0;
}

.stat-chip {
  display: flex;
  align-items: baseline;
  gap: 6px;
  white-space: nowrap;
  padding: 4px 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  font: inherit;
  color: inherit;
  transition: background-color 0.15s ease;
}
.stat-chip.is-clickable {
  cursor: pointer;
}
.stat-chip.is-clickable:hover {
  background-color: var(--fui-neutral-hover);
}
.stat-chip.is-active,
.stat-chip.is-active:hover {
  background-color: var(--fui-brand-subtle);
}
.stat-chip.is-active .stat-label,
.stat-chip.is-active .stat-value {
  color: var(--fui-brand);
}
.stat-chip:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.stat-label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.stat-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: nowrap;
}

/* 待收总额仍是本页第一指标，只靠语义色和一档字号拉开 */
.stat-value.is-amount {
  font-size: var(--fui-fs-lg);
  color: var(--fui-danger-fg);
}

.stat-divider {
  width: 1px;
  height: 14px;
  background: var(--fui-stroke-2);
  flex-shrink: 0;
}

.create-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.add-btn {
  flex: none;
}

/* ── 2. 账龄分档看板 ── */
.aging-strip {
  flex: none;
  display: flex;
  /* 同样通栏：分档卡自身 20px 内边距，首卡文案与标题栏对齐 */
  margin: 0 -20px;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
}

.aging-card {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
  cursor: pointer;
  border: none;
  border-left: 1px solid var(--fui-stroke-2);
  background: transparent;
  padding: 10px 20px 12px;
  color: inherit;
  font: inherit;
  transition: background-color 0.15s ease;
}
.aging-card:first-child {
  border-left: none;
}
.aging-card:hover {
  background-color: var(--fui-neutral-hover);
}
.aging-card.active {
  background-color: var(--fui-brand-subtle);
}
/* 选中档底部压一道品牌色，和其余三张一眼区分 */
.aging-card.active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: var(--fui-brand);
}
.aging-card:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.aging-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.aging-dot {
  width: 8px;
  height: 8px;
  border-radius: var(--fui-radius-sm);
  flex: none;
  background-color: var(--bk-bar);
}

.aging-label {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  white-space: nowrap;
}

.aging-name {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  white-space: nowrap;
}

/* 该档金额占待收总额的比例 */
.aging-pct {
  margin-left: auto;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
}

.aging-card-body {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.aging-amount {
  font-size: var(--fui-fs-display);
  font-weight: 600;
  line-height: 1.1;
  color: var(--bk-amount, var(--fui-text-1));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.aging-count {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  white-space: nowrap;
}

.aging-track {
  display: block;
  width: 100%;
  height: 4px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-4);
  overflow: hidden;
}

.aging-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background-color: var(--bk-bar);
  transition: width 0.35s cubic-bezier(0.22, 1, 0.36, 1);
}

/* ── 3. 过滤栏：控件样式在 FilterBar / SegFilter / FilterToggle 里，这里只管上下间距和右侧的合计 ── */
.customer-fbar {
  padding: 10px 0;
}

.customer-filters-summary {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  white-space: nowrap;
}

/* 空列表里的「清除全部筛选条件」：和过滤栏的「清除筛选」同一种品牌色文字按钮 */
.state-clear {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  color: var(--fui-brand);
  cursor: pointer;
}
.state-clear:hover {
  background-color: var(--fui-brand-subtle);
}

/* ── 4. 列表卡片 ── */
/* 页面里唯一的「面」：表格与分页共用这一张卡片 */
.list-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
}

.table-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  outline: none;
}
.table-scroll:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.customer-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fui-fs-base);
  /* 定宽布局：各列宽度只由下面的宽度决定，没写宽度的列不会吃掉全部剩余宽度 */
  table-layout: fixed;
}

.customer-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  /* 表头必须不透明，否则行会从它下面透出来 */
  background-color: var(--fui-neutral-bg-2);
  padding: 8px 12px;
  text-align: left;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--fui-text-3);
  border-bottom: 1px solid var(--fui-stroke-2);
  white-space: nowrap;
}

.sort-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: none;
  background: transparent;
  padding: 0;
  cursor: pointer;
  font: inherit;
  letter-spacing: inherit;
  color: inherit;
  border-radius: var(--fui-radius-sm);
}
.sort-btn:hover,
.sort-btn.is-sorted {
  color: var(--fui-brand);
}
.sort-btn.align-right {
  width: 100%;
  justify-content: flex-end;
}
.sort-arrow {
  display: inline-block;
  min-width: 10px;
  color: var(--fui-brand);
}

.col-rank {
  width: 46px;
  text-align: center;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-disabled);
}
.col-name {
  width: 22%;
}
.col-type {
  width: 16%;
}
.col-age {
  width: 21%;
}
.col-debt {
  width: 21%;
  text-align: right;
}
.col-since {
  width: 11%;
  color: var(--fui-text-3);
}
.col-actions {
  /* 定宽：两个图标按钮 + 间距 + 单元格内边距，按百分比在窄窗口下会被挤出列外 */
  width: 84px;
  text-align: center;
}

.customer-row {
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.customer-row:hover {
  background-color: var(--fui-neutral-hover);
}
.customer-row.selected {
  background-color: var(--fui-brand-subtle);
}
.customer-row.inactive {
  opacity: 0.6;
}
.customer-row:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.customer-table td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: middle;
}

.row-name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
  min-width: 0;
}

/* 定宽布局下超长客户名要截断而不是撑破列宽，完整名字留在 title 里 */
.row-name-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.row-sub {
  margin-top: 2px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

/* 电话点一下就复制；复制图标 hover 才浮出来，平时不让这一行变碎 */
.row-phone-copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: -4px;
  padding: 0 4px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  font: inherit;
  cursor: pointer;
}
.row-phone-copy:hover {
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}
.copy-icon {
  opacity: 0;
  transition: opacity 0.12s ease;
}
.row-phone-copy:hover .copy-icon {
  opacity: 1;
}

/* 靠工地地址 / 收货人搜到的客户：标出命中的是哪个工地 */
.match-tag {
  margin-top: 4px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 0 6px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  overflow: hidden;
  white-space: nowrap;
}
.match-tag span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-addr {
  margin-top: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 账龄 / 欠款两列的 chip + 条形 */
.bar-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}
.debt-cell {
  justify-content: flex-end;
}

.bar-track {
  flex: 1;
  min-width: 24px;
  height: 4px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-4);
  overflow: hidden;
}

.bar-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background-color: var(--bk-bar);
  transition: width 0.3s cubic-bezier(0.22, 1, 0.36, 1);
}
.bar-fill.align-end {
  margin-left: auto;
}

.row-amount {
  flex: none;
  min-width: 88px;
  text-align: right;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  white-space: nowrap;
}

.row-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  justify-content: center;
}

.more-btn {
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
  flex: none;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.more-btn:hover {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-1);
}
/* 「查看」默认就用品牌色，和灰色的更多按钮区分开；写在 .more-btn 之后、选择器更具体，才不会被它盖掉 */
.more-btn.view-btn {
  color: var(--fui-brand);
}
.more-btn.view-btn:hover {
  background-color: var(--fui-brand-subtle-hover);
  color: var(--fui-brand-hover);
}
.more-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
}

/* ── 加载与空状态 ── */
.table-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 48px 20px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.state-icon {
  opacity: 0.35;
}

.state-sub {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-disabled);
}

.spin {
  animation: table-spin 1s linear infinite;
}
@keyframes table-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
  .aging-fill,
  .bar-fill {
    transition: none;
  }
}

/* ── 5. 分页（卡片内的页脚条，用 bg-2 与表体分层） ── */
.table-footer {
  flex: none;
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
}
/* 分页条自带上边框，和页脚的边框叠成两道线 */
.table-footer :deep(.pg-bar) {
  border-top: none;
}

/* ── 账龄分档配色：四档由弱到强递进，色值全部来自 --fui-* 语义层 ──
   --bk-bar 同时驱动分档卡的方点/进度条与表格行内的条形，
   保证「卡片是什么颜色，被它筛出来的行就是什么颜色」。 */
.bk-b1 {
  --bk-bar: var(--fui-text-3);
}
.bk-b2 {
  --bk-bar: var(--fui-warning-fg);
}
/* 逾期：介于警示黄与告警红之间的橙 */
.bk-b3 {
  --bk-bar: color-mix(in srgb, var(--fui-warning-fg) 45%, var(--fui-danger-fg));
}
.bk-b4 {
  --bk-bar: var(--fui-danger-fg);
  --bk-amount: var(--fui-danger-fg);
}
.bk-none {
  --bk-bar: var(--fui-stroke-1);
}

/* 表格里的账龄 chip */
.age-chip {
  flex: none;
  display: inline-block;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 2px 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-sm);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.age-chip.bk-b1 {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  border-color: var(--fui-stroke-2);
}
.age-chip.bk-b2 {
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  border-color: var(--fui-warning-stroke);
}
.age-chip.bk-b3 {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  border-color: var(--fui-danger-stroke);
}
.age-chip.bk-b4 {
  background-color: var(--fui-danger-fg);
  color: var(--fui-on-brand);
}
.age-chip.bk-none {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
}

/* ── 类型胶囊与状态标记（跟随 token，暗色下自动翻转） ── */
.type-pill {
  display: inline-flex;
  align-items: center;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid transparent;
}
.type-pill.type-company {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  border-color: var(--fui-brand-border);
}
.type-pill.type-individual {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
  border-color: var(--fui-success-stroke);
}
.type-pill.type-retail {
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  border-color: var(--fui-warning-stroke);
}

.inactive-badge {
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  font-weight: 500;
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-1);
  flex: none;
}

/* ── 金额语义色 ── */
.amt-debt {
  color: var(--fui-danger-fg);
}
.amt-settled {
  color: var(--fui-text-disabled);
}
.amt-credit {
  color: var(--fui-brand);
}

/* ── 响应式 ── */
/* 位宽不够时先丢掉三项次要统计，待收总额与添加按钮始终保留 */
@media (max-width: 1280px) {
  .stat-chip.is-secondary,
  .stat-divider {
    display: none;
  }
}

@media (max-width: 1080px) {
  .aging-strip {
    flex-wrap: wrap;
  }
  .aging-card {
    flex: 1 1 50%;
    border-top: 1px solid var(--fui-stroke-2);
  }
  .col-since {
    display: none;
  }
}

@media (max-width: 860px) {
  .page-bar {
    flex-wrap: wrap;
    padding-top: 10px;
    padding-bottom: 10px;
  }
  .stat-chips {
    padding-left: 0;
    margin-left: 0;
    border-left: none;
  }
  .col-type {
    display: none;
  }
}

/* 画布留白收窄时，两条通栏的负外边距必须同步跟上，否则会露出 10px 的白边 */
@media (max-width: 700px) {
  .customer-workspace {
    padding: 0 10px 10px;
  }
  .page-bar,
  .aging-strip {
    margin: 0 -10px;
  }
  .page-bar {
    padding-left: 10px;
    padding-right: 10px;
  }
  .aging-card {
    padding-left: 10px;
    padding-right: 10px;
  }
}
</style>
