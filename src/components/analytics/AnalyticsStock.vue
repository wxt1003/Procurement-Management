<script setup lang="ts">
/**
 * 数据分析 › 库存健康：结存、库存金额、周转天数、缺货风险、呆滞；库龄（按编号数）、出入库走势、
 * 缺货风险 / 呆滞 / 色号零头三张表。呆滞口径沿用库存预警规则（同一份 SQL），表格可按结存过滤。
 */
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import EChart from './EChart.vue'
import { baseOption, categoryAxis, legend, readChartPalette, tipRow, tipTitle, valueAxis } from './chartTheme'
import { getAnalyticsStock, type AnalyticsStock, type StockCellRow } from '../../services/analyticsService'
import { percent, yuan } from '../../domain/analyticsPresentation'
import { colorLabel, DF_CODE } from '../../composables/useColorLabel'
import { useAppToast } from '../../composables/useAppToast'

const props = defineProps<{
  warehouseId: number
  reloadKey: number
}>()

const router = useRouter()
const appToast = useAppToast()
const data = ref<AnalyticsStock | null>(null)
const loading = ref(false)
let seq = 0

async function load() {
  if (!props.warehouseId) return
  const mine = ++seq
  loading.value = true
  try {
    const result = await getAnalyticsStock(props.warehouseId)
    if (mine === seq) data.value = result
  } catch (err) {
    if (mine === seq) appToast.error('库存健康加载失败', err)
  } finally {
    if (mine === seq) loading.value = false
  }
}

watch(() => [props.warehouseId, props.reloadKey], load, { immediate: true })

const qtyText = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })

function openCell(cell: StockCellRow) {
  void router.push({
    path: '/stock/ledger',
    query: { goodsId: String(cell.goodsId), code: cell.code, colorCode: cell.colorCode, warehouseId: String(props.warehouseId) },
  })
}

/* ── 库龄：按编号数；61 天以上用警示色 ── */
const ageOption = computed(() => {
  const age = data.value?.age ?? []
  if (!age.length) return {}
  const p = readChartPalette()
  const total = age.reduce((sum, item) => sum + item.goods, 0)
  const option = baseOption(p)
  option.tooltip = {
    ...option.tooltip,
    trigger: 'item',
    formatter: (item: { dataIndex: number }) => {
      const bucket = age[item.dataIndex]
      return tipRow(p.series[0], bucket.label, `${bucket.goods} 个编号 · ${total ? percent(bucket.goods / total, 0) : '—'}`)
        + tipRow(p.text3, '结存合计', qtyText(bucket.qty))
    },
  }
  option.xAxis = categoryAxis(p, age.map(item => item.label))
  option.yAxis = valueAxis(p, undefined, { minInterval: 1 })
  option.series = [{
    type: 'bar', data: age.map(item => item.goods), barMaxWidth: 40,
    itemStyle: { color: (item: { dataIndex: number }) => (item.dataIndex >= 2 ? p.warn : p.series[0]), borderRadius: [4, 4, 0, 0] },
    label: { show: true, position: 'top', color: p.text2, fontSize: 11, formatter: (item: { value: number }) => `${item.value} 个` },
  }]
  return option
})

/* ── 出入库走势：两条线、同一单位同一轴，图例 + 末端标注 ── */
const flowOption = computed(() => {
  const flow = data.value?.flow ?? []
  if (!flow.length) return {}
  const p = readChartPalette()
  const labels = flow.map(item => item.weekStart.slice(5))
  const option = baseOption(p)
  // 两条线常在末端重叠，直接标注会叠在一起，只用图例
  option.grid = { left: 12, right: 16, top: 32, bottom: 8, containLabel: true }
  option.legend = legend(p)
  option.xAxis = categoryAxis(p, labels)
  option.yAxis = valueAxis(p, (value: number) => qtyText(value))
  option.tooltip.formatter = (params: Array<{ dataIndex: number; color: string; seriesName: string; value: number }>) =>
    tipTitle(p, `${flow[params[0].dataIndex].weekStart} 起一周`) + params.map(item => tipRow(item.color, item.seriesName, qtyText(item.value))).join('')
  option.series = [
    { type: 'line', name: '入库', data: flow.map(item => item.inQty), showSymbol: false, symbolSize: 8, lineStyle: { width: 2, color: p.series[0] }, itemStyle: { color: p.series[0] } },
    { type: 'line', name: '出库', data: flow.map(item => item.outQty), showSymbol: false, symbolSize: 8, lineStyle: { width: 2, color: p.series[1] }, itemStyle: { color: p.series[1] } },
  ]
  return option
})

/* ── 呆滞：按结存过滤，默认大于 10 ── */
const STALE_MIN_OPTIONS = [0, 10, 50, 100, 200]
const staleMin = ref(10)
const staleRows = computed(() => (data.value?.stale.rows ?? []).filter(row => row.qty > staleMin.value))
</script>

<template>
  <div class="an-tab" :class="{ 'an-loading': loading }">
    <div class="an-kpis is-5">
      <div class="an-kpi">
        <div class="an-kpi-label">结存数量</div>
        <div class="an-kpi-value">{{ data ? qtyText(data.totalQty) : '—' }}</div>
        <div class="an-kpi-line">{{ data?.goodsCount ?? 0 }} 个编号 · {{ data?.cellCount ?? 0 }} 个色号</div>
      </div>
      <div v-if="data?.canViewCost" class="an-kpi">
        <div class="an-kpi-label">库存金额</div>
        <div class="an-kpi-value" :class="{ 'is-long': data.valueCents !== null && yuan(data.valueCents).length > 9 }">{{ data.valueCents === null ? '—' : yuan(data.valueCents) }}</div>
        <div class="an-kpi-line">
          <span v-if="data.costMissingCells" class="an-delta is-bad">{{ data.costMissingCells }} 个色号缺成本，未计入</span>
          <template v-else>按批次加权平均入库成本</template>
        </div>
      </div>
      <div v-else class="an-kpi is-locked">
        <div class="an-kpi-label">库存金额 <FluentIcon name="lock" :size="12" /></div>
        <div class="an-kpi-value">无权限查看</div>
        <div class="an-kpi-line">需要「审核采购入库」权限</div>
      </div>
      <div class="an-kpi" title="结存 ÷ 近 30 天日均净出库">
        <div class="an-kpi-label">周转天数</div>
        <div class="an-kpi-value">{{ data?.turnoverDays ?? '—' }}<small v-if="data?.turnoverDays !== null">天</small></div>
        <div class="an-kpi-line">结存 ÷ 近 30 天日均出库</div>
      </div>
      <div class="an-kpi">
        <div class="an-kpi-label">缺货风险</div>
        <div class="an-kpi-value" :class="{ 'is-danger': data?.lowCover.length }">{{ data?.lowCover.length ?? 0 }}<small>个色号</small></div>
        <div class="an-kpi-line">可售不足 7 天</div>
      </div>
      <div class="an-kpi">
        <div class="an-kpi-label">呆滞</div>
        <div class="an-kpi-value" :class="{ 'is-warn': data?.stale.rows.length }">{{ data?.stale.enabled ? data.stale.rows.length : '—' }}<small v-if="data?.stale.enabled">个色号</small></div>
        <div class="an-kpi-line">{{ data?.stale.enabled ? `${data.stale.days} 天以上没出库` : '库存预警里关掉了呆滞规则' }}</div>
      </div>
    </div>

    <div class="an-grid">
      <section class="an-card an-s6" aria-label="库龄分布">
        <header class="an-card-head">
          <div>
            <h3 class="an-card-title">库龄分布</h3>
            <p class="an-card-sub">按编号：所有色号里最近一次出库距今；只算有结存的编号</p>
          </div>
        </header>
        <div class="an-chart"><EChart :option="ageOption" :height="260" label="各库龄段的编号数" /></div>
      </section>

      <section class="an-card an-s6" aria-label="出入库走势">
        <header class="an-card-head">
          <div>
            <h3 class="an-card-title">出入库走势</h3>
            <p class="an-card-sub">最近 13 周，每周采购入库与净出库（出库 − 销售退回）数量</p>
          </div>
        </header>
        <div class="an-chart"><EChart :option="flowOption" :height="260" label="每周入库与出库数量" /></div>
      </section>

      <section class="an-card an-s6" aria-label="缺货风险">
        <header class="an-card-head">
          <div>
            <h3 class="an-card-title">缺货风险</h3>
            <p class="an-card-sub">可售天数 = 结存 ÷ 近 30 天日均出库，不足 7 天列出（零头色号不算）</p>
          </div>
        </header>
        <div class="an-scroll">
          <table class="sk-table">
            <thead><tr><th>编号</th><th>规格</th><th>色号</th><th class="num">结存</th><th class="num">日均出库</th><th class="num">可售天数</th></tr></thead>
            <tbody>
              <tr v-for="row in data?.lowCover ?? []" :key="`${row.goodsId}-${row.colorCode}`" class="is-row" @click="openCell(row)">
                <td class="strong">{{ row.code }}</td>
                <td class="muted">{{ row.spec }}</td>
                <td><span class="batch" :class="{ 'batch--df': row.colorCode === DF_CODE }">{{ colorLabel(row.colorCode) }}</span></td>
                <td class="num">{{ qtyText(row.qty) }}</td>
                <td class="num">{{ row.dailyOut }}</td>
                <td class="num" :class="{ 'is-danger': row.coverDays < 3 }">{{ row.coverDays.toFixed(1) }} 天</td>
              </tr>
              <tr v-if="data && !data.lowCover.length"><td colspan="6" class="muted">没有快卖断的色号</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="an-card an-s6" aria-label="呆滞库存">
        <header class="an-card-head">
          <div>
            <h3 class="an-card-title">呆滞库存</h3>
            <p class="an-card-sub">
              <template v-if="data?.stale.enabled">{{ data.stale.days }} 天以上没有出库（库存预警规则）· 显示 {{ staleRows.length }} / 共 {{ data.stale.rows.length }} 个色号</template>
              <template v-else>库存预警里关掉了呆滞规则</template>
            </p>
          </div>
          <div class="an-card-right">
            <label class="sk-label">
              结存大于
              <select v-model.number="staleMin" class="sk-input an-select" aria-label="只看结存大于">
                <option v-for="value in STALE_MIN_OPTIONS" :key="value" :value="value">{{ value ? `${value}` : '不限' }}</option>
              </select>
            </label>
          </div>
        </header>
        <div class="an-scroll">
          <table class="sk-table">
            <thead>
              <tr>
                <th>编号</th><th>规格</th><th>色号</th><th class="num">结存</th>
                <th v-if="data?.canViewCost" class="num">占用金额</th>
                <th class="num">没出库</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in staleRows" :key="`${row.goodsId}-${row.colorCode}`" class="is-row" @click="openCell(row)">
                <td class="strong">{{ row.code }}</td>
                <td class="muted">{{ row.spec }}</td>
                <td><span class="batch" :class="{ 'batch--df': row.colorCode === DF_CODE }">{{ colorLabel(row.colorCode) }}</span></td>
                <td class="num">{{ qtyText(row.qty) }}</td>
                <td v-if="data?.canViewCost" class="num">{{ row.valueCents === null ? '缺成本' : yuan(row.valueCents) }}</td>
                <td class="num">{{ row.lastSaleDate ? `${row.idleDays} 天` : '从未出库' }}</td>
              </tr>
              <tr v-if="data && !staleRows.length"><td :colspan="data.canViewCost ? 6 : 5" class="muted">没有符合条件的呆滞色号</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="an-card an-s12" aria-label="色号零头">
        <header class="an-card-head">
          <div>
            <h3 class="an-card-title">色号零头</h3>
            <p class="an-card-sub">同一编号还有在售色号时，结存不足 5 的旧色号——优先清掉，免得开单选错批次</p>
          </div>
        </header>
        <div class="an-scroll">
          <table class="sk-table">
            <thead><tr><th>编号</th><th>规格</th><th>零头色号</th><th class="num">结存</th><th>同编号在售色号</th><th class="num">最近出库</th></tr></thead>
            <tbody>
              <tr v-for="row in data?.remnants ?? []" :key="`${row.goodsId}-${row.colorCode}`" class="is-row" @click="openCell(row)">
                <td class="strong">{{ row.code }}</td>
                <td class="muted">{{ row.spec }}</td>
                <td><span class="batch" :class="{ 'batch--df': row.colorCode === DF_CODE }">{{ colorLabel(row.colorCode) }}</span></td>
                <td class="num">{{ qtyText(row.qty) }}</td>
                <td><span v-for="sibling in row.siblings" :key="sibling.colorCode" class="sk-tag an-sibling">{{ colorLabel(sibling.colorCode) }} · {{ qtyText(sibling.qty) }}</span></td>
                <td class="num muted">{{ row.lastSaleDate || '—' }}</td>
              </tr>
              <tr v-if="data && !data.remnants.length"><td colspan="6" class="muted">没有色号零头</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./analytics.css"></style>
<style scoped>
.an-tab { display: flex; flex-direction: column; gap: 12px; }
.an-select { height: 28px; width: auto; padding: 0 6px; }
.an-sibling { margin-right: 4px; }
</style>
