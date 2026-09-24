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
 */
import { computed, onDeactivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SearchBox from '../components/common/SearchBox.vue'
import InboundTruckCard from '../components/stock/InboundTruckCard.vue'
import InboundOrderLedger from '../components/stock/InboundOrderLedger.vue'
import InboundOrderDrawer from '../components/stock/InboundOrderDrawer.vue'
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
const tab = ref<'pending' | 'orders'>('pending')
const today = ref(todayIso())

/* ── 已入库（台账）：第一次切过去才挂载、才请求，之后 v-show 保住分页和筛选 ── */
const ledgerMounted = ref(false)
const ledgerDocType = ref<InboundDocType>('IN')
/** 输入框里的字 */
const ledgerSearch = ref('')
/** 真正提交给台账的搜索词，只在 SearchBox 发出 search 时更新 */
const ledgerQuery = ref('')
watch(tab, value => { if (value === 'orders') ledgerMounted.value = true })

/** 明细抽屉，待审核的入库回执和已入库台账共用 */
const drawerOrderId = ref<number | null>(null)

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

/** 表头和各卡片共用一套列宽；看不到成本时少两列 */
const columns = computed(() => canViewCost.value
  ? '34px minmax(130px, 1fr) 168px 112px 60px 96px minmax(118px, .8fr) 128px 104px'
  : '34px minmax(130px, 1fr) 168px 112px 60px 96px minmax(118px, 1fr)')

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
  drawerOrderId.value = orderId
}

function showLedger(docType: InboundDocType = 'IN') {
  ledgerDocType.value = docType
  tab.value = 'orders'
}

/**
 * 带参数过来时切页签 / 打开明细：?tab=orders、?doc=RETURN|REVERSAL、?open=<入库单 id>。
 * 本页 keepAlive，第二次带参数过来不会再走 onMounted，所以要盯着 query 变化。
 */
function consumeQuery() {
  if (route.path !== '/stock-inbound') return
  const { tab: tabQuery, doc, open } = route.query
  if (tabQuery === undefined && doc === undefined && open === undefined) return
  if (doc === 'IN' || doc === 'RETURN' || doc === 'REVERSAL') showLedger(doc)
  else if (tabQuery === 'orders') showLedger()
  else if (tabQuery === 'pending') tab.value = 'pending'
  const id = Number(open)
  if (id > 0) openOrder(id)
  void router.replace({ query: { ...route.query, tab: undefined, doc: undefined, open: undefined } })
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
  drawerOrderId.value = null
})

useDataSyncRefresh(['purchases', 'stock', 'settings'], async () => { await load(true) })
</script>

<template>
  <div class="fui-inbound-review" :style="{ '--ir-cols': columns }">
    <header class="page-bar">
      <div class="page-heading">
        <h1>采购入库</h1>
        <p v-if="tab === 'pending'" class="heading-desc">核对实收、批次{{ canViewCost ? '和成本' : '' }}，入库即计入库存</p>
        <p v-else class="heading-desc">已过账的入库单 · 采购退货与红冲从这里发起</p>
      </div>
      <span class="spacer" />
      <!-- 仓库只影响「入库到哪」，台账用不上 -->
      <Select
        v-if="tab === 'pending' && warehouses.length > 1"
        v-model="warehouseId" :options="warehouses" option-label="name" option-value="id"
        class="wh-select"
      />
      <span v-else-if="tab === 'pending' && warehouses.length === 1" class="wh-tag" title="只有一个仓库，不用选">
        <FluentIcon name="box" :size="12" />入库到 {{ warehouses[0].name }}
      </span>
    </header>

    <div class="review-body">
      <!-- 没有审核权时说明白，而不是给一堆点不动的按钮 -->
      <div v-if="tab === 'pending' && !canApproveInbound" class="notice">
        <FluentIcon name="shield" :size="14" />
        <span>
          你没有「<strong>审核采购入库</strong>」权限，只能查看；单价和金额也不显示。
          需要权限请让管理员在<strong>用户管理</strong>里授予。
        </span>
      </div>

      <section class="kpis">
        <div class="kpi is-brand">
          <span class="kpi-t">待审</span>
          <span class="kpi-v"><b>{{ groups.length }}</b><span>车 · {{ allLines.length }} 行</span></span>
          <span class="kpi-s">
            <template v-if="groups.length === 0">队列是空的</template>
            <template v-else-if="oldestAge > 0">最早一车 <span class="warn">{{ oldestAge }} 天前</span></template>
            <template v-else>都是今天到的</template>
          </span>
        </div>
        <div class="kpi">
          <span class="kpi-t">待入库</span>
          <span class="kpi-v"><b>{{ pendingQty.toLocaleString() }}</b><span>片</span></span>
          <span v-if="canViewCost" class="kpi-s tnum">入库成本 ¥{{ formatMoney(pendingCost) }}</span>
          <span v-else class="kpi-s">{{ codeCount }} 个编号</span>
        </div>
        <button type="button" class="kpi" :class="{ 'is-warn': newBatchLines > 0 }" @click="focusFirstNewBatch">
          <span class="kpi-t">会新建批次</span>
          <span class="kpi-v"><b>{{ newBatchLines }}</b><span>行</span></span>
          <span class="kpi-s">{{ newBatchLines ? '色号在库存里没有，入库前确认一下' : '全部并入已有批次' }}</span>
        </button>
        <button type="button" class="kpi is-ok" @click="showLedger('IN')">
          <span class="kpi-t">今日已入库</span>
          <span class="kpi-v"><b>{{ todayOrders.length }}</b><span>单 · {{ todayQty.toLocaleString() }} 片</span></span>
          <span class="kpi-s">点这里查看入库单</span>
        </button>
      </section>

      <div class="review-toolbar">
        <div class="seg" role="tablist">
          <button type="button" role="tab" :class="{ on: tab === 'pending' }" @click="tab = 'pending'">
            待审核 <span class="cnt">{{ allLines.length }}</span>
          </button>
          <button type="button" role="tab" :class="{ on: tab === 'orders' }" @click="tab = 'orders'">
            已入库
          </button>
        </div>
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
        <Button v-if="tab === 'pending' && groups.length > 0" text size="small" class="ghost-btn" @click="toggleAll">
          <FluentIcon name="chevron-down" :size="13" />
          <span>{{ allCollapsed ? '全部展开' : '全部折叠' }}</span>
        </Button>
      </div>

      <!-- ── 待审核 ── -->
      <div v-show="tab === 'pending'" class="scroll">
        <div v-if="loading" class="empty">
          <FluentIcon name="sync" :size="22" class="spin" />
          <span>正在加载待审队列...</span>
        </div>

        <!-- 空队列要把「为什么空」说清楚，不解释的话用户只会以为功能坏了 -->
        <div v-else-if="entries.length === 0" class="empty">
          <FluentIcon name="checkmark-circle" :size="30" class="empty-ok" />
          <strong>{{ search ? '没有匹配的记录' : '货都入完了' }}</strong>
          <span v-if="!search && todayOrders.length">今天已入库 <b class="tnum">{{ todayOrders.length }}</b> 单</span>
          <template v-if="!search">
            <div class="flow">
              <div class="flow-step">
                <b><span class="flow-no">1</span>录进货 / 登记提货</b>
                <span>在进货管理录入或采购单登记提货的商品，在这里等待审核入库。</span>
              </div>
              <FluentIcon name="arrow-right" :size="14" class="flow-arrow" />
              <div class="flow-step">
                <b><span class="flow-no">2</span>核对后入库</b>
                <span>在本页面审核实收数量和批次信息以及入库单价，完成入库操作。</span>
              </div>
            </div>
            <!-- 备货型没提货就不会进队列——货还在供应商那儿。这是队列空的最常见原因 -->
            <div v-if="stats.awaitingPickupLines > 0" class="pickup">
              <FluentIcon name="vehicle-truck" :size="14" />
              <span>备货型采购单里还有 <b class="tnum">{{ stats.awaitingPickupLines }}</b> 个编号等提货，登记提货后会出现在这里</span>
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
          <div class="cols">
            <span />
            <span>编号 / 规格</span>
            <span class="pad">色号 → 入库批次</span>
            <span class="pad" :title="locations.length ? '选填；不选沿用这批货现在的库位' : '还没有库位，到 设置 → 系统字段管理 添加'">
              库位<template v-if="!locations.length"> <button type="button" class="col-link" @click="$router.push('/settings')">去添加</button></template>
            </span>
            <span class="r">应收</span>
            <span class="r">实收</span>
            <span>差异</span>
            <template v-if="canViewCost">
              <span class="r">入库单价</span>
              <span class="r">入库金额</span>
            </template>
          </div>

          <div v-for="section in sections" :key="section.date" class="section">
            <div class="day">
              <b>{{ section.label }}</b>
              <span v-if="section.age >= 2" class="age">积压 {{ section.age }} 天</span>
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
            />
          </div>
        </template>
      </div>

      <!-- ── 已入库 ── -->
      <InboundOrderLedger
        v-if="ledgerMounted" v-show="tab === 'orders'"
        v-model:doc-type="ledgerDocType"
        :search="ledgerQuery"
        @open-order="openOrder"
        @go-pending="tab = 'pending'"
      />

      <p v-if="tab === 'pending' && canApproveInbound && groups.length > 0" class="footnote">
        <span>实收、批次、单价都已预填，常态下扫一眼直接入库</span>
        <span><kbd>Enter</kbd> 下一行</span>
        <span><kbd>Ctrl</kbd>+<kbd>Enter</kbd> 入库这一车</span>
      </p>
    </div>

    <InboundOrderDrawer :order-id="drawerOrderId" @close="drawerOrderId = null" />
  </div>
</template>

<style scoped>
.fui-inbound-review {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column;
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.muted { color: var(--fui-text-3); }
.spacer { flex: 1; }

.page-bar {
  min-height: 56px; padding: 0 20px; flex-shrink: 0;
  display: flex; align-items: center; gap: 16px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
}
.page-heading h1 { margin: 0; font-size: 16px; font-weight: 600; color: var(--fui-text-1); letter-spacing: -0.2px; }
.heading-desc { margin: 2px 0 0; font-size: 11.5px; color: var(--fui-text-3); }
.wh-tag {
  display: inline-flex; align-items: center; gap: 5px;
  height: 26px; padding: 0 10px; border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2);
  font-size: 12px; color: var(--fui-text-2);
}
.wh-select { width: 160px; }

.review-body {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; gap: 12px;
  padding: 14px 20px 16px;
}

.notice {
  display: flex; align-items: flex-start; gap: 8px; flex-shrink: 0;
  padding: 9px 14px; border-radius: var(--fui-radius-lg, 8px);
  border: 1px solid var(--fui-warning-stroke); background: var(--fui-warning-bg); color: var(--fui-warning-fg);
  font-size: 12.5px; line-height: 1.6;
}

/* ── 概览 ── */
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; flex-shrink: 0; }
.kpi {
  position: relative; overflow: hidden;
  display: flex; flex-direction: column; gap: 3px;
  padding: 10px 14px 10px 16px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg, 8px);
  box-shadow: var(--fui-shadow-subtle);
  font-family: inherit; color: inherit; text-align: left;
}
.kpi::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--fui-stroke-1); }
.kpi.is-brand::before { background: var(--fui-brand); }
.kpi.is-warn::before { background: var(--fui-warning-fg); }
.kpi.is-ok::before { background: var(--fui-success-fg); }
button.kpi { cursor: pointer; transition: border-color .12s ease; }
button.kpi:hover { border-color: var(--fui-brand-border); }
.kpi-t { font-size: 11.5px; font-weight: 500; color: var(--fui-text-3); }
.kpi-v { display: flex; align-items: baseline; gap: 5px; }
.kpi-v b {
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
  font-size: 20px; font-weight: 700; color: var(--fui-text-1); letter-spacing: -.3px;
}
.kpi-v span { font-size: 11.5px; color: var(--fui-text-3); }
.kpi-s { font-size: 11px; color: var(--fui-text-3); }
.kpi-s .warn { color: var(--fui-warning-fg); font-weight: 600; }

/* ── 工具栏 ── */
.review-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; flex-shrink: 0; }
.seg {
  display: inline-flex; gap: 2px; padding: 3px;
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2); border-radius: 6px;
}
.seg button {
  height: 28px; padding: 0 12px; border: none; border-radius: 4px;
  display: inline-flex; align-items: center; gap: 6px;
  background: transparent; color: var(--fui-text-2);
  font-family: inherit; font-size: 12.5px; cursor: pointer;
  transition: background-color .12s ease, color .12s ease;
}
.seg button:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.seg button.on { background: var(--fui-neutral-bg-1); color: var(--fui-brand); font-weight: 600; box-shadow: var(--fui-shadow-subtle); }
.cnt {
  min-width: 18px; padding: 0 5px; border-radius: 9999px; text-align: center;
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-family: var(--fui-font-number); font-size: 11px;
}
.seg button.on .cnt { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.ghost-btn { gap: 6px; color: var(--fui-text-2); }

/* ── 队列 ── */
.scroll { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 10px; }
.cols {
  position: sticky; top: 0; z-index: 3;
  display: grid; grid-template-columns: var(--ir-cols); align-items: center; column-gap: 10px;
  height: 26px; padding: 0 15px; flex-shrink: 0;
  background: var(--bg-app, #F8F8F8);
  font-size: 11px; font-weight: 600; color: var(--fui-text-3);
}
.cols .r { text-align: right; }
.cols .pad { padding-left: 8px; }
.col-link {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: inherit; font-size: 11px; font-weight: 600; color: var(--fui-brand);
}
.col-link:hover { text-decoration: underline; }
.section { display: flex; flex-direction: column; gap: 10px; }
.day { display: flex; align-items: center; gap: 10px; margin-top: 2px; font-size: 12px; color: var(--fui-text-3); }
.day b { color: var(--fui-text-1); font-weight: 600; }
.day::after { content: ''; flex: 1; height: 1px; background: var(--fui-stroke-2); }
.age {
  padding: 0 6px; border-radius: 3px;
  background: var(--fui-warning-bg); color: var(--fui-warning-fg);
  font-size: 11px; font-weight: 600;
}

/* ── 空状态 ── */
.empty {
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 40px 20px 34px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg, 8px);
  color: var(--fui-text-3); font-size: 12.5px; text-align: center;
}
.empty strong { margin-top: 4px; font-size: 15px; font-weight: 600; color: var(--fui-text-1); }
.empty-ok { color: var(--fui-success-fg); }
.flow { display: flex; align-items: stretch; gap: 8px; margin-top: 14px; }
.flow-step {
  width: 240px; padding: 10px 12px; text-align: left;
  border: 1px solid var(--fui-stroke-2); border-radius: 6px; background: var(--fui-neutral-bg-2);
  font-size: 11.5px; line-height: 1.55;
}
.flow-step b { display: block; margin-bottom: 3px; font-size: 12.5px; color: var(--fui-text-1); }
.flow-no {
  display: inline-flex; width: 18px; height: 18px; margin-right: 6px; vertical-align: -3px;
  align-items: center; justify-content: center; border-radius: 50%;
  background: var(--fui-brand-subtle); color: var(--fui-brand); font-size: 11px; font-weight: 700;
}
.flow-arrow { align-self: center; color: var(--fui-text-3); }
.pickup {
  display: flex; align-items: center; gap: 10px; margin-top: 14px;
  padding: 7px 10px 7px 14px; border-radius: 6px;
  background: var(--fui-brand-subtle); border: 1px solid var(--fui-brand-border); color: var(--fui-brand);
}
.legacy { max-width: 560px; margin-top: 10px; font-size: 11.5px; line-height: 1.7; }

.footnote {
  display: flex; align-items: center; gap: 14px; flex-wrap: wrap; flex-shrink: 0;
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
