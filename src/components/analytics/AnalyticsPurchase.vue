<script setup lang="ts">
/**
 * 数据分析 › 采购分析：
 * 将调货记录、备货型采购单与已入库运费分摊合并为统一采购成本口径，同时把
 * 「区间发生」与「实时存量（应付账款、压货未提、待审核积压）」分开呈现。
 */
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import EChart from './EChart.vue'
import { baseOption, categoryAxis, legend, readChartPalette, tipRow, tipTitle, valueAxis } from './chartTheme'
import {
  getAnalyticsPurchase,
  type AnalyticsPurchase,
  type PurchasePayableRow,
  type PurchasePendingPickupRow,
  type PurchasePriceAlertRow,
} from '../../services/analyticsService'
import {
  axisYuan,
  bucketPurchaseDaily,
  deltaOf,
  percent,
  yuan,
  type Granularity,
  type Period,
} from '../../domain/analyticsPresentation'
import { useAppToast } from '../../composables/useAppToast'

const props = defineProps<{
  period: Period
  warehouseId: number
  reloadKey: number
}>()

const router = useRouter()
const appToast = useAppToast()
const data = ref<AnalyticsPurchase | null>(null)
const loading = ref(false)
const loadError = ref('')
const loadedKey = ref('')
const granularity = ref<Granularity>('day')
let seq = 0

function filterKey() {
  return `${props.period.range.from}|${props.period.range.to}|${props.warehouseId}`
}

async function load() {
  if (!props.warehouseId) return
  const mine = ++seq
  const targetKey = filterKey()
  loading.value = true
  loadError.value = ''
  try {
    const result = await getAnalyticsPurchase(props.period.range, props.period.previous, props.warehouseId)
    if (mine === seq) {
      data.value = result
      loadedKey.value = targetKey
    }
  } catch (err) {
    if (mine === seq) {
      // 切换日期或仓库后加载失败时清掉旧数字，避免页头是新条件、正文仍显示旧筛选结果
      if (loadedKey.value !== targetKey) data.value = null
      loadError.value = err instanceof Error ? err.message : String(err)
      appToast.error('采购分析加载失败', err)
    }
  } finally {
    if (mine === seq) loading.value = false
  }
}

watch(
  () => [props.period.range.from, props.period.range.to, props.warehouseId, props.reloadKey],
  load,
  { immediate: true },
)

// 近 90 天按日过密，默认切到按周
watch(() => props.period.range.from, () => {
  const days = data.value?.daily.length ?? 0
  if (granularity.value === 'day' && days > 60) granularity.value = 'week'
})

const GRANULARITY: Array<{ value: Granularity; label: string }> = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
]

function yuan2(cents: number): string {
  const sign = cents < 0 ? '−' : ''
  return `${sign}¥${(Math.abs(cents) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/* ── 顶部 5 张核心 KPI ── */
const netCostDelta = computed(() => {
  const d = data.value
  if (!d) return deltaOf(null, null)
  const raw = deltaOf(d.current.netCostCents, d.previous.netCostCents)
  // 采购额升降属于业务规模变化，不按红绿好坏着色
  return { ...raw, tone: 'flat' as const }
})

const returnRateDelta = computed(() => {
  const d = data.value
  if (!d) return deltaOf(null, null)
  return deltaOf(d.current.returnRate, d.previous.returnRate, { isRate: true, upIsGood: false })
})

const netCostTitle = computed(() => {
  const c = data.value?.current
  if (!c) return '调货净额 + 采购单（含单据费用）+ 已入库运费分摊 − 采购退货'
  return `调货进货 ${yuan(c.directInCents)} + 采购单 ${yuan(c.orderTotalCents)}（含费用 ${yuan(c.orderFeeCents)}）+ 运费分摊 ${yuan(c.freightCents)} − 退货 ${yuan(c.returnCents)}`
})

/* ── 1. 采购成本趋势（堆叠柱状图：调货净额 + 采购单 + 运费分摊） ── */
const hasTrendData = computed(() => (data.value?.daily ?? []).some(
  point => point.directNetCents !== 0 || point.orderNetCents !== 0 || point.freightCents !== 0,
))

const trendOption = computed(() => {
  const d = data.value
  if (!d) return {}
  const p = readChartPalette()
  const buckets = bucketPurchaseDaily(d.daily, granularity.value)
  const option = baseOption(p)
  option.grid = { left: 12, right: 16, top: 32, bottom: 8, containLabel: true }
  option.legend = legend(p)
  option.xAxis = categoryAxis(p, buckets.map(bucket => bucket.label))
  option.yAxis = valueAxis(p, (value: number) => axisYuan(value))
  option.tooltip.formatter = (params: Array<{ dataIndex: number }>) => {
    const bucket = buckets[params[0].dataIndex]
    return tipTitle(p, granularity.value === 'day' ? bucket.from : `${bucket.from} 起`)
      + tipRow(p.series[0], '调货净额', yuan(bucket.directNetCents))
      + tipRow(p.series[1], '采购单', yuan(bucket.orderNetCents))
      + tipRow(p.series[2], '运费分摊', yuan(bucket.freightCents))
      + tipRow(p.text1, '净采购成本', yuan(bucket.totalNetCents))
      + (bucket.returnCents > 0 ? tipRow(p.warn, '其中退货', `−${yuan(bucket.returnCents)}`) : '')
  }
  option.series = [
    {
      type: 'bar', name: '调货净额', stack: 'cost', barMaxWidth: 20,
      data: buckets.map(bucket => bucket.directNetCents),
      itemStyle: { color: p.series[0], borderRadius: [0, 0, 0, 0] },
    },
    {
      type: 'bar', name: '采购单', stack: 'cost', barMaxWidth: 20,
      data: buckets.map(bucket => bucket.orderNetCents),
      itemStyle: { color: p.series[1], borderRadius: [0, 0, 0, 0] },
    },
    {
      type: 'bar', name: '运费分摊', stack: 'cost', barMaxWidth: 20,
      data: buckets.map(bucket => bucket.freightCents),
      itemStyle: { color: p.series[2], borderRadius: [4, 4, 0, 0] },
    },
  ]
  return option
})

/* ── 2. 供货商类型结构（横向堆叠柱 + 明细表） ── */
const supplierTypes = computed(() => data.value?.supplierTypes ?? [])
const supplierTypesTotal = computed(() => supplierTypes.value.reduce((sum, row) => sum + Math.max(0, row.totalCents), 0))

const channelOption = computed(() => {
  const rows = [...supplierTypes.value].reverse()
  if (!rows.length) return {}
  const p = readChartPalette()
  const total = supplierTypesTotal.value
  const option = baseOption(p)
  option.grid = { left: 12, right: 48, top: 28, bottom: 8, containLabel: true }
  option.legend = legend(p)
  option.tooltip = {
    ...option.tooltip,
    trigger: 'axis',
    axisPointer: { type: 'shadow' },
    formatter: (params: Array<{ dataIndex: number }>) => {
      const row = rows[params[0].dataIndex]
      const share = total > 0 ? percent(Math.max(0, row.totalCents) / total) : '—'
      return tipTitle(p, `${row.type}（${row.supplierCount} 家 · 占 ${share}）`)
        + tipRow(p.series[0], '调货净额', yuan(row.directCents))
        + tipRow(p.series[1], '采购单', yuan(row.orderCents))
        + tipRow(p.series[2], '运费分摊', yuan(row.freightCents))
        + tipRow(p.text1, '合计成本', yuan(row.totalCents))
    },
  }
  option.xAxis = valueAxis(p, (value: number) => axisYuan(value), { splitNumber: 3 })
  option.yAxis = categoryAxis(p, rows.map(row => row.type), { axisLabel: { color: p.text2, fontSize: 11 } })
  option.series = [
    { type: 'bar', name: '调货', stack: 'ch', barMaxWidth: 16, data: rows.map(row => row.directCents), itemStyle: { color: p.series[0] } },
    { type: 'bar', name: '采购单', stack: 'ch', barMaxWidth: 16, data: rows.map(row => row.orderCents), itemStyle: { color: p.series[1] } },
    {
      type: 'bar', name: '运费', stack: 'ch', barMaxWidth: 16, data: rows.map(row => row.freightCents),
      itemStyle: { color: p.series[2], borderRadius: [0, 4, 4, 0] },
    },
  ]
  return option
})

/* ── 3. 未提完采购单筛选（全部 / 仅已付全款未提） ── */
const pickupFilter = ref<'all' | 'paid'>('all')
const visiblePickups = computed(() => {
  const list = data.value?.pendingPickups ?? []
  return pickupFilter.value === 'paid' ? list.filter(item => item.payStatus === 1) : list
})

/* ── 4. 供货商采购额 Top 10 ── */
const topSuppliers = computed(() => data.value?.topSuppliers ?? [])
const maxSupplierTotal = computed(() => Math.max(1, ...topSuppliers.value.map(row => Math.max(0, row.totalCents))))

/* ── 5. 主力规格采购结构（前 7 + 其他） ── */
const specOption = computed(() => {
  const rows = (data.value?.specs ?? []).filter(row => row.totalCents > 0)
  if (!rows.length) return {}
  let items = rows.map(row => ({ spec: row.spec, goods: row.goodsCents, freight: row.freightCents, total: row.totalCents }))
  if (items.length > 8) {
    const rest = items.slice(7)
    items = [
      ...items.slice(0, 7),
      {
        spec: '其他',
        goods: rest.reduce((s, r) => s + r.goods, 0),
        freight: rest.reduce((s, r) => s + r.freight, 0),
        total: rest.reduce((s, r) => s + r.total, 0),
      },
    ]
  }
  items.reverse()
  const total = items.reduce((sum, item) => sum + item.total, 0)
  const p = readChartPalette()
  const option = baseOption(p)
  option.grid = { left: 12, right: 48, top: 8, bottom: 8, containLabel: true }
  option.tooltip = {
    ...option.tooltip,
    trigger: 'item',
    formatter: (params: { dataIndex: number }) => {
      const item = items[params.dataIndex]
      return tipTitle(p, `${item.spec}（占 ${total ? percent(item.total / total) : '—'}）`)
        + tipRow(p.series[0], '货款与费用', yuan(item.goods))
        + (item.freight > 0 ? tipRow(p.series[2], '运费分摊', yuan(item.freight)) : '')
        + tipRow(p.text1, '合计成本', yuan(item.total))
    },
  }
  option.xAxis = valueAxis(p, (value: number) => axisYuan(value), { splitNumber: 3 })
  option.yAxis = categoryAxis(p, items.map(item => item.spec), { axisLabel: { color: p.text2, fontSize: 11 } })
  option.series = [{
    type: 'bar',
    data: items.map(item => item.total),
    barMaxWidth: 14,
    itemStyle: { color: p.series[0], borderRadius: [0, 4, 4, 0] },
    label: {
      show: true, position: 'right', color: p.text2, fontSize: 11,
      formatter: (item: { value: number }) => (total ? percent(item.value / total, 0) : '0%'),
    },
  }]
  return option
})

/* ── 6. 进价异动监控筛选 ── */
const priceMinPct = ref<number>(0.05)
const priceDir = ref<'all' | 'up' | 'down'>('all')
const visiblePriceAlerts = computed(() => {
  const list = data.value?.priceAlerts ?? []
  return list.filter(row => {
    if (Math.abs(row.changeRate) < priceMinPct.value) return false
    if (priceDir.value === 'up' && row.changeRate <= 0) return false
    if (priceDir.value === 'down' && row.changeRate >= 0) return false
    return true
  })
})

/* ── 跳转下钻 ── */
function goPurchase(query?: Record<string, string>) {
  void router.push(query ? { path: '/purchase', query } : { path: '/purchase' })
}
function goInbound() {
  void router.push('/stock-inbound')
}
function openUnpaidKpi() {
  const snap = data.value?.snapshot
  if (snap && snap.unpaidOrderCents > 0 && snap.unpaidDirectCents === 0) {
    goPurchase({ tab: 'orders', payStatus: '0', pickState: 'all' })
  } else {
    goPurchase({ tab: 'direct', payStatus: '0', qtyDirection: 'in' })
  }
}
function openPendingPickupKpi() {
  goPurchase({ tab: 'orders', pickState: 'pending' })
}
function openPayableSupplier(row: PurchasePayableRow) {
  const supQuery: Record<string, string> = row.supplierId > 0
    ? { supplierId: String(row.supplierId) }
    : (row.supplierName && row.supplierName !== '未填供货商' ? { search: row.supplierName } : {})
  if (row.orderUnpaidCents > 0 && row.directUnpaidCents === 0) {
    // 已提完但未结清的采购单会被默认「未提完」筛选藏掉，必须显式带 pickState=all
    goPurchase({ tab: 'orders', payStatus: '0', pickState: 'all', ...supQuery })
    return
  }
  if (row.directUnpaidCents === 0 && row.unrefundedCents > 0) {
    goPurchase({ tab: 'direct', qtyDirection: 'out', payStatus: '0', ...supQuery })
    return
  }
  goPurchase({ tab: 'direct', qtyDirection: 'in', payStatus: '0', ...supQuery })
}
function openPendingOrder(row: PurchasePendingPickupRow) {
  void router.push(`/purchase/orders/${row.orderId}`)
}
function openPriceAlert(row: PurchasePriceAlertRow) {
  if (row.latestOrderId) void router.push(`/purchase/orders/${row.latestOrderId}`)
  else void router.push({ path: '/purchase', query: { view: String(row.latestRecordId) } })
}
function formatUnitPrice(cents: number, unit: string) {
  return unit ? `${yuan2(cents)}/${unit}` : yuan2(cents)
}
</script>

<template>
  <div class="an-tab" :class="{ 'an-loading': loading }">
    <!-- ── 加载失败提示（切换日期/仓库失败时清掉旧数字；同筛选刷新失败时保留并提示重试） ── -->
    <section v-if="loadError && !data" class="an-card ap-error-card" role="alert" aria-label="采购分析加载失败">
      <div class="an-empty">
        <strong>采购分析加载失败</strong>
        <div>{{ loadError }}</div>
        <button type="button" class="ap-retry-btn" @click="load()">重试</button>
      </div>
    </section>

    <template v-else>
      <div v-if="loadError" class="ap-error-bar" role="alert">
        <span>最新数据刷新失败（{{ loadError }}），当前显示为上次加载结果</span>
        <button type="button" class="sk-link" @click="load()">重试</button>
      </div>

      <!-- ── 1. 核心 KPI（5 卡：本期净采购成本 + 4 项实时待办/风险） ── -->
      <div class="an-kpis is-5">
        <div class="an-kpi" :title="netCostTitle">
          <div class="an-kpi-label">净采购成本</div>
          <div
            class="an-kpi-value"
            :class="{ 'is-long': data && yuan(data.current.netCostCents).length > 9 }"
            :title="data ? yuan(data.current.netCostCents) : ''"
          >{{ data ? yuan(data.current.netCostCents) : '—' }}</div>
          <div class="an-kpi-line">
            环比 <span class="an-delta" :class="`is-${netCostDelta.tone}`">{{ netCostDelta.arrow }} {{ netCostDelta.text }}</span>
            <span v-if="data"> · 运费 {{ yuan(data.current.freightCents) }}</span>
          </div>
          <div v-if="data" class="an-kpi-line">
            调货 {{ yuan(data.current.directInCents - data.current.directReturnCents - data.current.inboundDirectReturnCents) }}
            · 采购单 {{ yuan(data.current.orderTotalCents - data.current.inboundOrderReturnCents) }}
          </div>
        </div>

        <button
          type="button"
          class="an-kpi is-click"
          title="实时存量（不受时间筛选影响）：调货未付款 + 已开单采购单未结清应付。点击进入进货管理查看未付明细"
          @click="openUnpaidKpi()"
        >
          <div class="an-kpi-label">待付货款总额</div>
          <div
            class="an-kpi-value"
            :class="{
              'is-long': data && yuan(data.snapshot.unpaidTotalCents).length > 9,
              'is-danger': (data?.snapshot.unpaidOver30Cents ?? 0) > 0,
              'is-warn': (data?.snapshot.unpaidOver30Cents ?? 0) === 0 && (data?.snapshot.unpaidTotalCents ?? 0) > 0,
            }"
          >{{ data ? yuan(data.snapshot.unpaidTotalCents) : '—' }}</div>
          <div class="an-kpi-line">
            {{ data?.snapshot.unpaidSupplierCount ?? 0 }} 家供货商 · 调货 {{ data ? yuan(data.snapshot.unpaidDirectCents) : '—' }}
          </div>
          <div class="an-kpi-line">
            <span v-if="(data?.snapshot.unpaidOver30Count ?? 0) > 0" class="an-delta is-bad">
              超 30 天 {{ data!.snapshot.unpaidOver30Count }} 笔（{{ yuan(data!.snapshot.unpaidOver30Cents) }}）
            </span>
            <template v-else>采购单 {{ data ? yuan(data.snapshot.unpaidOrderCents) : '—' }} · 无超 30 天挂账</template>
          </div>
        </button>

        <button
          type="button"
          class="an-kpi is-click"
          title="实时存量：采购单压在供货商处未提回的剩余货值。点击进入未提完采购单列表"
          @click="openPendingPickupKpi()"
        >
          <div class="an-kpi-label">未提货压货值</div>
          <div
            class="an-kpi-value"
            :class="{
              'is-long': data && yuan(data.snapshot.pendingPickupAmountCents).length > 9,
              'is-warn': (data?.snapshot.pendingPickupPaidAmountCents ?? 0) > 0,
            }"
          >{{ data ? yuan(data.snapshot.pendingPickupAmountCents) : '—' }}</div>
          <div class="an-kpi-line">
            <span v-if="(data?.snapshot.pendingPickupPaidAmountCents ?? 0) > 0" class="an-delta is-bad">
              已付全款未提 {{ yuan(data!.snapshot.pendingPickupPaidAmountCents) }}（{{ data!.snapshot.pendingPickupPaidOrderCount }} 单）
            </span>
            <template v-else>无已付全款未提单据</template>
          </div>
          <div class="an-kpi-line">
            {{ data?.snapshot.pendingPickupOrderCount ?? 0 }} 张单 · 存 {{ data?.snapshot.pendingPickupSupplierCount ?? 0 }} 家供货商处
          </div>
        </button>

        <div
          class="an-kpi"
          title="本期采购退货含调货退货及入库后采购退货；待退款为实时存量"
        >
          <div class="an-kpi-label">本期退货 / 待退款</div>
          <div
            class="an-kpi-value"
            :class="{
              'is-long': data && yuan(data.current.returnCents).length > 9,
              'is-danger': (data?.snapshot.unrefundedCents ?? 0) > 0,
            }"
          >{{ data ? yuan(data.current.returnCents) : '—' }}</div>
          <div class="an-kpi-line">
            退货率 {{ data ? percent(data.current.returnRate) : '—' }}
            <span v-if="data"> · <span class="an-delta" :class="`is-${returnRateDelta.tone}`">{{ returnRateDelta.arrow }} {{ returnRateDelta.text }}</span></span>
          </div>
          <div class="an-kpi-line">
            <span v-if="(data?.snapshot.unrefundedCents ?? 0) > 0" class="an-delta is-bad">
              待退款 {{ yuan(data!.snapshot.unrefundedCents) }}（{{ data!.snapshot.unrefundedCount }} 笔）
            </span>
            <template v-else>本期 {{ data?.current.returnCount ?? 0 }} 笔 · 无挂账待退款</template>
          </div>
        </div>

        <button
          type="button"
          class="an-kpi is-click"
          title="实时存量：待审核队列中的调货记录与已提货采购单明细（金额按本次可审核量计）。点击进入采购入库审核"
          @click="goInbound()"
        >
          <div class="an-kpi-label">待入库审核</div>
          <div
            class="an-kpi-value"
            :class="{ 'is-warn': (data?.snapshot.pendingInboundCount ?? 0) > 0 }"
          >{{ data?.snapshot.pendingInboundCount ?? 0 }}<small>笔</small></div>
          <div class="an-kpi-line">
            涉及金额 {{ data ? yuan(data.snapshot.pendingInboundCents) : '—' }}
          </div>
          <div class="an-kpi-line">
            <template v-if="(data?.snapshot.draftOrderCount ?? 0) > 0">另有 {{ data!.snapshot.draftOrderCount }} 张采购单草稿</template>
            <template v-else>点击前往采购入库队列</template>
          </div>
        </button>
      </div>

      <div class="an-grid">
        <!-- ── 2. 采购成本趋势 + 货源渠道结构 ── -->
        <section class="an-card an-s8" aria-label="采购成本趋势">
          <header class="an-card-head">
            <div>
              <h3 class="an-card-title">采购成本趋势</h3>
              <p class="an-card-sub">调货净额 + 已开单采购单（含费用）+ 已入库运费分摊 · {{ period.label }}</p>
            </div>
            <div class="an-card-right">
              <div class="an-seg" role="group" aria-label="汇总粒度">
                <button
                  v-for="item in GRANULARITY" :key="item.value" type="button"
                  :class="{ 'is-on': granularity === item.value }" @click="granularity = item.value"
                >{{ item.label }}</button>
              </div>
            </div>
          </header>
          <div v-if="data && !hasTrendData" class="an-empty">这段时间没有采购记录</div>
          <div v-else class="an-chart"><EChart :option="trendOption" :height="300" label="采购成本堆叠趋势图" /></div>
        </section>

        <section class="an-card an-s4" aria-label="货源渠道结构">
          <header class="an-card-head">
            <div>
              <h3 class="an-card-title">货源渠道结构</h3>
              <p class="an-card-sub">按供货商类型汇总本期总成本（含运费分摊）</p>
            </div>
          </header>
          <div v-if="data && !supplierTypes.length" class="an-empty">这段时间没有采购记录</div>
          <template v-else>
            <div class="an-chart"><EChart :option="channelOption" :height="176" label="供货商类型成本分布" /></div>
            <table class="sk-table">
              <thead>
                <tr><th>渠道类型</th><th class="num">供货商</th><th class="num">采购成本</th><th class="num">占比</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in supplierTypes" :key="row.type">
                  <td class="strong">{{ row.type }}</td>
                  <td class="num muted">{{ row.supplierCount }} 家</td>
                  <td class="num">{{ yuan(row.totalCents) }}</td>
                  <td class="num muted">{{ supplierTypesTotal ? percent(Math.max(0, row.totalCents) / supplierTypesTotal, 0) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </template>
        </section>

        <!-- ── 3. 风险与待办：供货商应付账龄 + 未提完采购单跟踪 ── -->
        <section class="an-card an-s6" aria-label="供货商应付账款与账龄">
          <header class="an-card-head">
            <div>
              <h3 class="an-card-title">供货商应付账款与账龄</h3>
              <p class="an-card-sub">实时存量（调货 + 采购单合并）· 含退货待退款抵扣提示，点行按供货商筛选未结清明细</p>
            </div>
            <div class="an-card-right">
              <button type="button" class="sk-link" @click="goPurchase()">进货管理 →</button>
            </div>
          </header>
          <div class="an-scroll">
            <table class="sk-table">
              <thead>
                <tr>
                  <th>供货商</th>
                  <th class="num">调货未付</th>
                  <th class="num">采购单未付</th>
                  <th class="num">合计待付</th>
                  <th class="num">待退款</th>
                  <th class="num">最长账龄</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in data?.payables ?? []"
                  :key="`${row.supplierId}-${row.supplierName}`"
                  class="is-row"
                  @click="openPayableSupplier(row)"
                >
                  <td>
                    <button type="button" class="ap-row-link strong" @click.stop="openPayableSupplier(row)">{{ row.supplierName }}</button>
                    <span class="ap-type-tag">{{ row.supplierType }}</span>
                  </td>
                  <td class="num muted">{{ row.directUnpaidCents ? yuan(row.directUnpaidCents) : '—' }}</td>
                  <td class="num muted">{{ row.orderUnpaidCents ? yuan(row.orderUnpaidCents) : '—' }}</td>
                  <td class="num strong" :class="{ 'is-danger': row.maxAgingDays > 30 }">{{ row.totalUnpaidCents ? yuan(row.totalUnpaidCents) : '—' }}</td>
                  <td class="num" :class="row.unrefundedCents ? 'is-in' : 'muted'">{{ row.unrefundedCents ? yuan(row.unrefundedCents) : '—' }}</td>
                  <td class="num" :class="{ 'is-danger': row.maxAgingDays > 30, muted: !row.oldestUnpaidDate }">
                    {{ row.oldestUnpaidDate ? `${row.maxAgingDays} 天` : '—' }}
                  </td>
                </tr>
                <tr v-if="data && !data.payables.length"><td colspan="6" class="muted">当前没有未结清应付或待退款</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="an-card an-s6" aria-label="未提完采购单跟踪">
          <header class="an-card-head">
            <div>
              <h3 class="an-card-title">未提完采购单跟踪</h3>
              <p class="an-card-sub">实时压货清单 · 优先置顶「已付全款未提完」，点行打开采购单</p>
            </div>
            <div class="an-card-right">
              <div class="an-seg" role="group" aria-label="筛选压货单据">
                <button type="button" :class="{ 'is-on': pickupFilter === 'all' }" @click="pickupFilter = 'all'">全部</button>
                <button type="button" :class="{ 'is-on': pickupFilter === 'paid' }" @click="pickupFilter = 'paid'">已付未提</button>
              </div>
            </div>
          </header>
          <div class="an-scroll">
            <table class="sk-table">
              <thead>
                <tr>
                  <th>采购单号</th>
                  <th>供货商</th>
                  <th class="num">已压</th>
                  <th>提货进度</th>
                  <th class="num">未提货值</th>
                  <th>付款</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in visiblePickups"
                  :key="row.orderId"
                  class="is-row"
                  @click="openPendingOrder(row)"
                >
                  <td class="nowrap">
                    <button type="button" class="ap-row-link strong tnum" @click.stop="openPendingOrder(row)">{{ row.orderNo }}</button>
                  </td>
                  <td>{{ row.supplierName }}</td>
                  <td class="num nowrap" :class="{ 'is-danger': row.ageDays >= 30 }">{{ row.ageDays }} 天</td>
                  <td class="nowrap">
                    <span class="an-bar"><i :style="{ width: `${Math.round(row.pickRate * 100)}%` }" /></span>
                    <span class="muted tnum">{{ percent(row.pickRate, 0) }}</span>
                  </td>
                  <td class="num strong">{{ yuan(row.pendingAmountCents) }}</td>
                  <td class="nowrap">
                    <span v-if="row.payStatus === 1" class="pill pill--pending">已付未提</span>
                    <span v-else class="pill pill--draft">未结清</span>
                  </td>
                </tr>
                <tr v-if="data && !visiblePickups.length">
                  <td colspan="6" class="muted">{{ pickupFilter === 'paid' ? '没有已付全款但未提完的采购单' : '所有已开单采购单均已提完' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- ── 4. 进阶：供货商采购额 Top 10 + 主力规格采购结构 ── -->
        <section class="an-card an-s7" aria-label="供货商采购额 Top 10">
          <header class="an-card-head">
            <div>
              <h3 class="an-card-title">供货商采购额 Top 10</h3>
              <p class="an-card-sub">本期合并调货、采购单与运费分摊，附退货率与当前实时未付余额</p>
            </div>
          </header>
          <div class="an-scroll">
            <table class="sk-table">
              <thead>
                <tr>
                  <th>供货商</th>
                  <th class="num">调货</th>
                  <th class="num">采购单</th>
                  <th class="num">运费</th>
                  <th class="num">采购总成本</th>
                  <th class="num">退货率</th>
                  <th class="num">当前未付</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, index) in topSuppliers" :key="`${row.supplierId}-${row.supplierName}`">
                  <td>
                    <span class="ap-rank tnum">{{ index + 1 }}</span>
                    <span class="strong">{{ row.supplierName }}</span>
                    <span class="ap-type-tag">{{ row.supplierType }}</span>
                  </td>
                  <td class="num muted">{{ row.directCents ? yuan(row.directCents) : '—' }}</td>
                  <td class="num muted">{{ row.orderCents ? yuan(row.orderCents) : '—' }}</td>
                  <td class="num muted">{{ row.freightCents ? yuan(row.freightCents) : '—' }}</td>
                  <td class="num nowrap">
                    <span class="an-bar"><i :style="{ width: `${Math.max(4, Math.round((Math.max(0, row.totalCents) / maxSupplierTotal) * 100))}%` }" /></span>
                    <span class="strong">{{ yuan(row.totalCents) }}</span>
                  </td>
                  <td class="num" :class="{ 'is-danger': row.returnRate >= 0.05, muted: row.returnRate === 0 }">
                    {{ row.returnRate > 0 ? percent(row.returnRate) : '—' }}
                  </td>
                  <td class="num" :class="{ 'is-danger': row.unpaidCents > 0, muted: row.unpaidCents === 0 }">
                    {{ row.unpaidCents > 0 ? yuan(row.unpaidCents) : '—' }}
                  </td>
                </tr>
                <tr v-if="data && !topSuppliers.length"><td colspan="7" class="muted">这段时间没有采购记录</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="an-card an-s5" aria-label="主力规格采购结构">
          <header class="an-card-head">
            <div>
              <h3 class="an-card-title">主力规格采购结构</h3>
              <p class="an-card-sub">各规格本期采购总成本占比（含运费分摊）· 前 7 规格 + 其他</p>
            </div>
          </header>
          <div v-if="data && !(data.specs.length)" class="an-empty">这段时间没有采购记录</div>
          <div v-else class="an-chart"><EChart :option="specOption" :height="320" label="各规格采购总成本占比" /></div>
        </section>

        <!-- ── 5. 进阶：进价异动监控 ── -->
        <section class="an-card an-s12" aria-label="进价异动监控">
          <header class="an-card-head">
            <div>
              <h3 class="an-card-title">进价异动监控</h3>
              <p class="an-card-sub">同单位或按明确规格换算后对比本期最新进价与上次历史进价；点行查看对应记录详情</p>
            </div>
            <div class="an-card-right">
              <div class="an-seg" role="group" aria-label="涨跌方向">
                <button type="button" :class="{ 'is-on': priceDir === 'all' }" @click="priceDir = 'all'">全部</button>
                <button type="button" :class="{ 'is-on': priceDir === 'up' }" @click="priceDir = 'up'">涨价</button>
                <button type="button" :class="{ 'is-on': priceDir === 'down' }" @click="priceDir = 'down'">降价</button>
              </div>
              <div class="an-seg" role="group" aria-label="波动阈值">
                <button type="button" :class="{ 'is-on': priceMinPct === 0.05 }" @click="priceMinPct = 0.05">≥ 5%</button>
                <button type="button" :class="{ 'is-on': priceMinPct === 0.01 }" @click="priceMinPct = 0.01">≥ 1%</button>
              </div>
            </div>
          </header>
          <div class="an-scroll">
            <table class="sk-table">
              <thead>
                <tr>
                  <th>编号</th>
                  <th>规格</th>
                  <th>供货商</th>
                  <th class="num">上次进价</th>
                  <th class="num">最新进价</th>
                  <th class="num">涨跌幅</th>
                  <th class="num">本期采购</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in visiblePriceAlerts"
                  :key="`${row.goodsId}-${row.code}-${row.latestRecordId}`"
                  class="is-row"
                  @click="openPriceAlert(row)"
                >
                  <td class="nowrap">
                    <button type="button" class="ap-row-link strong" @click.stop="openPriceAlert(row)">{{ row.code }}</button>
                  </td>
                  <td class="muted nowrap">{{ row.spec || '—' }}</td>
                  <td>{{ row.supplierName || '—' }}</td>
                  <td class="num nowrap">
                    <span class="tnum">{{ formatUnitPrice(row.prevPriceCents, row.prevUnit) }}</span>
                    <span v-if="row.converted && row.prevUnit !== row.unit" class="ap-date-sub tnum">折 {{ formatUnitPrice(row.prevNormPriceCents, row.unit) }}</span>
                    <span class="ap-date-sub tnum">{{ row.prevDate }}</span>
                  </td>
                  <td class="num nowrap">
                    <span class="strong tnum">{{ formatUnitPrice(row.latestPriceCents, row.latestUnit) }}</span>
                    <span v-if="row.converted && row.latestUnit !== row.unit" class="ap-date-sub tnum">折 {{ formatUnitPrice(row.latestNormPriceCents, row.unit) }}</span>
                    <span class="ap-date-sub tnum">{{ row.latestDate }}</span>
                  </td>
                  <td class="num nowrap">
                    <span class="an-delta" :class="row.changeRate > 0 ? 'is-bad' : 'is-good'">
                      {{ row.changeRate > 0 ? '▲ +' : '▼ −' }}{{ percent(Math.abs(row.changeRate)) }}
                    </span>
                  </td>
                  <td class="num muted">{{ row.rangeCount }} 次</td>
                </tr>
                <tr v-if="data && !visiblePriceAlerts.length">
                  <td colspan="7" class="muted">本期没有达到阈值的进价波动</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./analytics.css"></style>
<style scoped>
.an-tab { display: flex; flex-direction: column; gap: 12px; }
button.an-kpi { width: 100%; font: inherit; text-align: left; }
button.an-kpi:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: 2px; }
.ap-row-link {
  padding: 0; border: none; background: transparent;
  font: inherit; color: var(--fui-text-1); text-align: left; cursor: pointer;
}
.ap-row-link:hover { color: var(--fui-brand); text-decoration: underline; }
.ap-row-link:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: 2px; border-radius: var(--fui-radius-sm); }
.ap-rank { display: inline-block; min-width: 18px; color: var(--fui-text-3); font-size: var(--fui-fs-xs); }
.ap-type-tag {
  margin-left: 6px; padding: 0 6px; border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: var(--fui-fs-xs); font-weight: 400; white-space: nowrap;
}
.ap-date-sub { margin-left: 6px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.ap-error-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 8px 16px; border: 1px solid var(--fui-warning-stroke); border-radius: var(--fui-radius-lg);
  background: var(--fui-warning-bg); color: var(--fui-warning-fg); font-size: var(--fui-fs-sm);
}
.ap-retry-btn {
  margin-top: 12px; padding: 6px 16px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
}
.ap-retry-btn:hover { background: var(--fui-neutral-hover); }
.ap-retry-btn:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: 2px; }
</style>
