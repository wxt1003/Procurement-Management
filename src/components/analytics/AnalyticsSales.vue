<script setup lang="ts">
/**
 * 数据分析 › 销售分析：销售趋势（下方一格毛利率，不做双纵轴）、编号 ABC 分级、规格结构、客户排行。
 * 定价来源卡片按用户要求不上看板（2026-10-12）。客户只有新系统有数据（停用日之后）。
 */
import { computed, ref, watch } from 'vue'
import EChart from './EChart.vue'
import { baseOption, categoryAxis, readChartPalette, tipRow, tipTitle, valueAxis } from './chartTheme'
import { getAnalyticsSales, type AnalyticsSales, type CustomerSalesRow } from '../../services/analyticsService'
import {
  axisYuan,
  bucketDaily,
  classifyAbc,
  percent,
  yuan,
  type Granularity,
  type Period,
} from '../../domain/analyticsPresentation'
import { customerTypeLabel } from '../../domain/ledgerPresentation'
import type { CustomerType } from '../../types'
import { useAppToast } from '../../composables/useAppToast'

const props = defineProps<{
  period: Period
  warehouseId: number
  reloadKey: number
}>()

const appToast = useAppToast()
const data = ref<AnalyticsSales | null>(null)
const loading = ref(false)
const granularity = ref<Granularity>('day')
let seq = 0

async function load() {
  if (!props.warehouseId) return
  const mine = ++seq
  loading.value = true
  try {
    const result = await getAnalyticsSales(props.period.range, props.warehouseId)
    if (mine === seq) data.value = result
  } catch (err) {
    if (mine === seq) appToast.error('销售分析加载失败', err)
  } finally {
    if (mine === seq) loading.value = false
  }
}

watch(() => [props.period.range.from, props.period.range.to, props.warehouseId, props.reloadKey], load, { immediate: true })
// 近 90 天按日太密，默认按周；切回短区间时回到按日
watch(() => props.period.range.from, () => {
  const days = data.value?.daily.length ?? 0
  if (granularity.value === 'day' && days > 60) granularity.value = 'week'
})

const GRANULARITY: Array<{ value: Granularity; label: string }> = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
]

/* ── 趋势：上格销售额柱，下格毛利率线，共用横轴 ── */
const trendOption = computed(() => {
  const d = data.value
  if (!d) return {}
  const p = readChartPalette()
  const buckets = bucketDaily(d.daily, granularity.value)
  const labels = buckets.map(bucket => bucket.label)
  const withMargin = d.canViewCost
  const option = baseOption(p)
  if (withMargin) {
    option.grid = [
      { left: 12, right: 16, top: 16, height: '54%', containLabel: true },
      { left: 12, right: 16, top: '72%', bottom: 8, containLabel: true },
    ]
    option.xAxis = [
      categoryAxis(p, labels, { gridIndex: 0, axisLabel: { show: false } }),
      categoryAxis(p, labels, { gridIndex: 1 }),
    ]
    option.yAxis = [
      valueAxis(p, (value: number) => axisYuan(value), { gridIndex: 0 }),
      valueAxis(p, '{value}%', { gridIndex: 1, splitNumber: 2, scale: true }),
    ]
    option.axisPointer = { link: [{ xAxisIndex: 'all' }] }
  } else {
    option.xAxis = categoryAxis(p, labels)
    option.yAxis = valueAxis(p, (value: number) => axisYuan(value))
  }
  option.tooltip.formatter = (params: Array<{ dataIndex: number }>) => {
    const bucket = buckets[params[0].dataIndex]
    return tipTitle(p, granularity.value === 'day' ? bucket.from : `${bucket.from} 起`)
      + tipRow(p.series[0], '净销售额', yuan(bucket.netCents))
      + (withMargin ? tipRow(p.series[1], '毛利率', bucket.marginRate === null ? '—' : percent(bucket.marginRate)) : '')
  }
  option.series = [{ type: 'bar', name: '净销售额', data: buckets.map(bucket => bucket.netCents), barMaxWidth: 18, itemStyle: { color: p.series[0], borderRadius: [4, 4, 0, 0] } }]
  if (withMargin) {
    option.series.push({
      type: 'line', name: '毛利率', xAxisIndex: 1, yAxisIndex: 1, connectNulls: true, showSymbol: false, symbolSize: 8,
      data: buckets.map(bucket => (bucket.marginRate === null ? null : +(bucket.marginRate * 100).toFixed(1))),
      lineStyle: { width: 2, color: p.series[1] }, itemStyle: { color: p.series[1] },
    })
  }
  return option
})

/* ── ABC：累计占比曲线 + 70% / 90% 参考线 ── */
const abcRows = computed(() => classifyAbc(data.value?.goods ?? []))
const abcTotal = computed(() => abcRows.value.reduce((sum, row) => sum + row.netCents, 0))
const abcGroups = computed(() => (['A', 'B', 'C'] as const).map(cls => {
  const rows = abcRows.value.filter(row => row.cls === cls)
  return { cls, count: rows.length, netCents: rows.reduce((sum, row) => sum + row.netCents, 0) }
}))
const ABC_ADVICE = { A: '保证不断货，重点盯结存', B: '正常补货', C: '少备货，考虑清理' }
const abcOption = computed(() => {
  const rows = abcRows.value
  if (!rows.length) return {}
  const p = readChartPalette()
  const option = baseOption(p)
  option.grid = { left: 12, right: 24, top: 24, bottom: 8, containLabel: true }
  option.xAxis = categoryAxis(p, rows.map((_, i) => `第 ${i + 1}`), { axisLabel: { color: p.text3, fontSize: 11, interval: Math.max(0, Math.ceil(rows.length / 8) - 1) } })
  option.yAxis = valueAxis(p, '{value}%', { max: 100 })
  option.tooltip.formatter = (params: Array<{ dataIndex: number }>) => {
    const row = rows[params[0].dataIndex]
    return tipTitle(p, `第 ${params[0].dataIndex + 1} 名 · ${row.code}（${row.cls} 类）`)
      + tipRow(p.series[0], '累计占比', percent(row.cumulative))
      + tipRow(p.text3, '本编号', yuan(row.netCents))
  }
  option.series = [{
    type: 'line', data: rows.map(row => +(row.cumulative * 100).toFixed(1)), showSymbol: false, symbolSize: 8,
    lineStyle: { width: 2, color: p.series[0] }, itemStyle: { color: p.series[0] },
    markLine: {
      silent: true, symbol: 'none', lineStyle: { color: p.text3, type: 'dashed' },
      label: { position: 'insideStartTop', color: p.text3, fontSize: 11, formatter: (item: { value: number }) => (item.value === 70 ? 'A / B 分界 70%' : 'B / C 分界 90%') },
      data: [{ yAxis: 70 }, { yAxis: 90 }],
    },
  }]
  return option
})

/* ── 规格结构：前 7 个规格 + 其他 ── */
const specOption = computed(() => {
  const goods = (data.value?.goods ?? []).filter(row => row.netCents > 0)
  if (!goods.length) return {}
  const bySpec = new Map<string, number>()
  for (const row of goods) bySpec.set(row.spec || '未填规格', (bySpec.get(row.spec || '未填规格') ?? 0) + row.netCents)
  let specs = [...bySpec.entries()].sort((a, b) => b[1] - a[1])
  if (specs.length > 8) specs = [...specs.slice(0, 7), ['其他', specs.slice(7).reduce((sum, item) => sum + item[1], 0)]]
  specs.reverse()
  const total = specs.reduce((sum, item) => sum + item[1], 0)
  const p = readChartPalette()
  const option = baseOption(p)
  option.grid = { left: 12, right: 48, top: 8, bottom: 8, containLabel: true }
  option.tooltip = { ...option.tooltip, trigger: 'item', formatter: (item: { dataIndex: number }) => tipRow(p.series[0], specs[item.dataIndex][0], `${yuan(specs[item.dataIndex][1])} · ${percent(specs[item.dataIndex][1] / total)}`) }
  option.xAxis = valueAxis(p, (value: number) => axisYuan(value), { splitNumber: 3 })
  option.yAxis = categoryAxis(p, specs.map(item => item[0]), { axisLabel: { color: p.text2, fontSize: 11 } })
  option.series = [{
    type: 'bar', data: specs.map(item => item[1]), barMaxWidth: 14, itemStyle: { color: p.series[0], borderRadius: [0, 4, 4, 0] },
    label: { show: true, position: 'right', color: p.text2, fontSize: 11, formatter: (item: { value: number }) => percent(item.value / total, 0) },
  }]
  return option
})

/* ── 客户排行：按类型筛选 ── */
const customerType = ref<'' | CustomerType>('')
const CUSTOMER_TYPES: Array<{ value: '' | CustomerType; label: string }> = [
  { value: '', label: '全部' },
  { value: 'COMPANY', label: '公司客户' },
  { value: 'RETAIL', label: '零售客户' },
  { value: 'INDIVIDUAL', label: '个人客户' },
]
const allCustomers = computed(() => data.value?.customers ?? [])
const customers = computed(() => allCustomers.value.filter(row => !customerType.value || row.type === customerType.value))
const maxCustomerNet = computed(() => Math.max(1, ...customers.value.map(row => row.netCents)))
const customerSub = computed(() => {
  const since = data.value?.customersSince ? `客户数据从 ${data.value.customersSince} 起（lk361 没有导客户）；` : ''
  if (!customerType.value) return `${since}沉睡 = 累计 6 单以上、近 30 天没下单；散客不进排行`
  const net = customers.value.reduce((sum, row) => sum + row.netCents, 0)
  const all = allCustomers.value.reduce((sum, row) => sum + row.netCents, 0)
  return `${since}${customerTypeLabel(customerType.value)} ${customers.value.length} 位，净销售额 ${yuan(net)}，占有名客户的 ${all ? percent(net / all, 0) : '—'}`
})
function customerTitle(row: CustomerSalesRow) {
  if (!row.addresses.length) return row.name
  return row.addresses.length === 1 ? `${row.name} · ${row.addresses[0]}` : `${row.name}\n${row.addresses.join('\n')}`
}
</script>

<template>
  <div class="an-grid" :class="{ 'an-loading': loading }">
    <section class="an-card an-s12" aria-label="销售趋势">
      <header class="an-card-head">
        <div>
          <h3 class="an-card-title">销售趋势</h3>
          <p class="an-card-sub">净销售额（含单据费用）<template v-if="data?.canViewCost">；下方为毛利率（只算货款、不含单据费用）</template></p>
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
      <div class="an-chart"><EChart :option="trendOption" :height="320" label="净销售额与毛利率走势" /></div>
    </section>

    <section class="an-card an-s7" aria-label="编号 ABC 分级">
      <header class="an-card-head">
        <div>
          <h3 class="an-card-title">编号 ABC 分级</h3>
          <p class="an-card-sub">按净销售额从高到低累计：前 70% 为 A 类，70–90% 为 B 类，其余 C 类</p>
        </div>
      </header>
      <div v-if="!abcRows.length" class="an-empty">这段时间没有销售</div>
      <template v-else>
        <div class="an-chart"><EChart :option="abcOption" :height="240" label="编号累计销售额占比" /></div>
        <table class="sk-table">
          <thead>
            <tr><th>分级</th><th class="num">编号数</th><th class="num">占编号</th><th class="num">销售额</th><th class="num">占销售额</th><th>建议</th></tr>
          </thead>
          <tbody>
            <tr v-for="group in abcGroups" :key="group.cls">
              <td class="strong">{{ group.cls }} 类</td>
              <td class="num">{{ group.count }}</td>
              <td class="num">{{ percent(group.count / abcRows.length, 0) }}</td>
              <td class="num">{{ yuan(group.netCents) }}</td>
              <td class="num">{{ abcTotal ? percent(group.netCents / abcTotal, 0) : '—' }}</td>
              <td class="muted">{{ ABC_ADVICE[group.cls] }}</td>
            </tr>
          </tbody>
        </table>
      </template>
    </section>

    <section class="an-card an-s5" aria-label="规格结构">
      <header class="an-card-head">
        <div>
          <h3 class="an-card-title">规格结构</h3>
          <p class="an-card-sub">各规格净销售额占比（货款）；lk361 外调商品多数没填规格</p>
        </div>
      </header>
      <div v-if="!abcRows.length" class="an-empty">这段时间没有销售</div>
      <div v-else class="an-chart"><EChart :option="specOption" :height="320" label="各规格净销售额" /></div>
    </section>

    <section class="an-card an-s12" aria-label="客户排行">
      <header class="an-card-head">
        <div>
          <h3 id="an-customer-rank-title" class="an-card-title">客户排行</h3>
          <p class="an-card-sub">{{ customerSub }}</p>
        </div>
        <div class="an-card-right">
          <div class="an-seg" role="group" aria-label="客户类型">
            <button
              v-for="item in CUSTOMER_TYPES" :key="item.value" type="button"
              :class="{ 'is-on': customerType === item.value }" @click="customerType = item.value"
            >{{ item.label }}</button>
          </div>
        </div>
      </header>
      <div class="an-scroll" tabindex="0" role="region" aria-labelledby="an-customer-rank-title">
        <table class="sk-table">
          <thead>
            <tr>
              <th>客户 / 地址</th><th>类型</th><th class="num">单数</th><th>净销售额</th>
              <th v-if="data?.canViewCost" class="num" title="只算有成本快照的货款，不含单据费用；括号内为毛利率">毛利润</th>
              <th class="num">最近下单</th><th class="num">累计单数</th><th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in customers" :key="row.id">
              <td class="an-customer-cell" :title="customerTitle(row)">
                <span class="an-customer-wrap">
                  <span class="strong an-customer-name">{{ row.name }}</span>
                  <span v-if="row.addresses.length" class="an-customer-addr">{{ row.addresses[0] }}</span>
                  <span v-if="row.addresses.length > 1" class="an-addr-more tnum">+{{ row.addresses.length - 1 }}</span>
                </span>
              </td>
              <td class="muted nowrap">{{ customerTypeLabel(row.type as CustomerType) }}</td>
              <td class="num">{{ row.orders }}</td>
              <td class="tnum nowrap"><span class="an-bar"><i :style="{ width: `${Math.max(0, row.netCents / maxCustomerNet * 100)}%` }" /></span>{{ yuan(row.netCents) }}</td>
              <td v-if="data?.canViewCost" class="num nowrap">
                <template v-if="row.profitCents !== null">
                  <span>{{ yuan(row.profitCents) }}</span>
                  <span v-if="row.marginRate !== null" class="an-margin-rate">({{ percent(row.marginRate) }})</span>
                </template>
                <span v-else class="muted">—</span>
              </td>
              <td class="num muted nowrap">{{ row.lastDate || '—' }}</td>
              <td class="num muted">{{ row.totalOrders }}</td>
              <td><span v-if="row.sleeping" class="pill pill--pending pill--plain">沉睡</span></td>
            </tr>
            <tr v-if="data && !customers.length">
              <td :colspan="data.canViewCost ? 8 : 7" class="muted">这段时间没有{{ customerType ? customerTypeLabel(customerType) : '客户' }}下单</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./analytics.css"></style>
<style scoped>
.an-customer-cell { max-width: 340px; }
.an-customer-wrap { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.an-customer-name { flex-shrink: 0; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.an-customer-addr {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.an-addr-more {
  flex-shrink: 0;
  padding: 0 4px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  line-height: 16px;
}
.an-margin-rate { margin-left: 4px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
</style>
