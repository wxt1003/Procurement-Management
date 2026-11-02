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
 * 退货与红冲从已入库里打开单据后在详情页发起（2026-10-03 台账去掉了操作列）。旧地址 /inbound-orders 重定向到这里的 ?tab=orders。
 *
 * 2026-09-28 按重做后的原型（卡片流）换版式：每车卡片自带表头；每行加回「到进货记录修改」。只改界面，业务不变。
 *
 * 2026-10-01 页面外壳与库存管理、销售业务统一（用户要求）：通栏页头（标题 + 副标题、指标、动作）→ 下划线页签 →
 * 分割线 → 过滤栏（目前只有搜索）→ 内容。样式复用 components/stock/stock-page.css。
 * 原来单独一条的指标条并进了页头；「待审核车次 / 已入库」从过滤栏里的分段按钮改成标题下的 PageTabs。
 * 待审核页签的内容仍是卡片流（原型选定的），已入库页签是表格。
 *
 * 2026-10-01 已入库页签的过滤栏照销售业务做：单据日期用 DateRangeFilter（快捷范围 + 自定义起止），
 * 「＋ 添加筛选」里选字段（单据类型：入库单 / 采购退货单 / 红冲单），选中的显示成标签，另有「清除筛选」。
 * 筛选状态放在本页（和搜索框一样），通过 props 交给台账。
 *
 * 2026-10-14 已入库页签加「审核时间」日期筛选（今天 / 昨天 / 近 3 天 / 近 7 天 / 本月 / 自定义），和单据日期并列。
 *
 * 2026-10-12 待审核页签也加「＋ 添加筛选」（样式同销售单据列表）：供货商、来源单号（采购单号 / 调货记录）。
 * 在前端对已取回的队列筛，选项取自当前队列；按来源单号筛时卡片里只剩这张单的行，审核入库也只入这些行。
 *
 * 2026-10-27 卡片多到超过一屏时默认全部折叠（用户定），只看卡片头一眼扫完；点开哪车审哪车。
 */
import { computed, nextTick, onDeactivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import FilterBar from '../components/common/FilterBar.vue'
import SearchBox from '../components/common/SearchBox.vue'
import FilterMenu, { type FilterMenuField } from '../components/common/FilterMenu.vue'
import FilterTag from '../components/common/FilterTag.vue'
import DateRangeFilter from '../components/common/DateRangeFilter.vue'
import PageTabs, { type PageTab } from '../components/layout/PageTabs.vue'
import InboundTruckCard from '../components/stock/InboundTruckCard.vue'
import InboundOrderLedger from '../components/stock/InboundOrderLedger.vue'
import FreightAllocationDialog from '../components/stock/FreightAllocationDialog.vue'
import InboundApproveConfirm, {
  INBOUND_APPROVE_CONFIRM_GROUP,
  type InboundApproveConfirmation,
} from '../components/stock/InboundApproveConfirm.vue'
import {
  approveInbound,
  getInboundOrders,
  getPendingInbound,
  getPendingInboundStats,
} from '../services/stockInboundService'
import { setBatchDisabled } from '../services/stockService'
import { useCurrentWarehouse } from '../composables/useCurrentWarehouse'
import { getStorageLocations } from '../services/settingsService'
import { useAppToast } from '../composables/useAppToast'
import { useConfirm } from 'primevue/useconfirm'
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
  formatCost,
  defaultCostPrice,
  isCostAdjusted,
  isCostAllocated,
  lineAmount,
  returnCostOf,
  syncDraftCost,
  type InboundLineDraft,
  type InboundReceipt,
} from '../domain/inboundReview'
import type {
  PendingInboundGroup,
  PendingInboundLine,
  InboundDocType,
  PendingInboundStats,
  StockInboundOrder,
} from '../types'

const appToast = useAppToast()
const confirm = useConfirm()
const route = useRoute()
const router = useRouter()
const { canApproveInbound, canViewCost } = usePermissions()

const groups = ref<PendingInboundGroup[]>([])
const todayOrders = ref<StockInboundOrder[]>([])
/** 入哪个仓库不在本页选，用顶栏的「当前仓库」 */
const { currentWarehouseId: warehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()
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
/** 输入框里的字 */
const ledgerSearch = ref('')
/** 真正提交给台账的搜索词，只在 SearchBox 发出 search 时更新 */
const ledgerQuery = ref('')
watch(tab, value => { if (value === 'orders') ledgerMounted.value = true })

/* 台账的筛选：单据类型（不选 = 三种单据都看）、单据日期范围 */
const ledgerDocType = ref<InboundDocType | undefined>(undefined)
const ledgerDateFrom = ref<string | undefined>(undefined)
const ledgerDateTo = ref<string | undefined>(undefined)
/** 审核（过账）时间范围：单据日期是进货日期，「这几天审了哪些」要按审核时间 */
const ledgerApprovedFrom = ref<string | undefined>(undefined)
const ledgerApprovedTo = ref<string | undefined>(undefined)
const APPROVED_PRESETS = ['today', 'yesterday', '3d', '7d', 'month']
const DOC_TYPE_OPTIONS: Array<{ label: string; value: InboundDocType }> = [
  { label: '入库单', value: 'IN' },
  { label: '采购退货单', value: 'RETURN' },
  { label: '红冲单', value: 'REVERSAL' },
]
const ledgerFilterFields = computed<FilterMenuField[]>(() => [
  { key: 'docType', label: '单据类型', options: DOC_TYPE_OPTIONS, value: ledgerDocType.value },
])
const docTypeLabel = computed(() => DOC_TYPE_OPTIONS.find(o => o.value === ledgerDocType.value)?.label ?? '')
const ledgerHasFilters = computed(() => Boolean(
  ledgerQuery.value || ledgerDocType.value || ledgerDateFrom.value || ledgerDateTo.value
  || ledgerApprovedFrom.value || ledgerApprovedTo.value,
))
function onPickLedgerFilter(_key: string, value: string) {
  ledgerDocType.value = value as InboundDocType
}
function setLedgerDateRange(range: { from?: string; to?: string }) {
  ledgerDateFrom.value = range.from
  ledgerDateTo.value = range.to
}
function setLedgerApprovedRange(range: { from?: string; to?: string }) {
  ledgerApprovedFrom.value = range.from
  ledgerApprovedTo.value = range.to
}
function clearLedgerFilters() {
  ledgerDocType.value = undefined
  ledgerDateFrom.value = undefined
  ledgerDateTo.value = undefined
  ledgerApprovedFrom.value = undefined
  ledgerApprovedTo.value = undefined
  ledgerSearch.value = ''
  ledgerQuery.value = ''
}
/* 待审核的筛选：供货商、来源单号。调货记录没有单号，用一个固定值代表 */
const DIRECT_SOURCE = '__direct__'
const pendingSupplier = ref<string | undefined>(undefined)
const pendingSource = ref<string | undefined>(undefined)
const sourceOf = (line: PendingInboundLine) => line.purchaseOrderNo || DIRECT_SOURCE
const pendingFilterFields = computed<FilterMenuField[]>(() => {
  const suppliers = new Map<string, string>()
  const sources = new Set<string>()
  for (const group of groups.value) {
    suppliers.set(String(group.supplierId), group.supplierName || '未填供应商')
    for (const line of group.lines) sources.add(sourceOf(line))
  }
  const sourceOptions = [...sources].filter(value => value !== DIRECT_SOURCE).sort().reverse()
    .map(value => ({ label: value, value }))
  if (sources.has(DIRECT_SOURCE)) sourceOptions.push({ label: '调货记录（无单号）', value: DIRECT_SOURCE })
  return [
    {
      key: 'supplier', label: '供货商', value: pendingSupplier.value,
      options: [...suppliers].map(([value, label]) => ({ label, value })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN')),
    },
    { key: 'source', label: '来源单号', value: pendingSource.value, options: sourceOptions },
  ]
})
const pendingSupplierLabel = computed(() => pendingFilterFields.value[0].options.find(o => o.value === pendingSupplier.value)?.label ?? '')
const pendingSourceLabel = computed(() => pendingSource.value === DIRECT_SOURCE ? '调货记录' : (pendingSource.value ?? ''))
const pendingHasFilters = computed(() => Boolean(search.value || pendingSupplier.value || pendingSource.value))
function onPickPendingFilter(key: string, value: string) {
  if (key === 'supplier') pendingSupplier.value = value
  else pendingSource.value = value
}
function clearPendingFilters() {
  pendingSupplier.value = undefined
  pendingSource.value = undefined
  if (search.value) {
    search.value = ''
    void load()
  }
}
/** 筛过的队列：按来源单号筛时，卡片里只留这张单的行 */
const visibleGroups = computed<PendingInboundGroup[]>(() => groups.value.flatMap(group => {
  if (pendingSupplier.value && String(group.supplierId) !== pendingSupplier.value) return []
  if (!pendingSource.value) return [group]
  const lines = group.lines.filter(line => sourceOf(line) === pendingSource.value)
  if (!lines.length) return []
  return [lines.length === group.lines.length ? group : {
    ...group, lines, lineCount: lines.length,
    totalQty: Math.round(lines.reduce((sum, line) => sum + line.remainingQty, 0) * 10000) / 10000,
  }]
}))

const tabs = computed<PageTab<'pending' | 'orders'>[]>(() => [
  { value: 'pending', label: '待审核单', count: groups.value.length, tone: 'warn' },
  { value: 'orders', label: '入库单历史' },
])

/** 行内编辑态按 recordId 存，不挂在 groups 上：刷新队列不会把用户录的值冲掉 */
const drafts = reactive<Record<number, InboundLineDraft>>({})
function draftOf(line: PendingInboundLine): InboundLineDraft {
  if (!drafts[line.recordId]) drafts[line.recordId] = createDraft(line)
  return drafts[line.recordId]
}

const collapsed = reactive(new Set<string>())
/** 卡片流的滚动容器，量它有没有超过一屏 */
const bodyEl = ref<HTMLElement | null>(null)
/** 已经按「超过一屏就折叠」处理过的车：只管新出现的，用户自己展开的不会被再折回去 */
const foldChecked = new Set<string>()

/**
 * 新出现的车先按展开渲染，量一下整列卡片有没有超过一屏，超过就把这些新车都折起来。
 * nextTick 时 DOM 已更新、还没绘制，所以不会先闪一下展开的样子
 */
async function autoFold() {
  const fresh = visibleGroups.value.map(group => group.key).filter(key => !foldChecked.has(key))
  if (!fresh.length) return
  await nextTick()
  const body = bodyEl.value
  // 页签不在待审核（v-show 隐藏）时量不出高度，等下次再说
  if (!body || body.clientHeight === 0) return
  for (const key of fresh) foldChecked.add(key)
  if (body.scrollHeight > body.clientHeight + 1) for (const key of fresh) collapsed.add(key)
}
// 在「入库单历史」页签加载的：切回待审核时再量
watch(tab, value => { if (value === 'pending') void autoFold() })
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
  const list: QueueEntry[] = visibleGroups.value.map((group, index) => ({ key: group.key, date: group.date, group, position: index }))
  for (const [key, receipt] of Object.entries(receipts)) {
    if (list.some(entry => entry.key === key)) continue
    // 原来排在第 i 位；它离开队列后，原来的第 i+1 位补上来成了第 i 位，所以放在它前面
    list.push({
      key,
      date: receipt.date,
      position: receipt.position - 0.5,
      group: {
        key, date: receipt.date, supplierId: 0, supplierName: receipt.supplierName, lineCount: 0, totalQty: 0,
        isReturn: key.endsWith('|return'), lines: [],
      },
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

/*
 * ── 费用分摊计算工具（2026-10-13）：替代人工算账 ──
 * 把同一车的运费、下车费分到各编号，「采用」后把算好的单价填进卡片的「入库成本单价」，和手填一样；
 * 不挂标签、不拦入库。2026-10-14 起「采用」时会存一条分摊记录（弹窗里的「历史记录」），
 * 审核入库后后端自动把记录标成已入库。
 */
const freightVisible = ref(false)
/** 退货卡片是往外退的货，不分摊运费，不给费用分摊里勾 */
const freightGroups = computed(() => groups.value.filter(group => !group.isReturn))
function applyFreight(costs: Array<{ recordId: number; costPrice: number }>) {
  let filled = 0
  for (const { recordId, costPrice } of costs) {
    const line = allLines.value.find(item => item.recordId === recordId)
    if (!line) continue
    draftOf(line).costPrice = formatCost(costPrice)
    filled += 1
  }
  freightVisible.value = false
  appToast.success(`已填入 ${filled} 行的入库成本单价`, '已存进费用分摊历史记录，填进去的单价照样能改', 3000)
}
/** 历史记录里点了入库单号：弹窗 Teleport 在 body 上，先关掉再跳，不然会盖在入库单页上 */
function openOrderFromFreight(orderId: number) {
  freightVisible.value = false
  openOrder(orderId)
}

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
const allCollapsed = computed(() => visibleGroups.value.length > 0 && visibleGroups.value.every(group => collapsed.has(group.key)))

/**
 * 各车卡片共用一套列宽，上下对齐；看不到成本时少两列，不能审核时没有末尾的修改列。
 * 看不到成本时「收货差异」用固定宽度：以前是 minmax(118px, 1fr)，把成本两列空出来的宽度全吃掉，
 * 差异数字被推到最右边，和实收数量之间空出一大段（无审核权限的用户看到的就是这样）
 */
const columns = computed(() => {
  const base = canViewCost.value
    ? '34px minmax(130px, 1fr) 168px 112px 80px 112px minmax(118px, .8fr) 128px 104px'
    : '34px minmax(130px, 1fr) 168px 112px 80px 112px 118px'
  return canApproveInbound.value ? `${base} 32px` : base
})

async function load(silent = false) {
  if (!silent) loading.value = true
  today.value = todayIso()
  try {
    const [list, nextStats, orders, nextLocations] = await Promise.all([
      getPendingInbound({ search: search.value || undefined, warehouseId: warehouseId.value || undefined }),
      getPendingInboundStats(),
      getInboundOrders({ docType: 'IN', approvedDate: today.value, warehouseId: warehouseId.value || undefined }).catch(() => []),
      getStorageLocations(),
    ])
    groups.value = list
    // 别人刚算了费用分摊（或分摊作废），没手改过单价的行跟着换成新的预填值
    for (const line of list.flatMap(group => group.lines)) {
      const draft = drafts[line.recordId]
      if (draft) syncDraftCost(line, draft)
    }
    stats.value = nextStats
    todayOrders.value = orders
    locations.value = nextLocations
    // 设置里删掉的库位不能再提交：草稿里选过的清掉，回到沿用批次库位
    for (const draft of Object.values(drafts)) {
      if (draft.location && !nextLocations.includes(draft.location)) draft.location = ''
      for (const piece of draft.splits ?? []) {
        if (piece.location && !nextLocations.includes(piece.location)) piece.location = ''
      }
    }
  } finally {
    loading.value = false
  }
  void autoFold()
}

async function approve(group: PendingInboundGroup) {
  const withCost = canViewCost.value
  const check = checkGroup(group.lines, draftOf, withCost)
  if (check.blocker) {
    appToast.warn(group.isReturn ? '还不能退货' : '还不能入库', check.blocker, 3000)
    return
  }
  // 2026-10-29 用户经常误点「审核入库」（过账后要红冲才能撤），点按钮和 Ctrl+Enter 都先确认一次
  if (!(await confirmApprove(group, check))) return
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
      tracked: group.isReturn ? 0 : check.selected.filter(line => draftOf(line).track).length,
      unit: [...new Set(group.lines.map(line => line.unit).filter(Boolean))].length === 1 ? group.lines[0].unit : '',
      date: group.date,
      supplierName: group.supplierName,
      position: visibleGroups.value.findIndex(item => item.key === group.key),
    }
    for (const line of check.selected) delete drafts[line.recordId]
    // 这车没勾的行留在队列，下次默认还是勾上
    for (const line of group.lines) if (drafts[line.recordId]) drafts[line.recordId].on = true
    await load(true)
  } catch (err) {
    appToast.error(group.isReturn ? '退货失败' : '入库失败', err)
  } finally {
    busyKey.value = ''
  }
}

/** 审核前的确认框：按编号、规格 / 色号、实际库位、数量和成本列出要过账的行 */
function confirmApprove(group: PendingInboundGroup, check: ReturnType<typeof checkGroup>): Promise<boolean> {
  const showPrice = canViewCost.value
  const units = [...new Set(check.selected.map(line => line.unit).filter(Boolean))]
  const unit = units.length === 1 ? units[0] : ''
  let qtyChanged = 0
  let priceAdjusted = 0
  let priceAllocated = 0
  const approveLines = buildApproveLines(check.selected, draftOf, showPrice)
  const rows = check.selected.map((line, index) => {
    const dto = approveLines[index]!
    const draft = draftOf(line)
    const qty = Number(draft.receivedQty)
    const qtyFrom = qty !== line.remainingQty ? line.remainingQty.toLocaleString() : null
    if (qtyFrom != null) qtyChanged += 1
    let price: string | null = null
    let priceFrom: string | null = null
    let priceNote = ''
    if (showPrice) {
      const cost = line.isReturn ? returnCostOf(line, draft).cost : (draft.costPrice.trim() === '' ? null : Number(draft.costPrice))
      price = cost == null || !Number.isFinite(cost) ? null : formatCost(cost)
      // 和卡片的口径一样：默认单价 = 进价 + 上车费，费用分摊算出来的单独算一类
      const base = line.isReturn ? null : defaultCostPrice(line)
      if (base != null && isCostAdjusted(line, draft)) {
        priceFrom = formatCost(base)
        if (isCostAllocated(line, draft)) {
          priceNote = '费用分摊'
          priceAllocated += 1
        } else {
          priceNote = '手动调整'
          priceAdjusted += 1
        }
      }
    }
    return {
      code: line.code,
      brand: line.brand,
      spec: line.spec,
      colorCode: dto.colorCode,
      location: dto.locations?.map(piece => `${piece.location}  ${piece.qty.toLocaleString('zh-CN', { maximumFractionDigits: 4 })}${line.unit}`).join('\n')
        || dto.location || (line.isReturn ? '按批次扣减' : '未指定'),
      qty: qty.toLocaleString(),
      unit: line.unit,
      qtyFrom,
      qtyReason: qtyFrom != null ? draft.diffReason : '',
      price,
      priceFrom,
      priceNote,
    }
  })
  const action = group.isReturn ? '退货' : '审核入库'
  const changeParts: string[] = []
  if (qtyChanged) {
    const diff = `${check.diff > 0 ? '+' : ''}${check.diff.toLocaleString()}${unit}`
    changeParts.push(`${qtyChanged} 行${group.isReturn ? '实退' : '实收'}与应收不同${check.diff ? `（合计 ${diff}）` : ''}`)
  }
  if (priceAdjusted) changeParts.push(`${priceAdjusted} 行单价手动调整`)
  if (priceAllocated) changeParts.push(`${priceAllocated} 行单价含费用分摊`)
  return new Promise(resolve => {
    let settled = false
    const settle = (value: boolean) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    confirm.require({
      group: INBOUND_APPROVE_CONFIRM_GROUP,
      header: group.isReturn ? '确认退货' : '确认审核入库',
      accept: () => settle(true),
      reject: () => settle(false),
      onHide: () => settle(false),
      inbound: {
        header: group.isReturn ? '确认退货' : '确认审核入库',
        supplier: group.supplierName || '未填供应商',
        date: group.date,
        rows,
        showPrice,
        totalQty: `${check.qty.toLocaleString()}${unit}`,
        totalCost: showPrice && !group.isReturn && check.cost != null ? formatMoney(check.cost) : null,
        changes: changeParts.length
          ? { text: `${changeParts.join('，')}，划线的是原值`, tone: qtyChanged || priceAdjusted ? 'warn' : 'info' }
          : null,
        footnote: `${action}后立即${group.isReturn ? '扣减' : '计入'}库存，撤回只能红冲`,
        acceptLabel: action,
      },
    } as InboundApproveConfirmation)
  })
}

function toggle(key: string) {
  if (collapsed.has(key)) collapsed.delete(key)
  else collapsed.add(key)
}

function toggleAll() {
  const fold = !allCollapsed.value
  for (const group of visibleGroups.value) {
    if (fold) collapsed.add(group.key)
    else collapsed.delete(group.key)
  }
}

function openOrder(orderId: number) {
  void router.push(`/stock-inbound/orders/${orderId}`)
}

/**
 * 录入的色号撞上了已禁用的批次，审核人在弹窗里点「启用」：启用后这一行就并入它。
 * 批次列表按当前仓库取（同 getPendingInbound），所以启用的也是当前仓库那一格
 */
async function enableBatch(line: PendingInboundLine, colorCode: string) {
  try {
    await setBatchDisabled({ goodsId: line.goodsId, colorCode, warehouseId: warehouseId.value, disabled: false })
    appToast.success('批次已启用', `${line.code} · ${colorCode}`, 2000)
    await load(true)
  } catch (err) {
    appToast.error('启用失败', err)
  }
}

/** 录错了到进货管理改（直发打开录入区，备货型打开所属采购单），改完这里自动刷新 */
function editRecord(recordId: number) {
  void router.push({ path: '/purchase', query: { edit: String(recordId) } })
}

function showLedger() {
  tab.value = 'orders'
}

/**
 * 带参数过来时切到已入库并打开明细：?open=<入库单 id>（?tab= 由 useRouteTab 管）。
 * 旧链接里的 ?doc=（原来按单据类型分页签）只当「去已入库」用，列表现在不分类了。
 * 本页 keepAlive，第二次带参数过来不会再走 onMounted，所以要盯着 query 变化。
 * 只 replace 一次：doc / open 用完就删，同时把 tab 定成 orders——分两次 replace 会互相覆盖。
 */
function consumeQuery() {
  if (route.path !== '/stock-inbound') return
  const { doc, open } = route.query
  if (doc === undefined && open === undefined) return
  let nextTab = route.query.tab
  if (doc === 'IN' || doc === 'RETURN' || doc === 'REVERSAL') nextTab = 'orders'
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
  await ensureCurrentWarehouse()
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

// 顶栏切换了当前仓库：每行可选的批次是按仓库取的，要重取
watch(warehouseId, () => { void load(true) })
</script>


<template>
  <div class="sk-page fui-inbound-review" :style="{ '--ir-cols': columns }">
    <!-- ── 1. 标题、指标、动作，下面是页签 ── -->
    <header class="sk-bar has-tabs" role="region" aria-label="采购入库">
      <div class="sk-bar-row">
        <div class="sk-heading">
          <div class="sk-title"><h1>采购入库</h1></div>
          <p class="sk-desc">
            {{ tab === 'pending'
              ? `核对实收、批次${canViewCost ? '和成本' : ''}，入库即计入库存`
              : '已过账的入库单 · 采购退货与红冲在单据详情里发起' }}
          </p>
        </div>

        <div v-if="tab === 'pending'" class="sk-chips">
          <div class="sk-chip">
            <span class="sk-chip-label">待审核</span>
            <span class="sk-chip-value">{{ groups.length }}</span>
            <span class="sk-chip-label">单 ({{ allLines.length }} 行)</span>
            <span v-if="oldestAge > 0" class="sk-chip-note is-warn">积压 {{ oldestAge }} 天</span>
            <span v-else-if="groups.length > 0" class="sk-chip-note is-ok">今日到货</span>
          </div>
          <div class="sk-chip">
            <span class="sk-chip-label">待入库量</span>
            <span class="sk-chip-value">{{ pendingQty.toLocaleString() }}</span>
            <span class="sk-chip-label">片<template v-if="canViewCost"> · 入库成本 ¥{{ formatMoney(pendingCost) }}</template><template v-else> · {{ codeCount }} 个编号</template></span>
          </div>
          <button type="button" class="sk-chip is-link" title="点击快速定位到新批次输入框" @click="focusFirstNewBatch">
            <span class="sk-chip-label">新批次待确认</span>
            <span class="sk-chip-value" :class="{ 'is-warn': newBatchLines > 0 }">{{ newBatchLines }}</span>
            <span class="sk-chip-label">行{{ newBatchLines ? '' : ' · 已全部对齐' }}</span>
          </button>
          <button type="button" class="sk-chip is-link" title="点击查看今日已过账入库单台账" @click="showLedger()">
            <span class="sk-chip-label">今日已过账</span>
            <span class="sk-chip-value">{{ todayOrders.length }}</span>
            <span class="sk-chip-label">单 · {{ todayQty.toLocaleString() }} 片</span>
          </button>
        </div>
        <div v-else class="sk-chips" />

        <!-- 「费用分摊」两个页签都显示、队列空了也显示：还要从这里进去查分摊历史记录 -->
        <div v-if="tab === 'pending'" class="sk-actions">
          <Button
            v-if="canApproveInbound && canViewCost" size="small" severity="secondary" outlined
            title="把一车的运费、下车费等分摊到各编号，算好的单价填进入库成本单价；也能查分摊历史记录" @click="freightVisible = true"
          >
            <FluentIcon name="vehicle-truck" :size="14" />
            <span>费用分摊计算器</span>
          </Button>
          <Button v-if="visibleGroups.length > 0" size="small" severity="secondary" outlined @click="toggleAll">
            <FluentIcon :name="allCollapsed ? 'chevron-down' : 'chevron-up'" :size="14" />
            <span>{{ allCollapsed ? '全部展开' : '全部折叠' }}</span>
          </Button>
          <Button size="small" severity="secondary" outlined @click="showLedger()">
            <FluentIcon name="receipt" :size="14" />
            <span>今日入库单（{{ todayOrders.length }}）</span>
          </Button>
        </div>
        <div v-else-if="canApproveInbound && canViewCost" class="sk-actions">
          <Button size="small" severity="secondary" outlined title="查看费用分摊历史记录" @click="freightVisible = true">
            <FluentIcon name="vehicle-truck" :size="14" />
            <span>费用分摊</span>
          </Button>
        </div>
      </div>
      <PageTabs v-model="tab" :tabs="tabs" aria-label="采购入库页签" />
    </header>

    <!-- ── 2. 过滤栏：待审核只有搜索；已入库另有单据日期、单据类型。两个页签各管各的 ── -->
    <FilterBar
      aria-label="搜索与筛选"
      :clearable="tab === 'pending' ? pendingHasFilters : ledgerHasFilters"
      @clear="tab === 'pending' ? clearPendingFilters() : clearLedgerFilters()"
    >
      <template v-if="tab === 'pending'">
        <FilterTag v-if="pendingSupplier" label="供货商" :value="pendingSupplierLabel" @clear="pendingSupplier = undefined" />
        <FilterTag v-if="pendingSource" label="来源" :value="pendingSourceLabel" @clear="pendingSource = undefined" />
        <FilterMenu :fields="pendingFilterFields" @pick="onPickPendingFilter" />
      </template>
      <template v-else>
        <DateRangeFilter
          label="审核时间" :presets="APPROVED_PRESETS"
          :from="ledgerApprovedFrom" :to="ledgerApprovedTo" @change="setLedgerApprovedRange"
        />
        <DateRangeFilter :from="ledgerDateFrom" :to="ledgerDateTo" @change="setLedgerDateRange" />
        <FilterTag v-if="ledgerDocType" label="类型" :value="docTypeLabel" @clear="ledgerDocType = undefined" />
        <FilterMenu :fields="ledgerFilterFields" @pick="onPickLedgerFilter" />
      </template>
      <template #search>
        <SearchBox
          v-if="tab === 'pending'" key="pending"
          v-model="search" placeholder="搜索编号、供应商、采购单号..." :debounce="300" @search="load()"
        />
        <SearchBox
          v-else key="orders"
          v-model="ledgerSearch" placeholder="搜索单号、供应商、采购单号..." :debounce="300"
          @search="ledgerQuery = ledgerSearch"
        />
      </template>
    </FilterBar>

    <!-- ── 待审核 ── -->
    <div v-show="tab === 'pending'" ref="bodyEl" class="ir-body">
      <!-- 没有审核权时说明白，而不是给一堆点不动的按钮 -->
      <div v-if="!canApproveInbound" class="notice">
        <FluentIcon name="shield" :size="14" />
        <span>
          你没有「<strong>审核采购入库</strong>」权限，只能查看；单价和金额也不显示。
          需要权限请让管理员在<strong>用户管理</strong>里授予。
        </span>
      </div>

      <div v-if="loading" class="empty">
        <FluentIcon name="sync" :size="22" class="spin" />
        <span>正在加载待审队列...</span>
      </div>

      <!-- 空队列要把「为什么空」说清楚，不解释的话用户只会以为功能坏了 -->
      <div v-else-if="entries.length === 0" class="empty">
        <template v-if="pendingHasFilters">
          <FluentIcon name="search" :size="26" />
          <strong>没有匹配的记录</strong>
        </template>
        <template v-else>
          <FluentIcon name="checkmark-circle" :size="32" class="empty-ok" />
          <strong>货都已全部审核入库</strong>
          <span>
            暂无积压的待审核单<template v-if="todayOrders.length">，今天已累计完成入库 <b class="tnum">{{ todayOrders.length }}</b> 笔</template>。
          </span>
          <!-- 备货型没提货就不会进队列——货还在供应商那儿。这是队列空的最常见原因 -->
          <div v-if="stats.awaitingPickupLines > 0" class="pickup">
            <FluentIcon name="vehicle-truck" :size="18" />
            <div>
              <b>采购单待提货</b>
              <span>还有 <b class="tnum">{{ stats.awaitingPickupLines }}</b> 个编号等提货，登记提货后会自动排进这里</span>
            </div>
            <Button size="small" class="fui-btn-primary" @click="$router.push('/purchase')">去看采购单</Button>
          </div>
          <!-- 旧系统录的货没迁过来，队列里没有它们 --> 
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
            @enable-batch="enableBatch"
          />
        </div>
      </template>

      <p v-if="canApproveInbound && groups.length > 0" class="footnote">
        <span>实收、批次、单价都已预填，常态下扫一眼直接入库</span>
        <span><kbd>Enter</kbd> 下一行</span>
        <span><kbd>Ctrl</kbd>+<kbd>Enter</kbd> 入库这一车</span>
      </p>
    </div>

    <FreightAllocationDialog
      :visible="freightVisible" :groups="freightGroups" :can-view-cost="canViewCost"
      @close="freightVisible = false" @apply="applyFreight" @open-order="openOrderFromFreight"
    />

    <InboundApproveConfirm />

    <!-- ── 已入库 ── -->
    <InboundOrderLedger
      v-if="ledgerMounted" v-show="tab === 'orders'"
      :search="ledgerQuery"
      :doc-type="ledgerDocType"
      :date-from="ledgerDateFrom"
      :date-to="ledgerDateTo"
      :approved-from="ledgerApprovedFrom"
      :approved-to="ledgerApprovedTo"
      @open-order="openOrder"
      @go-pending="tab = 'pending'"
    />
  </div>
</template>

<style scoped src="../components/stock/stock-page.css"></style>
<style scoped>
/* 指标条上的补充说明（积压天数 / 今日到货） */
.sk-chip-note { font-size: var(--fui-fs-xs); font-weight: 500; }
.sk-chip-note.is-warn { color: var(--fui-warning-fg); }
.sk-chip-note.is-ok { color: var(--fui-success-fg); }
.sk-chip-value.is-warn { color: var(--fui-warning-fg); }

/* 待审核：卡片流自己滚动（页头和过滤栏不动），已入库的表格在自己的卡片里滚 */
.ir-body { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding-bottom: 4px; }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.notice {
  display: flex; align-items: flex-start; gap: 8px;
  padding: 10px 12px; border-radius: var(--fui-radius-lg, 8px);
  /* 只读提示不是错误：用信息色，不用红色警告（无审核权限的用户每次打开都会看到） */
  border: 1px solid var(--fui-info-stroke); background: var(--fui-info-bg); color: var(--fui-text-2);
  font-size: var(--fui-fs-sm); line-height: 1.6;
}
.notice > :first-child { flex-shrink: 0; margin-top: 2px; color: var(--fui-info-fg); }
.notice strong { color: var(--fui-text-1); }

/* 按到货日期分段 */
.section { display: flex; flex-direction: column; gap: 10px; }
.day { display: flex; align-items: center; gap: 10px; margin-top: 4px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.day b { color: var(--fui-text-1); font-weight: 600; }
.day::after { content: ''; flex: 1; height: 1px; background: var(--fui-stroke-2); }
.age {
  padding: 0 6px; border-radius: var(--fui-radius-sm);
  background: var(--fui-warning-bg); color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs); font-weight: 600;
}

/* ── 空状态 ── */
.empty {
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 48px 24px 32px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg, 8px);
  color: var(--fui-text-3); font-size: var(--fui-fs-sm); text-align: center;
}
.empty strong { margin-top: 4px; font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); }
.empty b { color: var(--fui-text-1); }
.empty-ok { color: var(--fui-success-fg); }
.pickup {
  display: inline-flex; align-items: center; gap: 12px; margin-top: 16px;
  padding: 10px 12px; border-radius: var(--fui-radius-md); text-align: left;
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2); color: var(--fui-text-3);
}
.pickup > div { display: flex; flex-direction: column; gap: 2px; font-size: var(--fui-fs-sm); }
.pickup > div > b { font-size: var(--fui-fs-base); }
.legacy { max-width: 560px; margin-top: 12px; font-size: var(--fui-fs-sm); line-height: 1.7; }

.footnote {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  margin: 0; font-size: var(--fui-fs-sm); color: var(--fui-text-3);
}
kbd {
  display: inline-block; min-width: 18px; height: 18px; padding: 0 4px; line-height: 16px;
  border: 1px solid var(--fui-stroke-1); border-bottom-width: 2px; border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font-family: var(--fui-font-number); font-size: var(--fui-fs-xs); text-align: center;
}

.spin { animation: review-spin 1s linear infinite; }
@keyframes review-spin { to { transform: rotate(360deg); } }
</style>
