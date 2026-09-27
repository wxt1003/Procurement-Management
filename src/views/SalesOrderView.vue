<script setup lang="ts">
/**
 * 销售出库单列表。**进销存闭环的出口**——货从这里离开库存。
 *
 * 状态流 DRAFT → POSTED / VOID。已过账的单不可改也不可删：库存已经动了，
 * 错了只能开销售退货单或红冲（M4）。作废只能作废还没过账的草稿。
 *
 * 草稿列里看不到单号是对的——号在过账那一刻才分配，这样废弃的草稿
 * 不会在 XSCKD 号段里留坑。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SearchBox from '../components/common/SearchBox.vue'
import PageTabs, { type PageTab } from '../components/layout/PageTabs.vue'
import Pagination from '../components/layout/Pagination.vue'
import SalesOrderFormModal from '../components/sales/SalesOrderFormModal.vue'
import SalesReturnModal from '../components/sales/SalesReturnModal.vue'
import ReversalConfirmModal from '../components/common/ReversalConfirmModal.vue'
import {
  deleteSalesOrder,
  getSalesOrder,
  getSalesOrdersPaged,
  getSalesStats,
  postSalesOrder,
  previewSalesReversal,
  reverseSalesOrder,
  voidSalesOrder,
} from '../services/salesService'
import { createDebtTransaction } from '../services/debtService'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useRouteTab } from '../composables/useRouteTab'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { formatMoney } from '../utils/money'
import type {
  SalesDocType,
  SalesOrder,
  SalesOrderFilters,
  SalesOrderStatus,
  SalesReversalPreview,
  SalesStats,
} from '../types'

const appToast = useAppToast()
const { confirm, confirmDanger } = useConfirmDialog()
const { canCreateOutbound, canApproveInbound, has } = usePermissions()

const route = useRoute()
const router = useRouter()

const modalVisible = ref(false)
const editingOrder = ref<SalesOrder | null>(null)
const busyId = ref(0)
/** 从待入库队列「谁要的货」跳过来时带的账本 id，用完即清 */
const prefillLedgerId = ref(0)

const returnVisible = ref(false)
/** 退货按地址开。从某张销售单点「退货」进来时预选它的地址，从页签入口进来为 0 */
const returnLedgerId = ref(0)
const reversalVisible = ref(false)
const reversalPreview = ref<SalesReversalPreview | null>(null)
const reversalBusy = ref(false)

const canReverse = computed(() => has('stock.reverse'))
const stats = ref<SalesStats>({ monthOrders: 0, monthQty: 0, monthAmountCents: 0, draftCount: 0 })

const {
  rows: orders,
  total,
  page,
  pageSize,
  loading,
  filters,
  resultFrom,
  resultTo,
  reload,
  applyFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<SalesOrder, SalesOrderFilters>({
  defaultFilters: () => ({ search: '', status: undefined, docType: 'OUT' }),
  defaultPageSize: 25,
  load: params => getSalesOrdersPaged(params),
})

/**
 * 三种单据分页签而不是混在一张表里。
 * 混着列会让「本月出库」这类口径当场失真——退货是负的，红冲根本不该计。
 */
const DOC_TABS: Array<{ value: SalesDocType; label: string; icon: string; desc: string }> = [
  { value: 'OUT', label: '销售出库单', icon: 'cart', desc: '开单 → 过账扣库存' },
  { value: 'RETURN', label: '销售退货单', icon: 'arrow-undo', desc: '货出去过又退回来 · 计入销售统计（负数）' },
  { value: 'REVERSAL', label: '红冲记录', icon: 'dismiss-circle', desc: '整单作废的更正 · 不计入销售统计' },
]

const activeDocType = computed(() => (filters.value.docType ?? 'OUT') as SalesDocType)
const activeTab = computed(() => DOC_TABS.find(tab => tab.value === activeDocType.value) ?? DOC_TABS[0])

/*
 * 页签 = 单据类型，写进地址栏 ?tab=return|reversal（出库单是默认页签，不写）。
 * 首次（immediate）只对齐筛选条件，不单独拉一次数据——onMounted 会统一加载。
 */
type DocTabKey = 'out' | 'return' | 'reversal'
const tab = useRouteTab('/sales-orders', ['out', 'return', 'reversal'] as const, 'out')
let tabSynced = false
watch(tab, (value) => {
  const docType = value.toUpperCase() as SalesDocType
  if (filters.value.docType === docType) { tabSynced = true; return }
  filters.value.docType = docType
  if (tabSynced) void applyFilters()
  tabSynced = true
}, { immediate: true })

/** 单据类型由页签决定，不算筛选条件；重置时保留当前页签 */
const hasFilters = computed(() => Boolean(filters.value.search || filters.value.status))
function resetFilters() {
  filters.value = { search: '', status: undefined, docType: filters.value.docType }
  void applyFilters()
}

/** 只有出库单标待过账草稿数；退货与红冲是历史单据，不标数 */
const docTabs = computed<PageTab<DocTabKey>[]>(() => DOC_TABS.map(item => ({
  value: item.value.toLowerCase() as DocTabKey,
  label: item.label,
  count: item.value === 'OUT' ? stats.value.draftCount : undefined,
  tone: 'warn' as const,
})))

const statusOptions = [
  { label: '全部状态', value: undefined as SalesOrderStatus | undefined },
  { label: '草稿', value: 'DRAFT' as const },
  { label: '已过账', value: 'POSTED' as const },
  { label: '已作废', value: 'VOID' as const },
]

const STATUS_LABEL: Record<SalesOrderStatus, string> = {
  DRAFT: '草稿', POSTED: '已过账', VOID: '已作废',
}
const STATUS_TONE: Record<SalesOrderStatus, string> = {
  DRAFT: 'draft', POSTED: 'done', VOID: 'reject',
}

const monthAmount = computed(() => stats.value.monthAmountCents / 100)

async function refreshAll(silent = false) {
  await Promise.all([reload({ silent }), refreshStats()])
}

async function refreshStats() {
  stats.value = await getSalesStats()
}

function openCreate(ledgerId = 0) {
  editingOrder.value = null
  prefillLedgerId.value = ledgerId
  modalVisible.value = true
}

/**
 * 待入库队列跳过来时带 ?ledgerId=N，直接开一张预填好客户+地址的草稿。
 * 处理完把 query 清掉——否则刷新页面会再弹一次。
 */
function consumeLedgerQuery() {
  const raw = Number(route.query.ledgerId)
  if (!Number.isFinite(raw) || raw <= 0) return
  openCreate(raw)
  void router.replace({ path: '/sales-orders' })
}

async function openEdit(order: SalesOrder) {
  // 已过账的单也用同一个弹窗打开，只是整张表单只读
  editingOrder.value = await getSalesOrder(order.id)
  modalVisible.value = true
}

/**
 * 过账前把影响讲清楚：一旦过账就扣库存，且不可撤销。
 * 确认框里列出行数与金额，比事后发现库存被扣了要好。
 */
function confirmPost(order: SalesOrder) {
  const isReturn = order.docType === 'RETURN'
  confirmDanger({
    header: isReturn ? '过账退货单' : '过账销售单',
    message:
      `确认过账这张单？\n\n`
      + `${order.customerName} · ${order.address}\n`
      + `${order.itemCount} 行明细，数量 ${order.totalQty}，金额 ¥${formatMoney(order.totalCents / 100)}。\n\n`
      + (isReturn
        ? '过账后库存回补，并分配正式单号（XSTHD），不可撤销。'
        : '过账后直接扣减库存，并分配正式单号，不可撤销——如需更正只能开销售退货单或红冲。'),
    acceptLabel: '确认过账',
    onAccept: async () => {
      busyId.value = order.id
      try {
        const result = await postSalesOrder(order.id)
        if (result.negativeLines.length > 0) {
          // 「警告放行」策略下会走到这里。不能静默——库存已经是负的了
          appToast.warn(
            `已过账 ${result.order.orderNo}，但库存转负`,
            result.negativeLines
              .map(line => `${line.code}/${line.colorCode} 结存 ${line.balanceQty}`)
              .join('；'),
            6000,
          )
        } else {
          appToast.success(
            isReturn ? '退货已过账，库存已回补' : '已过账出库',
            `${result.order.orderNo} · ${order.itemCount} 行`, 3000,
          )
        }
        await refreshAll()
        // 出库问「记欠款」，退货问「冲减欠款」——方向相反，不能共用一个弹窗。
        // M4 时共用过，结果退货反而给客户加了欠款（生产库 debt_transactions #447）
        if (isReturn) askOffsetDebt(result.order)
        else askRecordDebt(result.order)
      } catch (err) {
        appToast.error('过账失败', err)
      } finally {
        busyId.value = 0
      }
    },
  })
}

/**
 * 过账后问一句要不要同时记欠款。
 *
 * **预填 + 人工确认，不自动写账**（见 plan §D 与 tasks T3.10）。出库和欠款
 * 是两件事：赊销要记账，现结不记，只有人知道是哪种。自动写会让现结的单
 * 平白多出一笔欠款，而欠款账是要拿去跟客户对账的，错一笔就得人工翻。
 *
 * 走的是地址账本的常规接口，不碰每日流水——那边有整数分、单事务原子性和
 * 日 revision 并发控制，绕过去迟早出事。
 */
function askRecordDebt(order: SalesOrder) {
  if (!order.ledgerId || order.totalCents <= 0) return
  confirm.require({
    header: '同时记一笔欠款？',
    message:
      `${order.customerName} · ${order.address}\n\n`
      + `单号 ${order.orderNo}，金额 ¥${formatMoney(order.totalCents / 100)}。\n\n`
      + '客户当场结清的话选「不记」，出库单已经开好了，不影响库存。',
    icon: 'pi pi-question-circle',
    acceptLabel: '记入欠款',
    rejectLabel: '不记',
    accept: async () => {
      try {
        await createDebtTransaction({
          ledgerId: order.ledgerId,
          type: 'DEBT',
          amount: order.totalCents / 100,
          date: order.date,
          orderNo: order.orderNo,
          remark: '',
        })
        appToast.success('已记入欠款', `${order.customerName} ¥${formatMoney(order.totalCents / 100)}`, 3000)
      } catch (err) {
        // 记账失败不影响已经过账的出库单，说清楚就行，别让人以为库存也回滚了
        appToast.error('欠款未记入（出库单已过账，不受影响）', err)
      }
    },
  })
}

/**
 * 退货过账后问一句要不要同时冲减这个地址的欠款。
 *
 * 和出库那边一样**预填 + 人工确认，不自动写账**：货退回来了，钱可能是冲欠款，
 * 也可能是当场退现金，只有人知道。
 *
 * 记法沿用外部进销存留下的约定（欠款账本里已有 19 笔 XSTHD）：
 * **类型「欠款」、金额为负、单号填退货单号**。
 */
function askOffsetDebt(order: SalesOrder) {
  if (!order.ledgerId || order.totalCents <= 0) return
  const amount = order.totalCents / 100
  confirm.require({
    header: '同时冲减这个地址的欠款？',
    message:
      `${order.customerName} · ${order.address}\n\n`
      + `退货单 ${order.orderNo}，退款 ¥${formatMoney(amount)}。\n\n`
      + `冲减后这个地址的欠款减少 ¥${formatMoney(amount)}。`
      + '如果已经当场退了现金，选「不冲减」。',
    icon: 'pi pi-question-circle',
    acceptLabel: '冲减欠款',
    rejectLabel: '不冲减',
    accept: async () => {
      try {
        await createDebtTransaction({
          ledgerId: order.ledgerId,
          type: 'DEBT',
          amount: -amount,
          date: order.date,
          orderNo: order.orderNo,
          remark: order.reason ? `退货：${order.reason}` : '退货',
        })
        appToast.success('已冲减欠款', `${order.customerName} −¥${formatMoney(amount)}`, 3000)
      } catch (err) {
        // 记账失败不影响已经过账的退货单，说清楚就行；已归档的账本会走到这里
        appToast.error('欠款未冲减（退货单已过账，库存不受影响）', err)
      }
    },
  })
}

function confirmVoid(order: SalesOrder) {
  confirmDanger({
    header: '作废销售单',
    message: `确认作废这张草稿（${order.customerName} · ${order.address}）？作废后不能再过账。`,
    acceptLabel: '作废',
    onAccept: async () => {
      try {
        await voidSalesOrder(order.id)
        appToast.info('已作废', order.customerName, 2000)
        await refreshAll()
      } catch (err) {
        appToast.error('作废失败', err)
      }
    },
  })
}

function confirmDelete(order: SalesOrder) {
  confirmDanger({
    message: `确认删除这张空草稿（${order.customerName || '未选客户'}）？`,
    onAccept: async () => {
      try {
        await deleteSalesOrder(order.id)
        appToast.info('已删除', order.customerName, 2000)
        await refreshAll()
      } catch (err) {
        appToast.error('删除失败', err)
      }
    },
  })
}

async function onSaved() {
  modalVisible.value = false
  await refreshAll()
}

/* ── 退货 ───────────────────────────────────────────────────── */

/** 行上的「退货」只是快捷方式：打开的是同一个按地址退货的界面，地址预选好 */
function openReturn(order?: SalesOrder) {
  returnLedgerId.value = order?.ledgerId ?? 0
  returnVisible.value = true
}

async function onReturnSaved() {
  returnVisible.value = false
  // 存的是退货草稿，不是出库单——直接切到退货页签，否则用户会以为没存上
  filters.value.docType = 'RETURN'
  await Promise.all([applyFilters(), refreshStats()])
}

/* ── 红冲 ───────────────────────────────────────────────────── */

/**
 * 先预检再确认。预检会把回补量和关联欠款查出来，
 * 也会在「已退过货 / 已红冲过」这类情形直接抛错——那时就不该弹确认框。
 */
async function openReversal(order: SalesOrder) {
  try {
    reversalPreview.value = await previewSalesReversal(order.id)
    reversalVisible.value = true
  } catch (err) {
    appToast.error('不能红冲这张单', err)
  }
}

async function doReverse(payload: { reason: string; remark: string }) {
  const preview = reversalPreview.value
  if (!preview) return
  reversalBusy.value = true
  try {
    const result = await reverseSalesOrder(preview.order.id, payload)
    reversalVisible.value = false
    appToast.success(
      '已红冲',
      `${preview.order.orderNo} → ${result.reversal.orderNo}，库存已回补`
      + (preview.linkedDebts.length > 0
        ? `。关联的 ${preview.linkedDebts.length} 笔欠款需要你到「地址账本」手工处理`
        : ''),
      preview.linkedDebts.length > 0 ? 8000 : 4000,
    )
    await refreshAll()
  } catch (err) {
    appToast.error('红冲失败', err)
  } finally {
    reversalBusy.value = false
  }
}

onMounted(async () => {
  await refreshAll()
  consumeLedgerQuery()
})

// 本页 keepAlive，第二次从待入库队列跳过来不会再走 onMounted，
// 所以要盯着 query 变化——否则「开单」按钮只在首次点击时有反应
watch(() => route.query.ledgerId, () => consumeLedgerQuery())
useDataSyncRefresh(['stock'], async () => { await refreshAll(true) })
</script>

<template>
  <div class="fui-sales-workspace">
    <header class="page-bar">
      <div class="page-bar-row">
        <div class="page-heading">
          <h1>销售业务</h1>
          <p class="heading-desc">{{ activeTab.desc }}</p>
        </div>
        <div class="stat-chips">
          <div class="stat-chip">
            <span class="stat-label">本月出库</span>
            <span class="stat-value tnum">{{ stats.monthOrders }}</span>
            <span class="stat-unit">单</span>
          </div>
          <div class="stat-chip">
            <span class="stat-label">本月数量</span>
            <span class="stat-value tnum">{{ stats.monthQty }}</span>
          </div>
          <div class="stat-chip">
            <span class="stat-label">本月金额</span>
            <span class="stat-value tnum">¥{{ formatMoney(monthAmount) }}</span>
          </div>
          <div class="stat-chip">
            <span class="stat-label">待过账草稿</span>
            <span class="stat-value tnum" :class="{ 'is-warn': stats.draftCount > 0 }">{{ stats.draftCount }}</span>
          </div>
        </div>
        <div class="page-actions">
          <Button size="small" severity="secondary" outlined @click="$router.push('/stock')">
            <FluentIcon name="box" :size="14" />
            <span>库存台账</span>
          </Button>
          <Button
            v-if="activeDocType === 'OUT'"
            size="small" class="fui-btn-primary" @click="openCreate()"
          >
            <FluentIcon name="add" :size="14" />
            <span>新建销售单</span>
          </Button>
          <!-- 退货按地址开，入口在这里；销售单行上的「退货」只是预选好地址的快捷方式 -->
          <Button
            v-if="activeDocType === 'RETURN'"
            size="small" class="fui-btn-primary"
            :disabled="!canApproveInbound"
            :title="canApproveInbound ? '选地址，列出这个工地卖出过的货，填退多少即可' : '需要「审核采购入库」权限——退货会让库存回补'"
            @click="openReturn()"
          >
            <FluentIcon name="add" :size="14" />
            <span>新建退货单</span>
          </Button>
        </div>
      </div>
      <!-- 三种单据分页签。混在一张表里会让统计口径当场失真 -->
      <PageTabs v-model="tab" :tabs="docTabs" aria-label="销售单据类型" />
    </header>

    <div class="fui-toolbar-row">
      <section class="fui-filter-card">
        <SearchBox
          v-model="filters.search"
          placeholder="搜索单号 / 客户 / 地址 / 商品编号..."
          :debounce="300" @search="applyFilters"
        />
        <Select
          v-model="filters.status" :options="statusOptions"
          option-label="label" option-value="value"
          placeholder="全部状态" class="fui-narrow-select" @change="applyFilters"
        />
        <button v-if="hasFilters" type="button" class="clear-filter-btn" @click="resetFilters">
          <FluentIcon name="filter-dismiss" :size="13" />
          <span>重置筛选</span>
        </button>
      </section>

    </div>

    <section class="fui-list-card">
      <header class="fui-list-header">
        <div>
          <h2 class="fui-header-title">{{ activeTab.label }}</h2>
          <p class="fui-header-subtitle">
            双击行查看明细 ·
            {{ activeDocType === 'REVERSAL'
              ? '红冲记录只读，不可再更正'
              : '已过账的单只读' }}
          </p>
        </div>
        <span class="fui-count-display">
          显示 <strong>{{ resultFrom }} - {{ resultTo }}</strong> / {{ total }} 张
        </span>
      </header>

      <div class="fui-table-scroll">
        <div v-if="loading" class="fui-empty-state">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载...</span>
        </div>

        <div v-else-if="orders.length === 0" class="fui-empty-state">
          <FluentIcon :name="activeTab.icon" :size="32" />
          <template v-if="activeDocType === 'OUT'">
            <strong>暂无销售单</strong>
            <span>开一张单把货发出去，过账后库存自动扣减</span>
            <Button size="small" class="fui-btn-primary mt-2" @click="openCreate()">
              <FluentIcon name="add" :size="14" />
              <span>新建销售单</span>
            </Button>
          </template>
          <template v-else-if="activeDocType === 'RETURN'">
            <strong>还没有退货单</strong>
            <span>退货按地址开：选好客户和地址，就会列出这个工地卖出过的货，填退多少即可</span>
            <Button
              size="small" class="fui-btn-primary mt-2"
              :disabled="!canApproveInbound" @click="openReturn()"
            >
              <FluentIcon name="add" :size="14" />
              <span>新建退货单</span>
            </Button>
          </template>
          <template v-else>
            <strong>还没有红冲记录</strong>
            <span>红冲用于整单作废开错的单。到「销售出库单」页签，对着要作废的那张单操作</span>
          </template>
        </div>

        <table v-else class="fui-sales-table">
          <thead>
            <tr>
              <th style="width: 168px">单号</th>
              <th style="width: 96px">日期</th>
              <th style="width: 130px">客户</th>
              <th>送货地址</th>
              <th v-if="activeDocType !== 'OUT'" style="width: 200px">{{ activeDocType === 'RETURN' ? '涉及原单 / 原因' : '原单 / 原因' }}</th>
              <th class="num" style="width: 64px">行数</th>
              <th class="num" style="width: 90px">数量</th>
              <th class="num" style="width: 110px">金额</th>
              <th class="ctr" style="width: 86px">状态</th>
              <th style="width: 92px">制单人</th>
              <th class="ctr" style="width: 232px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="order in orders" :key="order.id" @dblclick="openEdit(order)">
              <td class="strong tnum">
                <span v-if="order.orderNo">{{ order.orderNo }}</span>
                <span v-else class="no-number" title="草稿不占单号，过账时才分配">未分配</span>
              </td>
              <td class="tnum muted">{{ order.date }}</td>
              <td class="strong">{{ order.customerName || '—' }}</td>
              <td class="muted ellipsis" :title="order.address">{{ order.address || '—' }}</td>
              <td v-if="activeDocType !== 'OUT'" class="ellipsis">
                <!-- 按地址退货跨多张原单：只列第一张，其余折成「等 N 张」，悬停看全部 -->
                <span
                  v-if="order.docType === 'RETURN'"
                  class="tnum src-no" :title="order.returnSourceNos.join('、')"
                >
                  {{ order.returnSourceNos[0] || '—' }}<template v-if="order.returnSourceNos.length > 1"> 等 {{ order.returnSourceNos.length }} 张</template>
                </span>
                <span v-else class="tnum src-no">{{ order.sourceOrderNo || '—' }}</span>
                <span v-if="order.reason" class="src-reason">{{ order.reason }}</span>
              </td>
              <td class="num">{{ order.itemCount }}</td>
              <td class="num" :class="{ 'is-back': activeDocType !== 'OUT' }">
                {{ activeDocType === 'OUT' ? '' : '+' }}{{ order.totalQty }}
              </td>
              <td class="num strong">
                {{ activeDocType === 'RETURN' ? '−' : '' }}¥{{ formatMoney(order.totalCents / 100) }}
              </td>
              <td class="ctr">
                <span v-if="order.reversedById > 0" class="pill pill--reject" :title="`被 ${order.reversedByNo} 红冲`">
                  已红冲
                </span>
                <span v-else class="pill" :class="`pill--${STATUS_TONE[order.status]}`">
                  {{ STATUS_LABEL[order.status] }}
                </span>
              </td>
              <td class="muted">{{ order.createdByName || '—' }}</td>
              <td class="ctr">
                <div class="fui-row-actions">
                  <Button text size="small" @click.stop="openEdit(order)">
                    <!-- 只有出库单草稿能改；退货草稿带着分摊记录，要改就删了重开 -->
                    <FluentIcon :name="order.status === 'DRAFT' && order.docType === 'OUT' ? 'edit' : 'eye'" :size="13" />
                    <span>{{ order.status === 'DRAFT' && order.docType === 'OUT' ? '编辑' : '查看' }}</span>
                  </Button>
                  <Button
                    v-if="order.status === 'DRAFT'"
                    text size="small"
                    :disabled="!canCreateOutbound || busyId === order.id || order.itemCount === 0"
                    :title="canCreateOutbound ? '过账后直接扣减库存' : '需要「开销售出库单」权限'"
                    @click.stop="confirmPost(order)"
                  >
                    <FluentIcon
                      :name="busyId === order.id ? 'sync' : 'checkmark'"
                      :size="13" :class="{ spin: busyId === order.id }"
                    />
                    <span>过账</span>
                  </Button>
                  <Button
                    v-if="order.status === 'DRAFT'"
                    text size="small" severity="danger"
                    @click.stop="order.itemCount > 0 ? confirmVoid(order) : confirmDelete(order)"
                  >
                    <FluentIcon :name="order.itemCount > 0 ? 'dismiss' : 'delete'" :size="13" />
                    <span>{{ order.itemCount > 0 ? '作废' : '删除' }}</span>
                  </Button>

                  <!-- 退货与红冲只对「已过账、未被红冲」的出库单开放。
                       tooltip 里写清怎么选：这是原型定的那条一句话规则 -->
                  <Button
                    v-if="activeDocType === 'OUT' && order.status === 'POSTED' && order.reversedById === 0"
                    text size="small"
                    :disabled="!canApproveInbound"
                    :title="canApproveInbound
                      ? '货真的出去过又回来了 → 退货。可部分退、可多次退，计入销售统计'
                      : '需要「审核采购入库」权限——退货会让库存回补'"
                    @click.stop="openReturn(order)"
                  >
                    <FluentIcon name="arrow-undo" :size="13" />
                    <span>退货</span>
                  </Button>
                  <Button
                    v-if="activeDocType === 'OUT' && order.status === 'POSTED' && order.reversedById === 0"
                    text size="small" severity="danger"
                    :disabled="!canReverse"
                    :title="canReverse
                      ? '这张单从头到尾就是个错误 → 红冲。只能整单冲，原单从此永久只读'
                      : '需要「红冲单据」权限'"
                    @click.stop="openReversal(order)"
                  >
                    <FluentIcon name="dismiss-circle" :size="13" />
                    <span>红冲</span>
                  </Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="fui-pagination-wrap">
        <Pagination
          :total="total" :page="page" :page-size="pageSize"
          @change="onPageChange" @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>
  </div>

  <SalesOrderFormModal
    :visible="modalVisible"
    :editing="editingOrder"
    :prefill-ledger-id="prefillLedgerId"
    @saved="onSaved"
    @close="modalVisible = false"
  />

  <SalesReturnModal
    :visible="returnVisible"
    :prefill-ledger-id="returnLedgerId"
    @saved="onReturnSaved"
    @close="returnVisible = false"
  />

  <ReversalConfirmModal
    v-if="reversalPreview"
    :visible="reversalVisible"
    kind="sales"
    :order-no="reversalPreview.order.orderNo"
    :party-name="reversalPreview.order.customerName"
    :stock-lines="reversalPreview.stockLines"
    :linked-debts="reversalPreview.linkedDebts"
    :busy="reversalBusy"
    @confirm="doReverse"
    @close="reversalVisible = false"
  />
</template>

<style scoped>
.fui-sales-workspace {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; gap: 14px;
  padding: 0 20px 24px; overflow: hidden;
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

/* 页头：第一行标题 / 指标 / 动作，第二行页签（PageTabs），页签下划线压在页头底边上 */
.page-bar {
  margin: 0 -20px; padding: 6px 20px 0;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex; flex-direction: column;
  flex: 0 0 auto;
}
.page-bar-row { display: flex; align-items: center; gap: 16px; min-height: 46px; }
.page-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.page-heading { display: flex; flex-direction: column; justify-content: center; gap: 2px; }
.page-heading h1 {
  margin: 0; font-size: 16px; font-weight: 600; color: var(--fui-text-1);
  line-height: 1.25; letter-spacing: -0.2px; white-space: nowrap;
}
.heading-desc { margin: 0; font-size: 11.5px; color: var(--fui-text-3); white-space: nowrap; }

.stat-chips {
  flex: 1 1 auto; display: flex; align-items: center; gap: 18px;
  padding-left: 20px; margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  font-size: 12.5px; overflow: hidden; min-width: 0;
}
.stat-chip { display: flex; align-items: baseline; gap: 4px; white-space: nowrap; }
.stat-label { font-size: 11.5px; font-weight: 500; color: var(--fui-text-3); }
.stat-unit { font-size: 11px; color: var(--fui-text-3); }
.stat-value {
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
  font-size: 13px; font-weight: 700; color: var(--fui-text-1);
}
.stat-value.is-warn { color: var(--fui-warning-fg); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }

.fui-toolbar-row { display: flex; align-items: center; gap: 12px; flex-shrink: 0; }
.fui-filter-card { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.fui-narrow-select { width: 140px; flex-shrink: 0; }

.clear-filter-btn {
  display: inline-flex; align-items: center; gap: 5px;
  border: none; background: transparent; padding: 4px 8px;
  border-radius: var(--fui-radius-md); font-family: inherit;
  font-size: 12px; color: var(--fui-brand); cursor: pointer; white-space: nowrap;
}
.clear-filter-btn:hover { background-color: var(--fui-brand-subtle); }

.fui-list-card {
  flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-subtle);
}
.fui-list-header {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 10px 16px; border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2); flex-shrink: 0;
}
.fui-header-title { margin: 0; color: var(--fui-text-1); font-size: 13px; font-weight: 600; line-height: 18px; }
.fui-header-subtitle { margin: 0; color: var(--fui-text-3); font-size: 11px; line-height: 14px; }
.fui-count-display {
  color: var(--fui-text-3); font-size: 12px;
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.fui-count-display strong { color: var(--fui-text-1); font-weight: 600; }

.fui-table-scroll { flex: 1; min-height: 0; overflow: auto; }

.fui-sales-table { width: 100%; border-collapse: collapse; font-size: 13px; table-layout: fixed; }
.fui-sales-table thead th {
  position: sticky; top: 0; z-index: 2; padding: 7px 12px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.fui-sales-table tbody td { padding: 6px 12px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.fui-sales-table tbody tr { cursor: pointer; transition: background-color 0.12s ease; }
.fui-sales-table tbody tr:hover { background-color: var(--fui-neutral-hover); }
.fui-sales-table .num, .fui-sales-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.fui-sales-table .ctr, .fui-sales-table th.ctr { text-align: center; }
.fui-sales-table .muted { color: var(--fui-text-3); }
.fui-sales-table .strong { font-weight: 600; color: var(--fui-text-1); }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.no-number { color: var(--fui-text-3); font-weight: 400; font-style: italic; }
.fui-sales-table .is-back { color: var(--fui-success-fg); }
.src-no { font-size: 12px; color: var(--fui-text-2); }
.src-reason {
  margin-left: 6px; padding: 1px 6px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: 10.5px; white-space: nowrap;
}

.fui-row-actions { display: flex; align-items: center; justify-content: center; gap: 2px; }
.fui-row-actions :deep(.p-button) { height: 26px; padding: 0 7px; font-size: 11px; }

.pill {
  display: inline-flex; align-items: center; height: 19px; padding: 0 8px;
  border-radius: var(--fui-radius-circular, 9999px);
  font-size: 11px; font-weight: 600; white-space: nowrap;
  border: 1px solid transparent;
}
.pill--draft { background: var(--fui-neutral-bg-3); color: var(--fui-text-3); border-color: var(--fui-stroke-2); }
.pill--done { background: var(--fui-success-bg); color: var(--fui-success-fg); border-color: var(--fui-success-stroke); }
.pill--reject { background: var(--fui-danger-bg); color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }

.fui-empty-state {
  min-height: 260px; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 8px;
  color: var(--fui-text-3); font-size: 13px;
}
.fui-empty-state strong { color: var(--fui-text-1); font-size: 14px; }

.fui-pagination-wrap {
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  padding: 6px 12px; display: flex; justify-content: flex-end;
}

.dark .page-bar,
.dark .fui-list-card,
.dark .fui-list-header,
.dark .fui-pagination-wrap { background-color: var(--fui-neutral-bg-2); border-color: var(--fui-stroke-2); }
.dark .fui-sales-table thead th { background-color: var(--fui-neutral-bg-2); }

@media (max-width: 1050px) {
  .fui-sales-workspace { overflow-y: auto; }
  .stat-chips { display: none; }
  .fui-list-card { min-height: 520px; }
}
</style>
