<script setup lang="ts">
/**
 * 数据分析 › 经营总览：指标卡（环比 + 同比）、销售趋势（叠去年同期）、往年同期、值得注意、畅销编号。
 * 停用日前的销售数字来自 lk361 汇总（后端拼好），lk361 的毛利按它自己的成本价算，界面注明口径。
 */
import { computed, ref, watch } from 'vue'
import EChart from './EChart.vue'
import AnalyticsBriefCard from './AnalyticsBriefCard.vue'
import { baseOption, categoryAxis, legend, readChartPalette, tipRow, tipTitle, valueAxis } from './chartTheme'
import {
  getAnalyticsOverview,
  getAnalyticsYoy,
  type AnalyticsInsight,
  type AnalyticsOverview,
  type AnalyticsYoy,
  type AiBriefContent,
} from '../../services/analyticsService'
import {
  axisYuan,
  bucketDaily,
  deltaOf,
  percent,
  shiftYear,
  yuan,
  type DeltaView,
  type Period,
} from '../../domain/analyticsPresentation'
import { useAppToast } from '../../composables/useAppToast'

const props = defineProps<{
  period: Period
  warehouseId: number
  /** 变化即重新取数（数据同步、刷新按钮） */
  reloadKey: number
}>()

const emit = defineEmits<{ go: [tab: 'sales' | 'stock' | 'ai'] }>()

const appToast = useAppToast()
const data = ref<AnalyticsOverview | null>(null)
const yoy = ref<AnalyticsYoy | null>(null)
const loading = ref(false)
let seq = 0

async function load() {
  if (!props.warehouseId) return
  const mine = ++seq
  loading.value = true
  try {
    const [overview, years] = await Promise.all([
      getAnalyticsOverview(props.period.range, props.period.previous, props.warehouseId),
      getAnalyticsYoy(props.warehouseId),
    ])
    if (mine !== seq) return
    data.value = overview
    yoy.value = years
  } catch (err) {
    if (mine === seq) appToast.error('经营总览加载失败', err)
  } finally {
    if (mine === seq) loading.value = false
  }
}

watch(() => [props.period.range.from, props.period.range.to, props.warehouseId, props.reloadKey], load, { immediate: true })

/* ── 指标卡 ── */
interface Kpi {
  label: string
  value: string
  unit?: string
  vsPrevious: DeltaView
  vsLastYear: DeltaView
  locked?: boolean
  note?: string
  title?: string
}

const kpis = computed<Kpi[]>(() => {
  const d = data.value
  if (!d) return []
  const { current: c, previous: p, lastYear: y } = d
  const legacyNote = d.cutoff && y.legacyDays > 0 ? 'lk361 口径' : ''
  const tiles: Kpi[] = [
    {
      label: '净销售额', value: yuan(c.netCents),
      vsPrevious: deltaOf(c.netCents, p.netCents), vsLastYear: deltaOf(c.netCents, y.netCents),
      title: '已过账出库 − 退货（被红冲的单不计），含单据费用',
    },
    d.canViewCost
      ? {
        label: '毛利额', value: yuan(c.profitCents ?? 0),
        vsPrevious: deltaOf(c.profitCents, p.profitCents), vsLastYear: deltaOf(c.profitCents, y.profitCents),
        title: '只算货款、不含单据费用；没有成本的行不计',
      }
      : lockedKpi('毛利额'),
    d.canViewCost
      ? {
        label: '毛利率', value: c.marginRate === null ? '—' : percent(c.marginRate),
        vsPrevious: deltaOf(c.marginRate, p.marginRate, { isRate: true }),
        vsLastYear: deltaOf(c.marginRate, y.marginRate, { isRate: true }),
        note: legacyNote,
        title: legacyNote ? 'lk361 时期按 lk361 自己的成本价计算，和新系统入库成本口径不完全相同' : '毛利 ÷ 有成本的那部分货款',
      }
      : lockedKpi('毛利率'),
    {
      label: '出库单数', value: c.orders.toLocaleString('zh-CN'), unit: '单',
      vsPrevious: deltaOf(c.orders, p.orders), vsLastYear: deltaOf(c.orders, y.orders),
    },
    {
      label: '客单价', value: yuan(c.avgOrderCents),
      vsPrevious: deltaOf(c.avgOrderCents, p.avgOrderCents), vsLastYear: deltaOf(c.avgOrderCents, y.avgOrderCents),
      title: '出库合计 ÷ 出库单数',
    },
    {
      label: '退货率', value: percent(c.returnRate),
      vsPrevious: deltaOf(c.returnRate, p.returnRate, { isRate: true, upIsGood: false }),
      vsLastYear: deltaOf(c.returnRate, y.returnRate, { isRate: true, upIsGood: false }),
      title: '退货合计 ÷ 出库合计',
    },
  ]
  return tiles
})

function lockedKpi(label: string): Kpi {
  const flat: DeltaView = { text: '', tone: 'flat', arrow: '' }
  return { label, value: '无权限查看', vsPrevious: flat, vsLastYear: flat, locked: true }
}

/* ── 销售趋势：本期柱 + 去年同期折线，同一根轴；超过 31 天按周 ── */
const trendOption = computed(() => {
  const d = data.value
  if (!d) return {}
  const p = readChartPalette()
  const weekly = d.daily.current.length > 31
  const cur = bucketDaily(d.daily.current, weekly ? 'week' : 'day')
  // 去年同期按「同一日历日」逐日对齐后再分组，标签用今年的日期
  const lastYearByDate = new Map(d.daily.lastYear.map(point => [point.date, point.netCents]))
  const aligned = d.daily.current.map(point => ({ ...point, netCents: lastYearByDate.get(shiftYear(point.date, -1)) ?? 0 }))
  const ly = bucketDaily(aligned, weekly ? 'week' : 'day')
  const hasLastYear = ly.some(bucket => bucket.netCents !== 0)
  const option = baseOption(p)
  option.grid = { left: 12, right: 48, top: 32, bottom: 8, containLabel: true }
  option.legend = legend(p)
  option.xAxis = categoryAxis(p, cur.map(bucket => weekly ? `${bucket.label} 起` : bucket.label))
  option.yAxis = valueAxis(p, (value: number) => axisYuan(value))
  option.tooltip.formatter = (params: Array<{ dataIndex: number }>) => {
    const i = params[0].dataIndex
    const a = cur[i].netCents
    const b = ly[i]?.netCents ?? 0
    return tipTitle(p, weekly ? `${cur[i].from} 起 7 天` : cur[i].from)
      + tipRow(p.series[0], '本期', yuan(a))
      + (hasLastYear ? tipRow(p.series[1], '去年同期', yuan(b)) + tipTitle(p, `同比 ${b ? `${a >= b ? '+' : ''}${percent(a / b - 1)}` : '—'}`) : '')
  }
  option.series = [
    { type: 'bar', name: '本期', data: cur.map(bucket => bucket.netCents), barMaxWidth: 18, itemStyle: { color: p.series[0], borderRadius: [4, 4, 0, 0] } },
  ]
  if (hasLastYear) {
    option.series.push({
      type: 'line', name: '去年同期', data: ly.map(bucket => bucket.netCents), showSymbol: false, symbolSize: 8,
      lineStyle: { width: 2, color: p.series[1] }, itemStyle: { color: p.series[1] },
      endLabel: { show: true, color: p.text2, fontSize: 11, formatter: '去年' },
    })
  }
  return option
})

/* ── 往年同期：今年与前两年每月净销售额；今年最后一个月没过完，画虚线 ── */
const yoyYears = computed(() => yoy.value?.years ?? [])
const throughText = computed(() => {
  const through = yoy.value?.through ?? ''
  return through ? `${Number(through.slice(5, 7))}/${Number(through.slice(8))}` : ''
})
const yoyOption = computed(() => {
  const years = yoyYears.value.slice(0, 3)
  if (!years.length) return {}
  const p = readChartPalette()
  const months = Array.from({ length: 12 }, (_, i) => `${i + 1}月`)
  const option = baseOption(p)
  option.grid = { left: 12, right: 48, top: 32, bottom: 8, containLabel: true }
  option.legend = { ...legend(p), data: years.map(item => `${item.year} 年`) }
  option.xAxis = categoryAxis(p, months)
  option.yAxis = valueAxis(p, (value: number) => axisYuan(value))
  option.series = years.map((item, index) => ({
    type: 'line', name: `${item.year} 年`, data: [...item.monthlyNetCents], showSymbol: false, symbolSize: 8,
    lineStyle: { width: 2, color: p.series[index] }, itemStyle: { color: p.series[index] },
    endLabel: { show: true, color: p.text2, fontSize: 11, formatter: String(item.year) },
  }))
  const current = option.series[0].data as Array<number | null>
  let last = current.length - 1
  while (last >= 0 && current[last] === null) last -= 1
  const through = yoy.value?.through ?? ''
  const monthDone = through && through.slice(8) === new Date(Date.UTC(Number(through.slice(0, 4)), Number(through.slice(5, 7)), 0)).toISOString().slice(8, 10)
  if (last > 0 && !monthDone) {
    option.series[0].data = current.map((value, i) => (i < last ? value : null))
    option.series.push({
      type: 'line', name: `${years[0].year} 年`, data: current.map((value, i) => (i >= last - 1 && i <= last ? value : null)),
      showSymbol: true, symbolSize: 8, lineStyle: { width: 2, type: 'dashed', color: p.series[0] }, itemStyle: { color: p.series[0] },
      label: { show: true, position: 'bottom', color: p.text3, fontSize: 11, formatter: (item: { dataIndex: number }) => (item.dataIndex === last ? `${last + 1}月至 ${Number(through.slice(8))} 日` : '') },
      tooltip: { show: false },
    })
  }
  option.tooltip.formatter = (params: Array<{ dataIndex: number; seriesName: string; color: string; value: number | null }>) => {
    const seen = new Set<string>()
    return tipTitle(p, months[params[0].dataIndex]) + params
      .filter(item => item.value !== null && item.value !== undefined && !seen.has(item.seriesName) && seen.add(item.seriesName))
      .map(item => tipRow(item.color, item.seriesName, yuan(item.value as number)))
      .join('')
  }
  return option
})
const showLegacyMarginNote = computed(() => Boolean(yoy.value?.canViewCost && yoy.value?.cutoff))

/* ── 畅销编号 Top 10 ── */
const topOption = computed(() => {
  const rows = [...(data.value?.topGoods ?? [])].reverse()
  if (!rows.length) return {}
  const p = readChartPalette()
  const option = baseOption(p)
  option.grid = { left: 12, right: 64, top: 8, bottom: 8, containLabel: true }
  option.tooltip = {
    ...option.tooltip,
    trigger: 'item',
    formatter: (item: { dataIndex: number }) => {
      const row = rows[item.dataIndex]
      return tipTitle(p, row.spec ? `${row.code} · ${row.spec}` : row.code)
        + tipRow(p.series[0], '净销售额', yuan(row.netCents))
        + tipRow(p.text3, '数量', row.qty.toLocaleString('zh-CN'))
        + (row.marginRate !== null ? tipRow(p.text3, '毛利率', percent(row.marginRate)) : '')
    },
  }
  option.xAxis = valueAxis(p, (value: number) => axisYuan(value), { splitNumber: 3 })
  option.yAxis = categoryAxis(p, rows.map(row => (row.code.length > 14 ? `${row.code.slice(0, 14)}…` : row.code)), { axisLabel: { color: p.text2, fontSize: 11 } })
  option.series = [{
    type: 'bar', data: rows.map(row => row.netCents), barMaxWidth: 14,
    itemStyle: { color: p.series[0], borderRadius: [0, 4, 4, 0] },
    label: { show: true, position: 'right', color: p.text2, fontSize: 11, formatter: (item: { value: number }) => yuan(item.value) },
  }]
  return option
})

/* AI 简报的规则模板版：AI 没启用、还在生成、失败时显示。只列事实，不写建议 */
const briefTemplate = computed<AiBriefContent | null>(() => {
  const d = data.value
  if (!d) return null
  const c = d.current
  const parts = [`${props.period.label}净销售额 ${yuan(c.netCents)}`]
  if (d.previous.netCents) parts.push(`比${props.period.previousLabel}${c.netCents >= d.previous.netCents ? '多' : '少'} ${percent(Math.abs(c.netCents / d.previous.netCents - 1))}`)
  if (d.lastYear.netCents) parts.push(`比去年同期${c.netCents >= d.lastYear.netCents ? '多' : '少'} ${percent(Math.abs(c.netCents / d.lastYear.netCents - 1))}`)
  if (c.marginRate !== null) parts.push(`毛利率 ${percent(c.marginRate)}`)
  return { lead: `${parts.join('，')}。`, focus: d.insights.slice(0, 3).map(item => item.title), actions: [] }
})

const insightIcon: Record<AnalyticsInsight['level'], string> = { good: '↑', warn: '!', danger: '!', info: 'i' }
</script>

<template>
  <div class="an-tab" :class="{ 'an-loading': loading }">
    <div class="an-kpis">
      <div
        v-for="kpi in kpis" :key="kpi.label" class="an-kpi"
        :class="{ 'is-locked': kpi.locked, 'is-click': !kpi.locked }" :title="kpi.title"
        @click="!kpi.locked && emit('go', 'sales')"
      >
        <div class="an-kpi-label">
          {{ kpi.label }}
          <FluentIcon v-if="kpi.locked" name="lock" :size="12" />
        </div>
        <div class="an-kpi-value" :class="{ 'is-long': kpi.value.length > 9 }" :title="kpi.value">{{ kpi.value }}<small v-if="kpi.unit">{{ kpi.unit }}</small></div>
        <template v-if="kpi.locked">
          <div class="an-kpi-line">需要「审核采购入库」权限</div>
        </template>
        <template v-else>
          <div class="an-kpi-line">
            环比 <span class="an-delta" :class="`is-${kpi.vsPrevious.tone}`">{{ kpi.vsPrevious.arrow }} {{ kpi.vsPrevious.text }}</span>
          </div>
          <div class="an-kpi-line">
            同比 <span class="an-delta" :class="`is-${kpi.vsLastYear.tone}`">{{ kpi.vsLastYear.arrow }} {{ kpi.vsLastYear.text }}</span>
            <span v-if="kpi.note"> · {{ kpi.note }}</span>
          </div>
        </template>
      </div>
    </div>

    <div class="an-grid">
      <section class="an-card an-s8" aria-label="销售趋势">
        <header class="an-card-head">
          <div>
            <h3 class="an-card-title">销售趋势</h3>
            <p class="an-card-sub">
              净销售额（出库 − 退货，含单据费用）· {{ period.label }} · {{ (data?.daily.current.length ?? 0) > 31 ? '每 7 天一组' : '每日' }}，折线为去年同一日历日
            </p>
          </div>
          <div class="an-card-right">
            <button type="button" class="sk-link" @click="emit('go', 'sales')">销售分析 →</button>
          </div>
        </header>
        <div class="an-chart"><EChart :option="trendOption" :height="300" label="本期每日净销售额与去年同期对比" /></div>
      </section>

      <AnalyticsBriefCard
        class="an-s4 an-brief-card" :warehouse-id="warehouseId" :reload-key="reloadKey" :template="briefTemplate"
        @open="emit('go', 'ai')"
      />

      <section class="an-card an-s12" aria-label="往年同期">
        <header class="an-card-head">
          <div>
            <h3 class="an-card-title">往年同期</h3>
            <p class="an-card-sub">每月净销售额，今年与前两年对比；同期 = 每年 1/1 至 {{ throughText }}</p>
          </div>
          <div v-if="yoy?.cutoff" class="an-card-right"><span class="sk-tag">lk361 停用日 {{ yoy.cutoff }} 及以前取 lk361</span></div>
        </header>
        <div v-if="yoyYears.length < 2" class="an-empty"><strong>还没有往年数据</strong>导入 lk361 销售汇总后这里显示往年同期对比</div>
        <div v-else class="an-grid an-yoy">
          <div class="an-s7 an-chart"><EChart :option="yoyOption" :height="300" label="今年与前两年每月净销售额" /></div>
          <div class="an-s5 an-yoy-table">
            <div class="an-scroll">
              <table class="sk-table">
                <thead>
                  <tr>
                    <th>年份</th>
                    <th class="num">1/1–{{ throughText }}</th>
                    <th class="num">同比</th>
                    <th v-if="yoy?.canViewCost" class="num">毛利率</th>
                    <th class="num">单数</th>
                    <th class="num">全年</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(item, index) in yoyYears" :key="item.year">
                    <td class="strong">{{ item.year }}<span v-if="item.since" class="muted an-since">（{{ Number(item.since.slice(5, 7)) }}/{{ Number(item.since.slice(8)) }} 起）</span></td>
                    <td class="num">{{ yuan(item.ytd.netCents) }}</td>
                    <td class="num">
                      <template v-if="index < yoyYears.length - 1 && !item.since && !yoyYears[index + 1].since">
                        <span
                          v-for="d in [deltaOf(item.ytd.netCents, yoyYears[index + 1].ytd.netCents)]" :key="d.text"
                          class="an-delta" :class="`is-${d.tone}`"
                        >{{ d.arrow }} {{ d.text }}</span>
                      </template>
                      <span v-else class="muted">—</span>
                    </td>
                    <td v-if="yoy?.canViewCost" class="num">{{ item.ytd.marginRate === null ? '—' : percent(item.ytd.marginRate) }}</td>
                    <td class="num">{{ item.ytd.orders.toLocaleString('zh-CN') }}</td>
                    <td class="num muted">{{ item.full ? yuan(item.full.netCents) : '进行中' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="showLegacyMarginNote" class="an-foot-note">
              lk361 时期的毛利率按 lk361 自己的成本价计算，和新系统的入库成本口径不完全相同，同比仅供参考。
            </p>
          </div>
        </div>
      </section>

      <section class="an-card an-s6" aria-label="值得注意">
        <header class="an-card-head">
          <div>
            <h3 class="an-card-title">值得注意</h3>
            <p class="an-card-sub">按规则自动找出的变化，点一条去对应页签</p>
          </div>
        </header>
        <div class="an-scroll">
          <div v-if="data && !data.insights.length" class="an-empty"><strong>这段时间没什么异常</strong>规则都没触发</div>
          <button
            v-for="(item, index) in data?.insights ?? []" :key="index" type="button" class="an-insight"
            @click="emit('go', item.tab)"
          >
            <span class="an-insight-icon" :class="`is-${item.level}`">{{ insightIcon[item.level] }}</span>
            <span>
              <span class="an-insight-title">{{ item.title }}</span>
              <span class="an-insight-detail" style="display: block">{{ item.detail }}</span>
            </span>
          </button>
        </div>
      </section>

      <section class="an-card an-s6" aria-label="畅销编号">
        <header class="an-card-head">
          <div>
            <h3 class="an-card-title">畅销编号 Top 10</h3>
            <p class="an-card-sub">按净销售额（货款，不含单据费用）</p>
          </div>
          <div class="an-card-right">
            <button type="button" class="sk-link" @click="emit('go', 'sales')">全部 →</button>
          </div>
        </header>
        <div v-if="data && !data.topGoods.length" class="an-empty">这段时间没有销售</div>
        <div v-else class="an-chart"><EChart :option="topOption" :height="320" label="净销售额前十的编号" /></div>
      </section>
    </div>
  </div>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./analytics.css"></style>
<style scoped>
.an-tab { display: flex; flex-direction: column; gap: 12px; }
.an-yoy { gap: 0; }
.an-brief-card { align-self: stretch; }
.an-yoy-table { border-left: 1px solid var(--fui-stroke-subtle); }
.an-since { font-weight: 400; font-size: var(--fui-fs-xs); }
</style>
