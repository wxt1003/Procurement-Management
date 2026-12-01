<script setup lang="ts">
/**
 * 采购单据页侧栏的「登记付款 / 修改付款」浮层。版式照搬销售收银台的收款面板（SalesPayPopover），
 * 2026-10-15 替换原来的模态弹窗 PurchaseOrderPaymentDialog；业务规则不变：
 *
 * · 按整张采购单结算，一次只记一种付款方式，可以分多次累加直至结清。
 * · 金额默认填未结清余额（补齐尾款最常见）；超出未结清的照样能付，记为多付，状态条写清多出多少。
 * · 已结清：金额区收起，只能改付款方式、付款日期（后端 payPurchaseOrder 同样拦）。
 * · 「更正累计已付」：金额录错时直接改写累计值，不产生付款流水，原值写进操作日志。
 */
import { computed, nextTick, ref } from 'vue'
import Popover from 'primevue/popover'
import DatePicker from 'primevue/datepicker'
import InputNumber, { type InputNumberInputEvent } from 'primevue/inputnumber'
import { paymentMethodIcon } from '../../domain/accountPresentation'
import { formatMoney, tryMoneyToCents } from '../../utils/money'
import { dateToIso, isoToDate, todayIso } from '../../utils/date'
import type { PurchaseOrder, PurchaseOrderPayCorrectionDraft, PurchaseOrderPaymentDraft } from '../../types'

const props = defineProps<{
  target: PurchaseOrder | null
  methods: string[]
  saving: boolean
}>()

const emit = defineEmits<{
  close: []
  confirm: [payload: PurchaseOrderPaymentDraft]
  /** 更正累计已付：paidAmount 是改写后的累计值，不是本次付款额 */
  correct: [payload: PurchaseOrderPayCorrectionDraft]
}>()

const popover = ref<InstanceType<typeof Popover> | null>(null)
const bodyRef = ref<HTMLElement | null>(null)
const amount = ref<number | null>(null)
const correctedPaid = ref<number | null>(null)
const date = ref(todayIso())
const dateModel = computed<Date | null>({
  get: () => isoToDate(date.value),
  set: (val) => {
    if (val instanceof Date && !Number.isNaN(val.getTime())) date.value = dateToIso(val)
  },
})
const method = ref<string | null>(null)
const error = ref('')
/** pay = 登记本次付款；correct = 直接改写累计已付（金额录错了才用） */
const mode = ref<'pay' | 'correct'>('pay')

const cents = (value: unknown) => tryMoneyToCents(value ?? 0) ?? 0
function yuan(value: number) {
  return `¥${formatMoney(Math.abs(value) / 100)}`
}

/** 结算看的是应付：货款 + 上车费 + 整单费用；下面都按分算，免得小数比较出错 */
const totalCents = computed(() => cents(props.target?.payableAmount))
const feeCents = computed(() => cents(props.target?.feeAmount))
const paidCents = computed(() => cents(props.target?.payAmount))
const unpaidCents = computed(() => cents(props.target?.unpaidAmount))
const enteredCents = computed(() => cents(amount.value))
/** 本次付完之后：>0 还欠，<0 多付 */
const afterCents = computed(() => unpaidCents.value - enteredCents.value)

const settled = computed(() => !!props.target && (props.target.payStatus === 1 || (unpaidCents.value <= 0 && paidCents.value > 0)))
const correcting = computed(() => mode.value === 'correct')
/** 有钱进去过才谈得上「录错了」，一分没付的单子直接登记付款就行 */
const canCorrect = computed(() => paidCents.value > 0)
const nextPaidCents = computed(() => Math.max(0, cents(correctedPaid.value)))
const correctionChanged = computed(() => nextPaidCents.value !== paidCents.value)

const submitLabel = computed(() => {
  if (correcting.value) return `确认更正 ${yuan(nextPaidCents.value)}`
  if (settled.value) return '保存付款信息'
  return enteredCents.value > 0 ? `确认付款 ${yuan(enteredCents.value)}` : '确认付款'
})
const canSubmit = computed(() => {
  if (props.saving || !props.target) return false
  if (correcting.value) return correctionChanged.value
  return settled.value || enteredCents.value > 0
})

function focusAmount() {
  nextTick(() => {
    const input = bodyRef.value?.querySelector<HTMLInputElement>('.pp-amount input')
    input?.focus()
    input?.select()
  })
}

/** 打开浮层：每次都按这张单当前的付款情况重填，上次没提交的输入不带过来 */
function show(event: Event, anchor?: HTMLElement | null) {
  const target = props.target
  if (!target) return
  mode.value = 'pay'
  amount.value = target.unpaidAmount > 0 ? target.unpaidAmount : null
  correctedPaid.value = target.payAmount
  date.value = todayIso()
  method.value = target.payMethod || props.methods[0] || null
  error.value = ''
  popover.value?.show(event, anchor ?? undefined)
}

function hide() {
  popover.value?.hide()
}

defineExpose({ show, hide })

function enterCorrectMode() {
  mode.value = 'correct'
  correctedPaid.value = paidCents.value / 100
  amount.value = null
  // 更正只改金额，日期保持这张单现有的值，不要默认跳到今天
  date.value = props.target?.payDate || todayIso()
  error.value = ''
  focusAmount()
}

function exitCorrectMode() {
  mode.value = 'pay'
  amount.value = unpaidCents.value > 0 ? unpaidCents.value / 100 : null
  date.value = todayIso()
  error.value = ''
  focusAmount()
}

function fillUnpaid() {
  amount.value = unpaidCents.value > 0 ? unpaidCents.value / 100 : null
  error.value = ''
}

/** InputNumber 默认失焦才更新 v-model；状态条要边输边算，靠 input 事件 */
function onAmountInput(event: InputNumberInputEvent) {
  const value = typeof event.value === 'number' ? event.value : null
  if (correcting.value) correctedPaid.value = value
  else amount.value = value
  error.value = ''
}

function submit() {
  if (!props.target || props.saving) return
  if (correcting.value) {
    if (correctedPaid.value == null) {
      error.value = '请填写更正后的累计已付金额'
      return
    }
    if (!correctionChanged.value) return
    emit('correct', { paidAmount: nextPaidCents.value / 100, date: date.value, method: method.value })
    return
  }
  // 已结清：金额一律按 0 提交，只更新付款方式与日期
  if (!settled.value && enteredCents.value <= 0) {
    error.value = '付款金额要大于 0'
    return
  }
  emit('confirm', { amount: settled.value ? 0 : enteredCents.value / 100, date: date.value, method: method.value })
}
</script>

<template>
  <Popover ref="popover" class="sc-pop" :dismissable="!props.saving" @show="focusAmount" @hide="emit('close')">
    <div v-if="props.target" ref="bodyRef" class="sc-pop-body">
      <header class="pp-head">
        <div class="pp-ident">
          <span class="pp-code tnum">{{ props.target.orderNo }}</span>
          <span class="pp-spec">{{ props.target.supplierName }} · {{ props.target.itemCount }} 个编号</span>
        </div>
        <div class="pp-due">
          <span class="pp-due-num tnum">{{ yuan(unpaidCents) }}</span>
          <span class="pp-due-label">{{ settled ? '已结清' : '未结清' }}</span>
        </div>
      </header>

      <div class="pp-summary">
        <span>应付 <b class="tnum">{{ yuan(totalCents) }}</b><template v-if="feeCents !== 0">（含费 {{ yuan(feeCents) }}）</template></span>
        <span>已付 <b class="tnum">{{ yuan(paidCents) }}</b></span>
      </div>

      <section class="pp-sec">
        <div class="pp-sec-head"><span>付款方式</span></div>
        <!-- .po-method-* 是全局样式，和收银台、进货记录共用一套；这里是单选 -->
        <div class="po-method-grid" role="radiogroup" aria-label="付款方式">
          <button
            v-for="item in props.methods" :key="item"
            type="button" role="radio" class="po-method-btn" :class="{ active: method === item }"
            :aria-checked="method === item" :disabled="props.saving"
            @click="method = item"
          >
            <FluentIcon :name="paymentMethodIcon(item)" :size="14" />
            <span>{{ item }}</span>
          </button>
        </div>
      </section>

      <!-- 已结清：金额区退成说明，不给输入的机会 -->
      <div v-if="settled && !correcting" class="pp-status is-ok">
        <span><FluentIcon name="checkmark" :size="12" /> 本单已结清，这里只改付款方式和日期</span>
        <button type="button" class="sc-link" :disabled="props.saving" @click="enterCorrectMode">修改已付金额</button>
      </div>

      <section v-else class="pp-sec">
        <div class="pp-sec-head">
          <span>{{ correcting ? '更正后的累计已付' : '本次付款金额' }}</span>
          <span class="pp-links">
            <template v-if="correcting">
              <button type="button" class="sc-link" :disabled="props.saving" @click="exitCorrectMode">返回登记付款</button>
            </template>
            <template v-else>
              <button v-if="canCorrect" type="button" class="sc-link" :disabled="props.saving" @click="enterCorrectMode">更正累计已付</button>
              <button type="button" class="sc-link" :disabled="props.saving || unpaidCents <= 0" @click="fillUnpaid">付清全款</button>
            </template>
          </span>
        </div>
        <div class="pp-amount" :class="{ 'is-over': correcting ? nextPaidCents > totalCents : afterCents < 0 }">
          <span class="pp-amount-prefix">¥</span>
          <InputNumber
            :model-value="correcting ? correctedPaid : amount"
            :min="0" :max-fraction-digits="2" mode="decimal" locale="zh-CN" placeholder="0.00"
            class="pp-amount-control" :disabled="props.saving"
            :aria-label="correcting ? '更正后的累计已付' : '本次付款金额'"
            @update:model-value="value => correcting ? (correctedPaid = value) : (amount = value)"
            @input="onAmountInput"
            @keyup.enter="canSubmit && submit()"
          />
        </div>
      </section>

      <!-- 状态条：确认前就把付完之后的结果摆出来，省得心算 -->
      <div v-if="correcting" class="pp-status is-short" role="status">
        <span>
          <template v-if="nextPaidCents > totalCents">超出应付 <strong class="tnum">{{ yuan(nextPaidCents - totalCents) }}</strong>，将记为多付</template>
          <template v-else-if="nextPaidCents < totalCents">更正后未结清 <strong class="tnum">{{ yuan(totalCents - nextPaidCents) }}</strong></template>
          <template v-else>更正后本单结清</template>
        </span>
        <span class="pp-aside">不产生付款流水，原值 {{ yuan(paidCents) }} 记入日志</span>
      </div>
      <div
        v-else-if="!settled && enteredCents > 0" class="pp-status"
        :class="afterCents === 0 ? 'is-ok' : afterCents > 0 ? 'is-short' : 'is-over'" role="status"
      >
        <span v-if="afterCents === 0"><FluentIcon name="checkmark" :size="12" /> 付完后本单结清</span>
        <span v-else-if="afterCents > 0">付完后还欠 <strong class="tnum">{{ yuan(afterCents) }}</strong></span>
        <span v-else>超出未结清 <strong class="tnum">{{ yuan(-afterCents) }}</strong>，将记为多付</span>
      </div>

      <p v-if="error" class="pp-error" role="alert">{{ error }}</p>

      <footer class="pp-foot">
        <!-- 付款日期：默认今天，不抢眼，要改（前几天就付了）才去点 -->
        <div class="pp-date" title="实际付款的日期，默认今天">
          <label for="po-pay-date">付款日期</label>
          <DatePicker
            v-model="dateModel"
            input-id="po-pay-date"
            date-format="yy-mm-dd"
            :disabled="props.saving"
            class="pp-date-picker"
            aria-label="付款日期"
          />
        </div>
        <button type="button" class="pp-btn" :disabled="props.saving" @click="hide">取消</button>
        <button
          type="button" class="pp-btn" :class="correcting ? 'is-danger' : 'is-primary'" :disabled="!canSubmit"
          :title="correcting ? '改写累计已付，操作留痕但无法撤销' : '请核对金额；登记错了可在侧栏「撤销付款」'"
          @click="submit"
        >
          <FluentIcon v-if="props.saving" name="sync" :size="13" class="spin" />
          {{ submitLabel }}
        </button>
      </footer>
    </div>
  </Popover>
</template>

<!-- 浮层挂在 body 下，但内容属于本组件模板，scoped 样式照样命中。版式与 SalesPayPopover 一致 -->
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

.pp-summary {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}
.pp-summary b { color: var(--fui-text-1); font-family: var(--fui-font-number); font-weight: 600; }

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
.pp-links { display: inline-flex; gap: 12px; }
.pp-aside { color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 400; }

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
.pp-status strong { font-weight: 600; }

.sc-link {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
.sc-link:hover:not(:disabled) { text-decoration: underline; }
.sc-link:disabled { color: var(--fui-text-disabled); cursor: not-allowed; }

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
.pp-date-picker {
  width: 96px;
}
.pp-date-picker :deep(.p-inputtext) {
  width: 100%;
  height: 24px;
  padding: 0 2px;
  border: 0;
  border-bottom: 1px dashed transparent;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  color: var(--fui-text-2);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}
.pp-date-picker :deep(.p-inputtext:hover),
.pp-date-picker :deep(.p-inputtext:focus) {
  border-bottom-color: var(--fui-stroke-1);
  outline: 0;
  box-shadow: none;
  color: var(--fui-text-1);
}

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
.pp-btn.is-danger { border-color: transparent; background: var(--fui-danger-fg); color: var(--fui-on-brand); }
.pp-btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
