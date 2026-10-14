<script setup lang="ts">
/**
 * 费用分摊计算工具（原型 specs/002-inventory/prototypes/freight-allocation.html，2026-10-13 用户确认）。
 *
 * **只是替代人工算账**（2026-10-13 用户定）：算完「采用」就把 进价 + 上车费 + 每单位分摊
 * 填进待审核卡片的「入库成本单价」，和手填一样——不存车次、不在卡片上挂标签、不拦入库，
 * 填进去的单价照样能改。弹窗关了再开，上次录的还在（页面刷新才清空）。
 *
 * ① 从待审核卡片里勾出同一车的货（可跨供货商、跨卡片）→ ② 录公共费用、选分法，编号自己的费用填在行上 → 采用。
 * · 公共费用按重量 / 件数 / 数量 / 货款的占比分；重量默认按规格算（件数 × 每件重量），按重量分时每格都能改
 * · 编号自己的费用：固定金额，或每件 × 单价（按件计价的物流费）
 * · 运费付给物流，不改采购单价、不动应付，只进入库成本
 * 计算在 domain/freightAllocation.ts。
 *
 * 2026-10-14 按原型 freight-allocation-agy.html 改布局（只改界面，计算不变）：
 * · 弹窗高度固定，商品多少都不变；左 272px 侧栏不动，右边列表在框里滚，表头 / 合计行吸附
 * · 第 ② 步侧栏按 ① 公共费用 → ② 按什么分 → ③ 核对 排；「按什么分」做成主色描边的按钮组，
 *   选中的分法对应的表格列整列浅蓝、表头标「分摊依据」
 * · 合计行有件数、数量（单位一致时）、重量合计（缺重量时标「缺 N 个」）
 * · 重量只在按重量分时能改；单独费用的方式和金额合成一个框，金额框一直显示，方式是「无」时填了金额自动当固定金额
 *
 * 2026-10-14 加历史记录（原型 freight-allocation-history.html，推翻 10-13「不存」）：「采用」时先存一条记录
 * （带备注），存成功才填单价；页头「历史记录」切到 FreightAllocationHistory，审核入库后记录自动标已入库。
 * 同日按原型 FreightAllocationDialog.html 加切换动效：两个视图共用 .fa-body 网格，切到历史时侧栏从 272px
 * 平滑加宽到 316px，右边内容淡入；颜色仍用系统主题 token。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import Select from 'primevue/select'
import FreightAllocationHistory from './FreightAllocationHistory.vue'
import { useSpecProfiles } from '../../composables/useSpecProfiles'
import { formatSpecConversion, resolveSpecProfile } from '../../domain/specProfile'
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
import { createFreightAllocation, getFreightAllocations } from '../../services/stockInboundService'
import { useAppToast } from '../../composables/useAppToast'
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
  /** 历史记录里点了入库单号：页面先关弹窗再跳 */
  openOrder: [orderId: number]
}>()

const appToast = useAppToast()

const { specProfiles } = useSpecProfiles()

interface FeeRow { name: string; amount: string }
interface OwnRow { mode: FreightOwnMode; value: string }

const step = ref<1 | 2>(1)
/** 计算 / 历史记录两个视图；切到历史再回来，正在算的不丢 */
const view = ref<'calc' | 'history'>('calc')
/** 采用时一起存进历史记录 */
const note = ref('')
const saving = ref(false)
/** 页头「历史记录」上的条数（当前门店） */
const historyCount = ref<number | null>(null)
const selected = ref<number[]>([])
const fees = ref<FeeRow[]>([{ name: '', amount: '' }])
const basis = ref<FreightBasis>('weight')
const own = ref<Record<number, OwnRow>>({})
/** 手改的重量（kg），没改的不在里面 */
const manualKg = ref<Record<number, number>>({})
const feeNames = ref<string[]>([])

/** 只做按钮的悬停提示，界面上不再常驻说明文字 */
const BASIS_HINT: Record<FreightBasis, string> = {
  weight: '按每个编号本车重量的占比分。重量默认按规格算，和过磅有出入可以在表格里直接改。',
  box: '按件数占比分（每件不论大小一样贵）。',
  qty: '按数量占比分（片、平方……）。单位不一样的货混在一起时不建议用。',
  amount: '按本车货款占比分（贵的货多分）。',
}
const BASES: FreightBasis[] = ['weight', 'box', 'qty', 'amount']

const allLines = computed(() => props.groups.flatMap(group => group.lines.map(line => ({ line, group }))))
const lineById = computed(() => new Map(allLines.value.map(item => [item.line.recordId, item])))

/** 关了再开，上次录的保留；已经入库、不在队列里的行去掉 */
watch(() => props.visible, visible => {
  if (!visible) return
  // 队列空了没有货可分摊：直接进历史记录（入口一直显示，就是为了能查记录）
  view.value = props.groups.length ? 'calc' : 'history'
  void getFreightAllocations().then(list => { historyCount.value = list.length }).catch(() => { historyCount.value = null })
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
  note.value = ''
}

/* ── 件数、重量：按规格换算算，没有换算的按数量当件数 ── */
interface Metrics {
  boxes: number; boxUnit: string; converted: boolean; systemKg: number | null
  /** 换算规则 `7片/箱 · 28kg/箱`，第 ② 步显示在编号下面；没有规格为 null */
  rule: string | null
}
function metricsOf(line: PendingInboundLine): Metrics {
  const resolved = resolveSpecProfile(specProfiles.value, line.spec, line.goodsSpecId, line.unit)
  const profile = resolved?.profile
  const qty = line.remainingQty
  const systemKg = profile ? weightOf(qty, line.unit, profile) : null
  const rule = profile ? formatSpecConversion(profile) || null : null
  if (profile && profile.baseUnit && line.unit === profile.baseUnit) {
    return { boxes: qty, boxUnit: profile.baseUnit, converted: true, systemKg, rule }
  }
  if (profile && profile.subUnit && line.unit === profile.subUnit && profile.subPerBase > 0) {
    return { boxes: Math.round(qty / profile.subPerBase * 100) / 100, boxUnit: profile.baseUnit, converted: true, systemKg, rule }
  }
  return { boxes: qty, boxUnit: line.unit, converted: false, systemKg, rule }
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
  return { on, all: group.lines.length > 0 && on === group.lines.length, some: on > 0 }
}
function toggleGroup(group: PendingInboundGroup) {
  const { all } = groupState(group)
  const ids = group.lines.map(line => line.recordId)
  selected.value = all ? selected.value.filter(id => !ids.includes(id)) : [...new Set([...selected.value, ...ids])]
}
function selectAll() {
  selected.value = allLines.value.map(item => item.line.recordId)
}
function goStep2() {
  if (chosen.value.length) step.value = 2
}

const chosen = computed(() => selected.value
  .map(id => lineById.value.get(id))
  .filter((item): item is NonNullable<typeof item> => item != null))

/* ── 第 ② 步：录费用、计算 ── */
const ownOf = (recordId: number): OwnRow => own.value[recordId] ?? { mode: 'none', value: '' }
function setOwnMode(recordId: number, mode: FreightOwnMode) {
  own.value = { ...own.value, [recordId]: { mode, value: mode === 'none' ? '' : ownOf(recordId).value } }
}
/** 金额框一直显示：方式是「无」时直接填金额，当作固定金额 */
function setOwnValue(recordId: number, value: string) {
  const current = ownOf(recordId)
  const mode = current.mode === 'none' && value.trim() !== '' ? 'fixed' : current.mode
  own.value = { ...own.value, [recordId]: { mode, value: mode === 'none' ? '' : value } }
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

/** 本车合计：件数、数量（按单位分开）、重量（已知的 + 缺几个）、货款，两步共用 */
const totals = computed(() => {
  let boxes = 0
  let kg = 0
  let noKg = 0
  let amount = 0
  const byUnit = new Map<string, number>()
  for (const row of rows.value) {
    boxes += row.metrics.boxes
    if (row.weight == null) noKg += 1
    else kg += row.weight
    amount += row.line.price == null ? 0 : row.line.remainingQty * row.line.price
    byUnit.set(row.line.unit, (byUnit.get(row.line.unit) ?? 0) + row.line.remainingQty)
  }
  return {
    boxes: Math.round(boxes * 100) / 100,
    kg,
    noKg,
    amount: roundMoney(amount),
    singleUnit: byUnit.size <= 1,
    qtyText: [...byUnit].map(([unit, qty]) => `${(Math.round(qty * 100) / 100).toLocaleString()}${unit}`).join(' + '),
    suppliers: [...new Set(rows.value.map(row => row.group.supplierName || '未填供应商'))],
    orders: new Set(rows.value.map(row => row.line.purchaseOrderNo || `直发${row.line.recordId}`)).size,
  }
})
const kgText = computed(() => `${Math.round(totals.value.kg).toLocaleString()} kg${totals.value.noKg ? ` · 缺 ${totals.value.noKg} 个` : ''}`)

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
const multiSupplier = computed(() => totals.value.suppliers.length > 1)
/** 没有公共费用：「费用分摊方式」整块变灰、按钮禁用，表格不标分摊依据列 */
const idle = computed(() => result.value.pool <= 0)
/** 当前分摊依据对应的表格列；按货款分时标进价列 */
const basisCol = (col: FreightBasis | 'price') =>
  !idle.value && (basis.value === col || (basis.value === 'amount' && col === 'price'))

const problem = computed(() => {
  if (!rows.value.length) return '没有选货，回第 ① 步勾货'
  const missing = rows.value.filter(row => result.value.missing.includes(row.line.recordId)).map(row => row.line.code)
  if (missing.length) {
    return basis.value === 'weight'
      ? `${missing.join('、')} 没有重量，在表格里填上才能按重量分`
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

/* ── 采用：先存一条历史记录，存成功再把算好的单价填进卡片（存失败就不填，免得填了却没留底） ── */
async function apply() {
  if (problem.value || saving.value) return
  saving.value = true
  try {
    await createFreightAllocation({
      basis: basis.value,
      note: note.value.trim(),
      fees: feeInputs.value,
      lines: rows.value.map(row => {
        const item = ownOf(row.line.recordId)
        return {
          recordId: row.line.recordId,
          basisValue: row.basisValue,
          boxes: row.metrics.boxes,
          boxUnit: row.metrics.boxUnit,
          weightKg: row.weight,
          ownMode: item.mode,
          ownValue: item.mode === 'none' ? 0 : Number(item.value) || 0,
        }
      }),
    })
  } catch (err) {
    appToast.error('分摊记录保存失败，单价没有填入', err)
    return
  } finally {
    saving.value = false
  }
  note.value = ''
  if (historyCount.value != null) historyCount.value += 1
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
    :style="{ width: '1200px', maxWidth: 'calc(100vw - 32px)', height: 'min(760px, calc(100vh - 48px))' }"
    class="fa-dialog"
    :pt="{ header: { class: 'fa-dlg-hd' }, content: { class: 'fa-dlg-ct' }, footer: { class: 'fa-dlg-ft' } }"
    @update:visible="(value: boolean) => { if (!value) emit('close') }"
  >
    <template #header>
      <div class="fa-hd">
        <span class="fa-title">费用分摊</span>
        <span v-if="view === 'calc'" class="fa-steps">
          <button type="button" class="fa-step" :class="step === 1 ? 'on' : 'done'" @click="step = 1">
            <i><FluentIcon v-if="step === 2" name="checkmark" :size="10" /><template v-else>1</template></i>选这一车的货
          </button>
          <span class="fa-step-bar" />
          <button type="button" class="fa-step" :class="{ on: step === 2 }" :disabled="!chosen.length" @click="goStep2">
            <i>2</i>录费用、计算
          </button>
        </span>
        <span v-if="view === 'calc' && step === 2 && totals.suppliers.length" class="fa-badge" :title="totals.suppliers.join(' + ')">
          {{ totals.suppliers.join(' + ') }}
        </span>
        <span v-else-if="view === 'history'" class="fa-badge">历史记录</span>
        <button type="button" class="fa-hist" :class="{ on: view === 'history' }" @click="view = view === 'calc' ? 'history' : 'calc'">
          <template v-if="view === 'calc'">
            <FluentIcon name="history" :size="14" />历史记录
            <span v-if="historyCount" class="fa-hist-cnt tnum">{{ historyCount }}</span>
          </template>
          <template v-else>‹ 返回计算</template>
        </button>
      </div>
    </template>

    <!-- 计算 / 历史两个视图共用这一个网格：切换时侧栏宽度平滑过渡（272 ↔ 316px） -->
    <div class="fa-body" :class="{ 'is-history': view === 'history' }">
      <FreightAllocationHistory
        v-if="view === 'history'" key="history"
        @open-order="id => emit('openOrder', id)" @count="total => historyCount = total"
      />
      <!-- ① 选货 -->
      <template v-else-if="step === 1">
        <aside class="fa-side">
          <div class="fa-panel">
            <div class="fa-blk-t">这一车汇总</div>
            <div class="fa-stats">
              <div class="fa-stat">
                <div class="fa-stat-lbl">已选编号</div>
                <div class="fa-stat-val tnum">{{ chosen.length }} <span class="muted fa-xs">/ {{ allLines.length }}</span></div>
              </div>
              <div class="fa-stat">
                <div class="fa-stat-lbl">总件数</div>
                <div class="fa-stat-val tnum">{{ trim(totals.boxes) }}</div>
              </div>
            </div>
            <div class="fa-kv"><span>供货商</span><b class="tnum">{{ totals.suppliers.length }} 家</b></div>
            <div class="fa-kv"><span>来源单据</span><b class="tnum">{{ totals.orders }} 张</b></div>
            <div class="fa-kv">
              <span>预估总重</span>
              <b class="tnum" :class="{ 'is-warn': totals.noKg }">{{ chosen.length ? kgText : '—' }}</b>
            </div>
            <div v-if="totals.noKg" class="fa-warn-box">
              <FluentIcon name="warning" :size="12" />
              <span>{{ totals.noKg }} 个编号规格没录重量，按重量分时要手填</span>
            </div>
          </div>
          <div class="muted fa-xs fa-side-note">
            {{ totals.suppliers.length ? `已含：${totals.suppliers.join('、')}` : '从右边勾出同一车拉回来的货，可以跨供货商、跨卡片' }}
          </div>
        </aside>

        <section class="fa-main">
          <div class="fa-main-hd">
            <b>待审核的货</b>
            <span class="muted fa-xs">勾出同一车拉回来的</span>
            <span class="grow" />
            <button v-if="groups.length && chosen.length < allLines.length" type="button" class="fa-link" @click="selectAll">
              全选全部（{{ allLines.length }}）
            </button>
          </div>
          <div class="fa-pick">
            <div v-if="!groups.length" class="fa-empty">待入库队列是空的</div>
            <div v-for="group in groups" :key="group.key" class="fa-card" :class="{ sel: groupState(group).some }">
              <label class="fa-card-hd">
                <input
                  type="checkbox" :checked="groupState(group).all"
                  :indeterminate="groupState(group).some && !groupState(group).all" @change="toggleGroup(group)"
                >
                <b>{{ group.supplierName || '未填供应商' }}</b>
                <span class="muted tnum fa-xs">{{ group.date }}</span>
                <span class="grow" />
                <span class="muted fa-xs">已选 {{ groupState(group).on }}/{{ group.lines.length }} 个编号</span>
              </label>
              <label v-for="line in group.lines" :key="line.recordId" class="fa-line" :class="{ on: isOn(line) }">
                <input type="checkbox" :checked="isOn(line)" @change="toggleLine(line)">
                <b class="tnum">{{ line.code }}</b>
                <span class="grow muted fa-xs ellipsis">{{ [line.spec, line.purchaseOrderNo || '调货记录'].filter(Boolean).join(' · ') }}</span>
                <span class="tnum">{{ trim(metricsOf(line).boxes) }}{{ metricsOf(line).boxUnit }}</span>
                <span class="tnum muted fa-qty">{{ line.remainingQty }}{{ line.unit }}</span>
              </label>
            </div>
          </div>
        </section>
      </template>

      <!-- ② 录费用、计算 -->
      <template v-else>
        <aside class="fa-side">
          <div class="fa-panel">
            <div class="fa-blk-t"><span class="fa-no">1</span>费用</div>
            <div v-if="!fees.length" class="muted fa-xs fa-tip">没有公共费用。只按编号各收各的就留空，在右边每行填「单独费用」。</div>
            <div v-for="(fee, index) in fees" :key="index" class="fa-fee">
              <!-- 不用 <datalist>：浏览器会按框里已有的文字筛选，默认填了名称后下拉只剩一项。editable 下拉总列出整个字典，也能手填 -->
              <Select
                v-model="fee.name" :options="feeNames" editable size="small" placeholder="名称"
                class="fa-name" :pt="{ label: { maxlength: 20 } }"
              />
              <div class="fa-amt">
                <input v-model="fee.amount" class="fa-in r tnum" :class="{ err: feeBad(fee) }" placeholder="0.00" inputmode="decimal">
              </div>
              <button type="button" class="fa-x" title="删掉这一项" @click="removeFee(index)">
                <FluentIcon name="dismiss" :size="12" />
              </button>
              <div v-if="feeBad(fee)" class="fa-err">不能是负数：抹零、优惠不进成本</div>
            </div>
            <button type="button" class="fa-add" @click="addFee">+ 新的费用</button>
            <div class="fa-fee-sum"><span class="muted">费用合计</span><b class="tnum">{{ yuan(result.pool) }}</b></div>
          </div>

          <div class="fa-basis" :class="{ idle }">
            <div class="fa-basis-hd">
              <span class="fa-basis-t"><span class="fa-no">2</span>费用分摊方式</span>
              <span v-if="idle" class="muted fa-xs">无公共费用</span>
            </div>
            <div class="fa-basis-opts" role="radiogroup" aria-label="分摊依据">
              <button
                v-for="item in BASES" :key="item" type="button" role="radio" class="fa-opt"
                :class="{ on: basis === item }" :aria-checked="basis === item" :disabled="idle"
                :title="idle ? '先在上面录费用，才能选分摊方式' : BASIS_HINT[item]" @click="basis = item"
              >
                按{{ FREIGHT_BASIS_LABELS[item] }}
                <FluentIcon v-if="basis === item" name="checkmark" :size="12" />
              </button>
            </div>
          </div>

          <div class="fa-panel">
            <div class="fa-blk-t"><span class="fa-no">3</span>核对</div>
            <div v-if="problem" class="fa-result bad">
              <FluentIcon name="warning" :size="14" />
              <span>{{ problem }}</span>
            </div>
            <div v-else class="fa-result ok">
              <div class="fa-kv"><span>本车费用</span><b class="tnum">{{ yuan(result.total) }}</b></div>
              <div class="muted fa-xs">公共 {{ yuan(result.pool) }} + 单独 {{ yuan(result.ownTotal) }}</div>
              <div class="fa-kv fa-kv-gap"><span>已分到编号</span><b class="tnum">{{ yuan(result.allocated) }}</b></div>
              <div class="fa-kv"><span>按每单位到分记进成本</span><b class="tnum">{{ yuan(result.booked) }}</b></div>
              <div v-if="tail" class="fa-tail fa-xs">
                <span>四舍五入尾差</span>
                <span class="tnum">{{ tail > 0 ? '+' : '−' }}{{ yuan(Math.abs(tail)) }}</span>
              </div>
            </div>
          </div>
          <div class="fa-panel">
            <div class="fa-blk-t">备注<span class="muted fa-xs fa-blk-sub">采用时一起存进历史记录</span></div>
            <textarea v-model="note" class="fa-note" maxlength="200" placeholder="车牌、司机、物流公司、过磅单号…" />
          </div>
        </aside>

        <section class="fa-main">
          <div class="fa-main-hd">
            <b>这一车的货</b>
            <span class="muted fa-xs ellipsis">{{ rows.length }} 个编号 · 编号自己的费用（单独取货费、按件计价的物流费）填在「单独费用」</span>
            <span class="grow" />
            <button type="button" class="fa-link" @click="step = 1">‹ 回去增减货</button>
          </div>
          <div class="fa-scroll">
            <table class="fa-table">
              <thead>
                <tr>
                  <th>编号</th>
                  <th class="r" :class="{ 'is-basis': basisCol('box') }">件数<span v-if="basisCol('box')" class="fa-pill">分摊依据</span></th>
                  <th class="r" :class="{ 'is-basis': basisCol('qty') }">数量<span v-if="basisCol('qty')" class="fa-pill">分摊依据</span></th>
                  <th class="r" :class="{ 'is-basis': basisCol('weight') }">重量 kg<span v-if="basisCol('weight')" class="fa-pill">分摊依据</span></th>
                  <th class="r">公共分摊</th>
                  <th>单独费用</th>
                  <th class="r">每单位分摊</th>
                  <template v-if="canViewCost">
                    <th class="r" :class="{ 'is-basis': basisCol('price') }">进价<span v-if="basisCol('price')" class="fa-pill">分摊依据</span></th>
                    <th class="r is-cost">入库单价</th>
                  </template>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in rows" :key="row.line.recordId">
                  <td class="fa-code">
                    <b class="tnum">{{ row.line.code }}</b>
                    <span v-if="multiSupplier" class="fa-tag">{{ row.group.supplierName }}</span>
                    <div class="muted fa-xs">{{ [row.line.spec, row.line.purchaseOrderNo || '调货记录'].filter(Boolean).join(' · ') }}</div>
                    <div v-if="row.metrics.rule" class="fa-rule fa-xs tnum" :class="{ 'is-warn': !row.metrics.converted }">
                      换算 {{ row.metrics.rule }}<template v-if="!row.metrics.converted">（{{ row.line.unit }}换算不了，按数量当件数）</template>
                    </div>
                    <div v-else class="fa-rule fa-xs is-warn">没有换算规则，按数量当件数</div>
                  </td>
                  <td class="r tnum" :class="{ 'is-basis': basisCol('box') }">{{ trim(row.metrics.boxes) }}{{ row.metrics.boxUnit }}</td>
                  <td class="r tnum" :class="{ 'is-basis': basisCol('qty') }">{{ row.line.remainingQty }}{{ row.line.unit }}</td>
                  <td class="r tnum" :class="{ 'is-basis': basisCol('weight') }">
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
                      <div v-else-if="row.metrics.systemKg == null" class="is-warn fa-xs">规格没录重量</div>
                    </template>
                    <template v-else>
                      <span v-if="row.weight == null" class="muted">—</span>
                      <template v-else>{{ Math.round(row.weight).toLocaleString() }}</template>
                      <div v-if="manualKg[row.line.recordId] != null" class="muted fa-xs">手改过</div>
                    </template>
                  </td>
                  <td class="r tnum">
                    <template v-if="result.pool > 0">
                      {{ fix(resultOf(row.line.recordId)?.share ?? 0) }}
                      <div class="muted fa-xs">占 {{ ((resultOf(row.line.recordId)?.ratio ?? 0) * 100).toFixed(1) }}%</div>
                    </template>
                    <span v-else class="muted">—</span>
                  </td>
                  <td>
                    <div class="fa-own" :class="{ active: ownOf(row.line.recordId).mode !== 'none' }">
                      <select
                        :value="ownOf(row.line.recordId).mode" aria-label="单独费用方式"
                        @change="setOwnMode(row.line.recordId, ($event.target as HTMLSelectElement).value as FreightOwnMode)"
                      >
                        <option value="none">无</option>
                        <option value="fixed">固定</option>
                        <option value="rate">每{{ row.metrics.boxUnit }}</option>
                      </select>
                      <input
                        class="r tnum" :value="ownOf(row.line.recordId).value" aria-label="单独费用金额"
                        :placeholder="ownOf(row.line.recordId).mode === 'rate' ? `元/${row.metrics.boxUnit}` : '金额'" inputmode="decimal"
                        @change="setOwnValue(row.line.recordId, ($event.target as HTMLInputElement).value)"
                      >
                    </div>
                    <div v-if="ownOf(row.line.recordId).mode === 'rate' && resultOf(row.line.recordId)?.own" class="muted fa-xs tnum">
                      {{ trim(row.metrics.boxes) }}{{ row.metrics.boxUnit }} × {{ ownOf(row.line.recordId).value }} = {{ fix(resultOf(row.line.recordId)?.own ?? 0) }}
                    </div>
                  </td>
                  <td class="r tnum">
                    <b>{{ fix(resultOf(row.line.recordId)?.unitFee ?? 0) }}</b><span class="muted">/{{ row.line.unit }}</span>
                    <div class="muted fa-xs">{{ fix(resultOf(row.line.recordId)?.total ?? 0) }} ÷ {{ row.line.remainingQty }}</div>
                  </td>
                  <template v-if="canViewCost">
                    <td class="r tnum" :class="{ 'is-basis': basisCol('price') }">
                      {{ row.line.price == null ? '—' : fix(row.line.price) }}
                      <div v-if="basisCol('price') && row.line.price != null" class="muted fa-xs">货款 {{ fix(row.line.remainingQty * row.line.price) }}</div>
                    </td>
                    <td class="r tnum is-cost">
                      <b>{{ costOf(row.line) == null ? '—' : fix(costOf(row.line)!) }}</b>
                      <div v-if="row.line.feeRate" class="muted fa-xs">含上车 {{ fix(row.line.feeRate) }}</div>
                    </td>
                  </template>
                </tr>
              </tbody>
              <tfoot>
                <tr>
                  <td>合计 {{ rows.length }} 个编号</td>
                  <td class="r tnum" :class="{ 'is-basis': basisCol('box') }">{{ trim(totals.boxes) }}</td>
                  <td class="r tnum" :class="{ 'is-basis': basisCol('qty') }">
                    <template v-if="totals.singleUnit">{{ totals.qtyText }}</template>
                    <span v-else class="fa-sub fa-xs fa-mixed">{{ totals.qtyText }}</span>
                  </td>
                  <td class="r tnum" :class="{ 'is-basis': basisCol('weight') }">
                    {{ Math.round(totals.kg).toLocaleString() }}
                    <div v-if="totals.noKg" class="fa-sub fa-xs is-warn">缺 {{ totals.noKg }} 个</div>
                  </td>
                  <td class="r tnum">{{ fix(result.pool) }}</td>
                  <td class="r tnum">{{ fix(result.ownTotal) }}</td>
                  <td class="r tnum"><span class="fa-sub fa-xs">共 {{ fix(result.allocated) }}</span></td>
                  <template v-if="canViewCost">
                    <td class="r tnum" :class="{ 'is-basis': basisCol('price') }">
                      <span v-if="basisCol('price')" class="fa-sub fa-xs">货款 {{ fix(totals.amount) }}</span>
                    </td>
                    <td class="is-cost" />
                  </template>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </template>
    </div>

    <template #footer>
      <div class="fa-foot">
        <template v-if="view === 'history'">
          <span class="muted fa-xs">数字是采用时的计算结果，只读；备注随时能改</span>
          <span class="grow" />
          <Button size="small" @click="view = 'calc'">‹ 返回计算</Button>
        </template>
        <template v-else-if="step === 1">
          <Button v-if="chosen.length" size="small" severity="secondary" text @click="reset">清空重来</Button>
          <span class="grow" />
          <Button size="small" severity="secondary" outlined @click="emit('close')">取消</Button>
          <Button size="small" :disabled="!chosen.length" @click="goStep2">下一步：录费用 →</Button>
        </template>
        <template v-else>
          <Button size="small" severity="secondary" outlined @click="step = 1">‹ 上一步</Button>
          <span class="grow" />
          <Button size="small" severity="secondary" outlined @click="emit('close')">取消</Button>
          <Button
            size="small" :disabled="!!problem" :loading="saving"
            title="存一条分摊记录，并把入库成本单价填进待审核卡片，填进去的照样能改" @click="apply"
          >采用，填入入库单价</Button>
        </template>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* 弹窗高度固定：内容区去掉内边距、撑满，左右两栏各自滚动。pt 挂的类在 Dialog 内部，scoped 够不着，用 :global；PrimeVue 的样式运行时插在后面，要两层类名才压得住 */
:global(.fa-dialog .fa-dlg-ct) { flex: 1; min-height: 0; display: flex; padding: 0; overflow: hidden; }
:global(.fa-dialog .fa-dlg-hd) { border-bottom: 1px solid var(--fui-stroke-2); }
:global(.fa-dialog .fa-dlg-ft) { border-top: 1px solid var(--fui-stroke-2); padding-top: 10px; }

.muted { color: var(--fui-text-3); }
.grow { flex: 1; }
.r { text-align: right; }
.fa-xs { font-size: var(--fui-fs-xs); }
.is-warn { color: var(--fui-warning-fg); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ── 页头：标题 + 胶囊步骤条 + 供货商 ── */
.fa-hd { flex: 1; display: flex; align-items: center; gap: 16px; min-width: 0; padding-right: 8px; }
.fa-title { display: inline-flex; align-items: center; gap: 8px; font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); }
.fa-title::before { content: ''; width: 4px; height: 16px; border-radius: var(--fui-radius-sm); background: var(--fui-brand); }
.fa-steps {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-full); background: var(--fui-neutral-bg-2);
}
.fa-step {
  display: inline-flex; align-items: center; gap: 6px; padding: 2px 6px; border: 0; border-radius: var(--fui-radius-full);
  background: none; color: var(--fui-text-3); font: inherit; font-size: var(--fui-fs-xs); cursor: pointer;
}
.fa-step:hover:not(:disabled) { color: var(--fui-text-1); }
.fa-step:disabled { cursor: not-allowed; }
.fa-step i {
  display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-full); background: var(--fui-neutral-bg-1);
  font-style: normal; font-size: var(--fui-fs-xs); font-weight: 600;
}
.fa-step.on { color: var(--fui-brand); font-weight: 600; }
.fa-step.on i { border-color: var(--fui-brand); background: var(--fui-brand); color: var(--fui-on-brand); }
.fa-step.done { color: var(--fui-text-2); }
.fa-step.done i { border-color: var(--fui-brand); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.fa-step-bar { width: 16px; height: 1px; background: var(--fui-stroke-1); }
.fa-badge {
  max-width: 360px; padding: 2px 10px; border-radius: var(--fui-radius-full); background: var(--fui-neutral-bg-3);
  color: var(--fui-text-2); font-size: var(--fui-fs-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

/* ── 主体：左 272px 侧栏 + 右列表；历史视图侧栏加宽到 316px，宽度平滑过渡 ── */
.fa-body {
  flex: 1; min-width: 0; display: grid; grid-template-columns: 272px minmax(0, 1fr);
  transition: grid-template-columns .2s ease;
}
.fa-body.is-history { grid-template-columns: 316px minmax(0, 1fr); }
/* 切换视图 / 步骤时两栏内容淡入、轻微右移，配合侧栏加宽（历史视图的两栏在 FreightAllocationHistory 里同样处理） */
.fa-side, .fa-main { animation: fa-swap-in .22s ease; }
@keyframes fa-swap-in {
  from { opacity: 0; transform: translateX(6px); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .fa-body { transition: none; }
  .fa-side, .fa-main { animation: none; }
}
.fa-side {
  min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding: 12px;
  border-right: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-2);
}
/* 侧栏里的卡片按内容撑高、不许被压缩：内容超出时整个侧栏滚动。
   不加的话「费用分摊方式」带 overflow: hidden，录了费用、侧栏变长后会被压扁，按钮显示不全 */
.fa-side > * { flex: none; }
.fa-main { min-height: 0; display: flex; flex-direction: column; }
.fa-main-hd { flex: none; display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 12px 16px 10px; }
.fa-main-hd b { flex: none; font-weight: 600; color: var(--fui-text-1); }
.fa-empty { padding: 32px; text-align: center; color: var(--fui-text-3); }

/* 侧栏区块：白底细边框，不加阴影 */
.fa-panel { padding: 12px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg); background: var(--fui-neutral-bg-1); }
.fa-blk-t { display: flex; align-items: center; gap: 6px; margin-bottom: 10px; font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-1); }
.fa-no {
  display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; flex: none;
  border-radius: var(--fui-radius-full); background: var(--fui-text-1); color: var(--fui-neutral-bg-1);
  font-family: var(--fui-font-number); font-size: var(--fui-fs-xs); font-weight: 600;
}
.fa-kv { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 2px 0; font-size: var(--fui-fs-xs); color: var(--fui-text-2); }
.fa-kv b { font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-1); }
.fa-kv b.is-warn { color: var(--fui-warning-fg); }
.fa-kv-gap { margin-top: 4px; }
.fa-side-note { padding: 0 4px; }
.fa-tip { margin-bottom: 8px; padding: 6px 8px; border-radius: var(--fui-radius-sm); background: var(--fui-neutral-bg-2); }

/* ① 汇总：2×2 统计格 */
.fa-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px; }
.fa-stat { padding: 8px 10px; border: 1px solid var(--fui-stroke-subtle); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-2); }
.fa-stat-lbl { margin-bottom: 2px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.fa-stat-val { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); }
.fa-stat-val .fa-xs { font-weight: 400; }
.fa-warn-box {
  display: flex; align-items: flex-start; gap: 6px; margin-top: 6px; padding: 6px 8px;
  border-radius: var(--fui-radius-sm); background: var(--fui-warning-bg); color: var(--fui-warning-fg); font-size: var(--fui-fs-xs);
}
.fa-warn-box > :first-child { flex: none; margin-top: 2px; }

/* ① 选货卡片 */
.fa-pick { flex: 1; min-height: 0; overflow-y: auto; padding: 0 16px 16px; }
.fa-card { margin-bottom: 10px; overflow: hidden; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg); }
.fa-card.sel { border-color: var(--fui-brand-border); }
.fa-card-hd {
  display: flex; align-items: center; gap: 8px; padding: 8px 12px; cursor: pointer; user-select: none;
  background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
}
.fa-card.sel .fa-card-hd { background: var(--fui-brand-subtle); border-bottom-color: var(--fui-brand-border); }
.fa-line {
  display: flex; align-items: center; gap: 10px; padding: 8px 12px; cursor: pointer; user-select: none;
  border-bottom: 1px solid var(--fui-stroke-subtle); font-size: var(--fui-fs-base);
}
.fa-line:last-child { border-bottom: 0; }
.fa-line:hover { background: var(--fui-neutral-hover); }
.fa-line.on { background: var(--fui-brand-subtle); }
.fa-qty { width: 80px; text-align: right; }
.fa-pick input[type='checkbox'] { width: 14px; height: 14px; margin: 0; accent-color: var(--fui-brand); cursor: pointer; }

/* ② 公共费用 */
.fa-fee { display: grid; grid-template-columns: 88px minmax(0, 1fr) 24px; gap: 6px; align-items: center; margin-bottom: 6px; }
.fa-name { width: 100%; min-width: 0; }
.fa-amt { position: relative; display: flex; align-items: center; }
.fa-amt::before { content: '¥'; position: absolute; left: 8px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); pointer-events: none; }
.fa-amt .fa-in { padding-left: 20px; }
.fa-err { grid-column: 1 / -1; font-size: var(--fui-fs-xs); color: var(--fui-danger-fg); }
.fa-x {
  display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px;
  border: 0; border-radius: var(--fui-radius-sm); background: none; color: var(--fui-text-3); cursor: pointer;
}
.fa-x:hover { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.fa-add {
  width: 100%; height: 28px; margin-top: 2px; border: 1px dashed var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2); color: var(--fui-brand); font: inherit; font-size: var(--fui-fs-xs); font-weight: 500; cursor: pointer;
}
.fa-add:hover { border-color: var(--fui-brand); background: var(--fui-brand-subtle); }
.fa-fee-sum {
  display: flex; justify-content: space-between; align-items: baseline; margin-top: 8px; padding-top: 8px;
  border-top: 1px dashed var(--fui-stroke-2); font-size: var(--fui-fs-xs);
}
.fa-fee-sum b { font-size: var(--fui-fs-md); font-weight: 600; color: var(--fui-brand); }

/* ② 按什么分：主色描边 + 主色标题条，四个按钮 */
.fa-basis { overflow: hidden; border: 1px solid var(--fui-brand-border); border-radius: var(--fui-radius-lg); background: var(--fui-neutral-bg-1); }
.fa-basis-hd {
  display: flex; align-items: center; justify-content: space-between; padding: 10px 12px;
  background: var(--fui-brand-subtle); border-bottom: 1px solid var(--fui-brand-border);
}
.fa-basis-t { display: flex; align-items: center; gap: 6px; font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-brand); }
.fa-basis-t .fa-no { background: var(--fui-brand); color: var(--fui-on-brand); }
.fa-basis-opts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 10px; }
.fa-opt {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 36px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-sm); font-weight: 600; cursor: pointer;
}
.fa-opt:hover:not(:disabled) { border-color: var(--fui-brand); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.fa-opt:disabled { cursor: not-allowed; }
.fa-opt.on { border-color: var(--fui-brand); background: var(--fui-brand); color: var(--fui-on-brand); }
.fa-basis.idle { border-color: var(--fui-stroke-2); }
.fa-basis.idle .fa-basis-hd { background: var(--fui-neutral-bg-3); border-color: var(--fui-stroke-2); }
.fa-basis.idle .fa-basis-t { color: var(--fui-text-3); }
.fa-basis.idle .fa-basis-t .fa-no { background: var(--fui-text-3); }
.fa-basis.idle .fa-opt { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-2); color: var(--fui-text-3); }
.fa-basis.idle .fa-opt.on { border-color: var(--fui-stroke-1); background: var(--fui-neutral-bg-3); color: var(--fui-text-2); }

/* ③ 核对 */
.fa-result { padding: 10px 12px; border: 1px solid; border-radius: var(--fui-radius-md); font-size: var(--fui-fs-xs); }
.fa-result.ok { background: var(--fui-success-bg); border-color: var(--fui-success-stroke); }
.fa-result.bad {
  display: flex; align-items: flex-start; gap: 6px; line-height: 1.5;
  background: var(--fui-danger-bg); border-color: var(--fui-danger-stroke); color: var(--fui-danger-fg); font-weight: 500;
}
.fa-result.bad > :first-child { flex: none; margin-top: 2px; }
.fa-tail { display: flex; justify-content: space-between; margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--fui-success-stroke); color: var(--fui-text-3); }

/* ── ② 表格：表头、合计行吸附，中间滚 ── */
.fa-scroll { flex: 1; min-height: 0; overflow: auto; margin: 0 16px 16px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg); }
.fa-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: var(--fui-fs-sm); }
.fa-table th {
  position: sticky; top: 0; z-index: 2; padding: 8px 6px; border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 600; text-align: left; white-space: nowrap;
}
.fa-table th.r { text-align: right; }
.fa-table td { padding: 6px; border-bottom: 1px solid var(--fui-stroke-subtle); background: var(--fui-neutral-bg-1); vertical-align: middle; white-space: nowrap; }
.fa-table tbody tr:hover td { background: var(--fui-neutral-hover); }
.fa-table tfoot td {
  position: sticky; bottom: 0; z-index: 2; padding: 8px 6px; border-top: 1px solid var(--fui-stroke-1); border-bottom: 0;
  background: var(--fui-neutral-bg-2); color: var(--fui-text-1); font-weight: 600;
}
.fa-sub { font-weight: 500; color: var(--fui-text-2); }
.fa-mixed { display: inline-block; max-width: 72px; white-space: normal; line-height: 1.3; }
/* 当前分摊依据那一列整列浅蓝，表头带「分摊依据」 */
.fa-table th.is-basis { background: var(--fui-brand-subtle); border-bottom-color: var(--fui-brand-border); color: var(--fui-brand); }
.fa-table td.is-basis { background: var(--fui-brand-subtle); }
.fa-table tbody tr:hover td.is-basis { background: var(--fui-brand-subtle-hover); }
.fa-table tfoot td.is-basis { background: var(--fui-brand-subtle); border-top-color: var(--fui-brand-border); color: var(--fui-brand); }
.fa-pill {
  margin-left: 4px; padding: 0 4px; border-radius: var(--fui-radius-sm);
  background: var(--fui-brand); color: var(--fui-on-brand); font-size: var(--fui-fs-xs); font-weight: 500;
}
/* 入库单价是最后要的结果，单独一个底色、主色加粗 */
.fa-table th.is-cost { background: var(--fui-neutral-bg-3); color: var(--fui-text-1); }
.fa-table td.is-cost { background: var(--fui-neutral-bg-2); }
.fa-table tbody td.is-cost b { color: var(--fui-brand); font-size: var(--fui-fs-base); }
.fa-code { white-space: normal; }
.fa-code .fa-xs { white-space: nowrap; }
.fa-rule { margin-top: 2px; white-space: nowrap; color: var(--fui-text-2); }
.fa-rule.is-warn { color: var(--fui-warning-fg); }
.fa-code b, .fa-table td b { font-weight: 600; color: var(--fui-text-1); }
.fa-tag {
  margin-left: 4px; padding: 0 6px; border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-2); font-size: var(--fui-fs-xs); font-weight: 500;
}

.fa-in {
  width: 100%; min-width: 0; height: 28px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-sm); outline: none;
}
.fa-in:focus { border-color: var(--fui-stroke-focus-1); }
.fa-in.r { text-align: right; }
.fa-in.err { border-color: var(--fui-danger-fg); background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.fa-in.need { border-color: var(--fui-warning-fg); background: var(--fui-warning-bg); }
.fa-in.edited { border-color: var(--fui-brand); background: var(--fui-brand-subtle); color: var(--fui-brand); font-weight: 600; }
.fa-kg { width: 68px; }

/* 单独费用：方式 + 金额合成一个框，金额框一直显示 */
.fa-own {
  display: inline-flex; align-items: center; height: 28px; overflow: hidden;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1);
}
.fa-own:focus-within { border-color: var(--fui-stroke-focus-1); }
.fa-own.active { border-color: var(--fui-brand-border); }
.fa-own select {
  width: 56px; height: 100%; padding: 0 2px 0 6px; border: 0; border-right: 1px solid var(--fui-stroke-2); outline: none;
  background: var(--fui-neutral-bg-2); color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-xs); font-weight: 500; cursor: pointer;
}
.fa-own.active select { background: var(--fui-brand-subtle); color: var(--fui-brand); font-weight: 600; }
.fa-own input {
  width: 56px; height: 100%; padding: 0 6px; border: 0; outline: none;
  background: transparent; color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-sm);
}

.fa-link { padding: 0; border: 0; background: none; color: var(--fui-brand); font: inherit; font-size: var(--fui-fs-xs); font-weight: 500; cursor: pointer; }
.fa-link:hover { text-decoration: underline; }

.fa-foot { width: 100%; display: flex; align-items: center; gap: 8px; }

/* 页头右侧：历史记录入口（胶囊按钮，切到历史后实心主色） */
.fa-hist {
  display: inline-flex; align-items: center; gap: 6px; height: 30px; margin-left: auto; padding: 0 12px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-full); background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-xs); font-weight: 600; cursor: pointer;
  transition: background-color .15s, border-color .15s, color .15s;
}
.fa-hist:hover { border-color: var(--fui-brand); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.fa-hist.on { border-color: var(--fui-brand); background: var(--fui-brand); color: var(--fui-on-brand); }
.fa-hist-cnt {
  height: 18px; padding: 0 6px; border-radius: var(--fui-radius-full); line-height: 18px;
  background: var(--fui-segmented-bg); color: var(--fui-text-2); font-size: var(--fui-fs-xs); font-weight: 600;
}
.fa-blk-sub { font-weight: 400; }
.fa-note {
  width: 100%; min-height: 52px; padding: 6px 8px; resize: vertical; outline: none;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-xs);
}
.fa-note:focus { border-color: var(--fui-stroke-focus-1); }
</style>
