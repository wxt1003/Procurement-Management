<script setup lang="ts">
/**
 * 费用分摊计算工具（原型 specs/002-inventory/prototypes/freight-allocation.html，2026-10-13 用户确认）。
 *
 * **只是替代人工算账**（2026-10-13 用户定）：算完「采用」就把 进价 + 上车费 + 每单位分摊
 * 填进待审核卡片的「入库成本单价」，和手填一样——不存车次、不在卡片上挂标签、不拦入库，
 * 填进去的单价照样能改。弹窗关了再开，上次录的还在（页面刷新才清空）。
 *
 * ① 从待审核卡片里勾出同一车的货（可跨供货商、跨卡片）→ ② 录公共费用、选分法，编号自己的费用填在行上 → 采用。
 * · 公共费用按重量 / 件数 / 数量 / 货款的占比分；重量默认按规格算（件数 × 每件重量），每格都能改
 * · 编号自己的费用：固定金额，或每件 × 单价（按件计价的物流费）
 * · 运费付给物流，不改采购单价、不动应付，只进入库成本
 * 计算在 domain/freightAllocation.ts。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { useSpecProfiles } from '../../composables/useSpecProfiles'
import { resolveSpecProfile } from '../../domain/specProfile'
import { weightOf } from '../../domain/specConversion'
import {
  FREIGHT_BASIS_LABELS,
  allocateFreight,
  roundMoney,
  type FreightBasis,
  type FreightLineInput,
  type FreightOwnMode,
} from '../../domain/freightAllocation'
import { getPurchaseFeeNames } from '../../services/settingsService'
import { formatMoney } from '../../utils/money'
import type { PendingInboundGroup, PendingInboundLine } from '../../types'

const props = defineProps<{
  visible: boolean
  /** 待审核卡片，从这里勾货 */
  groups: PendingInboundGroup[]
  canViewCost: boolean
}>()

const emit = defineEmits<{
  close: []
  /** 采用：把这些行的入库成本单价（元）填进卡片 */
  apply: [costs: Array<{ recordId: number; costPrice: number }>]
}>()

const { specProfiles } = useSpecProfiles()

interface FeeRow { name: string; amount: string }
interface OwnRow { mode: FreightOwnMode; value: string }

const step = ref<1 | 2>(1)
const selected = ref<number[]>([])
const fees = ref<FeeRow[]>([{ name: '', amount: '' }])
const basis = ref<FreightBasis>('weight')
const own = ref<Record<number, OwnRow>>({})
/** 手改的重量（kg），没改的不在里面 */
const manualKg = ref<Record<number, number>>({})
const feeNames = ref<string[]>([])

const BASIS_HINT: Record<FreightBasis, string> = {
  weight: '按每个编号本车重量的占比分。重量默认按规格算，和过磅有出入可以直接改。',
  box: '按件数占比分（每件不论大小一样贵）。',
  qty: '按数量占比分（片、平方……）。',
  amount: '按本车货款占比分（贵的货多分）。',
}
const BASES: FreightBasis[] = ['weight', 'box', 'qty', 'amount']

const allLines = computed(() => props.groups.flatMap(group => group.lines.map(line => ({ line, group }))))
const lineById = computed(() => new Map(allLines.value.map(item => [item.line.recordId, item])))

/** 关了再开，上次录的保留；已经入库、不在队列里的行去掉 */
watch(() => props.visible, visible => {
  if (!visible) return
  selected.value = selected.value.filter(id => lineById.value.has(id))
  if (!selected.value.length) step.value = 1
  if (feeNames.value.length) return
  void getPurchaseFeeNames().then(names => {
    feeNames.value = names
    const first = fees.value[0]
    if (first && !first.name && names[0]) first.name = names[0]
  })
})

/** 清空重来 */
function reset() {
  step.value = 1
  selected.value = []
  fees.value = [{ name: feeNames.value[0] ?? '', amount: '' }]
  basis.value = 'weight'
  own.value = {}
  manualKg.value = {}
}

/* ── 件数、重量：按规格换算算，没有换算的按数量当件数 ── */
interface Metrics { boxes: number; boxUnit: string; converted: boolean; systemKg: number | null }
function metricsOf(line: PendingInboundLine): Metrics {
  const resolved = resolveSpecProfile(specProfiles.value, line.spec, line.goodsSpecId, line.unit)
  const profile = resolved?.profile
  const qty = line.remainingQty
  const systemKg = profile ? weightOf(qty, line.unit, profile) : null
  if (profile && profile.baseUnit && line.unit === profile.baseUnit) {
    return { boxes: qty, boxUnit: profile.baseUnit, converted: true, systemKg }
  }
  if (profile && profile.subUnit && line.unit === profile.subUnit && profile.subPerBase > 0) {
    return { boxes: Math.round(qty / profile.subPerBase * 100) / 100, boxUnit: profile.baseUnit, converted: true, systemKg }
  }
  return { boxes: qty, boxUnit: line.unit, converted: false, systemKg }
}

const weightOfLine = (line: PendingInboundLine, metrics: Metrics) => manualKg.value[line.recordId] ?? metrics.systemKg

function basisValueOf(line: PendingInboundLine, metrics: Metrics): number | null {
  switch (basis.value) {
    case 'weight': return weightOfLine(line, metrics)
    case 'box': return metrics.boxes
    case 'qty': return line.remainingQty
    case 'amount': return line.price == null ? null : roundMoney(line.remainingQty * line.price)
  }
}

/* ── 第 ① 步：选货，所有待审核的行都能勾 ── */
const isOn = (line: PendingInboundLine) => selected.value.includes(line.recordId)
function toggleLine(line: PendingInboundLine) {
  selected.value = isOn(line) ? selected.value.filter(id => id !== line.recordId) : [...selected.value, line.recordId]
}
function groupState(group: PendingInboundGroup) {
  const on = group.lines.filter(isOn).length
  return { all: group.lines.length > 0 && on === group.lines.length, some: on > 0 }
}
function toggleGroup(group: PendingInboundGroup) {
  const { all } = groupState(group)
  const ids = group.lines.map(line => line.recordId)
  selected.value = all ? selected.value.filter(id => !ids.includes(id)) : [...new Set([...selected.value, ...ids])]
}

const chosen = computed(() => selected.value
  .map(id => lineById.value.get(id))
  .filter((item): item is NonNullable<typeof item> => item != null))
const summary = computed(() => {
  let kg = 0
  let boxes = 0
  let noKg = 0
  for (const { line } of chosen.value) {
    const metrics = metricsOf(line)
    boxes += metrics.boxes
    if (metrics.systemKg == null) noKg += 1
    else kg += metrics.systemKg
  }
  return {
    suppliers: [...new Set(chosen.value.map(item => item.group.supplierName || '未填供应商'))],
    orders: new Set(chosen.value.map(item => item.line.purchaseOrderNo || `直发${item.line.recordId}`)).size,
    boxes: Math.round(boxes * 100) / 100,
    kg: Math.round(kg),
    noKg,
  }
})

/* ── 第 ② 步：录费用、计算 ── */
const ownOf = (recordId: number): OwnRow => own.value[recordId] ?? { mode: 'none', value: '' }
function setOwnMode(recordId: number, mode: FreightOwnMode) {
  own.value = { ...own.value, [recordId]: { mode, value: mode === 'none' ? '' : ownOf(recordId).value } }
}
function setOwnValue(recordId: number, value: string) {
  own.value = { ...own.value, [recordId]: { ...ownOf(recordId), value } }
}
function setKg(line: PendingInboundLine, metrics: Metrics, value: string) {
  const kg = Number(value)
  const next = { ...manualKg.value }
  // 清空或改回系统值 = 用系统值
  if (!(kg > 0) || kg === metrics.systemKg) delete next[line.recordId]
  else next[line.recordId] = kg
  manualKg.value = next
}

const rows = computed(() => chosen.value.map(({ line, group }) => {
  const metrics = metricsOf(line)
  return { line, group, metrics, basisValue: basisValueOf(line, metrics), weight: weightOfLine(line, metrics) }
}))
const inputs = computed<FreightLineInput[]>(() => rows.value.map(row => {
  const item = ownOf(row.line.recordId)
  return {
    recordId: row.line.recordId,
    qty: row.line.remainingQty,
    basisValue: row.basisValue,
    boxes: row.metrics.boxes,
    ownMode: item.mode,
    ownValue: item.mode === 'none' ? 0 : Number(item.value),
  }
}))
const feeInputs = computed(() => fees.value
  .filter(fee => fee.name.trim() !== '' || fee.amount.trim() !== '')
  .map(fee => ({ name: fee.name.trim(), amount: fee.amount.trim() === '' ? 0 : Number(fee.amount) })))
const result = computed(() => allocateFreight(feeInputs.value, inputs.value))
const resultOf = (recordId: number) => result.value.lines.find(line => line.recordId === recordId)
const multiSupplier = computed(() => summary.value.suppliers.length > 1)

const problem = computed(() => {
  if (!rows.value.length) return '没有选货，点「回去增减货」'
  const missing = rows.value.filter(row => result.value.missing.includes(row.line.recordId)).map(row => row.line.code)
  if (missing.length) {
    return basis.value === 'weight'
      ? `${missing.join('、')} 没有重量，填上才能按重量分`
      : `${missing.join('、')} 缺${FREIGHT_BASIS_LABELS[basis.value]}，换一种分法`
  }
  const error = result.value.errors[0] ?? ''
  return error
})
const tail = computed(() => roundMoney(result.value.booked - result.value.total))

function addFee() {
  fees.value = [...fees.value, { name: feeNames.value[0] ?? '', amount: '' }]
}
function removeFee(index: number) {
  fees.value = fees.value.filter((_, at) => at !== index)
}
const feeBad = (fee: FeeRow) => fee.amount.trim() !== '' && !(Number(fee.amount) >= 0)

const yuan = (value: number) => `¥${formatMoney(value)}`
const fix = (value: number, digits = 2) => value.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const trim = (value: number) => String(Math.round(value * 100) / 100)

/** 入库成本单价 = 进价 + 上车费 + 每单位分摊。看不到进价的行算不了 */
const costOf = (line: PendingInboundLine) => line.price == null
  ? null
  : roundMoney(line.price + (line.feeRate ?? 0) + (resultOf(line.recordId)?.unitFee ?? 0))

/* ── 采用：把算好的单价填进卡片 ── */
function apply() {
  if (problem.value) return
  const costs = rows.value.flatMap(row => {
    const cost = costOf(row.line)
    return cost == null ? [] : [{ recordId: row.line.recordId, costPrice: cost }]
  })
  emit('apply', costs)
}
</script>

<template>
  <Dialog
    :visible="visible" modal :draggable="false" :dismissable-mask="false"
    :style="{ width: '1120px', maxWidth: 'calc(100vw - 32px)' }" class="fa-dialog"
    @update:visible="(value: boolean) => { if (!value) emit('close') }"
  >
    <template #header>
      <div class="fa-hd">
        <span class="fa-title">费用分摊</span>
        <span class="fa-steps">
          <span :class="{ on: step === 1 }">① 选这一车的货</span>
          <span>›</span>
          <span :class="{ on: step === 2 }">② 录费用、计算</span>
        </span>
        <span v-if="step === 2 && summary.suppliers.length" class="fa-desc">{{ summary.suppliers.join(' + ') }}</span>
      </div>
    </template>

    <!-- ① 选货 -->
    <div v-if="step === 1" class="fa-pick">
      <div class="fa-cards">
        <div v-if="!groups.length" class="fa-empty">待入库队列是空的</div>
        <div v-for="group in groups" :key="group.key" class="fa-card" :class="{ sel: groupState(group).some }">
          <label class="fa-card-hd">
            <input type="checkbox" :checked="groupState(group).all" @change="toggleGroup(group)">
            <b>{{ group.supplierName || '未填供应商' }}</b>
            <span class="muted tnum">{{ group.date }}</span>
            <span class="grow" />
            <span class="muted fa-xs">{{ group.lines.length }} 个编号</span>
          </label>
          <label v-for="line in group.lines" :key="line.recordId" class="fa-line">
            <input type="checkbox" :checked="isOn(line)" @change="toggleLine(line)">
            <b class="tnum">{{ line.code }}</b>
            <span class="grow muted fa-xs ellipsis">{{ [line.spec, line.purchaseOrderNo || '调货记录'].filter(Boolean).join(' · ') }}</span>
            <span class="tnum">{{ trim(metricsOf(line).boxes) }}{{ metricsOf(line).boxUnit }}</span>
            <span class="tnum muted fa-qty">{{ line.remainingQty }}{{ line.unit }}</span>
          </label>
        </div>
      </div>
      <aside class="fa-sum">
        <b class="fa-sum-title">这一车</b>
        <div class="fa-sum-row"><span>编号</span><b class="tnum">{{ chosen.length }}</b></div>
        <div class="fa-sum-row"><span>供货商</span><b class="tnum">{{ summary.suppliers.length }}</b></div>
        <div class="fa-sum-row"><span>来源单据</span><b class="tnum">{{ summary.orders }}</b></div>
        <div class="fa-sum-row"><span>件数</span><b class="tnum">{{ trim(summary.boxes) }}</b></div>
        <div class="fa-sum-row"><span>重量</span><b class="tnum">{{ summary.kg ? `${summary.kg.toLocaleString()}kg` : '—' }}</b></div>
        <div v-if="summary.noKg" class="is-warn fa-xs">{{ summary.noKg }} 个编号没录重量，按重量分时要手填</div>
        <div class="muted fa-xs">
          {{ summary.suppliers.length ? summary.suppliers.join('、') : '从左边勾出同一车拉回来的货，可以跨供货商、跨卡片' }}
        </div>
      </aside>
    </div>

    <!-- ② 录费用、计算 -->
    <div v-else class="fa-calc">
      <div class="fa-fees">
        <div>
          <div class="fa-sec">
            <b>公共费用</b>
            <span class="muted fa-xs">按比例分到每个编号；负数（抹零、优惠）不分摊</span>
            <span class="grow" />
            <button type="button" class="fa-link" @click="addFee">+ 加一项</button>
          </div>
          <div v-if="!fees.length" class="muted fa-xs">没有公共费用。只按编号各收各的就留空，在下面每行填「单独费用」。</div>
          <div v-for="(fee, index) in fees" :key="index" class="fa-fee">
            <input v-model="fee.name" class="fa-in" list="fa-fee-names" placeholder="费用名称" maxlength="20">
            <input v-model="fee.amount" class="fa-in r tnum" :class="{ err: feeBad(fee) }" placeholder="金额" inputmode="decimal">
            <span class="fa-err">{{ feeBad(fee) ? '不能是负数：抹零、优惠不进成本' : '' }}</span>
            <button type="button" class="fa-x" title="删掉这一项" @click="removeFee(index)">
              <FluentIcon name="dismiss" :size="12" />
            </button>
          </div>
          <datalist id="fa-fee-names">
            <option v-for="name in feeNames" :key="name" :value="name" />
          </datalist>
        </div>
        <div class="fa-basis">
          <span>公共费用按什么分</span>
          <div class="fa-seg" role="radiogroup" aria-label="分摊依据">
            <button
              v-for="item in BASES" :key="item" type="button" role="radio"
              :aria-checked="basis === item" :class="{ on: basis === item }" @click="basis = item"
            >{{ FREIGHT_BASIS_LABELS[item] }}</button>
          </div>
          <span class="muted fa-xs">{{ BASIS_HINT[basis] }}</span>
        </div>
      </div>

      <div>
        <div class="fa-sec">
          <b>这一车的货</b>
          <span class="muted fa-xs">编号自己的费用（单独的取货费、按件计价的物流费）填在「单独费用」</span>
          <span class="grow" />
          <button type="button" class="fa-link" @click="step = 1">‹ 回去增减货</button>
        </div>
        <div class="fa-table-wrap">
          <table class="fa-table">
            <thead>
              <tr>
                <th>编号</th>
                <th class="r">本车数量</th>
                <th class="r">重量 kg</th>
                <th class="r">占比</th>
                <th class="r">公共分摊</th>
                <th>单独费用</th>
                <th class="r">费用合计</th>
                <th class="r">每单位分摊</th>
                <template v-if="canViewCost">
                  <th class="r">进价</th>
                  <th class="r">入库单价</th>
                </template>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.line.recordId">
                <td>
                  <b class="tnum">{{ row.line.code }}</b>
                  <span v-if="multiSupplier" class="fa-tag">{{ row.group.supplierName }}</span>
                  <div class="muted fa-xs">{{ [row.line.spec, row.line.purchaseOrderNo || '调货记录'].filter(Boolean).join(' · ') }}</div>
                </td>
                <td class="r tnum">
                  {{ trim(row.metrics.boxes) }}{{ row.metrics.boxUnit }}
                  <div v-if="row.metrics.converted" class="muted fa-xs">{{ row.line.remainingQty }}{{ row.line.unit }}</div>
                </td>
                <td class="r tnum">
                  <template v-if="basis === 'weight'">
                    <input
                      class="fa-in r tnum fa-kg"
                      :class="{ need: row.weight == null && result.pool > 0, edited: manualKg[row.line.recordId] != null }"
                      :value="row.weight == null ? '' : Math.round(row.weight * 10) / 10" placeholder="手填" inputmode="decimal"
                      :title="row.metrics.systemKg == null ? '规格里没录每件重量，填本车这个编号的总重量' : '系统按规格算的重量，和过磅有出入可以直接改'"
                      @change="setKg(row.line, row.metrics, ($event.target as HTMLInputElement).value)"
                    >
                    <div v-if="manualKg[row.line.recordId] != null && row.metrics.systemKg != null" class="muted fa-xs">
                      系统 {{ Math.round(row.metrics.systemKg).toLocaleString() }} ·
                      <button type="button" class="fa-link fa-xs" @click="setKg(row.line, row.metrics, '')">恢复</button>
                    </div>
                    <div v-else-if="row.metrics.systemKg == null" class="muted fa-xs">规格没录重量</div>
                  </template>
                  <template v-else>
                    {{ row.weight == null ? '—' : Math.round(row.weight).toLocaleString() }}
                    <div v-if="manualKg[row.line.recordId] != null" class="muted fa-xs">手改过</div>
                  </template>
                </td>
                <td class="r tnum">{{ result.pool > 0 ? `${((resultOf(row.line.recordId)?.ratio ?? 0) * 100).toFixed(1)}%` : '—' }}</td>
                <td class="r tnum">{{ result.pool > 0 ? fix(resultOf(row.line.recordId)?.share ?? 0) : '—' }}</td>
                <td>
                  <div class="fa-own">
                    <select
                      class="fa-in fa-own-mode" :value="ownOf(row.line.recordId).mode"
                      @change="setOwnMode(row.line.recordId, ($event.target as HTMLSelectElement).value as FreightOwnMode)"
                    >
                      <option value="none">无</option>
                      <option value="fixed">固定金额</option>
                      <option value="rate">每{{ row.metrics.boxUnit }}</option>
                    </select>
                    <input
                      v-if="ownOf(row.line.recordId).mode !== 'none'"
                      class="fa-in r tnum fa-own-val" :value="ownOf(row.line.recordId).value"
                      :placeholder="ownOf(row.line.recordId).mode === 'rate' ? `元/${row.metrics.boxUnit}` : '元'" inputmode="decimal"
                      @change="setOwnValue(row.line.recordId, ($event.target as HTMLInputElement).value)"
                    >
                  </div>
                  <div v-if="ownOf(row.line.recordId).mode === 'rate' && resultOf(row.line.recordId)?.own" class="muted fa-xs tnum">
                    {{ trim(row.metrics.boxes) }}{{ row.metrics.boxUnit }} × {{ ownOf(row.line.recordId).value }} = {{ fix(resultOf(row.line.recordId)?.own ?? 0) }}
                  </div>
                </td>
                <td class="r tnum">{{ fix(resultOf(row.line.recordId)?.total ?? 0) }}</td>
                <td class="r tnum fa-hl">
                  <b>{{ fix(resultOf(row.line.recordId)?.unitFee ?? 0) }}</b><span class="muted">/{{ row.line.unit }}</span>
                  <div class="muted fa-xs">{{ fix(resultOf(row.line.recordId)?.total ?? 0) }} ÷ {{ row.line.remainingQty }}</div>
                </td>
                <template v-if="canViewCost">
                  <td class="r tnum">{{ row.line.price == null ? '—' : fix(row.line.price) }}</td>
                  <td class="r tnum">
                    <b>{{ costOf(row.line) == null ? '—' : fix(costOf(row.line)!) }}</b>
                    <div v-if="row.line.feeRate" class="muted fa-xs">含上车 {{ fix(row.line.feeRate) }}</div>
                  </td>
                </template>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td>合计 {{ rows.length }} 个编号</td>
                <td /><td /><td />
                <td class="r tnum">{{ fix(result.pool) }}</td>
                <td class="r tnum">{{ fix(result.ownTotal) }}</td>
                <td class="r tnum">{{ fix(result.allocated) }}</td>
                <td />
                <template v-if="canViewCost"><td /><td /></template>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div class="fa-check" :class="problem ? 'bad' : 'ok'">
        <span v-if="problem">{{ problem }}</span>
        <template v-else>
          <span>本车费用 <b class="tnum">{{ yuan(result.total) }}</b>（公共 {{ yuan(result.pool) }} + 单独 {{ yuan(result.ownTotal) }}）</span>
          <span>已分到编号 <b class="tnum">{{ yuan(result.allocated) }}</b></span>
          <span>
            按每单位取到分记进成本 <b class="tnum">{{ yuan(result.booked) }}</b>
            <template v-if="tail">，四舍五入尾差 {{ tail > 0 ? '+' : '−' }}{{ yuan(Math.abs(tail)) }}</template>
          </span>
        </template>
      </div>
    </div>

    <template #footer>
      <div class="fa-foot">
        <template v-if="step === 1">
          <Button v-if="chosen.length" size="small" severity="secondary" text @click="reset">清空重来</Button>
          <span class="grow" />
          <Button size="small" severity="secondary" outlined @click="emit('close')">取消</Button>
          <Button size="small" :disabled="!chosen.length" @click="step = 2">下一步：录费用</Button>
        </template>
        <template v-else>
          <Button size="small" severity="secondary" outlined @click="step = 1">上一步</Button>
          <span class="grow" />
          <Button size="small" severity="secondary" outlined @click="emit('close')">取消</Button>
          <Button size="small" :disabled="!!problem" title="把入库成本单价填进待审核卡片，填进去的照样能改" @click="apply">采用，填入入库单价</Button>
        </template>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.fa-hd { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.fa-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); }
.fa-steps { display: inline-flex; gap: 6px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.fa-steps .on { color: var(--fui-brand); font-weight: 600; }
.fa-desc { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.fa-empty { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 32px; color: var(--fui-text-3); }

.muted { color: var(--fui-text-3); }
.grow { flex: 1; }
.r { text-align: right; }
.fa-xs { font-size: var(--fui-fs-xs); }
.is-warn { color: var(--fui-warning-fg); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ① 选货 */
.fa-pick { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 16px; }
.fa-cards { display: flex; flex-direction: column; gap: 8px; max-height: 480px; overflow-y: auto; }
.fa-card { border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); }
.fa-card.sel { border-color: var(--fui-brand-border); }
.fa-card-hd {
  display: flex; align-items: center; gap: 8px; padding: 6px 10px;
  background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md) var(--fui-radius-md) 0 0; cursor: pointer;
}
.fa-line {
  display: flex; align-items: center; gap: 10px; padding: 6px 10px;
  border-bottom: 1px solid var(--fui-stroke-subtle); cursor: pointer; font-size: var(--fui-fs-base);
}
.fa-line:last-child { border-bottom: 0; }
.fa-line:hover { background: var(--fui-neutral-hover); }
.fa-qty { width: 72px; text-align: right; }
.fa-sum {
  align-self: start; display: flex; flex-direction: column; gap: 4px; padding: 12px;
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
}
.fa-sum-title { font-size: var(--fui-fs-md); margin-bottom: 4px; }
.fa-sum-row { display: flex; justify-content: space-between; }

/* ② 计算 */
.fa-calc { display: flex; flex-direction: column; gap: 16px; }
.fa-fees { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 20px; }
.fa-sec { display: flex; align-items: baseline; gap: 8px; margin-bottom: 8px; }
.fa-sec b { font-weight: 600; }
.fa-fee { display: grid; grid-template-columns: 160px 120px 1fr 24px; gap: 8px; align-items: center; margin-bottom: 6px; }
.fa-basis {
  display: flex; flex-direction: column; gap: 6px; padding: 12px; font-size: var(--fui-fs-sm);
  background: var(--fui-neutral-bg-2); border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md);
}
.fa-seg { display: inline-flex; align-self: flex-start; gap: 2px; padding: 2px; border-radius: var(--fui-radius-md); background: var(--fui-segmented-bg); }
.fa-seg button {
  height: 26px; padding: 0 10px; border: 0; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
}
.fa-seg button.on { background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font-weight: 500; }

.fa-in {
  width: 100%; min-width: 0; height: 30px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-base); outline: none;
}
.fa-in:focus { border-color: var(--fui-stroke-focus-1); }
.fa-in.r { text-align: right; }
.fa-in.err { border-color: var(--fui-danger-fg); background: var(--fui-danger-bg); }
.fa-in.need { border-color: var(--fui-warning-fg); background: var(--fui-warning-bg); }
.fa-in.edited { border-color: var(--fui-brand); background: var(--fui-brand-subtle); }
.fa-kg { width: 88px; height: 28px; }
.fa-err { font-size: var(--fui-fs-xs); color: var(--fui-danger-fg); }
.fa-x { display: inline-flex; align-items: center; justify-content: center; border: 0; background: none; color: var(--fui-text-3); cursor: pointer; }
.fa-x:hover { color: var(--fui-danger-fg); }
.fa-link { padding: 0; border: 0; background: none; color: var(--fui-brand); font: inherit; font-size: var(--fui-fs-sm); cursor: pointer; }
.fa-link.fa-xs { font-size: var(--fui-fs-xs); }

.fa-table-wrap { overflow-x: auto; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); }
.fa-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-base); }
.fa-table th {
  padding: 6px 8px; border-bottom: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-xs); font-weight: 500; color: var(--fui-text-3); text-align: left; white-space: nowrap;
}
.fa-table th.r { text-align: right; }
.fa-table td { padding: 6px 8px; border-bottom: 1px solid var(--fui-stroke-subtle); vertical-align: middle; }
.fa-table tfoot td { border-top: 1px solid var(--fui-stroke-2); border-bottom: 0; background: var(--fui-neutral-bg-2); font-weight: 600; }
.fa-tag {
  margin-left: 4px; padding: 0 6px; border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-2); font-size: var(--fui-fs-xs);
}
.fa-own { display: flex; align-items: center; gap: 4px; }
.fa-own-mode { width: 88px; height: 28px; flex: none; }
.fa-own-val { width: 80px; height: 28px; }
.fa-hl { background: var(--fui-brand-subtle); }

.fa-check {
  display: flex; flex-wrap: wrap; gap: 24px; padding: 10px 12px; font-size: var(--fui-fs-sm);
  border: 1px solid; border-radius: var(--fui-radius-md);
}
.fa-check.ok { background: var(--fui-success-bg); border-color: var(--fui-success-stroke); }
.fa-check.bad { background: var(--fui-danger-bg); border-color: var(--fui-danger-stroke); color: var(--fui-danger-fg); }
.fa-check b { font-weight: 600; }

.fa-foot { width: 100%; display: flex; align-items: center; gap: 8px; }
</style>
