<script setup lang="ts">
/* ─── 客户往来管理 ────────────────────────────────────────────────────────────
   设计原则：
   1. 遵循 DESIGN/DESIGN.md（Frappe Books 白底工作台、细边框分区、无阴影、--fui-* 语义层）；
   2. 左侧分组栏整合待收总额、账龄分档、账户状态与客户类型，计数与右侧列表严格同口径联动；
   3. 控件行为自解释：点击账龄自动回到欠款视角，切到非欠款状态自动清账龄，已选条件直接以标签呈现在工具栏；
   4. 财务排版：等宽数字（--fui-font-number + tnum）、金额严格右对齐、全列定宽按比例缩放；
   5. 交互：双击行进入客户账本独立页（CustomerLedgersView），行尾直出查看/编辑图标按钮。 */

import { computed, ref, onMounted, onActivated, onDeactivated, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import {
  getCustomers,
  getLedgers,
  setCustomerActive,
} from '../../services/debtService'
import QuickCustomerDialog from '../../components/customer/QuickCustomerDialog.vue'
import SearchBox from '../../components/common/SearchBox.vue'
import FilterTag from '../../components/common/FilterTag.vue'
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
} from '../../types'

const router = useRouter()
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

const STATUS_LABELS: Record<StatusScope, string> = {
  debt: '有欠款',
  all: '全部活跃',
  settled: '已结清',
  credit: '预存结余',
  inactive: '不活跃',
}

const filters = ref<{
  search: string
  bucket: AgingBucketKey | ''
  status: StatusScope
  type: CustomerType | ''
}>({
  search: '',
  bucket: '',
  status: 'debt',
  type: '',
})

const sortKey = ref<SortField>('debt')
const sortDir = ref<SortDir>('desc')
const page = ref(1)
const pageSize = ref(25)
const copiedPhone = ref<string>('')
const searchBoxRef = ref<InstanceType<typeof SearchBox> | null>(null)

// ── 账龄与总体统计计算 ───────────────────────────────────────────────────────
const activeCustomers = computed(() => customers.value.filter((c) => c.status !== 'INACTIVE'))
const debtors = computed(() =>
  activeCustomers.value
    .filter((c) => moneyToCents(c.totalDebt) > 0)
    .map((c) => ({ customer: c, days: daysSince(c.debtSince) })),
)

const totalDebt = computed(() => sumMoney(debtors.value.map((d) => d.customer.totalDebt)))
const totalDebtCents = computed(() => moneyToCents(totalDebt.value))
const debtCustomerCount = computed(() => debtors.value.length)
const activeLedgerCount = computed(() =>
  activeCustomers.value.reduce((sum, c) => sum + c.activeLedgers, 0),
)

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

// 按当前状态与账龄范围过滤后的客户集合，供客户类型统计使用（与右侧列表同口径）
const scopedByStatusAndBucket = computed(() => {
  const { status, bucket } = filters.value
  return customers.value.filter((c) => {
    if (status === 'inactive') {
      if (c.status !== 'INACTIVE') return false
    } else {
      if (c.status === 'INACTIVE') return false
      if (status === 'debt' && moneyToCents(c.totalDebt) <= 0) return false
      if (status === 'settled' && moneyToCents(c.totalDebt) !== 0) return false
      if (status === 'credit' && moneyToCents(c.totalDebt) >= 0) return false
    }
    if (bucket) {
      const b = bucketOf(c.totalDebt, daysSince(c.debtSince))
      if (b?.key !== bucket) return false
    }
    return true
  })
})

// 客户类型分档统计（与当前状态/账龄同口径，避免侧栏数字与右侧表格不符）
const typeCounts = computed(() => {
  const list = scopedByStatusAndBucket.value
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

// ── 状态胶囊 (Indicator) 计算 ────────────────────────────────────────────────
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
    b4: 'ind-severe',
  }
  return {
    text: `${days ?? 0} 天 · ${bk.name}`,
    cls: toneMap[bk.key] || 'ind-orange',
  }
}

// ── 过滤、排序与分页 ─────────────────────────────────────────────────────────
const filtered = computed(() => {
  const q = searchQuery.value
  const { type } = filters.value

  const rows = scopedByStatusAndBucket.value.filter((c) => {
    if (type && c.type !== type) return false
    if (!q) return true
    return directHit(c, q) || !!matchedLedger(c, q)
  })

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
    return dir * (a.totalDebt - b.totalDebt)
  })
})

const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))

function customerSiteSummary(c: Customer, matched: Ledger | null) {
  const list = ledgersByCustomer.value.get(c.id) ?? []
  const active = list.filter((l) => l.status === 'ACTIVE')
  const pool = active.length > 0 ? active : list
  if (matched) {
    return {
      address: matched.address,
      extraCount: Math.max(0, pool.length - 1),
      isMatched: true,
      tooltip: pool.map((l) => l.address).join('\n') || matched.address,
    }
  }
  if (pool.length === 0) {
    return { address: '', extraCount: 0, isMatched: false, tooltip: '' }
  }
  // 优先展示欠款最高（其次最近交易）的送货工地
  const primary = pool.slice().sort((a, b) => {
    const diff = Number(b.total || 0) - Number(a.total || 0)
    if (diff !== 0) return diff
    return (b.lastTx || '').localeCompare(a.lastTx || '')
  })[0]
  return {
    address: primary.address,
    extraCount: Math.max(0, pool.length - 1),
    isMatched: false,
    tooltip: pool.map((l) => l.address).join('\n'),
  }
}

const pagedRows = computed(() => {
  const start = (page.value - 1) * pageSize.value
  const q = searchQuery.value
  return filtered.value.slice(start, start + pageSize.value).map((c, i) => {
    const matched = q && !directHit(c, q) ? matchedLedger(c, q) : null
    return {
      customer: c,
      rank: start + i + 1,
      indicator: customerIndicator(c),
      site: customerSiteSummary(c, matched),
    }
  })
})

const activeBucketInfo = computed(() =>
  filters.value.bucket ? AGING_BUCKETS.find((b) => b.key === filters.value.bucket) ?? null : null,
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
  const next = filters.value.bucket === key ? '' : key
  filters.value.bucket = next
  // 选中账龄分档时若当前处于无欠款状态，自动切回「有欠款」视角，避免必出空表
  if (next && filters.value.status !== 'debt' && filters.value.status !== 'all') {
    filters.value.status = 'debt'
  }
}

function setStatus(st: StatusScope) {
  filters.value.status = st
  // 切换到无欠款状态时清空账龄筛选，避免无效条件组合
  if (st !== 'debt' && st !== 'all') {
    filters.value.bucket = ''
  }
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
  sortDir.value = key === 'name' ? 'asc' : 'desc'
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
  } catch (error) {
    console.error('加载客户与账本列表失败:', error)
    toast.add({ severity: 'error', summary: '加载客户档案失败', detail: errMsg(error), life: 3500 })
  } finally {
    if (showLoading) loading.value = false
  }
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

// ── 新建与行操作 ─────────────────────────────────────────────────────────────
const quickVisible = ref(false)
const actionMenu = ref()
const actionCustomer = ref<Customer | null>(null)

function openQuickCreate() {
  quickVisible.value = true
}

async function onQuickCreated() {
  quickVisible.value = false
  await load(true)
}

function openProfilePage(customer?: Customer, query = '') {
  router.push(`/debt/customer-profile${customer ? `/${customer.id}` : ''}${query}`)
}

function openCustomerLedgers(c: Customer) {
  router.push(`/debt/customer/${c.id}`)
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

function isTypingTarget(target: EventTarget | null) {
  const el = target as HTMLElement | null
  return Boolean(
    el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable),
  )
}

// 快捷键支持：按下 "/" 聚焦搜索框（弹窗打开或正在输入时让位）
function onKeyDown(e: KeyboardEvent) {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
  if (quickVisible.value || isTypingTarget(e.target)) return
  const input = searchBoxRef.value?.$el?.querySelector('input') as HTMLInputElement | null | undefined
  if (!input) return
  e.preventDefault()
  input.focus()
}

let keyListenerBound = false
function bindKeyListener() {
  if (keyListenerBound) return
  window.addEventListener('keydown', onKeyDown)
  keyListenerBound = true
}
function unbindKeyListener() {
  if (!keyListenerBound) return
  window.removeEventListener('keydown', onKeyDown)
  keyListenerBound = false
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

let hasMounted = false
onMounted(async () => {
  bindKeyListener()
  await load()
  hasMounted = true
})

onActivated(() => {
  bindKeyListener()
  if (hasMounted) void load(true)
})

onDeactivated(() => {
  unbindKeyListener()
})

onBeforeUnmount(() => {
  unbindKeyListener()
})

useDataSyncRefresh(['debt-customers', 'debt-ledgers'], () => load(true))
</script>

<template>
  <div class="erp-workspace" role="main" aria-label="客户往来管理">
    <!-- ── 双栏工作区（左侧分组筛选 + 右侧主列表） ── -->
    <div class="erp-body-grid">
      <!-- ── 左侧分组栏 ── -->
      <aside class="erp-sidebar" aria-label="分类与筛选">
        <!-- 待收总额概览 -->
        <section class="sidebar-kpi-card" aria-label="待收欠款总额">
          <div class="kpi-label">待收欠款总额</div>
          <div
            class="kpi-amount tnum"
            :class="{ 'is-clear': totalDebtCents === 0 }"
            :title="fmtAmount(totalDebt)"
          >
            {{ fmtAmount(totalDebt) }}
          </div>
          <div class="kpi-meta">
            <span>欠款 <strong class="tnum">{{ debtCustomerCount }}</strong> 位</span>
            <span class="kpi-sep" aria-hidden="true">·</span>
            <span>活跃工地 <strong class="tnum">{{ activeLedgerCount }}</strong> 个</span>
          </div>
        </section>

        <!-- 账龄分档 -->
        <section class="sidebar-group" aria-label="账龄分档">
          <h2 class="group-heading">账龄分档</h2>
          <div class="group-list">
            <button
              v-for="bk in bucketStats"
              :key="bk.key"
              type="button"
              class="side-btn is-bucket"
              :class="{
                'is-active': filters.bucket === bk.key,
                'is-zero': bk.count === 0 && filters.bucket !== bk.key,
              }"
              :aria-pressed="filters.bucket === bk.key"
              @click="setBucket(bk.key)"
            >
              <span class="bucket-top">
                <span class="dot-indicator" :class="`dot-${bk.key}`" aria-hidden="true"></span>
                <span class="side-btn-label">{{ bk.label }} · {{ bk.name }}</span>
                <span class="side-btn-count tnum">{{ bk.count }}</span>
              </span>
              <span class="bucket-amt tnum">{{ fmtAmount(bk.amount) }}</span>
            </button>
          </div>
        </section>

        <!-- 账户状态 -->
        <section class="sidebar-group" aria-label="账户状态">
          <h2 class="group-heading">账户状态</h2>
          <div class="group-list">
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'debt' }"
              :aria-pressed="filters.status === 'debt'"
              @click="setStatus('debt')"
            >
              <span class="side-btn-label">有欠款</span>
              <span class="side-btn-count tnum">{{ statusCounts.debt }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'all' }"
              :aria-pressed="filters.status === 'all'"
              @click="setStatus('all')"
            >
              <span class="side-btn-label">全部活跃</span>
              <span class="side-btn-count tnum">{{ statusCounts.all }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'settled' }"
              :aria-pressed="filters.status === 'settled'"
              @click="setStatus('settled')"
            >
              <span class="side-btn-label">已结清</span>
              <span class="side-btn-count tnum">{{ statusCounts.settled }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'credit' }"
              :aria-pressed="filters.status === 'credit'"
              @click="setStatus('credit')"
            >
              <span class="side-btn-label">预存结余</span>
              <span class="side-btn-count tnum">{{ statusCounts.credit }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.status === 'inactive' }"
              :aria-pressed="filters.status === 'inactive'"
              @click="setStatus('inactive')"
            >
              <span class="side-btn-label">不活跃</span>
              <span class="side-btn-count tnum">{{ statusCounts.inactive }}</span>
            </button>
          </div>
        </section>

        <!-- 客户类型 -->
        <section class="sidebar-group" aria-label="客户类型">
          <h2 class="group-heading">客户类型</h2>
          <div class="group-list">
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.type === '' }"
              :aria-pressed="filters.type === ''"
              @click="setType('')"
            >
              <span class="side-btn-label">全部类型</span>
              <span class="side-btn-count tnum">{{ typeCounts.all }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.type === 'COMPANY' }"
              :aria-pressed="filters.type === 'COMPANY'"
              @click="setType('COMPANY')"
            >
              <span class="side-btn-label">公司</span>
              <span class="side-btn-count tnum">{{ typeCounts.COMPANY }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.type === 'INDIVIDUAL' }"
              :aria-pressed="filters.type === 'INDIVIDUAL'"
              @click="setType('INDIVIDUAL')"
            >
              <span class="side-btn-label">个人</span>
              <span class="side-btn-count tnum">{{ typeCounts.INDIVIDUAL }}</span>
            </button>
            <button
              type="button"
              class="side-btn"
              :class="{ 'is-active': filters.type === 'RETAIL' }"
              :aria-pressed="filters.type === 'RETAIL'"
              @click="setType('RETAIL')"
            >
              <span class="side-btn-label">零售</span>
              <span class="side-btn-count tnum">{{ typeCounts.RETAIL }}</span>
            </button>
          </div>
        </section>
      </aside>

      <!-- ── 右侧主数据区 ── -->
      <main class="erp-main">
        <!-- 工具筛选栏 -->
        <div class="erp-filter-bar" role="search" aria-label="搜索与当前筛选">
          <div class="filter-left">
            <div class="filter-search-box">
              <SearchBox
                ref="searchBoxRef"
                v-model="filters.search"
                placeholder="搜索客户、电话、工地或收货人"
              />
            </div>

            <FilterTag
              v-if="filters.status !== 'debt'"
              label="状态"
              :value="STATUS_LABELS[filters.status]"
              @clear="setStatus('debt')"
            />
            <FilterTag
              v-if="activeBucketInfo"
              label="账龄"
              :value="`${activeBucketInfo.label} · ${activeBucketInfo.name}`"
              @clear="filters.bucket = ''"
            />
            <FilterTag
              v-if="filters.type"
              label="类型"
              :value="typeLabel(filters.type)"
              @clear="filters.type = ''"
            />

            <button
              v-if="hasActiveFilter"
              type="button"
              class="filter-clear-btn"
              title="重置为默认（有欠款客户）"
              @click="clearAllFilters"
            >
              <FluentIcon name="filter-dismiss" :size="13" />
              <span>重置筛选</span>
            </button>
          </div>

          <div class="filter-actions">
            <Button
              size="small"
              class="fui-btn-primary"
              @click="openQuickCreate"
            >
              <FluentIcon name="add" :size="14" />
              <span>新建客户</span>
            </Button>
          </div>
        </div>

        <!-- 客户档案表格卡片 -->
        <section class="erp-card-table" aria-label="客户档案表格">
          <div class="table-scroll" tabindex="0">
            <table class="erp-table">
              <colgroup>
                <!-- 全列定宽：宽屏时多余空间按比例分摊给各列，避免某一列独占大半画幅 -->
                <col class="col-rank">
                <col class="col-name">
                <col class="col-phone">
                <col class="col-site">
                <col class="col-age">
                <col class="col-debt">
                <col class="col-since">
                <col class="col-actions">
              </colgroup>
              <thead>
                <tr>
                  <th class="col-rank">#</th>
                  <th class="col-name">
                    <button
                      type="button"
                      class="th-sort-btn"
                      :class="{ 'is-active': sortKey === 'name' }"
                      @click="toggleSort('name')"
                    >
                      <span>客户</span>
                      <span class="sort-icon" aria-hidden="true">{{ sortKey === 'name' ? (sortDir === 'desc' ? '↓' : '↑') : '↕' }}</span>
                    </button>
                  </th>
                  <th class="col-phone">联系电话</th>
                  <th class="col-site">送货工地</th>
                  <th class="col-age">
                    <button
                      type="button"
                      class="th-sort-btn"
                      :class="{ 'is-active': sortKey === 'age' }"
                      @click="toggleSort('age')"
                    >
                      <span>账龄状态</span>
                      <span class="sort-icon" aria-hidden="true">{{ sortKey === 'age' ? (sortDir === 'desc' ? '↓' : '↑') : '↕' }}</span>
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
                      <span class="sort-icon" aria-hidden="true">{{ sortKey === 'debt' ? (sortDir === 'desc' ? '↓' : '↑') : '↕' }}</span>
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
                      <span class="sort-icon" aria-hidden="true">{{ sortKey === 'recent' ? (sortDir === 'desc' ? '↓' : '↑') : '↕' }}</span>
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
                  :class="{ 'is-inactive': row.customer.status === 'INACTIVE' }"
                  tabindex="0"
                  @dblclick="openCustomerLedgers(row.customer)"
                  @keydown.enter.prevent="openCustomerLedgers(row.customer)"
                >
                  <td class="col-rank tnum">{{ row.rank }}</td>

                  <td class="col-name">
                    <div class="row-name-line">
                      <span class="row-name-text" :title="row.customer.name">{{ row.customer.name }}</span>
                      <span class="type-tag">{{ typeLabel(row.customer.type) }}</span>
                    </div>
                  </td>

                  <td class="col-phone">
                    <button
                      v-if="row.customer.phone"
                      type="button"
                      class="phone-copy-btn tnum"
                      :class="{ 'is-copied': copiedPhone === row.customer.phone }"
                      title="点击复制电话"
                      @click.stop="copyRowPhone(row.customer.phone)"
                      @dblclick.stop
                    >
                      <span v-if="copiedPhone === row.customer.phone" class="copy-success-text">已复制 ✓</span>
                      <span v-else>{{ row.customer.phone }}</span>
                      <FluentIcon v-if="copiedPhone !== row.customer.phone" name="copy" :size="11" class="copy-ic" />
                    </button>
                    <span v-else class="tnum muted-dash">—</span>
                  </td>

                  <td class="col-site">
                    <div v-if="row.site.address" class="site-cell" :title="row.site.tooltip">
                      <span v-if="row.site.isMatched" class="match-site-chip">
                        <FluentIcon name="location" :size="11" class="match-site-ic" />
                        <span class="site-addr-text">{{ row.site.address }}</span>
                      </span>
                      <span v-else class="site-addr-text">{{ row.site.address }}</span>
                      <span v-if="row.site.extraCount > 0" class="site-extra-badge tnum">+{{ row.site.extraCount }}</span>
                    </div>
                    <span v-else class="muted-dash">—</span>
                  </td>

                  <td class="col-age">
                    <span class="erp-indicator" :class="row.indicator.cls">
                      <span class="indicator-dot" aria-hidden="true"></span>
                      <span class="indicator-text">{{ row.indicator.text }}</span>
                    </span>
                  </td>

                  <td class="col-debt">
                    <span class="row-debt-amt tnum" :class="amountClass(row.customer.totalDebt)">
                      {{ fmtAmount(row.customer.totalDebt) }}
                    </span>
                  </td>

                  <td class="col-since tnum">
                    <span :class="{ 'muted-dash': !row.customer.lastDebtDate }">
                      {{ row.customer.lastDebtDate || '—' }}
                    </span>
                  </td>

                  <td class="col-actions" @click.stop @dblclick.stop>
                    <div class="row-actions">
                      <button
                        v-tooltip.top="'在独立完整页面查看'"
                        type="button"
                        class="row-icon-btn"
                        aria-label="在独立完整页面查看"
                        @click="openCustomerLedgers(row.customer)"
                      >
                        <FluentIcon name="arrow-up-right" :size="15" />
                      </button>
                      <button
                        v-tooltip.top="'编辑客户资料'"
                        type="button"
                        class="row-icon-btn"
                        aria-label="编辑客户资料"
                        @click="openProfilePage(row.customer)"
                      >
                        <FluentIcon name="edit" :size="15" />
                      </button>
                      <button
                        v-tooltip.top="'更多操作'"
                        type="button"
                        class="row-icon-btn"
                        aria-label="更多操作"
                        @click="openActionMenu($event, row.customer)"
                      >
                        <FluentIcon name="more-horizontal" :size="15" />
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- 加载态 -->
            <div v-if="loading && customers.length === 0" class="erp-table-state">
              <FluentIcon name="sync" :size="20" class="spin-icon" />
              <span>正在加载客户档案…</span>
            </div>

            <!-- 空状态：直接提供对应动作，不堆叠说明文字 -->
            <div v-else-if="pagedRows.length === 0" class="erp-table-state">
              <template v-if="customers.length === 0">
                <FluentIcon name="people" :size="32" class="empty-icon" />
                <strong>暂无客户档案</strong>
                <Button size="small" class="fui-btn-primary" @click="openQuickCreate">
                  <FluentIcon name="add" :size="14" />
                  <span>新建客户</span>
                </Button>
              </template>
              <template v-else-if="hasActiveFilter">
                <FluentIcon name="people" :size="32" class="empty-icon" />
                <strong>没有符合条件的客户</strong>
                <button type="button" class="state-clear-btn" @click="clearAllFilters">
                  <FluentIcon name="filter-dismiss" :size="13" />
                  <span>重置筛选</span>
                </button>
              </template>
              <template v-else>
                <FluentIcon name="checkmark-circle" :size="32" class="empty-icon is-ok" />
                <strong>当前没有欠款客户</strong>
                <button type="button" class="state-clear-btn" @click="setStatus('all')">
                  <span>查看全部活跃客户（{{ statusCounts.all }}）</span>
                </button>
              </template>
            </div>
          </div>

          <!-- 分页底栏 -->
          <footer class="erp-table-footer">
            <Pagination
              :total="filtered.length"
              :page="page"
              :page-size="pageSize"
              @change="onPageChange"
              @update:page-size="onPageSizeChange"
            />
          </footer>
        </section>
      </main>
    </div>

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
   客户往来管理
   严格遵循 DESIGN/DESIGN.md（Frappe Books、无阴影、--fui-* 语义层）
   ═══════════════════════════════════════════════════════════════ */

.erp-workspace {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--fui-page-bg);
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum';
}

/* ── 双栏工作区 Grid ── */
.erp-body-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 244px minmax(0, 1fr);
  gap: 16px;
  padding: 12px 20px 16px;
  overflow: hidden;
}

/* ── 左侧分组栏 ── */
.erp-sidebar {
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  min-height: 0;
}

/* 待收总览卡片 */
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
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  font-weight: 500;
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

.kpi-amount.is-clear {
  color: var(--fui-text-1);
}

.kpi-meta {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  display: flex;
  gap: 6px;
  align-items: baseline;
  flex-wrap: wrap;
}

.kpi-meta strong {
  color: var(--fui-text-2);
  font-weight: 600;
}

.kpi-sep {
  color: var(--fui-stroke-1);
}

/* 分组列表 */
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
  min-height: 30px;
  padding: 4px 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.side-btn:hover {
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.side-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

.side-btn.is-active {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 600;
}

.side-btn.is-zero {
  color: var(--fui-text-disabled);
}

/* 账龄分档两行微排版：上行「圆点 + 区间名 + 人数」，下行「缩进对齐金额」 */
.side-btn.is-bucket {
  flex-direction: column;
  align-items: stretch;
  gap: 2px;
  padding: 6px 8px;
}

.bucket-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.bucket-amt {
  padding-left: 12px;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.side-btn.is-active .bucket-amt {
  color: var(--fui-brand);
}

.side-btn.is-zero .bucket-amt {
  color: var(--fui-text-disabled);
}

.side-btn-label {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.side-btn-count {
  flex: none;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  font-weight: 500;
}

.side-btn.is-active .side-btn-count {
  color: var(--fui-brand);
  font-weight: 600;
}

.side-btn.is-zero .side-btn-count {
  color: var(--fui-text-disabled);
}

/* 账龄圆点指示器（b3 逾期 vs b4 严重通过外环拉开梯度） */
.dot-indicator {
  width: 6px;
  height: 6px;
  border-radius: var(--fui-radius-full);
  flex: none;
}

.dot-b1 { background-color: var(--fui-text-disabled); }
.dot-b2 { background-color: var(--fui-warning-fg); }
.dot-b3 { background-color: var(--fui-danger-fg); }
.dot-b4 {
  background-color: var(--fui-danger-fg);
  box-shadow: 0 0 0 2px var(--fui-danger-stroke);
}

/* ── 右侧主数据区 ── */
.erp-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
}

/* 过滤工具条 */
.erp-filter-bar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  min-height: 32px;
}

.filter-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  flex: 1 1 auto;
  min-width: 0;
}

.filter-search-box {
  width: 300px;
  max-width: 100%;
  flex: 0 1 300px;
  display: flex;
}

.filter-search-box :deep(.pm-search-box) {
  width: 100%;
  max-width: none;
}

.filter-clear-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease;
}

.filter-clear-btn:hover {
  background-color: var(--fui-brand-subtle);
}

.filter-clear-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

.filter-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex: none;
}

/* ── 表格卡片 ── */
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
  min-width: 960px;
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

/* 可排序表头：平时隐藏箭头，悬停淡显，当前排序列品牌色实显 */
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
  border-radius: var(--fui-radius-sm);
}

.th-sort-btn:hover,
.th-sort-btn.is-active {
  color: var(--fui-brand);
}

.th-sort-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.th-sort-btn.align-right {
  width: 100%;
  justify-content: flex-end;
}

.sort-icon {
  font-size: var(--fui-fs-xs);
  min-width: 10px;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.th-sort-btn:hover .sort-icon {
  opacity: 0.55;
}

.th-sort-btn.is-active .sort-icon {
  opacity: 1;
}

.erp-table td {
  height: 44px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: middle;
}

.erp-table tbody tr:last-child td {
  border-bottom: none;
}

.erp-row {
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.erp-row:hover {
  background-color: var(--fui-neutral-hover);
}

.erp-row:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

.erp-row.is-inactive .row-name-text,
.erp-row.is-inactive .site-addr-text,
.erp-row.is-inactive .row-debt-amt {
  color: var(--fui-text-3);
}

/* 全列定宽（总计 1040px），宽屏按比例平摊剩余空间，窄屏受 min-width 保护不挤压 */
.col-rank {
  width: 44px;
  text-align: center;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-disabled);
}

.col-name {
  width: 176px;
}

.col-phone {
  width: 128px;
}

.col-site {
  width: 224px;
}

.col-age {
  width: 132px;
}

.col-debt {
  width: 124px;
  text-align: right;
}

.col-since {
  width: 100px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  white-space: nowrap;
}

.col-actions {
  width: 112px;
  text-align: right;
}

.erp-table thead th.col-actions {
  text-align: right;
  padding-right: 16px;
}

.erp-table td.col-actions {
  padding: 6px 12px;
}

/* 客户主单元格排版 */
.row-name-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.row-name-text {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.erp-row:hover .row-name-text {
  color: var(--fui-brand);
}

.type-tag {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  white-space: nowrap;
}

.phone-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  border: none;
  background: transparent;
  padding: 2px 4px;
  margin-left: -4px;
  border-radius: var(--fui-radius-sm);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-base);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.phone-copy-btn:hover {
  background: var(--fui-neutral-bg-3);
  color: var(--fui-brand);
}

.phone-copy-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

.copy-ic {
  opacity: 0;
  flex: none;
  transition: opacity 0.12s ease;
}

.phone-copy-btn:hover .copy-ic,
.phone-copy-btn:focus-visible .copy-ic {
  opacity: 1;
}

.copy-success-text {
  color: var(--fui-success-fg);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
}

.muted-dash {
  color: var(--fui-text-disabled);
}

/* 送货工地列 */
.site-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.site-addr-text {
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.match-site-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: var(--fui-fs-sm);
  min-width: 0;
  overflow: hidden;
}

.match-site-chip .site-addr-text {
  color: var(--fui-brand);
  font-size: var(--fui-fs-sm);
}

.match-site-ic {
  flex: none;
}

.site-extra-badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}

/* ── 状态胶囊（圆点 + 语义细框，区分逾期与严重） ── */
.erp-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid transparent;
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
  border-color: var(--fui-stroke-2);
  color: var(--fui-text-2);
}

.ind-orange {
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
  color: var(--fui-warning-fg);
}

.ind-red {
  background: var(--fui-danger-bg);
  border-color: transparent;
  color: var(--fui-danger-fg);
}

.ind-severe {
  background: var(--fui-danger-bg);
  border-color: var(--fui-danger-stroke);
  color: var(--fui-danger-fg);
  font-weight: 600;
}

.ind-severe .indicator-dot {
  box-shadow: 0 0 0 2px var(--fui-danger-stroke);
}

.ind-green {
  background: var(--fui-success-bg);
  border-color: var(--fui-success-stroke);
  color: var(--fui-success-fg);
}

.ind-blue {
  background: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
  color: var(--fui-brand);
}

/* 待收欠款金额 */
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

/* 行尾图标操作组 */
.row-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.row-icon-btn {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.row-icon-btn:hover {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-brand);
}

.row-icon-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

/* 加载与空状态 */
.erp-table-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 48px 20px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.erp-table-state strong {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
}

.empty-icon {
  opacity: 0.4;
}

.empty-icon.is-ok {
  opacity: 0.85;
  color: var(--fui-success-fg);
}

.state-clear-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-brand);
  cursor: pointer;
  border-radius: var(--fui-radius-md);
  transition: background-color 0.12s ease;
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

/* ── 响应式适配（窄屏不丢筛选与 KPI） ── */
@media (max-width: 1200px) {
  .erp-body-grid {
    grid-template-columns: 220px minmax(0, 1fr);
    gap: 12px;
    padding: 12px 16px 16px;
  }
  .erp-table {
    min-width: 820px;
  }
  .col-since {
    display: none;
  }
}

@media (max-width: 860px) {
  .erp-body-grid {
    grid-template-columns: 1fr;
    overflow-y: auto;
    padding: 12px 16px 16px;
  }
  .erp-sidebar {
    overflow: visible;
    gap: 10px;
  }
  .group-list {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 4px;
  }
  .side-btn,
  .side-btn.is-bucket {
    width: auto;
    border: 1px solid var(--fui-stroke-2);
    background-color: var(--fui-neutral-bg-1);
  }
  .side-btn.is-active,
  .side-btn.is-bucket.is-active {
    border-color: var(--fui-brand-border);
    background-color: var(--fui-brand-subtle);
  }
  .erp-main {
    overflow: visible;
  }
  .erp-card-table {
    min-height: 420px;
  }
  .erp-table {
    min-width: 0;
  }
  .col-site {
    display: none;
  }
}
</style>
