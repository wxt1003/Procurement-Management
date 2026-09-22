<script setup lang="ts">
/* ─── 客户往来管理（重设计 1B：表格优先 · 账龄看板） ────────────────────────
   相较旧版三栏主从，1B 把版面判断权交给账龄：顶部四张分档卡既是看板也是
   筛选器，中部整页可排序表格（账龄 / 待收欠款两列可排序），客户详情改为
   右侧抽屉按需浮出。

   配色不引入设计稿的 modernist 主题，全部走 fluent-tokens.css 的 --fui-*
   语义层 —— 本文件因此不再自带一整套 --fui-* 定义（该文件顶部注释所说的
   「逐个 workspace 摘除」，这次连本页一起摘掉了）。 */

import { computed, ref, onMounted, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import ToggleSwitch from 'primevue/toggleswitch'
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
import CustomerDetailDrawer from '../../components/debt/CustomerDetailDrawer.vue'
import SearchBox from '../../components/common/SearchBox.vue'
import Pagination from '../../components/layout/Pagination.vue'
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

type SortKey = 'debt' | 'age'
type SortDir = 'desc' | 'asc'

const filters = ref<{
  type: CustomerType | ''
  search: string
  bucket: AgingBucketKey | ''
}>({
  type: '',
  search: '',
  bucket: '',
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

/* 类型筛选做成分段控件（与账本工具条 .type-segment 同一套），
   数量不再拼进 label，单独作为小字挂在文案右侧，避免选项宽度随数据跳动。 */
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
      // 条形按「占待收总额的比例」而非客户数，一位大额陈欠比五位小额更该显眼
      width: barWidth(amount, total),
    }
  })
})

// 条形归一化基准：所有待收客户里的最大欠款 / 最长账龄
const maxDebt = computed(() => Math.max(0, ...debtors.value.map((d) => d.customer.totalDebt)))
const maxDays = computed(() =>
  Math.max(0, ...debtors.value.map((d) => Math.min(d.days ?? 0, AGING_BAR_CAP_DAYS))),
)

// ── 过滤、排序与分页 ─────────────────────────────────────────────────────────
const filtered = computed(() => {
  const q = filters.value.search.trim().toLowerCase()
  const rows = customers.value.filter((c) => {
    if (filters.value.type && c.type !== filters.value.type) return false
    if (filters.value.bucket) {
      const bucket = bucketOf(c.totalDebt, daysSince(c.debtSince))
      if (bucket?.key !== filters.value.bucket) return false
    }
    if (!q) return true
    return c.name.toLowerCase().includes(q) || (c.phone || '').includes(q)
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
    }
  })
})

const hasActiveFilter = computed(
  () => !!(filters.value.bucket || filters.value.type || filters.value.search.trim()),
)

const activeFilterText = computed(() => {
  const parts: string[] = []
  if (filters.value.bucket) {
    parts.push(AGING_BUCKETS.find((b) => b.key === filters.value.bucket)?.label ?? '')
  }
  if (filters.value.type) parts.push(typeLabel(filters.value.type))
  const q = filters.value.search.trim()
  if (q) parts.push(`“${q}”`)
  return parts.filter(Boolean).join(' / ')
})

function clearFilters() {
  filters.value.bucket = ''
  filters.value.type = ''
  filters.value.search = ''
}

function toggleBucket(key: AgingBucketKey) {
  filters.value.bucket = filters.value.bucket === key ? '' : key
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
    customers.value = await getCustomers({ includeInactive: showInactive.value })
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
    selectedCustomerLedgers.value = ledgers

    const allTxArrays = await Promise.all(ledgers.map((l) => getLedgerTransactions(l.id)))
    const flattened = allTxArrays.flat()

    // 按交易日期降序；同日再按 id 降序，保证同一天多笔的先后稳定
    flattened.sort((a, b) => {
      const dateA = new Date(`${a.date}T00:00:00`).getTime() || 0
      const dateB = new Date(`${b.date}T00:00:00`).getTime() || 0
      if (dateB !== dateA) return dateB - dateA
      return Number(b.id) - Number(a.id)
    })

    selectedCustomerTransactions.value = flattened
  } catch (error) {
    console.error('加载客户详细账务失败:', error)
    toast.add({ severity: 'error', summary: '加载客户账务失败', detail: errMsg(error), life: 3500 })
  } finally {
    dossierLoading.value = false
    dossierRefreshing.value = false
  }
}

function openCustomer(customer: Customer) {
  selectedCustomer.value = customer
  selectedCustomerLedgers.value = []
  selectedCustomerTransactions.value = []
  loadCustomerDetails(customer)
}

function closeDrawer() {
  selectedCustomer.value = null
}

function reloadCurrentCustomerDetails() {
  if (selectedCustomer.value) loadCustomerDetails(selectedCustomer.value, true)
}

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

async function onSave(
  data: CreateCustomerDto & {
    withLedger: boolean
    address?: string
    recipient?: string
    recipientPhone?: string
  },
) {
  try {
    if (editingCustomer.value) {
      const updated = await updateCustomer(editingCustomer.value.id, {
        type: data.type,
        name: data.name,
        phone: data.phone,
        remark: data.remark,
        priceTier: data.priceTier,
      })
      toast.add({ severity: 'success', summary: '已更新客户资料', detail: updated.name, life: 2000 })
      modalVisible.value = false
      editingCustomer.value = null
      await load()
      const refreshed = customers.value.find((c) => c.id === updated.id)
      if (refreshed) openCustomer(refreshed)
      return
    }

    const created = await createCustomer({
      type: data.type,
      name: data.name,
      phone: data.phone,
      remark: data.remark,
      priceTier: data.priceTier,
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
    if (newCust) openCustomer(newCust)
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
    if (selectedCustomer.value) await loadCustomerDetails(selectedCustomer.value, true)
  } catch (error) {
    toast.add({ severity: 'error', summary: '创建账本失败', detail: errMsg(error), life: 3500 })
  }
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
    label: '在独立完整页面查看',
    icon: 'arrow-up-right',
    command: () => {
      if (actionCustomer.value) openCustomerLedgers(actionCustomer.value)
    },
  },
  { separator: true },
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
        <p class="heading-desc">统一管理客户档案、送货账本及往来款项流水</p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip" title="活跃客户的待收款项总额">
          <span class="stat-label">待收欠款总额</span>
          <span class="stat-value is-amount tnum">{{ fmtAmount(totalDebt) }}</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip is-secondary" title="仍有待收余额的活跃客户">
          <span class="stat-label">待收客户</span>
          <span class="stat-value tnum">{{ debtCustomerCount }}</span>
          <span class="stat-label">位</span>
        </div>

        <div class="stat-chip is-secondary" title="档案库中的客户总数">
          <span class="stat-label">客户总数</span>
          <span class="stat-value tnum">{{ customers.length }}</span>
          <span class="stat-label">位</span>
        </div>

        <div class="stat-chip is-secondary" title="记账中的送货地址账本数">
          <span class="stat-label">活跃账本</span>
          <span class="stat-value tnum">{{ activeLedgerCount }}</span>
          <span class="stat-label">个</span>
        </div>
      </div>

      <Button class="fui-btn-primary add-btn" @click="openAdd">
        <FluentIcon name="person-add" :size="14" />
        <span>添加客户</span>
      </Button>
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

    <!-- ── 3. 检索工具条 ── -->
    <div class="customer-filters">
      <div class="customer-filters-search">
        <SearchBox v-model="filters.search" placeholder="搜索客户姓名或电话…" />
      </div>

      <div class="type-segment" role="radiogroup" aria-label="客户类型筛选">
        <button
          v-for="opt in TYPE_OPTIONS"
          :key="opt.value || 'all'"
          type="button"
          role="radio"
          :aria-checked="filters.type === opt.value"
          :class="{ active: filters.type === opt.value }"
          @click="filters.type = opt.value"
        >
          <span>{{ opt.label }}</span>
          <span class="seg-count tnum">{{ opt.count }}</span>
        </button>
      </div>

      <label class="inactive-switch" title="勾选后一并载入已标记为不活跃的客户档案">
        <ToggleSwitch v-model="showInactive" @change="onInactiveScopeChange" />
        <span>显示不活跃客户</span>
      </label>

      <button v-if="hasActiveFilter" type="button" class="clear-filter-btn" @click="clearFilters">
        <FluentIcon name="filter-dismiss" :size="13" />
        <span>清除筛选 · {{ activeFilterText }}</span>
      </button>

      <span class="customer-filters-summary tnum">
        共 {{ filtered.length }} 位客户 · 合计 {{ fmtAmount(filteredTotal) }}
      </span>
    </div>

    <!-- ── 4. 客户主表格 + 分页（同一张卡片：页面里只留这一个「面」） ── -->
    <section class="list-card" aria-label="客户档案列表">
      <div class="table-scroll" role="region" aria-label="客户列表" tabindex="0">
        <table class="customer-table">
          <thead>
            <tr>
              <th class="col-rank">#</th>
              <th class="col-name">客户</th>
              <th class="col-type">类型 / 地址</th>
              <th class="col-age" :aria-sort="ariaSort('age')">
                <button type="button" class="sort-btn" @click="toggleSort('age')">
                  账龄 <span class="sort-arrow">{{ sortArrow('age') }}</span>
                </button>
              </th>
              <th class="col-debt" :aria-sort="ariaSort('debt')">
                <button type="button" class="sort-btn align-right" @click="toggleSort('debt')">
                  待收欠款 <span class="sort-arrow">{{ sortArrow('debt') }}</span>
                </button>
              </th>
              <th class="col-since">首次欠款</th>
              <th class="col-actions"></th>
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
                <div class="row-phone tnum">{{ row.customer.phone || '未填写电话' }}</div>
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

              <td class="col-since tnum">{{ row.customer.debtSince || '—' }}</td>

              <td class="col-actions">
                <span class="row-actions">
                  <span class="view-link">查看 →</span>
                  <button
                    type="button"
                    class="more-btn"
                    aria-label="更多操作"
                    title="更多操作"
                    @click.stop="openActionMenu($event, row.customer)"
                  >
                    <FluentIcon name="more-horizontal" :size="14" />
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
            {{ customers.length ? '请尝试清除或调整上方的账龄分档、类型或搜索条件。' : '尚未建立客户档案，点击右上角添加客户。' }}
          </span>
          <button v-if="hasActiveFilter" type="button" class="clear-filter-btn" @click="clearFilters">
            <FluentIcon name="filter-dismiss" :size="13" />
            <span>清除筛选</span>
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
    :customer="selectedCustomer"
    :loading="dossierLoading"
    :refreshing="dossierRefreshing"
    :ledgers="selectedCustomerLedgers"
    :transactions="selectedCustomerTransactions"
    @close="closeDrawer"
    @refresh="reloadCurrentCustomerDetails"
    @open-ledger="openLedgerDetail"
    @add-ledger="openAddLedgerForCustomer"
  />

  <!-- 行更多操作菜单 -->
  <Menu ref="actionMenu" :model="customerActionItems" popup class="customer-action-menu">
    <template #item="{ item, props }">
      <a v-bind="props.action" class="p-menu-item-link">
        <FluentIcon v-if="item.icon" :name="item.icon" :size="13" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>

  <!-- 新增 / 编辑客户档案弹窗 -->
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
   客户往来管理 —— 重设计 1B：表格优先 · 账龄看板
   本页不再自带 --fui-* 定义，统一取自 src/styles/fluent-tokens.css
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
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-1);
  -webkit-font-smoothing: antialiased;
  user-select: none;
}

.tnum {
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum';
}

/* ── 1. 顶部通栏标题栏与极简统计条 (对齐 GoodsView / SupplierView / QuoteView) ── */
/* 通栏：抵消 workspace 的左右内边距，横贯整个右侧内容区，不做成卡片 */
.page-bar {
  min-height: 52px;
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

/* 待收总额仍是本页第一指标，但只靠语义色和一档字号拉开，不再做成 28px 巨幅数字 */
.stat-value.is-amount {
  font-size: 15px;
  color: var(--fui-danger-fg);
}

.stat-divider {
  width: 1px;
  height: 14px;
  background: var(--fui-stroke-1);
  flex-shrink: 0;
}

.add-btn {
  flex: none;
}

/* ── 2. 账龄分档看板 ── */
.aging-strip {
  flex: none;
  display: flex;
  /* 同样通栏：分档卡自身 20px 内边距，首卡文案与标题栏对齐。
     上边界由 .page-bar 的 border-bottom 提供，这里再画一条就是双线。 */
  margin: 0 -20px;
  border-bottom: 1px solid var(--fui-stroke-1);
}

.aging-card {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
  text-align: left;
  cursor: pointer;
  border: none;
  border-left: 1px solid var(--fui-stroke-2);
  background: transparent;
  padding: 12px 20px 13px;
  color: inherit;
  font: inherit;
  transition: background-color 0.12s ease;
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
.aging-card:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.aging-card-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.aging-dot {
  width: 9px;
  height: 9px;
  border-radius: 2px;
  flex: none;
  background-color: var(--bk-bar);
}

.aging-label {
  font-size: 13.5px;
  font-weight: 700;
  white-space: nowrap;
}

.aging-name {
  font-size: 11px;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.aging-card-body {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.aging-amount {
  font-size: 21px;
  font-weight: 700;
  line-height: 1;
  color: var(--bk-amount, var(--fui-text-1));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.aging-count {
  font-size: 11px;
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
}

/* ── 3. 工具条 ── */
/* 工具栏不做成卡片，控件直接落在画布上（2026-09-08 全局统一）。
   左右不再自带 20px —— 那是 workspace 的内边距，重复一次就成了 40px。 */
.customer-filters {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 0 12px;
}

.customer-filters-search {
  width: 280px;
  flex: none;
}
.customer-filters-search :deep(.pm-search-box),
.customer-filters-search :deep(.p-inputtext) {
  width: 100% !important;
}

/* 类型分段控件：与 LedgerToolbar 的 .type-segment 保持同一视觉规格，
   外壳 2px 内边距 + 内层按钮圆角，选中项用白底 + 品牌色抬起。 */
.type-segment {
  display: inline-flex;
  flex: none;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-segmented-bg, var(--bg-app, var(--fui-neutral-bg-1)));
}

.type-segment button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  min-width: 44px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.type-segment button:hover {
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}
.type-segment button.active {
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
  box-shadow: var(--fui-shadow-card);
  font-weight: 600;
}
/* 外壳只有 2px 内边距，焦点环用 1px offset 才不会顶出容器边框 */
.type-segment button:focus-visible {
  outline-offset: 1px;
}

.seg-count {
  font-size: 10px;
  font-weight: 500;
  color: var(--fui-text-disabled);
}
.type-segment button.active .seg-count {
  color: var(--fui-brand);
}

.inactive-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--fui-text-3);
  cursor: pointer;
  flex: none;
  white-space: nowrap;
}
.inactive-switch :deep(.p-toggleswitch) {
  width: 30px;
  height: 17px;
}

.clear-filter-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: transparent;
  padding: 4px 8px;
  border-radius: var(--fui-radius-md);
  font-size: 12px;
  color: var(--fui-brand);
  cursor: pointer;
  white-space: nowrap;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.clear-filter-btn:hover {
  background-color: var(--fui-brand-subtle);
}

.customer-filters-summary {
  margin-left: auto;
  font-size: 12px;
  color: var(--fui-text-3);
  white-space: nowrap;
}

/* ── 4. 列表卡片 ── */
/* 页面里唯一的「面」：表格与分页共用这一张卡片，规格与 GoodsView /
   SupplierView / QuoteView 的列表卡一致（stroke-2 描边 + radius-lg + shadow-card）。 */
.list-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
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
  font-size: 13px;
  /* 定宽布局：否则唯一没写 width 的「客户」列会吃掉全部剩余宽度（实测 590px，
     其余列 52–236px）。改成按比例分配，各列宽度只由下面的百分比决定。 */
  table-layout: fixed;
}

.customer-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  /* 表头必须不透明（否则行会从它下面透出来），且要和卡片表体同色 —— 表格
     进卡片后画布色（--bg-app）反而会比表体暗一档，滚动时露出一条灰带。 */
  background-color: var(--fui-neutral-bg-1);
  padding: 8px 12px;
  text-align: left;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--fui-text-3);
  border-bottom: 1px solid var(--fui-stroke-1);
  white-space: nowrap;
}

.sort-btn {
  border: none;
  background: transparent;
  padding: 0;
  cursor: pointer;
  font: inherit;
  letter-spacing: inherit;
  color: inherit;
  border-radius: var(--fui-radius-sm);
}
.sort-btn:hover {
  color: var(--fui-brand);
}
.sort-btn.align-right {
  width: 100%;
  text-align: right;
}
.sort-arrow {
  display: inline-block;
  min-width: 8px;
  color: var(--fui-brand);
}

/* 列宽按比例分配（合计 100%）：序号与操作列按内容收紧，剩下的宽度在
   客户 / 类型 / 账龄 / 待收欠款 / 首次欠款 五列之间摊开。账龄与欠款两列略宽，
   因为它们各自要容纳 chip + 条形。 */
.col-rank {
  width: 4%;
  font-size: 11px;
  font-weight: 700;
  color: var(--fui-text-disabled);
  vertical-align: top;
}
.col-name {
  width: 21%;
}
.col-type {
  width: 15%;
}
.col-age {
  width: 22%;
}
.col-debt {
  width: 20%;
  text-align: right;
}
.col-since {
  width: 10%;
  color: var(--fui-text-3);
}
.col-actions {
  width: 8%;
  text-align: right;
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
  opacity: 0.62;
}
.customer-row:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

/* 横向 12px 对齐全局 DataTable 的 bodyCell padding（src/primevue.ts），
   于是本页首列文字与其余卡片页一样落在「20px 画布 + 1px 描边 + 12px」处。 */
.customer-table td {
  padding: 9px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: top;
}

.row-name {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 14px;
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

.row-phone,
.row-addr {
  margin-top: 3px;
  font-size: 11px;
  color: var(--fui-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 账龄 / 欠款两列的 chip + 条形 */
.bar-cell {
  display: flex;
  align-items: center;
  gap: 9px;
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
}
.bar-fill.align-end {
  margin-left: auto;
}

.row-amount {
  flex: none;
  font-size: 15px;
  font-weight: 700;
  white-space: nowrap;
}

.row-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  justify-content: flex-end;
}

.view-link {
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-brand);
  white-space: nowrap;
}

.more-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  border-radius: var(--fui-radius-sm);
  color: var(--fui-text-disabled);
  cursor: pointer;
  flex: none;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.more-btn:hover {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-1);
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
  padding: 64px 20px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: 13px;
}

.state-icon {
  opacity: 0.35;
}

.state-sub {
  font-size: 12px;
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
}

/* ── 5. 分页（卡片内的页脚条，用 bg-2 与表体分层） ── */
.table-footer {
  flex: none;
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
}

/* ── 账龄分档配色：四档由弱到强递进，色值全部来自 --fui-* 语义层 ──
   --bk-bar 同时驱动分档卡的方点/进度条与表格行内的条形，
   保证「卡片是什么颜色，被它筛出来的行就是什么颜色」。 */
.bk-b1 {
  --bk-bar: var(--fui-stroke-1);
}
.bk-b2 {
  --bk-bar: var(--fui-warning-fg);
}
.bk-b3 {
  --bk-bar: color-mix(in srgb, var(--fui-danger-fg) 62%, var(--fui-neutral-bg-1));
}
.bk-b4 {
  --bk-bar: var(--fui-danger-fg);
  --bk-amount: var(--fui-danger-fg);
}
.bk-none {
  --bk-bar: var(--fui-stroke-1);
}

/* 表格与抽屉共用的账龄 chip 配色 */
.age-chip {
  flex: none;
  display: inline-block;
  font-size: 10px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: var(--fui-radius-sm);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.age-chip.bk-b1 {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
}
.age-chip.bk-b2 {
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}
.age-chip.bk-b3 {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}
.age-chip.bk-b4 {
  background-color: var(--fui-danger-fg);
  color: var(--fui-neutral-bg-1);
}
.age-chip.bk-none {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
}

/* ── 类型胶囊与状态标记（跟随 token，暗色下自动翻转） ── */
.type-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: var(--fui-radius-full);
  font-size: 10px;
  line-height: 16px;
  font-weight: 500;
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
  padding: 1px 6px;
  border-radius: var(--fui-radius-sm);
  font-size: 10px;
  line-height: 15px;
  font-weight: 500;
  background-color: var(--fui-neutral-bg-4);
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
  font-weight: 600;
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
  .customer-filters {
    flex-wrap: wrap;
  }
  .customer-filters-search {
    width: 100%;
  }
  .customer-filters-summary {
    margin-left: 0;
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
