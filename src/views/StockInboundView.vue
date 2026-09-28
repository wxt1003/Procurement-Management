<script setup lang="ts">
/**
 * 采购入库：待审核队列 + 已入库台账。
 *
 * 界面按 specs/002-inventory/prototypes/inbound-review-v2.html 实现（用户逐轮确认过）：
 * 一车货（同一天、同一供应商）一张卡片，按日期分段；实收、批次、入库单价都已预填，
 * 常态下扫一眼直接入库，有出入才动手。
 *
 * 2026-09-23 同时去掉了三样东西：
 * · 驳回——没有「提交」以后，录错了由录入人到进货管理改，改完这里自动更新；
 * · 去向（要货客户）——入库后货进了公共库存，开销售单时并不核对是不是卖给了这个客户，绑了也追不到；
 * · 规格后面的来源标签——备货 / 直发的区别只在差异说明里体现。
 * 看成本并入了「审核采购入库」权限：能审就能看、能改入库单价。
 *
 * 为什么是卡片而不是逐单抽屉：实测 73% 的「车」只有 1 行，每天约 5 车，
 * 为一行开一次抽屉点击成本翻倍。
 *
 * 2026-09-23 原独立的「入库单台账」页并入，页面改名「采购入库」：
 * 「待审核」是入库前的队列，「已入库」是过账后的台账（入库 / 退货 / 红冲三种单据），
 * 退货与红冲都从已入库里发起。旧地址 /inbound-orders 重定向到这里的 ?tab=orders。
 *
 * 2026-09-28 按重做后的原型（卡片流）换版式：页头和过滤栏连成一张，
 * 「待审核车次 / 已入库」是过滤栏里的分段按钮（用户选的，不用标题下的 PageTabs）；
 * 每车卡片自带表头；每行加回「到进货记录修改」。只改界面，业务不变。
 */
import { computed, onDeactivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SearchBox from '../components/common/SearchBox.vue'
import InboundTruckCard from '../components/stock/InboundTruckCard.vue'
import InboundOrderLedger from '../components/stock/InboundOrderLedger.vue'
import {
  approveInbound,
  getInboundOrders,
  getPendingInbound,
  getPendingInboundStats,
} from '../services/stockInboundService'
import { getWarehouses } from '../services/stockService'
import { getStorageLocations } from '../services/settingsService'
import { useAppToast } from '../composables/useAppToast'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useRouteTab } from '../composables/useRouteTab'
import { formatMoney } from '../utils/money'
import { todayIso } from '../utils/date'
import {
  batchStateOf,
  buildApproveLines,
  checkGroup,
  createDraft,
  describeQueueDay,
  lineAmount,
  type InboundLineDraft,
  type InboundReceipt,
} from '../domain/inboundReview'
import type {
  InboundDocType,
  PendingInboundGroup,
  PendingInboundLine,
  PendingInboundStats,
  StockInboundOrder,
  Warehouse,
} from '../types'

const appToast = useAppToast()
const route = useRoute()
const router = useRouter()
const { canApproveInbound, canViewCost } = usePermissions()

const groups = ref<PendingInboundGroup[]>([])
const todayOrders = ref<StockInboundOrder[]>([])
const warehouses = ref<Warehouse[]>([])
const warehouseId = ref(0)
/** 库位字典（设置 → 系统字段管理） */
const locations = ref<string[]>([])
const stats = ref<PendingInboundStats>({
  groupCount: 0, lineCount: 0, pendingQty: 0,
  awaitingPickupLines: 0, legacyLines: 0, cutoverDate: '',
})
const loading = ref(false)
const busyKey = ref('')
const search = ref('')
/** 页签写进地址栏 ?tab=orders（旧地址 /inbound-orders 就是这么重定向的） */
const tab = useRouteTab('/stock-inbound', ['pending', 'orders'] as const, 'pending')
const today = ref(todayIso())

/* ── 已入库（台账）：第一次切过去才挂载、才请求，之后 v-show 保住分页和筛选 ── */
const ledgerMounted = ref(tab.value === 'orders')
const ledgerDocType = ref<InboundDocType>('IN')
/** 输入框里的字 */
const ledgerSearch = ref('')
/** 真正提交给台账的搜索词，只在 SearchBox 发出 search 时更新 */
const ledgerQuery = ref('')
watch(tab, value => { if (value === 'orders') ledgerMounted.value = true })

/** 行内编辑态按 recordId 存，不挂在 groups 上：刷新队列不会把用户录的值冲掉 */
const drafts = reactive<Record<number, InboundLineDraft>>({})
function draftOf(line: PendingInboundLine): InboundLineDraft {
  if (!drafts[line.recordId]) drafts[line.recordId] = createDraft(line)
  return drafts[line.recordId]
}

const collapsed = reactive(new Set<string>())
/**
 * 入库回执，按车（groupKey）存。整车入完后卡片只剩回执，所以要记下日期、供应商，
 * 以及它在队列里原来的位置——不然刚点完入库，卡片就跳到别处去了。
 */
const receipts = reactive<Record<string, InboundReceipt & { date: string; supplierName: string; position: number }>>({})

/* ── 列表：待审的车 + 已经整车入完、只剩回执的车，按日期倒序 ── */
interface QueueEntry {
  key: string
  date: string
  group: PendingInboundGroup
  position: number
}
const entries = computed<QueueEntry[]>(() => {
  const list: QueueEntry[] = groups.value.map((group, index) => ({ key: group.key, date: group.date, group, position: index }))
  for (const [key, receipt] of Object.entries(receipts)) {
    if (list.some(entry => entry.key === key)) continue
    // 原来排在第 i 位；它离开队列后，原来的第 i+1 位补上来成了第 i 位，所以放在它前面
    list.push({
      key,
      date: receipt.date,
      position: receipt.position - 0.5,
      group: { key, date: receipt.date, supplierId: 0, supplierName: receipt.supplierName, lineCount: 0, totalQty: 0, lines: [] },
    })
  }
  return list.sort((a, b) => b.date.localeCompare(a.date) || a.position - b.position)
})
const sections = computed(() => {
  const result: Array<{ date: string; label: string; age: number; entries: QueueEntry[] }> = []
  for (const entry of entries.value) {
    let section = result[result.length - 1]
    if (!section || section.date !== entry.date) {
      const day = describeQueueDay(entry.date, today.value)
      section = { date: entry.date, label: day.label, age: day.age, entries: [] }
      result.push(section)
    }
    section.entries.push(entry)
  }
  return result
})

/* ── 概览 ── */
const allLines = computed(() => groups.value.flatMap(group => group.lines))

const oldestAge = computed(() =>
  groups.value.reduce((max, group) => Math.max(max, describeQueueDay(group.date, today.value).age), 0),
)
const pendingQty = computed(() => allLines.value.reduce((sum, line) => sum + line.remainingQty, 0))
const pendingCost = computed(() => allLines.value.reduce((sum, line) => sum + (lineAmount(draftOf(line)) ?? 0), 0))
const codeCount = computed(() => new Set(allLines.value.map(line => line.code)).size)
const newBatchLines = computed(() =>
  allLines.value.filter(line => batchStateOf(line.batches, draftOf(line).batch).kind === 'new').length,
)
const todayQty = computed(() => todayOrders.value.reduce((sum, order) => sum + order.totalQty, 0))
const allCollapsed = computed(() => groups.value.length > 0 && groups.value.every(group => collapsed.has(group.key)))

/** 各车卡片共用一套列宽，上下对齐；看不到成本时少两列，不能审核时没有末尾的修改列 */
const columns = computed(() => {
  const base = canViewCost.value
    ? '34px minmax(130px, 1fr) 168px 112px 64px 96px minmax(118px, .8fr) 128px 104px'
    : '34px minmax(130px, 1fr) 168px 112px 64px 96px minmax(118px, 1fr)'
  return canApproveInbound.value ? `${base} 32px` : base
})

async function load(silent = false) {
  if (!silent) loading.value = true
  today.value = todayIso()
  try {
    const [list, nextStats, orders, nextLocations] = await Promise.all([
      getPendingInbound({ search: search.value || undefined }),
      getPendingInboundStats(),
      getInboundOrders({ docType: 'IN', approvedDate: today.value }).catch(() => []),
      getStorageLocations(),
    ])
    groups.value = list
    stats.value = nextStats
    todayOrders.value = orders
    locations.value = nextLocations
    // 设置里删掉的库位不能再提交：草稿里选过的清掉，回到沿用批次库位
    for (const draft of Object.values(drafts)) {
      if (draft.location && !nextLocations.includes(draft.location)) draft.location = ''
    }
  } finally {
    loading.value = false
  }
}

async function approve(group: PendingInboundGroup) {
  const withCost = canViewCost.value
  const check = checkGroup(group.lines, draftOf, withCost)
  if (check.blocker) {
    appToast.warn('还不能入库', check.blocker, 3000)
    return
  }
  busyKey.value = group.key
  try {
    const order = await approveInbound({
      warehouseId: warehouseId.value || undefined,
      lines: buildApproveLines(check.selected, draftOf, withCost),
    })
    receipts[group.key] = {
      orderId: order.id,
      orderNo: order.orderNo,
      lineCount: order.itemCount,
      qty: order.totalQty,
      diff: order.diffQty,
      cost: order.totalCost,
      left: group.lines.length - check.selected.length,
      unit: [...new Set(group.lines.map(line => line.unit).filter(Boolean))].length === 1 ? group.lines[0].unit : '',
      date: group.date,
      supplierName: group.supplierName,
      position: groups.value.findIndex(item => item.key === group.key),
    }
    for (const line of check.selected) delete drafts[line.recordId]
    // 这车没勾的行留在队列，下次默认还是勾上
    for (const line of group.lines) if (drafts[line.recordId]) drafts[line.recordId].on = true
    await load(true)
  } catch (err) {
    appToast.error('入库失败', err)
  } finally {
    busyKey.value = ''
  }
}

function toggle(key: string) {
  if (collapsed.has(key)) collapsed.delete(key)
  else collapsed.add(key)
}

function toggleAll() {
  const fold = !allCollapsed.value
  for (const group of groups.value) {
    if (fold) collapsed.add(group.key)
    else collapsed.delete(group.key)
  }
}

function openOrder(orderId: number) {
  void router.push(`/stock-inbound/orders/${orderId}`)
}

/** 录错了到进货管理改（直发打开录入区，备货型打开所属采购单），改完这里自动刷新 */
function editRecord(recordId: number) {
  void router.push({ path: '/purchase', query: { edit: String(recordId) } })
}

function showLedger(docType: InboundDocType = 'IN') {
  ledgerDocType.value = docType
  tab.value = 'orders'
}

/**
 * 带参数过来时切到已入库并打开明细：?doc=RETURN|REVERSAL、?open=<入库单 id>（?tab= 由 useRouteTab 管）。
 * 本页 keepAlive，第二次带参数过来不会再走 onMounted，所以要盯着 query 变化。
 * 只 replace 一次：doc / open 用完就删，同时把 tab 定成 orders——分两次 replace 会互相覆盖。
 */
function consumeQuery() {
  if (route.path !== '/stock-inbound') return
  const { doc, open } = route.query
  if (doc === undefined && open === undefined) return
  let nextTab = route.query.tab
  if (doc === 'IN' || doc === 'RETURN' || doc === 'REVERSAL') {
    ledgerDocType.value = doc
    nextTab = 'orders'
  }
  const id = Number(open)
  if (id > 0) {
    void router.replace({ query: { ...route.query, tab: nextTab, doc: undefined, open: undefined } })
    openOrder(id)
    return
  }
  void router.replace({ query: { ...route.query, tab: nextTab, doc: undefined, open: undefined } })
}
watch(() => route.query, consumeQuery)

function focusFirstNewBatch() {
  const input = document.querySelector<HTMLInputElement>('.fui-inbound-review [data-new-batch]')
  if (input) {
    input.scrollIntoView({ block: 'center', behavior: 'smooth' })
    input.focus()
  }
}

onMounted(async () => {
  consumeQuery()
  warehouses.value = await getWarehouses()
  warehouseId.value = warehouses.value.find(w => w.isDefault)?.id ?? warehouses.value[0]?.id ?? 0
  await load()
})

/**
 * 本页 keepAlive，组件不会销毁，离开时要手动收尾：
 * · 入库回执只是「刚入完、别让卡片跳走」的即时反馈，不清的话已入库的车会一直占着队列；
 * · 抽屉 Teleport 在 body 上，不收起会盖在别的页面上。
 * 行内草稿（drafts）故意保留——录了一半切走再回来，值还在。
 */
onDeactivated(() => {
  for (const key of Object.keys(receipts)) delete receipts[key]
})

useDataSyncRefresh(['purchases', 'stock', 'settings'], async () => { await load(true) })
</script>


<template>
  <div class="fui-inbound-review" :class="{ 'is-ledger': tab === 'orders' }" :style="{ '--ir-cols': columns }">
    <div class="ir-page">
      <!-- 页头 + 过滤栏连成一张：面包屑、标题、待核数、仓库、动作；下面是分段页签与搜索 -->
      <section class="ir-sheet">
        <header class="ir-head">
          <div class="ir-heading">
            <div class="ir-crumb"><span>进销存</span><span>/</span><span>采购入库</span></div>
            <div class="ir-title">
              <h1>采购入库</h1>
              <template v-if="tab === 'pending'">
                <span v-if="allLines.length" class="count-badge tnum">{{ allLines.length }} 行待核</span>
                <label v-if="warehouses.length > 1" class="wh-label">
                  入库到
                  <Select
                    v-model="warehouseId" :options="warehouses" option-label="name" option-value="id"
                    size="small" class="wh-select"
                  />
                </label>
                <span v-else-if="warehouses.length === 1" class="wh-badge" title="只有一个仓库，不用选">
                  <FluentIcon name="box" :size="12" />入库到 {{ warehouses[0].name }}
                </span>
              </template>
            </div>
          </div>
          <span class="spacer" />
          <div v-if="tab === 'pending'" class="ir-actions">
            <Button v-if="groups.length > 0" size="small" severity="secondary" outlined @click="toggleAll">
              <FluentIcon :name="allCollapsed ? 'chevron-down' : 'chevron-up'" :size="14" />
              <span>{{ allCollapsed ? '全部展开' : '全部折叠' }}</span>
            </Button>
            <Button size="small" severity="secondary" outlined @click="showLedger('IN')">
              <FluentIcon name="receipt" :size="14" />
              <span>今日入库单（{{ todayOrders.length }}）</span>
            </Button>
          </div>
        </header>

        <div class="ir-fbar">
          <div class="seg" role="tablist" aria-label="采购入库">
            <button
              type="button" role="tab" class="seg-btn" :class="{ on: tab === 'pending' }"
              :aria-selected="tab === 'pending'" @click="tab = 'pending'"
            >
              <span>待审核车次</span>
              <span v-if="groups.length" class="seg-count tnum">{{ groups.length }}</span>
            </button>
            <button
              type="button" role="tab" class="seg-btn" :class="{ on: tab === 'orders' }"
              :aria-selected="tab === 'orders'" @click="tab = 'orders'"
            >
              <span>已入库</span>
            </button>
          </div>
          <span class="fbar-desc">
            {{ tab === 'pending'
              ? `核对实收、批次${canViewCost ? '和成本' : ''}，入库即计入库存`
              : '已过账的入库单 · 采购退货与红冲从这里发起' }}
          </span>
          <span class="spacer" />
          <!-- 两个页签的搜索各管各的，切过去不串 -->
          <SearchBox
            v-if="tab === 'pending'" key="pending"
            v-model="search" placeholder="搜索编号、供应商..." :debounce="300" @search="load()"
          />
          <SearchBox
            v-else key="orders"
            v-model="ledgerSearch" placeholder="搜索单号、供应商..." :debounce="300"
            @search="ledgerQuery = ledgerSearch"
          />
        </div>
      </section>

      <!-- ── 待审核 ── -->
      <div v-show="tab === 'pending'" class="ir-body">
        <!-- 没有审核权时说明白，而不是给一堆点不动的按钮 -->
        <div v-if="!canApproveInbound" class="notice">
          <FluentIcon name="shield" :size="14" />
          <span>
            你没有「<strong>审核采购入库</strong>」权限，只能查看；单价和金额也不显示。
            需要权限请让管理员在<strong>用户管理</strong>里授予。
          </span>
        </div>

        <!-- 轻量单行指标条：告别花哨大屏仪表盘，回归工作台精密秩序 -->
        <section class="kpi-strip">
          <div class="kpi-unit">
            <span class="lbl">待审车次</span>
            <span class="val"><b class="tnum">{{ groups.length }}</b><small>车</small></span>
            <span class="sub tnum">({{ allLines.length }} 行)</span>
            <span v-if="oldestAge > 0" class="sub warn">积压 {{ oldestAge }} 天</span>
            <span v-else-if="groups.length > 0" class="sub ok">今日到货</span>
          </div>
          <div class="kpi-sep" />
          <div class="kpi-unit">
            <span class="lbl">待验收入库总量</span>
            <span class="val"><b class="tnum">{{ pendingQty.toLocaleString() }}</b><small>片</small></span>
            <span v-if="canViewCost" class="sub tnum">入库成本 ¥{{ formatMoney(pendingCost) }}</span>
            <span v-else class="sub">共 {{ codeCount }} 个编号</span>
          </div>
          <div class="kpi-sep" />
          <button type="button" class="kpi-unit is-btn" title="点击快速定位到新批次输入框" @click="focusFirstNewBatch">
            <span class="lbl">新批次待确认</span>
            <span class="val"><b class="tnum" :class="{ warn: newBatchLines > 0 }">{{ newBatchLines }}</b><small>行</small></span>
            <span class="sub action-hint">{{ newBatchLines ? '点击定位确认' : '已全部对齐' }}</span>
          </button>
          <div class="kpi-sep" />
          <button type="button" class="kpi-unit is-btn" title="点击查看今日已过账入库单台账" @click="showLedger('IN')">
            <span class="lbl">今日已过账</span>
            <span class="val"><b class="tnum">{{ todayOrders.length }}</b><small>单</small></span>
            <span class="sub action-hint">{{ todayQty.toLocaleString() }} 片 · 查看台账 →</span>
          </button>
        </section>

        <div v-if="loading" class="empty">
          <FluentIcon name="sync" :size="22" class="spin" />
          <span>正在加载待审队列...</span>
        </div>

        <!-- 空队列要把「为什么空」说清楚，不解释的话用户只会以为功能坏了 -->
        <div v-else-if="entries.length === 0" class="empty">
          <template v-if="search">
            <FluentIcon name="search" :size="26" />
            <strong>没有匹配的记录</strong>
          </template>
          <template v-else>
            <FluentIcon name="checkmark-circle" :size="32" class="empty-ok" />
            <strong>货都已全部审核入库</strong>
            <span>
              暂无积压的待验货车次<template v-if="todayOrders.length">，今天已累计完成入库 <b class="tnum">{{ todayOrders.length }}</b> 笔</template>。
            </span>
            <!-- 备货型没提货就不会进队列——货还在供应商那儿。这是队列空的最常见原因 -->
            <div v-if="stats.awaitingPickupLines > 0" class="pickup">
              <FluentIcon name="vehicle-truck" :size="18" />
              <div>
                <b>备货型采购单待提货</b>
                <span>还有 <b class="tnum">{{ stats.awaitingPickupLines }}</b> 个编号等提货，登记提货后会自动排进这里</span>
              </div>
              <Button size="small" class="fui-btn-primary" @click="$router.push('/purchase')">去看采购单</Button>
            </div>
            <div class="legacy">
              <template v-if="stats.cutoverDate">
                进销存上线前（{{ stats.cutoverDate }} 之前）的 {{ stats.legacyLines }} 条进货记录是「历史」，不进入库流程。
              </template>
              <template v-else>进销存上线前的存量进货记录是「历史」，不进入库流程。</template>
              库存的起点是盘点建账。
            </div>
          </template>
        </div>

        <template v-else>
          <div v-for="section in sections" :key="section.date" class="section">
            <div class="day">
              <b>{{ section.label }}</b>
              <span v-if="section.age >= 2" class="age">已积压 {{ section.age }} 天</span>
            </div>
            <InboundTruckCard
              v-for="entry in section.entries" :key="entry.key"
              :group="entry.group"
              :draft-of="draftOf"
              :can-approve="canApproveInbound"
              :can-view-cost="canViewCost"
              :collapsed="collapsed.has(entry.key)"
              :busy="busyKey === entry.key"
              :receipt="receipts[entry.key] ?? null"
              :locations="locations"
              @toggle="toggle(entry.key)"
              @approve="approve(entry.group)"
              @open-order="openOrder"
              @edit-record="editRecord"
            />
          </div>
        </template>

        <p v-if="canApproveInbound && groups.length > 0" class="footnote">
          <span>实收、批次、单价都已预填，常态下扫一眼直接入库</span>
          <span><kbd>Enter</kbd> 下一行</span>
          <span><kbd>Ctrl</kbd>+<kbd>Enter</kbd> 入库这一车</span>
        </p>
      </div>

      <!-- ── 已入库 ── -->
      <InboundOrderLedger
        v-if="ledgerMounted" v-show="tab === 'orders'"
        v-model:doc-type="ledgerDocType"
        :search="ledgerQuery"
        @open-order="openOrder"
        @go-pending="tab = 'pending'"
      />
    </div>
  </div>
</template>

<style scoped>
/* 待审核整页滚动（指标卡随队列一起滚走）；已入库是固定高度，台账在自己的表格里滚 */
.fui-inbound-review {
  flex: 1; min-height: 0;
  overflow-y: auto;
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}
.fui-inbound-review.is-ledger { overflow: hidden; display: flex; flex-direction: column; }
.ir-page {
  max-width: 1280px; margin: 0 auto; padding: 16px 20px 20px;
  display: flex; flex-direction: column; gap: 14px;
}
.is-ledger .ir-page { flex: 1; min-height: 0; width: 100%; }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.spacer { flex: 1; }

/* ── 页头 + 过滤栏：一张，只有最外层圆角 ── */
.ir-sheet {
  flex-shrink: 0;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg, 8px);
  box-shadow: var(--fui-shadow-subtle);
}
.ir-head { display: flex; align-items: center; gap: 16px; padding: 12px 18px; flex-wrap: wrap; }
.ir-heading { min-width: 0; }
.ir-crumb { display: flex; gap: 6px; font-size: 11.5px; color: var(--fui-text-3); margin-bottom: 2px; }
.ir-title { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ir-title h1 { margin: 0; font-size: 17px; font-weight: 700; color: var(--fui-text-1); letter-spacing: -.2px; }
.count-badge {
  padding: 1px 8px; border-radius: 9999px;
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2);
  font-size: 11.5px; font-weight: 600; color: var(--fui-text-3);
}
.wh-badge {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 2px 8px; border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2);
  font-size: 11.5px; font-weight: 500; color: var(--fui-text-2);
}
.wh-label { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--fui-text-3); white-space: nowrap; }
.wh-select { width: 160px; }
.ir-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }

.ir-fbar {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  padding: 8px 18px; border-top: 1px solid var(--fui-stroke-2);
}
.fbar-desc { font-size: 11.5px; color: var(--fui-text-3); white-space: nowrap; }
/* 分段页签：待审核车次 / 已入库 */
.seg {
  display: inline-flex; gap: 2px; padding: 2px;
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2); border-radius: 6px;
}
.seg-btn {
  display: inline-flex; align-items: center; gap: 6px;
  height: 26px; padding: 0 11px; border: none; border-radius: 4px;
  background: transparent; color: var(--fui-text-3);
  font-family: inherit; font-size: 12.5px; cursor: pointer;
  transition: background-color .12s ease, color .12s ease;
}
.seg-btn:hover { color: var(--fui-text-1); }
.seg-btn.on { background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font-weight: 600; box-shadow: var(--fui-shadow-subtle); cursor: default; }
.seg-btn:focus-visible { outline: 2px solid var(--fui-stroke-focus-2, var(--fui-brand)); outline-offset: -2px; }
.seg-count {
  min-width: 18px; padding: 0 5px; border-radius: 9999px;
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: 11px; text-align: center;
}
.seg-btn.on .seg-count { background: var(--fui-brand-subtle); color: var(--fui-brand); font-weight: 600; }

/* ── 待审核 ── */
.ir-body { display: flex; flex-direction: column; gap: 12px; }
.notice {
  display: flex; align-items: flex-start; gap: 8px;
  padding: 9px 14px; border-radius: var(--fui-radius-lg, 8px);
  border: 1px solid var(--fui-danger-stroke); background: var(--fui-danger-bg); color: var(--fui-danger-fg);
  font-size: 12.5px; line-height: 1.6;
}

/* 指标条：单行紧凑轻量，告别大屏方块，回归工作台精密秩序 */
.kpi-strip {
  display: flex; align-items: center; gap: 18px;
  padding: 8px 16px; flex-wrap: wrap;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.02);
}
.kpi-unit {
  display: flex; align-items: baseline; gap: 6px;
  font-size: 12px; color: var(--fui-text-2);
}
.kpi-unit.is-btn {
  border: none; background: transparent; padding: 2px 6px; margin: -2px -6px;
  border-radius: var(--fui-radius-sm, 4px); font-family: inherit; cursor: pointer;
  transition: background-color .12s ease;
}
.kpi-unit.is-btn:hover { background-color: var(--fui-neutral-hover); }
.kpi-unit .lbl { font-size: 11.5px; color: var(--fui-text-3); }
.kpi-unit .val { font-size: 13.5px; font-weight: 600; color: var(--fui-text-1); display: inline-flex; align-items: baseline; gap: 2px; }
.kpi-unit .val b { font-family: var(--fui-font-number); font-weight: 600; font-size: 14px; }
.kpi-unit .val small { font-size: 11px; font-weight: 400; color: var(--fui-text-3); margin-left: 1px; }
.kpi-unit .val .warn { color: var(--fui-warning-fg); }
.kpi-unit .sub { font-size: 11px; color: var(--fui-text-3); }
.kpi-unit .sub.warn { color: var(--fui-warning-fg); font-weight: 500; }
.kpi-unit .sub.ok { color: var(--fui-success-fg); }
.kpi-unit .action-hint { color: var(--fui-brand); }
.kpi-sep { width: 1px; height: 16px; background-color: var(--fui-stroke-2); flex-shrink: 0; }

/* 按到货日期分段 */
.section { display: flex; flex-direction: column; gap: 10px; }
.day { display: flex; align-items: center; gap: 10px; margin-top: 4px; font-size: 12px; color: var(--fui-text-3); }
.day b { color: var(--fui-text-1); font-weight: 600; }
.day::after { content: ''; flex: 1; height: 1px; background: var(--fui-stroke-2); }
.age {
  padding: 1px 6px; border-radius: 3px;
  background: var(--fui-warning-bg); color: var(--fui-warning-fg);
  font-size: 11px; font-weight: 600;
}

/* ── 空状态 ── */
.empty {
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 44px 24px 36px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg, 8px);
  color: var(--fui-text-3); font-size: 12.5px; text-align: center;
}
.empty strong { margin-top: 4px; font-size: 15px; font-weight: 600; color: var(--fui-text-1); }
.empty b { color: var(--fui-text-1); }
.empty-ok { color: var(--fui-success-fg); }
.pickup {
  display: inline-flex; align-items: center; gap: 12px; margin-top: 16px;
  padding: 10px 14px; border-radius: 6px; text-align: left;
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2); color: var(--fui-text-3);
}
.pickup > div { display: flex; flex-direction: column; gap: 1px; font-size: 11.5px; }
.pickup > div > b { font-size: 12.5px; }
.legacy { max-width: 560px; margin-top: 12px; font-size: 11.5px; line-height: 1.7; }

.footnote {
  display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
  margin: 0; font-size: 11.5px; color: var(--fui-text-3);
}
kbd {
  display: inline-block; min-width: 18px; height: 18px; padding: 0 5px; line-height: 16px;
  border: 1px solid var(--fui-stroke-1); border-bottom-width: 2px; border-radius: 4px;
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font-family: var(--fui-font-number); font-size: 10.5px; text-align: center;
}

.spin { animation: review-spin 1s linear infinite; }
@keyframes review-spin { to { transform: rotate(360deg); } }

@media (max-width: 1100px) {
  .kpis { grid-template-columns: repeat(2, 1fr); }
}
</style>
