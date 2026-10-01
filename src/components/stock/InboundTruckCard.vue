<script setup lang="ts">
/**
 * 待入库审核的一张卡片 = 一车货（同一天、同一供应商）。
 *
 * 设计取自 specs/002-inventory/prototypes/inbound-review-v2.html（用户逐轮确认过）：
 * · 值平时显示成文字，悬停/聚焦才露出输入框——常态下不用改的值不该长得像要填的表
 * · 有差异才在这一行下面展开差异原因，没选完之前按钮是灰的，旁边直接写缺什么
 * · 色号 = 入库批次，列出这个编号在库存里已有的批次，写明「并入」还是「新批次」
 * · 入库单价默认进价 + 上车费，可改；看不到成本的人整列隐藏
 * · 卡片头只有折叠箭头，不放全选框（单行、多行卡片样式一致）
 * · 库位选填，选项来自设置里的库位字典；不选就沿用所并入批次现在的库位。
 *   一车货多半放一处，卡片头有「全部放到…」一次设好
 *
 * 2026-09-28 按重做后的原型换版式：每车自带表头（不再全页共用一条），
 * 卡片头灰底，差异原因是整行的黄色通栏（选项是胶囊），收货差异右对齐，每行末尾「到进货记录修改」。
 */
import { computed, nextTick, reactive } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import { formatMoney } from '../../utils/money'
import {
  DIFF_REASONS,
  alignBatch,
  batchStateOf,
  checkGroup,
  checkLine,
  defaultCostPrice,
  effectiveLocation,
  formatCost,
  inheritedLocation,
  isCostAdjusted,
  lineAmount,
  type InboundLineDraft,
  type InboundReceipt,
} from '../../domain/inboundReview'
import type { PendingInboundGroup, PendingInboundLine } from '../../types'
import { DF_CODE, useColorLabel } from '../../composables/useColorLabel'

const { colorLabel, toColorCode, dfLabel } = useColorLabel()

const props = defineProps<{
  group: PendingInboundGroup
  draftOf: (line: PendingInboundLine) => InboundLineDraft
  canApprove: boolean
  canViewCost: boolean
  collapsed: boolean
  busy: boolean
  receipt: InboundReceipt | null
  /** 库位字典，设置里维护 */
  locations: string[]
}>()

const emit = defineEmits<{
  toggle: []
  approve: []
  openOrder: [orderId: number]
  /** 录错了到进货管理改 */
  editRecord: [recordId: number]
}>()

const router = useRouter()

const lines = computed(() => props.group.lines)
const check = computed(() => checkGroup(lines.value, props.draftOf, props.canViewCost))
const totalQty = computed(() => lines.value.reduce((sum, line) => sum + line.remainingQty, 0))
const buyAmount = computed(() => lines.value.reduce((sum, line) => sum + line.remainingQty * (line.price ?? 0), 0))
const unit = computed(() => {
  const units = new Set(lines.value.map(line => line.unit).filter(Boolean))
  return units.size === 1 ? [...units][0] : ''
})
/** 入库成本和进货金额不一样（有上车费、改了单价、少收）时才在卡片头多显示一项 */
const showCost = computed(() =>
  props.canViewCost
  && check.value.cost != null
  && !check.value.blocker
  && check.value.selected.length === lines.value.length
  && Math.abs(check.value.cost - buyAmount.value) > 0.004,
)

/* 折起来也要看得到的要紧信息 */
const badges = computed(() => {
  const list: Array<{ text: string; tone: 'warn' | 'brand' }> = []
  const diffCount = lines.value.filter(line => {
    const state = checkLine(line, props.draftOf(line), props.canViewCost)
    return state.error || state.diff !== 0
  }).length
  const newCount = lines.value.filter(line => batchStateOf(line.batches, props.draftOf(line).batch).kind === 'new').length
  const adjusted = props.canViewCost && lines.value.some(line => isCostAdjusted(line, props.draftOf(line)))
  if (diffCount) list.push({ text: `${diffCount} 行有差异`, tone: 'warn' })
  if (newCount) list.push({ text: `${newCount} 个新批次`, tone: 'warn' })
  if (adjusted) list.push({ text: '单价有调整', tone: 'brand' })
  return list
})

function lineCheck(line: PendingInboundLine) {
  return checkLine(line, props.draftOf(line), props.canViewCost)
}

/** 编号下面那行小字：品牌 · 规格（没填品牌就只有规格） */
function codeNote(line: PendingInboundLine) {
  return [line.brand, line.spec].filter(Boolean).join(' · ')
}

/** 批次格子下面那行小字要的全部信息 */
function batchInfo(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  const state = batchStateOf(line.batches, draft.batch)
  const entered = toColorCode(line.colorCode) || DF_CODE
  return {
    merge: state.kind === 'merge' ? state : null,
    suggest: state.kind === 'new' ? state.suggest : '',
    /** 审核人改过批次时，显示录入时填的是什么 */
    changedFrom: alignBatch(line.batches, entered) !== alignBatch(line.batches, draft.batch) ? entered : '',
  }
}

/* ── 库位 ── */
function locationInfo(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  const inherited = inheritedLocation(line, draft)
  const chosen = draft.location.trim()
  return {
    inherited,
    effective: effectiveLocation(line, draft),
    /** 下拉里「不选」那一项怎么写 */
    emptyLabel: inherited ? `沿用 ${inherited}` : '不指定',
    /** 下面那行小字 */
    note: !chosen
      ? (inherited ? '这批货现在放这' : '')
      : (inherited && inherited !== chosen ? `原在 ${inherited}` : ''),
  }
}

const anyLocationChosen = computed(() => lines.value.some(line => props.draftOf(line).location.trim() !== ''))

function applyLocationToAll(event: Event) {
  const select = event.target as HTMLSelectElement
  const value = select.value
  select.value = ''
  if (value === '__clear__') {
    for (const line of lines.value) props.draftOf(line).location = ''
  } else if (value) {
    for (const line of lines.value) props.draftOf(line).location = value
  }
}

function diffLabel(value: number) {
  return `${value > 0 ? '+' : ''}${value}`
}

function shortNote(line: PendingInboundLine) {
  return line.orderId
    ? '备货型：少收的片数当场结清，不再挂在采购单上'
    : '直发：少收金额只做标记，与供应商线下结算'
}

function toggleReason(line: PendingInboundLine, reason: string) {
  const draft = props.draftOf(line)
  draft.diffReason = draft.diffReason === reason ? '' : reason
}

function onQtyInput(line: PendingInboundLine) {
  // 改回和应收一致时，之前选的差异原因作废
  if (lineCheck(line).diff === 0) props.draftOf(line).diffReason = ''
}

function onCostBlur(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  const value = Number(draft.costPrice)
  if (draft.costPrice.trim() !== '' && Number.isFinite(value) && value >= 0) draft.costPrice = formatCost(value)
}

/* ── 批次下拉 ───────────────────────────────────────────────
   fixed 定位 + Teleport 到 body，不然会被卡片的 overflow 裁掉 */
const pop = reactive({ visible: false, top: 0, left: 0, line: null as PendingInboundLine | null })
let hideTimer: ReturnType<typeof setTimeout> | undefined

function openBatchPop(event: FocusEvent, line: PendingInboundLine) {
  clearTimeout(hideTimer)
  const input = event.target as HTMLInputElement
  input.select()
  placePop(input, line)
}

function placePop(input: HTMLElement, line: PendingInboundLine) {
  const rect = input.getBoundingClientRect()
  pop.top = rect.bottom + 4
  pop.left = rect.left
  pop.line = line
  pop.visible = true
}

/** 输入框显示的是显示名称，存的是色号：填显示名称就是 DF */
function onBatchInput(el: HTMLInputElement, line: PendingInboundLine) {
  // 只在整个值等于显示名称时换成 DF；其余原样保留（不在打字途中去空格，免得光标乱跳）
  const raw = el.value
  props.draftOf(line).batch = raw.trim() && toColorCode(raw) === DF_CODE ? DF_CODE : raw
  placePop(el, line)
}

function closeBatchPop(line: PendingInboundLine) {
  // 离开时把写法上是同一批的对齐成库存里的写法（a2 → A2）
  const draft = props.draftOf(line)
  draft.batch = alignBatch(line.batches, draft.batch)
  hideTimer = setTimeout(() => { pop.visible = false }, 120)
}

const popOptions = computed(() => {
  const line = pop.line
  if (!line) return { batches: [], selected: '', create: '', restore: '' }
  const draft = props.draftOf(line)
  const state = batchStateOf(line.batches, draft.batch)
  const typed = draft.batch.trim() || DF_CODE
  const entered = toColorCode(line.colorCode) || DF_CODE
  return {
    batches: line.batches,
    selected: state.kind === 'merge' ? state.colorCode : '',
    create: state.kind === 'new' ? typed : '',
    restore: alignBatch(line.batches, entered) !== alignBatch(line.batches, draft.batch) ? entered : '',
  }
})

function pickBatch(value: string) {
  if (!pop.line) return
  props.draftOf(pop.line).batch = value
  pop.visible = false
  ;(document.activeElement as HTMLElement | null)?.blur()
}

function adoptSuggestion(line: PendingInboundLine, value: string) {
  props.draftOf(line).batch = value
}

/* ── 键盘 ───────────────────────────────────────────────────
   Enter 跳到下一行同一列，Ctrl+Enter 入库这一车 */
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { pop.visible = false; return }
  if (event.key !== 'Enter') return
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault()
    if (props.canApprove && !check.value.blocker && !props.busy) emit('approve')
    return
  }
  const target = event.target as HTMLElement
  const field = target.dataset.field
  if (!field) return
  event.preventDefault()
  const all = [...document.querySelectorAll<HTMLInputElement>(`[data-field="${field}"]`)]
  const next = all[all.indexOf(target as HTMLInputElement) + 1]
  if (next) void nextTick(() => next.focus())
  else target.blur()
}
</script>

<template>
  <section
    class="truck"
    :class="{
      'is-collapsed': collapsed,
      'is-blocked': canApprove && !!check.blocker && check.selected.length > 0,
      'is-done': lines.length === 0,
    }"
    @keydown="onKeydown"
  >
    <!-- 入库回执：原地显示，不只是闪一个 toast -->
    <div v-if="receipt" class="receipt">
      <span class="receipt-ok"><FluentIcon name="checkmark" :size="11" /></span>
      <span>
        已生成采购入库单
        <button type="button" class="receipt-link tnum" @click="emit('openOrder', receipt.orderId)">{{ receipt.orderNo }}</button>
        · <b class="tnum">{{ receipt.lineCount }}</b> 行 <b class="tnum">{{ receipt.qty.toLocaleString() }}</b>{{ receipt.unit }}
        <template v-if="canViewCost && receipt.cost != null"> · 入库成本 <b class="tnum">¥{{ formatMoney(receipt.cost) }}</b></template>
        <span v-if="receipt.diff !== 0" class="tnum">（差异 {{ diffLabel(receipt.diff) }}）</span>
      </span>
      <span v-if="receipt.left > 0" class="muted">· 剩余 {{ receipt.left }} 行待审</span>
    </div>

    <header class="truck-head">
      <div class="truck-head-left">
        <button
          v-if="lines.length > 0" type="button" class="fold"
          :title="collapsed ? '展开' : '折叠'" @click="emit('toggle')"
        >
          <FluentIcon name="chevron-down" :size="14" />
        </button>
        <span v-else class="fold-gap" />
        <button type="button" class="supplier" :disabled="lines.length === 0" @click="emit('toggle')">
          {{ group.supplierName || '未填供应商' }}
        </button>
        <span v-if="lines.length === 0" class="meta">已全部审核入库</span>
        <template v-else>
          <span class="meta">
            {{ lines.length }} 行明细<i />
            <span class="tnum">{{ totalQty.toLocaleString() }}{{ unit }}</span>
            <template v-if="canViewCost"><i /><span class="tnum">发货总计 ¥{{ formatMoney(buyAmount) }}</span></template>
            <template v-if="showCost"><i /><span class="tnum is-brand">入库成本 ¥{{ formatMoney(check.cost) }}</span></template>
          </span>
          <span v-if="badges.length" class="badges">
            <span v-for="badge in badges" :key="badge.text" class="tag" :class="`tag--${badge.tone}`">{{ badge.text }}</span>
          </span>
        </template>
      </div>

      <div v-if="lines.length > 0" class="truck-head-right">
        <select
          v-if="canApprove && locations.length > 0 && lines.length > 1"
          class="head-loc" title="把这一车的每一行都放到同一个库位"
          @change="applyLocationToAll"
        >
          <option value="">全部放到…</option>
          <option v-for="name in locations" :key="name" :value="name">{{ name }}</option>
          <option v-if="anyLocationChosen" value="__clear__">清空（沿用批次库位）</option>
        </select>
        <template v-if="canApprove">
          <span v-if="check.blocker" class="why">
            <FluentIcon name="warning" :size="12" />{{ check.blocker }}
          </span>
          <!-- 这一车将入库多少：放在按钮外面，按钮本身固定宽度，各卡片的按钮才一样宽 -->
          <span v-else class="approve-sum tnum">{{ check.selected.length }} 行 · {{ check.qty.toLocaleString() }}{{ unit }}</span>
          <Button
            size="small" class="fui-btn-primary approve-btn"
            :disabled="!!check.blocker || busy" title="Ctrl+Enter"
            @click="emit('approve')"
          >
            <FluentIcon :name="busy ? 'sync' : 'checkmark'" :size="13" :class="{ spin: busy }" />
            <span>审核入库</span>
          </Button>
        </template>
      </div>
    </header>

    <template v-if="!collapsed && lines.length > 0">
      <div class="thead">
        <span />
        <span>商品编号 / 品牌 · 规格</span>
        <span class="pad">色号 → 入库批次</span>
        <span class="pad" :title="locations.length ? '选填；不选沿用这批货现在的库位' : '还没有库位，到 设置 → 系统字段管理 添加'">
          库位<template v-if="canApprove && !locations.length"> <button type="button" class="col-link" @click="router.push('/settings')">去添加</button></template>
        </span>
        <span class="r">应收量</span>
        <span class="r">实收数量</span>
        <span class="r pad-r">收货差异</span>
        <template v-if="canViewCost">
          <span class="r">入库成本单价</span>
          <span class="r">入库金额</span>
        </template>
        <span v-if="canApprove" />
      </div>
      <div
        v-for="line in lines" :key="line.recordId"
        class="line-wrap"
        :class="{
          'is-off': !draftOf(line).on,
          'has-reason': canApprove && !lineCheck(line).error && lineCheck(line).diff !== 0,
        }"
      >
        <div class="line">
          <span class="cell-chk">
            <input
              v-if="canApprove" v-model="draftOf(line).on" type="checkbox" class="chk"
              title="取消勾选 = 这一行先不入库，留在队列"
            >
          </span>

          <div class="stack">
            <b class="code">{{ line.code }}</b>
            <span class="sub sub--flush" :title="codeNote(line)">{{ codeNote(line) }}</span>
          </div>

          <!-- 色号 = 入库批次 -->
          <div class="stack">
            <input
              v-if="canApprove"
              :value="colorLabel(draftOf(line).batch)"
              class="fld fld--batch" data-field="batch" :placeholder="dfLabel" autocomplete="off"
              :data-new-batch="batchInfo(line).merge ? undefined : ''"
              @focus="openBatchPop($event, line)"
              @input="onBatchInput($event.target as HTMLInputElement, line)"
              @blur="closeBatchPop(line)"
            >
            <span v-else class="ro tnum">{{ colorLabel(draftOf(line).batch) }}</span>
            <span class="sub" :title="batchInfo(line).changedFrom ? `录入时填的是 ${colorLabel(batchInfo(line).changedFrom)}` : ''">
              <template v-if="batchInfo(line).changedFrom"><s>{{ colorLabel(batchInfo(line).changedFrom) }}</s> →</template>
              <template v-if="batchInfo(line).merge">
                <FluentIcon name="arrow-right" :size="10" class="ok" />
                并入 {{ colorLabel(batchInfo(line).merge!.colorCode) }} · 现有 {{ batchInfo(line).merge!.qty }}
              </template>
              <template v-else>
                <span class="new">新批次</span>
                <template v-if="canApprove && batchInfo(line).suggest">
                  ·
                  <button type="button" class="linkbtn" @click="adoptSuggestion(line, batchInfo(line).suggest)">
                    库存有 {{ colorLabel(batchInfo(line).suggest) }}？
                  </button>
                </template>
                <template v-else>
                  · {{ line.batches.length ? `已有 ${line.batches.length} 个批次` : '库存里还没有这个编号' }}
                </template>
              </template>
            </span>
          </div>

          <!-- 库位：选填，不选沿用批次现在的库位 -->
          <div class="stack">
            <select
              v-if="canApprove && locations.length > 0"
              v-model="draftOf(line).location"
              class="fld fld--loc"
              :class="{ 'is-inherit': !draftOf(line).location }"
            >
              <option value="">{{ locationInfo(line).emptyLabel }}</option>
              <option v-for="name in locations" :key="name" :value="name">{{ name }}</option>
            </select>
            <span v-else class="ro" :class="{ muted: !locationInfo(line).effective }">
              {{ locationInfo(line).effective || '—' }}
            </span>
            <span class="sub">{{ locationInfo(line).note }}</span>
          </div>

          <span class="num muted">{{ line.remainingQty }}</span>

          <div>
            <input
              v-if="canApprove"
              v-model="draftOf(line).receivedQty"
              class="fld fld--num" data-field="qty" inputmode="decimal"
              :class="{ 'is-err': !!lineCheck(line).error, 'is-diff': !lineCheck(line).error && lineCheck(line).diff !== 0 }"
              @focus="($event.target as HTMLInputElement).select()"
              @input="onQtyInput(line)"
            >
            <span v-else class="ro num">{{ draftOf(line).receivedQty }}</span>
          </div>

          <div class="diff">
            <template v-if="lineCheck(line).error">
              <span class="d1 is-err">{{ lineCheck(line).error }}</span>
              <span class="d2">{{ lineCheck(line).hint }}</span>
            </template>
            <template v-else-if="lineCheck(line).diff !== 0">
              <span class="d1 tnum">{{ diffLabel(lineCheck(line).diff) }} {{ line.unit }}</span>
              <span class="d2 tnum">
                <template v-if="canViewCost && line.price != null">
                  {{ lineCheck(line).diff < 0 ? '少收 ' : '' }}¥{{ formatMoney(Math.abs(lineCheck(line).diff) * line.price) }}（按进价）
                </template>
                <template v-else>{{ lineCheck(line).diff < 0 ? '少收' : '多收' }}</template>
              </span>
            </template>
            <span v-else class="muted dash">—</span>
          </div>

          <template v-if="canViewCost">
            <div class="stack">
              <input
                v-if="canApprove"
                v-model="draftOf(line).costPrice"
                class="fld fld--num" data-field="cost" inputmode="decimal"
                :class="{ 'is-err': lineCheck(line).costError, 'is-adj': !lineCheck(line).costError && isCostAdjusted(line, draftOf(line)) }"
                @focus="($event.target as HTMLInputElement).select()"
                @blur="onCostBlur(line)"
              >
              <span v-else class="ro num">{{ draftOf(line).costPrice }}</span>
              <span class="sub sub--r tnum">
                <template v-if="isCostAdjusted(line, draftOf(line))">
                  <span class="is-brand">已调整</span> · 原 {{ formatCost(defaultCostPrice(line) ?? 0) }}
                </template>
                <template v-else-if="line.feeRate">进价 {{ formatCost(line.price ?? 0) }} + 上车 {{ formatCost(line.feeRate) }}</template>
                <template v-else>进价 {{ formatCost(line.price ?? 0) }}</template>
              </span>
            </div>
            <span class="num amt">
              {{ lineCheck(line).error || lineAmount(draftOf(line)) == null ? '—' : `¥${formatMoney(lineAmount(draftOf(line)))}` }}
            </span>
          </template>

          <button
            v-if="canApprove" type="button" class="edit-btn"
            title="返回到进货管理修改，改完这里自动更新"
            @click="emit('editRecord', line.recordId)"
          >
            <FluentIcon name="edit" :size="14" />
          </button>

        </div>

        <!-- 差异原因：有差异才展开 -->
        <div v-if="canApprove" class="reason">
          <div class="reason-box">
            <span class="reason-label">{{ draftOf(line).diffReason ? '差异原因：' : '差异原因必选：' }}</span>
            <button
              v-for="reason in DIFF_REASONS" :key="reason" type="button"
              class="chip" :class="{ on: draftOf(line).diffReason === reason }"
              @click="toggleReason(line, reason)"
            >{{ reason }}</button>
            <span class="reason-hint"><FluentIcon name="info" :size="12" />{{ shortNote(line) }}</span>
          </div>
        </div>
      </div>
    </template>

    <Teleport to="body">
      <div
        v-if="pop.visible && pop.line" class="ir-batch-pop"
        :style="{ top: `${pop.top}px`, left: `${pop.left}px` }"
        @mousedown.prevent
      >
        <div class="ir-batch-pop__head">{{ pop.line.code }} 在库存里的批次</div>
        <template v-if="popOptions.batches.length">
          <button
            v-for="batch in popOptions.batches" :key="batch.colorCode" type="button"
            class="ir-batch-pop__opt" :class="{ 'is-sel': batch.colorCode === popOptions.selected }"
            @click="pickBatch(batch.colorCode)"
          >
            <b>{{ colorLabel(batch.colorCode) }}</b><span>并入这批</span><span class="qty">{{ batch.qty }}</span>
          </button>
        </template>
        <div v-else class="ir-batch-pop__empty">这个编号在库存里还没有任何批次</div>
        <template v-if="popOptions.create">
          <div class="ir-batch-pop__sep" />
          <button type="button" class="ir-batch-pop__opt" @click="pickBatch(popOptions.create)">
            <b>{{ colorLabel(popOptions.create) }}</b><span>新建批次</span>
          </button>
        </template>
        <template v-if="popOptions.restore">
          <div class="ir-batch-pop__sep" />
          <button type="button" class="ir-batch-pop__opt" @click="pickBatch(popOptions.restore)">
            <b>{{ colorLabel(popOptions.restore) }}</b><span>改回录入时的色号</span>
          </button>
        </template>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.truck {
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.02);
  overflow: hidden;
  transition: border-color .12s ease, box-shadow .12s ease;
}
.truck:focus-within { border-color: var(--fui-brand-border); box-shadow: var(--fui-shadow-card); }
.truck.is-blocked { border-color: var(--fui-warning-stroke); }
.truck.is-done { border-color: var(--fui-success-stroke); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.muted { color: var(--fui-text-3); }
.is-brand { color: var(--fui-brand); font-weight: 600; }

/* ── 卡片头：灰底（原型 surface-subtle）、左右刚性锚定（绝不折行乱跳） ── */
.truck-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 16px 8px 12px;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
}
.truck.is-collapsed .truck-head, .truck.is-done .truck-head { border-bottom: none; }
.truck-head-left {
  display: flex; align-items: center; gap: 10px;
  min-width: 0; flex: 1 1 auto;
}
.truck-head-right {
  display: flex; align-items: center; gap: 10px;
  flex-shrink: 0; margin-left: 16px;
}

.fold {
  width: 24px; height: 24px; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: var(--fui-radius-md, 4px); background: transparent;
  color: var(--fui-text-3); cursor: pointer;
}
.fold:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.fold :deep(svg), .fold :deep(i) { transition: transform .12s ease; }
.truck.is-collapsed .fold :deep(svg), .truck.is-collapsed .fold :deep(i) { transform: rotate(-90deg); }
.fold-gap { width: 24px; flex-shrink: 0; }
.supplier {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: inherit; font-size: 13.5px; font-weight: 600; color: var(--fui-text-1);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px;
}
.supplier:disabled { cursor: default; }
.meta { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: var(--fui-text-3); white-space: nowrap; }
.meta i { width: 3px; height: 3px; border-radius: 50%; background: var(--fui-text-3); opacity: .6; }
.badges { display: inline-flex; gap: 5px; }
.tag {
  display: inline-flex; align-items: center; height: 19px; padding: 0 7px;
  border-radius: var(--fui-radius-sm, 3px); border: 1px solid transparent;
  font-size: 11px; font-weight: 500; white-space: nowrap;
}
.tag--warn { background: var(--fui-warning-bg); color: var(--fui-warning-fg); border-color: var(--fui-warning-stroke); }
.tag--brand { background: var(--fui-brand-subtle); color: var(--fui-brand); border-color: var(--fui-brand-border); }
.spacer { flex: 1; }
.why { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 500; color: var(--fui-danger-fg); white-space: nowrap; }
/* 固定宽度：文字恒为「审核入库」，数量放在按钮左边的 .approve-sum，所以每张卡片的按钮一样宽 */
.approve-btn { width: 96px; height: 28px; gap: 6px; justify-content: center; white-space: nowrap; flex-shrink: 0; }
.approve-sum { min-width: 96px; text-align: right; font-size: 12px; color: var(--fui-text-2); white-space: nowrap; }

/* ── 回执 ── */
.receipt {
  display: flex; align-items: center; gap: 10px;
  padding: 9px 16px;
  background: var(--fui-success-bg); border-bottom: 1px solid var(--fui-success-stroke);
  font-size: 12.5px; color: var(--fui-text-2);
}
/* 整车入完只剩回执时，先供应商名、再回执；部分入库时回执在卡片最上面 */
.truck.is-done { display: flex; flex-direction: column; }
.truck.is-done .receipt { order: 1; border-bottom: none; border-top: 1px solid var(--fui-success-stroke); }
.receipt b { color: var(--fui-text-1); }
.receipt-ok {
  width: 18px; height: 18px; border-radius: 50%; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--fui-success-fg); color: var(--fui-on-brand, #fff);
}
.receipt-link {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-size: 12.5px; font-weight: 600; color: var(--fui-brand);
}
.receipt-link:hover { text-decoration: underline; }

/* ── 明细：极简微表头，避免多卡片视觉沉重 ── */
.thead {
  display: grid; grid-template-columns: var(--ir-cols); align-items: center; column-gap: 10px;
  height: 26px; padding: 0 14px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  font-size: 11px; font-weight: 500; color: var(--fui-text-3); white-space: nowrap;
}
.thead .r { text-align: right; }
.thead .pad { padding-left: 8px; }
.thead .pad-r { padding-right: 8px; }
.col-link {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: inherit; font-size: 11px; font-weight: 600; color: var(--fui-brand);
}
.col-link:hover { text-decoration: underline; }
.edit-btn {
  width: 28px; height: 28px; justify-self: center;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid transparent; border-radius: var(--fui-radius-md, 4px); background: transparent;
  color: var(--fui-text-3); cursor: pointer;
}
.line:hover .edit-btn { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-1); }
.edit-btn:hover { color: var(--fui-brand); border-color: var(--fui-brand-border) !important; }

/* 各列顶部对齐：每一列的「主行」（输入框 / 编号 / 数字 / 按钮）统一 28px，补充小字都在主行下面。
   原来 align-items: center 会让「输入框 + 小字」的列和只有输入框的列上下错开 */
.line {
  display: grid; grid-template-columns: var(--ir-cols); align-items: start; column-gap: 10px;
  padding: 6px 14px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  font-size: 13px;
}
.line:hover { background: var(--fui-neutral-hover); }
.line-wrap:last-child .line, .line-wrap.has-reason .line { border-bottom: none; }
.line-wrap.has-reason:last-child .reason { border-bottom: none; }
.line-wrap.is-off .line > *:not(:first-child) { opacity: .45; }
.cell-chk { height: 28px; display: flex; align-items: center; }
.chk { width: 16px; height: 16px; margin: 0; accent-color: var(--fui-brand); cursor: pointer; }
.code {
  height: 28px; line-height: 28px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--fui-font-number); font-size: 13px; font-weight: 600; color: var(--fui-text-1);
}
.num { height: 28px; line-height: 28px; text-align: right; justify-self: end; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.amt { color: var(--fui-text-1); }
.stack { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ro { display: block; height: 28px; line-height: 28px; padding: 0 8px; font-weight: 600; color: var(--fui-text-1); }
.ro.num { text-align: right; }
.sub {
  display: flex; align-items: center; gap: 4px; min-height: 16px;
  padding: 0 1px 0 8px;
  font-size: 11px; color: var(--fui-text-3); white-space: nowrap; overflow: hidden;
}
.sub--r { justify-content: flex-end; padding: 0 8px 0 1px; }
.sub--flush { padding: 0; display: block; text-overflow: ellipsis; }
.sub .ok { color: var(--fui-success-fg); }
.sub .new { color: var(--fui-warning-fg); font-weight: 600; }
.linkbtn {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: inherit; font-size: 11px; font-weight: 600; color: var(--fui-brand);
}
.linkbtn:hover { text-decoration: underline; }

/* 平时像文字，悬停/聚焦才露出输入框 */
.fld {
  width: 100%; height: 28px; padding: 0 7px;
  border: 1px solid transparent; border-radius: var(--fui-radius-md, 4px);
  background: transparent; color: var(--fui-text-1);
  font-family: inherit; font-size: 13px; outline: none;
  transition: border-color .1s ease, background-color .1s ease;
}
.line:hover .fld, .fld:focus { border-color: var(--fui-stroke-1); background: var(--fui-neutral-bg-1); }
.fld:focus { border-color: var(--fui-stroke-focus-1); }
.fld--num { text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-weight: 600; }
.fld--batch { font-family: var(--fui-font-number); font-weight: 600; }
.fld--batch::placeholder { color: var(--fui-text-3); font-weight: 400; font-style: italic; }
.fld--loc { padding: 0 3px; cursor: pointer; }
.fld--loc.is-inherit { color: var(--fui-text-3); }
.fld--loc option { color: var(--fui-text-1); }
/* 定宽：出现「清空」项后原生 select 会按最长选项变宽，卡片头会跳 */
.head-loc {
  width: 104px; height: 26px; padding: 0 6px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font-family: inherit; font-size: 12px; cursor: pointer; outline: none;
}
.head-loc:focus { border-color: var(--fui-stroke-focus-1); }
.fld.is-diff { border-color: var(--fui-warning-stroke); background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.fld.is-adj { border-color: var(--fui-brand-border); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.fld.is-err { border-color: var(--fui-danger-stroke); background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

/* 收货差异右对齐（原型 .r），紧挨着实收数量 */
.diff { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; min-width: 0; padding-right: 8px; font-size: 12px; text-align: right; }
.diff .d1, .diff .dash { min-height: 28px; display: flex; align-items: center; justify-content: flex-end; }
.diff .d1 { font-weight: 600; color: var(--fui-warning-fg); }
.diff .d1.is-err { color: var(--fui-danger-fg); font-weight: 600; }
.diff .d2 { font-size: 11px; color: var(--fui-text-3); }


/* ── 差异原因：整行黄色通栏（原型 reason-subrow），有差异才显示；选完原因后通栏还在，标签改成「差异原因：」 ── */
.reason {
  display: none;
  padding: 6px 14px 6px 44px;
  background: var(--fui-warning-bg);
  border-bottom: 1px solid var(--fui-warning-stroke);
}
.line-wrap.has-reason .reason { display: block; }
.reason-box { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 11.5px; color: var(--fui-text-2); }
.reason-label { font-weight: 600; color: var(--fui-warning-fg); }
.chip {
  height: 22px; padding: 0 9px; border-radius: 9999px;
  border: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-1);
  font-family: inherit; font-size: 11.5px; color: var(--fui-text-1); cursor: pointer;
  transition: all .1s ease;
}
.chip:hover { border-color: var(--fui-brand); color: var(--fui-brand); }
.chip.on { background: var(--fui-brand); border-color: var(--fui-brand); color: var(--fui-on-brand, #fff); font-weight: 600; }
.reason-hint { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--fui-text-3); }

.spin { animation: truck-spin 1s linear infinite; }
@keyframes truck-spin { to { transform: rotate(360deg); } }
</style>

<!-- 批次下拉 Teleport 到 body，scoped 样式够不着，单独一段 -->
<style>
.ir-batch-pop {
  position: fixed; z-index: 1200; width: 240px; padding: 4px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2); border-radius: 6px;
  box-shadow: var(--fui-shadow-flyout);
  font-size: 12.5px;
}
.ir-batch-pop__head { padding: 5px 8px 4px; font-size: 11px; font-weight: 600; color: var(--fui-text-3); }
.ir-batch-pop__opt {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 6px 8px; border: none; border-radius: 4px; background: transparent;
  font-family: inherit; font-size: 12.5px; color: var(--fui-text-2); text-align: left; cursor: pointer;
}
.ir-batch-pop__opt:hover { background: var(--fui-neutral-hover); }
.ir-batch-pop__opt b { min-width: 44px; font-family: var(--fui-font-number); color: var(--fui-text-1); }
.ir-batch-pop__opt.is-sel b { color: var(--fui-brand); }
.ir-batch-pop__opt .qty { margin-left: auto; font-family: var(--fui-font-number); color: var(--fui-text-3); }
.ir-batch-pop__sep { height: 1px; margin: 4px 2px; background: var(--fui-stroke-subtle); }
.ir-batch-pop__empty { padding: 6px 8px; font-size: 12px; color: var(--fui-text-3); }
</style>
