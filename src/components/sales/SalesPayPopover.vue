<script setup lang="ts">
/**
 * 销售单的收款面板（退货单是退款面板）：组合支付 + 抹零（2026-10-07 用户定；2026-12-02 支持向上抹零）。
 * 收银台卡片（新建单）和查看页收银台卡片（补登已付款）共用。
 *
 * · 列出系统里全部付款方式，点一下加一笔、再点一下去掉；同一种方式只能记一笔。
 * · 点的第一种方式，金额默认 = 本单合计；再加的方式金额由用户自己填，
 *   **第一笔自动 = 合计 − 抹零 − 其余各笔**。直接改第一笔不联动别的笔。
 * · 各笔之和小于合计：下方出现「¥差额 抹零」，点了才把差额记成抹零（正数），不设上限。
 * · 各笔之和大于合计（且每笔都大于 0）：下方出现「¥差额 向上抹零」，点了才把差额记成向上抹零（负数），不设上限。
 * · 必须正好结平（各笔 + 抹零 = 合计）才能确认。出库单、退货单同一套。
 *
 * 后端（salesPayment.ts）按同一规则再校验一遍。
 */
import { computed, nextTick, ref } from 'vue'
import Popover from 'primevue/popover'
import InputNumber, { type InputNumberInputEvent } from 'primevue/inputnumber'
import { paymentMethodIcon } from '../../domain/accountPresentation'
import { formatMoney, tryMoneyToCents } from '../../utils/money'
import { todayIso } from '../../utils/date'
import type { SalesCashierValue } from '../../types'

const props = withDefaults(defineProps<{
  methods: string[]
  /** 单据合计（分，正数）；退货单传退款合计 */
  totalCents: number
  docType?: 'OUT' | 'RETURN'
  /** 摘要里的单据名，如「新建销售出库单」 */
  title?: string
  /** 摘要里的客户 · 地址 */
  party?: string
  /** 补登已付款时显示「付款日期」（默认今天，可改成前几天）；新建单的收银台不需要 */
  withDate?: boolean
}>(), { docType: 'OUT', title: '', party: '', withDate: false })

const emit = defineEmits<{ confirm: [payload: SalesCashierValue & { paidDate?: string }] }>()

const isReturn = computed(() => props.docType === 'RETURN')
const text = computed(() => isReturn.value
  ? { due: '应退', pay: '退款', methodLabel: '退款方式', settle: '退齐', got: '退款', extra: '多退' }
  : { due: '应收', pay: '收款', methodLabel: '付款方式', settle: '收齐', got: '收款', extra: '多收' })

function yuan(cents: number) {
  return `¥${formatMoney(Math.abs(cents) / 100)}`
}

/* ── 草稿：每笔的金额用「元」给 InputNumber，比较、提交都换算成分 ── */
interface DraftRow { method: string; amount: number | null }

const popover = ref<InstanceType<typeof Popover> | null>(null)
const bodyRef = ref<HTMLElement | null>(null)
const rows = ref<DraftRow[]>([])
const roundOffCents = ref(0)
const popError = ref('')
const today = todayIso()
const draftDate = ref(today)

const rowCents = (row: DraftRow) => tryMoneyToCents(row.amount ?? 0) ?? 0
const sumCents = computed(() => rows.value.reduce((sum, row) => sum + rowCents(row), 0))
const hasEmptyRow = computed(() => rows.value.some(row => rowCents(row) <= 0))
/** >0 还差，<0 超出 */
const diffCents = computed(() => props.totalCents - roundOffCents.value - sumCents.value)
const canApplyRoundOff = computed(() => diffCents.value !== 0 && !hasEmptyRow.value)
const canSubmit = computed(() => rows.value.length > 0
  && !hasEmptyRow.value
  && diffCents.value === 0)

/** 第一笔 = 合计 − 抹零 − 其余各笔（不够扣时为 0，此时显示超出） */
function rebalance() {
  if (!rows.value.length) return
  const others = rows.value.slice(1).reduce((sum, row) => sum + rowCents(row), 0)
  rows.value[0].amount = Math.max(0, props.totalCents - roundOffCents.value - others) / 100
}

function focusRow(index: number) {
  nextTick(() => {
    const input = bodyRef.value?.querySelectorAll<HTMLInputElement>('.pp-row input')[index]
    input?.focus()
    input?.select()
  })
}

/**
 * 打开面板。已登记过的传 current，从当前登记改；没登记过的从空白开始，点方式才加第一笔。
 * 锚点（触发按钮）要显式传，事件对象的 currentTarget 在 await 之后会被置空。
 */
function show(event: Event, anchor?: HTMLElement | null, current?: SalesCashierValue) {
  rows.value = (current?.payments ?? []).map(payment => ({ method: payment.method, amount: payment.amountCents / 100 }))
  roundOffCents.value = current?.payments.length ? current.roundOffCents : 0
  popError.value = ''
  draftDate.value = today
  popover.value?.show(event, anchor ?? undefined)
}

function hide() {
  popover.value?.hide()
}

defineExpose({ show, hide })

function toggleMethod(method: string) {
  popError.value = ''
  const index = rows.value.findIndex(row => row.method === method)
  if (index >= 0) {
    rows.value.splice(index, 1)
    if (!rows.value.length) roundOffCents.value = 0
    else rebalance()
    return
  }
  if (!rows.value.length) {
    rows.value.push({ method, amount: (props.totalCents - roundOffCents.value) / 100 })
  } else {
    rows.value.push({ method, amount: null })
  }
  focusRow(rows.value.length - 1)
}

function removeRow(index: number) {
  rows.value.splice(index, 1)
  if (!rows.value.length) roundOffCents.value = 0
  else rebalance()
}

/** InputNumber 默认失焦才更新 v-model；第一笔要边输边跟着算，靠 input 事件 */
function onAmountInput(index: number, event: InputNumberInputEvent) {
  const next = typeof event.value === 'number' ? event.value : null
  const changed = rows.value[index].amount !== next
  rows.value[index].amount = next
  popError.value = ''
  // 改的是第二笔及以后：第一笔自动补足；改第一笔本身不联动（改实收时先清掉旧抹零，按新差额重新确认抹零 / 向上抹零）
  if (index > 0) rebalance()
  else if (changed && roundOffCents.value !== 0) roundOffCents.value = 0
}

function applyRoundOff() {
  if (!canApplyRoundOff.value) return
  roundOffCents.value = props.totalCents - sumCents.value
}

function undoRoundOff() {
  roundOffCents.value = 0
  rebalance()
}

function onEnter(event: KeyboardEvent) {
  if (!event.isComposing && canSubmit.value) confirmPay()
}

function onShow() {
  if (rows.value.length) focusRow(0)
}

function confirmPay() {
  if (!rows.value.length) {
    popError.value = `请选择${text.value.methodLabel}`
    return
  }
  if (rows.value.some(row => rowCents(row) <= 0)) {
    popError.value = `每一笔${text.value.pay}金额都要大于 0，用不到的方式点一下去掉`
    return
  }
  if (diffCents.value !== 0) return
  emit('confirm', {
    payments: rows.value.map(row => ({ method: row.method, amountCents: rowCents(row) })),
    roundOffCents: roundOffCents.value,
    ...(props.withDate ? { paidDate: draftDate.value || today } : {}),
  })
  popover.value?.hide()
}
</script>

<template>
  <Popover ref="popover" class="sc-pop" @show="onShow">
    <div ref="bodyRef" class="sc-pop-body">
      <header class="pp-head">
        <div class="pp-ident">
          <span class="pp-code">{{ props.title || (isReturn ? '销售退货单' : '销售出库单') }}</span>
          <span v-if="props.party" class="pp-spec">{{ props.party }}</span>
        </div>
        <div class="pp-due">
          <span class="pp-due-num tnum">{{ yuan(props.totalCents) }}</span>
          <span class="pp-due-label">{{ text.due }}</span>
        </div>
      </header>

      <section class="pp-sec">
        <div class="pp-sec-head">
          <span>{{ text.methodLabel }}</span>
          <span class="pp-aside">可以多选，再加的方式自己填金额</span>
        </div>
        <!-- .po-method-* 是全局样式，和进货记录、采购单结算共用一套；这里是多选 -->
        <div class="po-method-grid" role="group" :aria-label="text.methodLabel">
          <button
            v-for="item in props.methods" :key="item"
            type="button" class="po-method-btn" :class="{ active: rows.some(row => row.method === item) }"
            :aria-pressed="rows.some(row => row.method === item)"
            @click="toggleMethod(item)"
          >
            <FluentIcon :name="paymentMethodIcon(item)" :size="14" />
            <span>{{ item }}</span>
          </button>
        </div>

        <div v-if="rows.length" class="pp-rows">
          <div v-for="(row, index) in rows" :key="row.method" class="pp-row">
            <span class="pp-row-name">{{ row.method }}</span>
            <div class="pp-amount" :class="{ 'is-over': diffCents < 0 && hasEmptyRow && index > 0 }">
              <span class="pp-amount-prefix">¥</span>
              <InputNumber
                v-model="row.amount"
                :min="0" :max-fraction-digits="2" mode="decimal" locale="zh-CN"
                :placeholder="index > 0 ? '输入金额' : '0.00'"
                class="pp-amount-control"
                :aria-label="`${row.method}${text.pay}金额`"
                @input="onAmountInput(index, $event)"
                @keyup.enter="onEnter"
              />
            </div>
            <button type="button" class="pp-x" :title="`去掉${row.method}`" :aria-label="`去掉${row.method}`" @click="removeRow(index)">
              <FluentIcon name="dismiss" :size="12" />
            </button>
          </div>
          <div v-if="roundOffCents !== 0" class="pp-row is-round-off">
            <span class="pp-row-name">{{ roundOffCents > 0 ? '抹零' : '向上抹零' }}</span>
            <span class="pp-round-off tnum">{{ roundOffCents > 0 ? '−' : '+' }}{{ yuan(roundOffCents) }}</span>
            <button type="button" class="sc-link" @click="undoRoundOff">撤销</button>
          </div>
        </div>
        <p v-else class="pp-empty">点上面的{{ text.methodLabel }}，金额默认是{{ text.due }}全额</p>
      </section>

      <div
        v-if="rows.length"
        class="pp-status"
        :class="diffCents === 0 ? 'is-ok' : (diffCents > 0 || !hasEmptyRow) ? 'is-short' : 'is-over'"
        role="status"
      >
        <template v-if="diffCents === 0">
          <span>
            <FluentIcon name="checkmark" :size="12" />
            {{ text.got }}已齐 · {{ rows.length > 1 ? `${rows.length} 种方式` : rows[0].method }}{{ roundOffCents > 0 ? ' · 含抹零' : roundOffCents < 0 ? ' · 含向上抹零' : '' }}
          </span>
          <span class="tnum strong">{{ yuan(sumCents) }}</span>
        </template>
        <template v-else-if="diffCents > 0">
          <span>还差 <strong class="tnum">{{ yuan(diffCents) }}</strong></span>
          <span v-if="canApplyRoundOff" class="pp-status-act">
            <span class="tnum">{{ yuan(diffCents) }}</span>
            <button type="button" class="sc-link strong" @click="applyRoundOff">抹零</button>
          </span>
        </template>
        <template v-else-if="!hasEmptyRow">
          <span>{{ text.extra }} <strong class="tnum">{{ yuan(-diffCents) }}</strong></span>
          <span class="pp-status-act">
            <span class="tnum">{{ yuan(-diffCents) }}</span>
            <button type="button" class="sc-link strong" @click="applyRoundOff">向上抹零</button>
          </span>
        </template>
        <span v-else>超出{{ text.due }} <strong class="tnum">{{ yuan(-diffCents) }}</strong>，请调小金额或去掉多余方式</span>
      </div>

      <p v-if="popError" class="pp-error" role="alert">{{ popError }}</p>

      <footer class="pp-foot">
        <!-- 付款日期：默认今天，不抢眼，要改（客户前几天就付了）才去点 -->
        <label v-if="props.withDate" class="pp-date" title="客户实际付款的日期，默认今天">
          <span>付款日期</span>
          <input v-model="draftDate" type="date" :max="today" class="tnum">
        </label>
        <button type="button" class="pp-btn" @click="hide">取消</button>
        <button type="button" class="pp-btn is-primary" :disabled="!canSubmit" @click="confirmPay">
          确认{{ text.pay }}<template v-if="rows.length"> {{ yuan(sumCents) }}</template>
        </button>
      </footer>
    </div>
  </Popover>
</template>

<!-- 浮层挂在 body 下，但内容属于本组件模板，scoped 样式照样命中 -->
<style scoped>
.sc-pop-body {
  width: 380px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-family: var(--fui-font-base);
}
.pp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--fui-stroke-2);
}
.pp-ident { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.pp-code { color: var(--fui-text-1); font-size: var(--fui-fs-base); font-weight: 600; }
.pp-spec {
  overflow: hidden;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pp-due { display: flex; flex-direction: column; align-items: flex-end; flex-shrink: 0; }
.pp-due-num { color: var(--fui-text-1); font-family: var(--fui-font-number); font-size: var(--fui-fs-lg); font-weight: 600; }
.pp-due-label { color: var(--fui-text-3); font-size: var(--fui-fs-xs); }

.pp-sec { display: flex; flex-direction: column; gap: 8px; }
.pp-sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}
.pp-aside { color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 400; }

.pp-rows { display: flex; flex-direction: column; gap: 6px; }
.pp-row {
  display: grid;
  grid-template-columns: 88px 1fr 24px;
  align-items: center;
  gap: 8px;
}
.pp-row-name {
  overflow: hidden;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pp-row.is-round-off {
  padding-top: 6px;
  border-top: 1px dashed var(--fui-stroke-2);
}
.pp-row.is-round-off .pp-row-name { color: var(--fui-text-2); }
.pp-round-off {
  padding-right: 10px;
  color: var(--fui-warning-fg);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-md);
  font-weight: 600;
  text-align: right;
}
.pp-empty {
  margin: 0;
  padding: 10px;
  border: 1px dashed var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  text-align: center;
}

.pp-amount {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
}
.pp-amount:focus-within { border-color: var(--fui-brand); }
.pp-amount.is-over { border-color: var(--fui-danger-fg); }
.pp-amount-prefix { color: var(--fui-text-3); font-size: var(--fui-fs-sm); }
.pp-amount-control { flex: 1; min-width: 0; }
.pp-amount-control :deep(.p-inputtext) {
  width: 100%;
  height: 28px;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-md);
  font-weight: 600;
  text-align: right;
}
.pp-amount-control :deep(.p-inputtext:focus) { outline: 0; box-shadow: none; }

.pp-x {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
}
.pp-x:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }

.pp-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
}
.pp-status.is-ok { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.pp-status.is-short { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.pp-status.is-over { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.pp-status .tnum { font-family: var(--fui-font-number); }
.pp-status-act { display: inline-flex; align-items: baseline; gap: 8px; }
.strong { font-weight: 600; }

.sc-link {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
}
.sc-link:hover { text-decoration: underline; }
.sc-link.strong { font-weight: 600; }

.pp-error { margin: 0; color: var(--fui-danger-fg); font-size: var(--fui-fs-sm); }

.pp-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-2);
}
.pp-foot .pp-date {
  margin-right: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}
.pp-date input {
  width: 98px;
  height: 24px;
  padding: 0 2px;
  border: 0;
  border-bottom: 1px dashed transparent;
  border-radius: 0;
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}
.pp-date input:hover,
.pp-date input:focus { border-bottom-color: var(--fui-stroke-1); outline: 0; color: var(--fui-text-1); }
.pp-date input::-webkit-calendar-picker-indicator { display: none; }

.pp-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  cursor: pointer;
}
.pp-btn:hover:not(:disabled) { background: var(--fui-neutral-hover); }
.pp-btn.is-primary { border-color: transparent; background: var(--fui-brand); color: var(--fui-on-brand); }
.pp-btn.is-primary:hover:not(:disabled) { background: var(--fui-brand-hover); }
.pp-btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
