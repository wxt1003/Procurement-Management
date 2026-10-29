<script setup lang="ts">
/**
 * 库存预警（「库存管理」的「库存预警」页签，M6）。原型见 specs/002-inventory/prototypes/stock-alerts.html。
 *
 * 两列排（2026-10-09 用户定）：左列是要处理的清单——负库存、呆滞、低库存（开启时才有）；
 * 右列是 DF 混池和预警规则。规则不再通栏，免得占满整页。每一行点进去都是出入库流水页。
 *
 * 数据归父页面（StockView）：页签角标在没切过来时也要有数，所以由它统一取 /api/stock/alerts，
 * 这里只负责展示和改规则。规则改完点「保存规则」才生效——一次改几个阈值不会每改一格就刷一次列表；
 * 只有管理员能改，其他人只读（后端同样拦）。
 *
 * 负库存提醒没有开关：负数说明账实已经对不上，不该被静音。
 * **负库存策略**（拦不拦让结存变负的出库）也在这里改，放在规则卡片的「负库存」那一行（2026-10-01 从参数设置搬来）：
 * 一个管「出现了提醒」，一个管「出库时拦不拦」，放在一起才看得懂。它有自己的接口，和其余规则一起点「保存规则」。
 */
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import { saveStockAlertRules, setStockNegativePolicy } from '../../services/stockService'
import { isSystemAdmin } from '../../services/authSession'
import { usePermissions } from '../../composables/usePermissions'
import { useAppToast } from '../../composables/useAppToast'
import { downloadExcel } from '../../utils/excel'
import type { StockAlertCell, StockAlertRules, StockAlerts, StockNegativePolicy } from '../../types'
import { useColorLabel } from '../../composables/useColorLabel'

const { colorLabel, dfLabel, refreshColorLabel } = useColorLabel()

const props = defineProps<{ alerts: StockAlerts | null; loading: boolean; errorText: string }>()
const emit = defineEmits<{ saved: []; showStale: []; retry: [] }>()

const router = useRouter()
const appToast = useAppToast()
const { canViewCost } = usePermissions()
const isAdmin = isSystemAdmin()

const rules = computed(() => props.alerts?.rules ?? null)

/* ── 规则草稿 ── */
const draft = ref<StockAlertRules | null>(null)
watch(rules, value => { draft.value = value ? { ...value } : null }, { immediate: true })
const draftPolicy = ref<StockNegativePolicy>('WARN')
watch(() => props.alerts?.negativePolicy, value => { if (value) draftPolicy.value = value }, { immediate: true })

const rulesDirty = computed(() => Boolean(draft.value && rules.value && JSON.stringify(draft.value) !== JSON.stringify(rules.value)))
const policyDirty = computed(() => Boolean(props.alerts && draftPolicy.value !== props.alerts.negativePolicy))
const dirty = computed(() => rulesDirty.value || policyDirty.value)
const saving = ref(false)

/** DF 的显示名称：去掉首尾空格，空了就退回原值。重名等校验交给后端（它能查库里已有的色号） */
function setDfLabel(raw: string) {
  if (!draft.value) return
  const value = raw.trim()
  if (!value) {
    appToast.warn('显示名称不能为空', '想恢复原样就填 DF', 2500)
    draft.value = { ...draft.value }
    return
  }
  draft.value = { ...draft.value, dfLabel: value.slice(0, 12) }
}

/** 输入框失焦时就地校验：不合法的值退回原值，并说清楚范围 */
function setNumber(key: 'dfThresholdPct' | 'staleDays' | 'lowStockQty' | 'lowStockSalesDays' | 'trackDays', raw: string) {
  if (!draft.value) return
  const value = Number(raw)
  const range: Record<typeof key, [number, number, boolean]> = {
    dfThresholdPct: [1, 100, true],
    staleDays: [1, 3650, true],
    lowStockQty: [0, 1e9, false],
    lowStockSalesDays: [1, 3650, true],
    trackDays: [1, 3650, true],
  }
  const [min, max, integer] = range[key]
  if (raw.trim() === '' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    appToast.warn('数值无效', integer ? `应为 ${min} ~ ${max} 之间的整数` : '不能为负数', 2500)
    draft.value = { ...draft.value }
    return
  }
  draft.value = { ...draft.value, [key]: value }
}

async function saveRules() {
  if (!draft.value || saving.value) return
  saving.value = true
  try {
    if (rulesDirty.value) await saveStockAlertRules(draft.value)
    if (policyDirty.value) await setStockNegativePolicy(draftPolicy.value)
    appToast.success('已保存', policyDirty.value ? `负库存策略：${POLICY_TEXT[draftPolicy.value]}，立即生效` : '预警规则立即生效', 2000)
    // 显示名称是全局的：所有页面的色号显示都跟着换
    await refreshColorLabel()
    emit('saved')
  } catch (err) {
    appToast.error('保存失败', err)
  } finally {
    saving.value = false
  }
}

function undoRules() {
  draft.value = rules.value ? { ...rules.value } : null
  if (props.alerts) draftPolicy.value = props.alerts.negativePolicy
}

/* ── 卡片数据 ── */
const negative = computed(() => props.alerts?.negative ?? [])
const stale = computed(() => props.alerts?.stale.rows ?? [])
const lowStock = computed(() => props.alerts?.lowStock ?? [])
const df = computed(() => props.alerts?.df ?? null)

type StaleSort = 'days' | 'value'
const staleSort = ref<StaleSort>('days')
const staleRows = computed(() => {
  const rows = [...stale.value]
  if (staleSort.value === 'value') rows.sort((a, b) => (b.valueCents ?? -1) - (a.valueCents ?? -1))
  return rows
})
const showStaleValue = computed(() => canViewCost.value && props.alerts?.stale.valueCents != null)

const POLICY_TEXT: Record<StockNegativePolicy, string> = {
  FORBID: '严格禁止',
  WARN: '警告放行',
  OFF: '不检查',
}

/**
 * 负库存策略：全局生效，针对所有编号、不分客户；销售出库、采购退货、红冲入库单等所有减少库存的过账都受它管。
 * 只是出库时的闸门，不修正已经为负的结存——一笔让结存变好的入库任何时候都不会被拦。
 */
const POLICY_OPTIONS: Array<{ value: StockNegativePolicy; desc: string }> = [
  { value: 'FORBID', desc: '任何让结存变负的出库都会被拒绝。账实相符要求高、入库录入及时的情况下用这个' },
  { value: 'WARN', desc: '允许出库，过账后提示哪几行转负。货先发、单后补的实际节奏用这个' },
  { value: 'OFF', desc: '完全不校验。只在批量补录历史数据时临时用，补完应当改回去' },
]
const policyDesc = computed(() => POLICY_OPTIONS.find(o => o.value === draftPolicy.value)?.desc ?? '')

const dfRows = computed(() => {
  const d = df.value
  if (!d) return []
  return [
    { label: '结存数量', df: d.qty.df, batch: d.qty.batch },
    { label: '在库编号数', df: d.goods.df, batch: d.goods.batch },
    { label: '本月采购入库', df: d.monthIn.df, batch: d.monthIn.batch },
  ]
})

function qty(value: number) {
  const text = (Math.round(Math.abs(value) * 10000) / 10000).toLocaleString('zh-CN')
  return value < 0 ? `−${text}` : text
}
function yuan(cents: number) {
  return `¥${(cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function share(a: number, b: number) {
  return a + b > 0 ? `${((a / (a + b)) * 100).toFixed(1)}%` : '—'
}
function shortDate(date: string) {
  return date ? date.slice(5) : ''
}
function daysAgo(date: string) {
  const diff = Math.round((Date.now() - new Date(`${date}T00:00:00`).getTime()) / 86400000)
  return diff <= 0 ? '今天' : `${diff} 天前`
}

/* ── 下钻 ── */
function openCell(cell: StockAlertCell) {
  void router.push({
    path: '/stock/ledger',
    query: { goodsId: String(cell.goodsId), code: cell.code, colorCode: cell.colorCode, warehouseId: String(cell.warehouseId) },
  })
}
function openGoods(goodsId: number, code: string) {
  void router.push({ path: '/stock/ledger', query: { goodsId: String(goodsId), code } })
}

/* ── 导出：三类预警一张表，第一列写类型 ── */
function exportExcel() {
  const data = props.alerts
  if (!data) return
  const withCost = showStaleValue.value
  type Row = string[]
  const rows: Row[] = [
    ...data.negative.map(r => [
      '负库存', r.code, colorLabel(r.colorCode), r.spec, r.warehouseName, String(r.qty), r.unit, '', ...(withCost ? [''] : []),
      r.lastOutDate ? `最近出库 ${r.lastOutDate} ${r.lastOutOrderNo}` : '',
    ]),
    ...data.stale.rows.map(r => [
      '呆滞', r.code, colorLabel(r.colorCode), r.spec, r.warehouseName, String(r.qty), r.unit, String(r.idleDays),
      ...(withCost ? [r.valueCents == null ? '' : (r.valueCents / 100).toFixed(2)] : []),
      r.lastSaleDate ? `最近卖出 ${r.lastSaleDate}` : `从没卖过，首次入库 ${r.firstDate}`,
    ]),
    ...data.lowStock.map(r => [
      '低库存', r.code, '', r.spec, '', String(r.qty), r.unit, '', ...(withCost ? [''] : []),
      `编号合计 · 最近卖出 ${r.lastSaleDate}`,
    ]),
  ]
  if (rows.length === 0) {
    appToast.info('没有预警', '负库存、呆滞、低库存都是 0 项，没有可导出的', 2500)
    return
  }
  downloadExcel({
    filename: `库存预警-${new Date().toISOString().slice(0, 10)}.xls`,
    headers: ['类型', '编号', '色号', '规格', '仓库', '结存', '单位', '停滞天数', ...(withCost ? ['占用资金'] : []), '说明'],
    rows,
    mapRow: row => row,
  })
  appToast.success('导出成功', `${rows.length} 行`, 2000)
}

defineExpose({ exportExcel })
</script>

<template>
  <div class="sa-pane">
    <div v-if="loading && !alerts" class="sk-empty">
      <FluentIcon name="sync" :size="24" class="spin" />
      <span>正在检查库存...</span>
    </div>

    <div v-else-if="errorText && !alerts" class="sk-empty">
      <FluentIcon name="warning" :size="28" />
      <strong>预警数据取不到</strong>
      <span>{{ errorText }}</span>
      <Button size="small" severity="secondary" outlined class="mt-2" @click="emit('retry')">重试</Button>
    </div>

    <div v-else-if="alerts && rules && draft" class="sa-grid">
      <!-- 左列：要处理的清单（负库存 → 呆滞 → 低库存）；右列：DF 占比 + 预警规则 -->
      <div class="sa-col">
        <!-- ── 负库存 ── -->
        <section class="sa-card" :class="{ 'is-danger': negative.length > 0 }" aria-label="负库存">
          <header class="sa-head">
            <div>
              <h3>负库存</h3>
              <p>账上是负数，实物一定对不上 · 始终开启</p>
            </div>
            <span class="pill" :class="negative.length ? 'pill--danger' : 'pill--done'">{{ negative.length }} 项</span>
          </header>
          <template v-if="negative.length">
            <div class="sa-scroll">
              <table class="sk-table">
                <thead>
                  <tr><th>编号</th><th class="ctr">色号</th><th>仓库</th><th class="num">结存</th><th>最近出库</th></tr>
                </thead>
                <tbody>
                  <tr v-for="row in negative" :key="`${row.goodsId}-${row.colorCode}-${row.warehouseId}`" class="is-row" tabindex="0" @click="openCell(row)" @keydown.enter="openCell(row)">
                    <td class="strong">{{ row.code }}</td>
                    <td class="ctr"><span class="batch" :class="{ 'batch--df': row.colorCode === 'DF' }">{{ colorLabel(row.colorCode) }}</span></td>
                    <td class="muted">{{ row.warehouseName }}</td>
                    <td class="num strong is-danger">{{ qty(row.qty) }} <span class="muted sa-unit">{{ row.unit }}</span></td>
                    <td class="muted tnum">
                      <template v-if="row.lastOutDate">{{ shortDate(row.lastOutDate) }} <span class="sa-no">{{ row.lastOutOrderNo }}</span></template>
                      <template v-else>—</template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <footer class="sa-foot">成因只会是两种：超卖放行，或入库漏审。点一行看完整流水判断是哪一种</footer>
          </template>
          <div v-else class="sa-empty">
            <FluentIcon name="checkmark-circle" :size="22" class="sa-ok" />
            <strong>没有负库存</strong>
            <span>当前负库存策略：{{ POLICY_TEXT[alerts.negativePolicy] }}</span>
          </div>
        </section>

        <!-- ── 呆滞 ── -->
        <section class="sa-card" :class="{ 'is-warn': rules.staleEnabled && stale.length > 0 }" aria-label="呆滞库存">
          <header class="sa-head">
            <div>
              <h3>呆滞库存</h3>
              <p>结存大于 0、超过 {{ rules.staleDays }} 天没有销售出库</p>
            </div>
            <span v-if="!rules.staleEnabled" class="pill pill--draft pill--plain">已关闭</span>
            <span v-else class="pill" :class="stale.length ? 'pill--pending' : 'pill--done'">
              {{ stale.length }} 项<template v-if="showStaleValue && stale.length"> · {{ yuan(alerts.stale.valueCents ?? 0) }}</template>
            </span>
          </header>
          <div v-if="!rules.staleEnabled" class="sa-empty">
            <strong>呆滞预警已关闭</strong>
            <span>在右侧「预警规则」里打开</span>
          </div>
          <template v-else-if="stale.length">
            <div class="sa-scroll">
              <table class="sk-table">
                <thead>
                  <tr>
                    <th>编号</th><th class="ctr">色号</th><th>规格</th><th class="num">结存</th>
                    <th
                      v-if="showStaleValue" class="num sa-sort" :class="{ on: staleSort === 'value' }"
                      title="按占用资金排序" @click="staleSort = 'value'"
                    >占用资金<template v-if="staleSort === 'value'"> ↓</template></th>
                    <th class="num sa-sort" :class="{ on: staleSort === 'days' }" title="按停滞天数排序" @click="staleSort = 'days'">
                      停滞天数<template v-if="staleSort === 'days'"> ↓</template>
                    </th>
                    <th>起算</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in staleRows" :key="`${row.goodsId}-${row.colorCode}-${row.warehouseId}`" class="is-row" tabindex="0" @click="openCell(row)" @keydown.enter="openCell(row)">
                    <td class="strong">{{ row.code }}</td>
                    <td class="ctr"><span class="batch" :class="{ 'batch--df': row.colorCode === 'DF' }">{{ colorLabel(row.colorCode) }}</span></td>
                    <td>{{ row.spec }}</td>
                    <td class="num">{{ qty(row.qty) }} <span class="muted sa-unit">{{ row.unit }}</span></td>
                    <td v-if="showStaleValue" class="num" :class="{ muted: row.valueCents == null }" :title="row.valueCents == null ? '找不到入库成本（多为期初建账的货）' : undefined">
                      {{ row.valueCents == null ? '—' : yuan(row.valueCents) }}
                    </td>
                    <td class="num" :class="row.idleDays >= rules.staleDays * 1.5 ? 'is-danger' : 'sa-warn'">{{ row.idleDays }} 天</td>
                    <td class="muted">{{ row.lastSaleDate ? `最近卖出 ${shortDate(row.lastSaleDate)}` : `从没卖过 · 入库 ${shortDate(row.firstDate)}` }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <footer class="sa-foot">
              <span>
                <template v-if="showStaleValue">
                  占用资金 = 结存 × 批次加权平均入库成本<template v-if="alerts.stale.costMissingRows"> · {{ alerts.stale.costMissingRows }} 项找不到成本，没算进去</template>
                </template>
                <template v-else>占用资金需要「审核采购入库」权限才能看</template>
              </span>
              <button type="button" class="sk-link" @click="emit('showStale')">在台账中查看 →</button>
            </footer>
          </template>
          <div v-else class="sa-empty">
            <FluentIcon name="checkmark-circle" :size="22" class="sa-ok" />
            <strong>没有呆滞库存</strong>
            <span>有结存的批次在 {{ rules.staleDays }} 天内都卖出过，或入库还不到 {{ rules.staleDays }} 天</span>
          </div>
        </section>

        <!-- ── 低库存（开启时才有） ── -->
        <section v-if="rules.lowStockEnabled" class="sa-card" :class="{ 'is-warn': lowStock.length > 0 }" aria-label="低库存">
          <header class="sa-head">
            <div>
              <h3>低库存</h3>
              <p>近 {{ rules.lowStockSalesDays }} 天卖过、编号合计结存低于 {{ qty(rules.lowStockQty) }}（按各自单位）<template v-if="rules.lowStockExcludeDirect"> · 不含只走过调货的编号</template></p>
            </div>
            <span class="pill" :class="lowStock.length ? 'pill--pending' : 'pill--done'">{{ lowStock.length }} 个编号</span>
          </header>
          <template v-if="lowStock.length">
            <div class="sa-scroll">
              <table class="sk-table">
                <thead><tr><th>编号</th><th>规格</th><th class="num">结存</th><th>单位</th><th>最近卖出</th></tr></thead>
                <tbody>
                  <tr v-for="row in lowStock" :key="row.goodsId" class="is-row" tabindex="0" @click="openGoods(row.goodsId, row.code)" @keydown.enter="openGoods(row.goodsId, row.code)">
                    <td class="strong">{{ row.code }}</td>
                    <td>{{ row.spec }}</td>
                    <td class="num strong" :class="row.qty <= 0 ? 'is-danger' : 'sa-warn'">{{ qty(row.qty) }}</td>
                    <td class="muted">{{ row.unit }}</td>
                    <td class="muted tnum">{{ shortDate(row.lastSaleDate) }}（{{ daysAgo(row.lastSaleDate) }}）</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <footer class="sa-foot">结存 0 的是已经卖空的；很久没卖的编号不列，免得不会再进货的老款把真正要补的淹掉</footer>
          </template>
          <div v-else class="sa-empty">
            <FluentIcon name="checkmark-circle" :size="22" class="sa-ok" />
            <strong>没有低库存的编号</strong>
          </div>
        </section>

      </div>

      <div class="sa-col">
        <!-- ── DF 混池 ── -->
        <section v-if="df" class="sa-card" :class="{ 'is-warn': df.over }" :aria-label="`${dfLabel} 占比`">
          <header class="sa-head">
            <div>
              <h3>{{ dfLabel }} 占比</h3>
              <p>过高说明入库时没选批次，批次管理名存实亡</p>
            </div>
            <span v-if="!rules.dfEnabled" class="pill pill--draft pill--plain">已关闭</span>
            <span v-else class="pill" :class="df.over ? 'pill--pending' : 'pill--done'">{{ df.over ? '超过阈值' : '正常' }}</span>
          </header>
          <div class="sa-body">
            <div class="sa-ratio">
              <span class="sa-ratio-big" :class="{ 'is-warn': df.over }">{{ (df.ratio * 100).toFixed(1) }}%</span>
              <span class="sa-ratio-sub">结存数量里 {{ dfLabel }}（未指定色号）的占比（按绝对值）<template v-if="rules.dfEnabled"> · 阈值 {{ rules.dfThresholdPct }}%</template></span>
            </div>
            <div class="sa-meter">
              <i :class="{ 'is-warn': df.over }" :style="{ width: `${Math.min(100, df.ratio * 100)}%` }"></i>
              <span v-if="rules.dfEnabled" class="sa-mark" :style="{ left: `${rules.dfThresholdPct}%` }"><span>{{ rules.dfThresholdPct }}%</span></span>
            </div>
            <table class="sk-table sa-plain">
              <thead><tr><th>口径</th><th class="num">{{ dfLabel }}</th><th class="num">实批次</th><th class="num">{{ dfLabel }} 占比</th></tr></thead>
              <tbody>
                <tr v-for="row in dfRows" :key="row.label">
                  <td>{{ row.label }}</td>
                  <td class="num">{{ qty(row.df) }}</td>
                  <td class="num">{{ qty(row.batch) }}</td>
                  <td class="num muted">{{ share(row.df, row.batch) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <footer class="sa-foot">{{ dfLabel }} 是给「确实没有色号」的货兜底的，不是为了省事。这是运营纪律问题，系统只能让它可见</footer>
        </section>

        <!-- ── 预警规则 ── -->
        <section class="sa-card" aria-label="预警规则">
          <header class="sa-head">
            <div>
              <h3>预警规则</h3>
              <p>全局生效，不分仓库、不分客户</p>
            </div>
            <span v-if="!isAdmin" class="sa-lock">只有管理员能改</span>
          </header>
          <div class="sa-rules">
            <div class="sa-rule">
              <button type="button" class="sa-switch on" disabled title="始终开启" aria-label="负库存提醒始终开启"></button>
              <div class="sa-rule-title">负库存：出现即提醒 <span class="sa-lock">始终开启</span></div>
              <div class="sa-rule-desc">不设阈值。负数说明账实已经对不上，不能关掉。</div>
              <div class="sa-policy">
                <span class="sa-policy-label">出库时</span>
                <div class="sa-seg" role="radiogroup" aria-label="负库存策略">
                  <button
                    v-for="option in POLICY_OPTIONS" :key="option.value"
                    type="button" role="radio" :aria-checked="draftPolicy === option.value"
                    :class="{ on: draftPolicy === option.value }" :disabled="!isAdmin"
                    @click="draftPolicy = option.value"
                  >{{ POLICY_TEXT[option.value] }}</button>
                </div>
              </div>
              <div class="sa-rule-desc">
                {{ policyDesc }}。全局生效，销售出库、采购退货、红冲入库单都受它管；只拦出库，不修正已经为负的结存。
              </div>
            </div>
            <div class="sa-rule" :class="{ 'is-off': !draft.dfEnabled }">
              <button
                type="button" class="sa-switch" :class="{ on: draft.dfEnabled }" :disabled="!isAdmin"
                :aria-pressed="draft.dfEnabled" :aria-label="`${dfLabel} 占比提醒`"
                @click="draft.dfEnabled = !draft.dfEnabled"
              ></button>
              <div class="sa-rule-title">
                {{ dfLabel }} 占比超过
                <input class="sk-input sa-num" inputmode="numeric" :disabled="!isAdmin" :value="draft.dfThresholdPct" @change="setNumber('dfThresholdPct', ($event.target as HTMLInputElement).value)">
                <span class="sa-unit-text">%</span>
              </div>
              <div class="sa-rule-desc">按结存数量算。超过时卡片和页头标黄（不计入页签角标）。</div>
            </div>
            <div class="sa-rule" :class="{ 'is-off': !draft.staleEnabled }">
              <button
                type="button" class="sa-switch" :class="{ on: draft.staleEnabled }" :disabled="!isAdmin"
                :aria-pressed="draft.staleEnabled" aria-label="呆滞提醒"
                @click="draft.staleEnabled = !draft.staleEnabled"
              ></button>
              <div class="sa-rule-title">
                呆滞：超过
                <input class="sk-input sa-num" inputmode="numeric" :disabled="!isAdmin" :value="draft.staleDays" @change="setNumber('staleDays', ($event.target as HTMLInputElement).value)">
                <span class="sa-unit-text">天没有销售出库</span>
              </div>
              <div class="sa-rule-desc">从最近一次销售出库算起；从没卖过的，从这批货第一次入库算起。采购退货、盘亏不算「卖得动」。</div>
            </div>
            <div class="sa-rule" :class="{ 'is-off': !draft.lowStockEnabled }">
              <button
                type="button" class="sa-switch" :class="{ on: draft.lowStockEnabled }" :disabled="!isAdmin"
                :aria-pressed="draft.lowStockEnabled" aria-label="低库存提醒"
                @click="draft.lowStockEnabled = !draft.lowStockEnabled"
              ></button>
              <div class="sa-rule-title">
                低库存：近
                <input class="sk-input sa-num" inputmode="numeric" :disabled="!isAdmin" :value="draft.lowStockSalesDays" @change="setNumber('lowStockSalesDays', ($event.target as HTMLInputElement).value)">
                <span class="sa-unit-text">天卖过、结存低于</span>
                <input class="sk-input sa-num" inputmode="decimal" :disabled="!isAdmin" :value="draft.lowStockQty" @change="setNumber('lowStockQty', ($event.target as HTMLInputElement).value)">
              </div>
              <div class="sa-rule-desc">按编号合计、各自的单位。默认关闭：几千个档案里只有几百个动过，全开会被无意义的提醒淹掉。</div>
              <label class="sk-check sa-rule-opt" :class="{ 'is-disabled': !isAdmin || !draft.lowStockEnabled }">
                <input
                  type="checkbox" :checked="draft.lowStockExcludeDirect" :disabled="!isAdmin || !draft.lowStockEnabled"
                  @change="draft.lowStockExcludeDirect = ($event.target as HTMLInputElement).checked"
                >
                <span>排除只走过调货的编号</span>
                <span class="sa-rule-opt-hint">有调货记录、从没开过采购单的编号不备货，结存低是常态；备过货的照常预警</span>
              </label>
            </div>
            <div class="sa-rule" :class="{ 'is-off': !draft.trackEnabled }">
              <button
                type="button" class="sa-switch" :class="{ on: draft.trackEnabled }" :disabled="!isAdmin"
                :aria-pressed="draft.trackEnabled" aria-label="调货开单提醒"
                @click="draft.trackEnabled = !draft.trackEnabled"
              ></button>
              <div class="sa-rule-title">
                调货开单：入库满
                <input class="sk-input sa-num" inputmode="numeric" :disabled="!isAdmin" :value="draft.trackDays" @change="setNumber('trackDays', ($event.target as HTMLInputElement).value)">
                <span class="sa-unit-text">天还没开销售单</span>
              </div>
              <div class="sa-rule-desc">
                审核入库时标了「追踪」的行（调货默认开），开销售单时按编号 + 数量自动对上；入库当天算第 0 天，满天数还没对上的在销售单列表页出横幅。
              </div>
            </div>
            <div class="sa-rule">
              <span class="sa-rule-icon" aria-hidden="true"><FluentIcon name="tag" :size="16" /></span>
              <div class="sa-rule-title">
                未指定色号显示为
                <input
                  class="sk-input sa-text" maxlength="12" :disabled="!isAdmin" :value="draft.dfLabel"
                  aria-label="未指定色号的显示名称"
                  @change="setDfLabel(($event.target as HTMLInputElement).value)"
                >
              </div>
              <div class="sa-rule-desc">
                库里仍存 DF，只改界面、打印、导出上显示的名字；录入时填这个名字等于不填色号。
                不能和已有的色号重名，想恢复原样就填 DF。
              </div>
            </div>
          </div>
          <footer v-if="isAdmin" class="sa-rules-foot">
            <span class="sa-hint">
              <span v-if="dirty" class="sa-dirty">有未保存的修改</span>
              <template v-else>改完点保存才生效</template>
            </span>
            <Button size="small" severity="secondary" outlined :disabled="!dirty || saving" @click="undoRules">撤销</Button>
            <Button size="small" class="fui-btn-primary" :disabled="!dirty || saving" @click="saveRules">
              <FluentIcon v-if="saving" name="sync" :size="14" class="spin" />
              <span>保存规则</span>
            </Button>
          </footer>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped src="./stock-page.css"></style>
<style scoped>
.sa-pane { flex: 1; min-height: 0; overflow: auto; margin: 0 -20px -20px; padding: 0 20px 20px; }
.sa-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: start; }
.sa-col { display: flex; flex-direction: column; gap: 12px; min-width: 0; }

.sa-card {
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--fui-neutral-bg-1); border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
}
.sa-card.is-danger { border-color: var(--fui-danger-stroke); }
.sa-card.is-warn { border-color: var(--fui-warning-stroke); }
.sa-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 8px 16px; background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
}
.sa-head h3 { margin: 0; font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); line-height: 18px; }
.sa-head p { margin: 2px 0 0; font-size: var(--fui-fs-xs); color: var(--fui-text-3); line-height: 14px; }
.sa-scroll { max-height: 300px; overflow: auto; }
.sa-body { padding: 16px; }
.sa-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 16px; border-top: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-sm); color: var(--fui-text-3);
}
.sa-foot .sk-link { font-size: var(--fui-fs-sm); white-space: nowrap; }
.sa-empty {
  min-height: 150px; padding: 16px; text-align: center;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  color: var(--fui-text-3); font-size: var(--fui-fs-sm);
}
.sa-empty strong { color: var(--fui-text-1); font-size: var(--fui-fs-base); }
.sa-ok { color: var(--fui-success-fg); }
.pill--danger { background: var(--fui-danger-bg); color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }
.sa-unit { font-size: var(--fui-fs-xs); font-weight: 400; }
.sa-no { color: var(--fui-text-2); }
.sa-warn { color: var(--fui-warning-fg); }
.sa-sort { cursor: pointer; user-select: none; }
.sa-sort:hover, .sa-sort.on { color: var(--fui-brand); }

/* DF 卡片 */
.sa-ratio { display: flex; align-items: baseline; gap: 10px; margin-bottom: 10px; }
.sa-ratio-big {
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-display); font-weight: 600; color: var(--fui-text-1); letter-spacing: -.5px;
}
.sa-ratio-big.is-warn { color: var(--fui-warning-fg); }
.sa-ratio-sub { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sa-meter { position: relative; height: 8px; margin: 4px 0 20px; border-radius: 4px; background: var(--fui-neutral-bg-4); }
.sa-meter > i { position: absolute; inset: 0 auto 0 0; border-radius: 4px; background: var(--fui-brand); }
.sa-meter > i.is-warn { background: var(--fui-warning-fg); }
.sa-mark { position: absolute; top: -4px; bottom: -4px; width: 2px; background: var(--fui-text-2); }
.sa-mark span { position: absolute; top: 15px; left: 50%; transform: translateX(-50%); font-size: var(--fui-fs-xs); color: var(--fui-text-3); white-space: nowrap; }
.sa-plain { border: 1px solid var(--fui-stroke-2); }
.sa-plain tbody tr:hover { background: none; }

/* 规则 */
.sa-rule {
  display: grid; grid-template-columns: 40px minmax(0, 1fr); gap: 4px 12px; align-items: start;
  padding: 12px 16px; border-bottom: 1px solid var(--fui-stroke-subtle);
}
.sa-rule:last-child { border-bottom: none; }
.sa-rule-title {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-height: 28px;
  font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1);
}
.sa-rule.is-off .sa-rule-title { color: var(--fui-text-3); }
.sa-rule-desc { grid-column: 2; font-size: var(--fui-fs-sm); line-height: 1.6; color: var(--fui-text-3); }
/* 规则下面的附加选项（低库存的「排除调货编号」）：提示文字可换行 */
.sa-rule-opt { grid-column: 2; flex-wrap: wrap; margin-top: 4px; white-space: normal; }
.sa-rule-opt.is-disabled { cursor: default; color: var(--fui-text-3); }
.sa-rule-opt-hint { flex-basis: 100%; padding-left: 20px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
/* 负库存策略：三选一的分段按钮 */
.sa-policy { grid-column: 2; display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.sa-policy-label { font-size: var(--fui-fs-sm); color: var(--fui-text-2); white-space: nowrap; }
.sa-seg {
  display: inline-flex; gap: 2px; padding: 2px;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-2);
}
.sa-seg button {
  height: 24px; padding: 0 10px; border: none; border-radius: var(--fui-radius-sm); background: transparent;
  font: inherit; font-size: var(--fui-fs-sm); color: var(--fui-text-2); cursor: pointer; white-space: nowrap;
}
.sa-seg button:hover:not(:disabled):not(.on) { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.sa-seg button.on { background: var(--fui-neutral-bg-1); color: var(--fui-brand); font-weight: 600; box-shadow: var(--fui-shadow-subtle); }
.sa-seg button:disabled { cursor: not-allowed; }
.sa-seg button:disabled:not(.on) { opacity: .6; }
.sa-seg button:focus-visible { outline: 2px solid var(--fui-stroke-focus-2, var(--fui-brand)); outline-offset: -2px; }
.sa-text { width: 120px; height: 28px; font-weight: 400; }
.sa-rule-icon { display: inline-flex; justify-content: center; margin-top: 4px; width: 34px; color: var(--fui-text-3); }
.sa-num { width: 64px; height: 28px; text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-weight: 400; }
.sa-unit-text { font-weight: 400; color: var(--fui-text-2); }
.sa-switch {
  position: relative; width: 34px; height: 18px; margin-top: 4px; padding: 0;
  border-radius: 9999px; border: 1px solid var(--fui-stroke-1); background: var(--fui-neutral-bg-1); cursor: pointer;
}
.sa-switch::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%;
  background: var(--fui-text-3); transition: transform .12s ease;
}
.sa-switch.on { background: var(--fui-brand); border-color: var(--fui-brand); }
.sa-switch.on::after { transform: translateX(16px); background: var(--fui-on-brand, #fff); }
.sa-switch:disabled { opacity: .55; cursor: not-allowed; }
.sa-switch:focus-visible { outline: 2px solid var(--fui-stroke-focus-2, var(--fui-brand)); outline-offset: 2px; }
.sa-lock {
  font-size: var(--fui-fs-xs); font-weight: 500; line-height: 17px; padding: 0 6px; border-radius: var(--fui-radius-sm);
  color: var(--fui-text-3); background: var(--fui-neutral-bg-3); white-space: nowrap;
}
.sa-rules-foot {
  display: flex; align-items: center; justify-content: flex-end; gap: 8px;
  padding: 8px 16px; border-top: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-2);
}
.sa-hint { flex: 1; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sa-dirty { color: var(--fui-warning-fg); font-weight: 600; }

@media (max-width: 1100px) {
  .sa-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
