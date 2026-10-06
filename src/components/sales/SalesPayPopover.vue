<script setup lang="ts">
/**
 * 销售单的「登记付款 / 登记退款」浮层：本次实收（实退）金额 + 付款方式 + 确认。
 * 照进货记录的 PurchasePaymentPopover，收银台卡片（新建单）和查看页欠款卡片（补登已付款）共用。
 *
 * **实收少于应收的差额算优惠 / 抹零**，不记欠款；多收按实收金额记录，浮层里警示、主按钮变成「仍按 ¥X 收款」。
 * 付款方式必选，默认是这个账号上次用的（存在本机浏览器）。
 */
import { computed, nextTick, ref } from 'vue'
import Popover from 'primevue/popover'
import InputNumber, { type InputNumberInputEvent } from 'primevue/inputnumber'
import { paymentMethodIcon } from '../../domain/accountPresentation'
import { payDiff } from '../../domain/salesPresentation'
import { getAuthUser } from '../../services/authSession'
import { storeScopedKey } from '../../services/storeSession'
import { formatMoney, tryMoneyToCents } from '../../utils/money'
import { todayIso } from '../../utils/date'

const props = withDefaults(defineProps<{
  methods: string[]
  /** 应收 / 应退合计（分，正数） */
  totalCents: number
  docType?: 'OUT' | 'RETURN'
  /** 摘要里的单据名，如「新建销售出库单」 */
  title?: string
  /** 摘要里的客户 · 地址 */
  party?: string
  /** 补登已付款时显示「付款日期」（默认今天，可改成前几天）；新建单的收银台不需要 */
  withDate?: boolean
}>(), { docType: 'OUT', title: '', party: '', withDate: false })

const emit = defineEmits<{ confirm: [payload: { method: string; paidCents: number; paidDate?: string }] }>()

const isReturn = computed(() => props.docType === 'RETURN')
const text = computed(() => isReturn.value
  ? { due: '应退', pay: '退款', amountLabel: '本次实退金额', full: '全额退款' }
  : { due: '应收', pay: '收款', amountLabel: '本次实收金额', full: '收清全款' })

function yuan(value: number) {
  return `¥${formatMoney(Math.abs(value))}`
}
function yuanCents(value: number) {
  return yuan(value / 100)
}

/* ── 上次用的付款方式（按账号记在本机浏览器） ── */
function lastMethodKey() {
  // 付款方式各门店一套：按门店分开记
  return storeScopedKey(`sales.lastPayMethod.${getAuthUser()?.id ?? 0}`)
}
function readLastMethod() {
  try {
    const last = window.localStorage?.getItem(lastMethodKey()) ?? ''
    return props.methods.includes(last) ? last : ''
  } catch {
    return ''
  }
}
function rememberMethod(value: string) {
  try {
    window.localStorage?.setItem(lastMethodKey(), value)
  } catch {
    // 存不了不影响收款，下次手选一次就是
  }
}
const lastMethod = computed(readLastMethod)

/* ── 浮层状态 ── */
const popover = ref<InstanceType<typeof Popover> | null>(null)
const amountInput = ref<{ $el?: HTMLElement } | null>(null)
const draftAmount = ref<number | null>(null)
const draftMethod = ref('')
const popError = ref('')
const today = todayIso()
const draftDate = ref(today)

const dueYuan = computed(() => props.totalCents / 100)
const draftCents = computed(() => tryMoneyToCents(draftAmount.value ?? 0) ?? 0)
const draftDiff = computed(() => payDiff(draftCents.value, props.totalCents))
const isExact = computed(() => draftCents.value > 0 && !draftDiff.value.shortCents && !draftDiff.value.overCents)
const exceeds = computed(() => draftDiff.value.overCents > 0)

/** 智能抹零（出库单）：舍去角分；整百以上再抹掉个位 */
const roundedAmount = computed(() => {
  const base = dueYuan.value
  if (base <= 0) return 0
  if (base % 1 !== 0) return Math.floor(base)
  if (base >= 100 && base % 10 !== 0) return Math.floor(base / 10) * 10
  return Math.floor(base)
})
const showRoundBtn = computed(() => !isReturn.value && roundedAmount.value > 0 && roundedAmount.value !== dueYuan.value)

const submitLabel = computed(() => exceeds.value
  ? `仍按 ${yuan(draftAmount.value ?? 0)} ${text.value.pay}`
  : `确认${text.value.pay}`)
const canSubmit = computed(() => draftAmount.value != null && !!draftMethod.value)

/**
 * 打开浮层。已登记过的传 current：从当前值改；第一次：金额默认收清，方式默认上次用的。
 * 锚点（触发按钮）要显式传，事件对象的 currentTarget 在 await 之后会被置空。
 */
function show(event: Event, anchor?: HTMLElement | null, current?: { method: string; paidCents: number }) {
  draftAmount.value = current?.method ? current.paidCents / 100 : dueYuan.value
  draftMethod.value = current?.method || lastMethod.value
  popError.value = ''
  draftDate.value = today
  popover.value?.show(event, anchor ?? undefined)
}
function hide() {
  popover.value?.hide()
}
defineExpose({ show, hide })

/** InputNumber 默认失焦才更新 v-model；边输边出「还差 / 超出」提示要靠 input 事件 */
function onAmountInput(event: InputNumberInputEvent) {
  draftAmount.value = typeof event.value === 'number' ? event.value : null
}

function onShow() {
  nextTick(() => {
    const input = amountInput.value?.$el?.querySelector('input')
    input?.focus()
    input?.select()
  })
}

function confirmPay() {
  if (draftAmount.value == null || !Number.isFinite(draftAmount.value) || draftAmount.value < 0) {
    popError.value = `请输入有效的${text.value.pay}金额`
    return
  }
  if (!draftMethod.value) {
    popError.value = `请选择${isReturn.value ? '退款' : '付款'}方式`
    return
  }
  rememberMethod(draftMethod.value)
  emit('confirm', {
    method: draftMethod.value,
    paidCents: draftCents.value,
    ...(props.withDate ? { paidDate: draftDate.value || today } : {}),
  })
  popover.value?.hide()
}

function selectMethod(value: string) {
  draftMethod.value = value
  popError.value = ''
}

function onMethodKeydown(event: KeyboardEvent, current: string) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  if (!props.methods.length) return
  event.preventDefault()
  const last = props.methods.length - 1
  let next = Math.max(0, props.methods.indexOf(current))
  if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = last
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = next <= 0 ? last : next - 1
  else next = next >= last ? 0 : next + 1
  selectMethod(props.methods[next])
  nextTick(() => document.querySelectorAll<HTMLButtonElement>('.sc-pop .po-method-btn')[next]?.focus())
}
</script>

<template>
  <Popover ref="popover" class="sc-pop" @show="onShow">
    <div class="sc-pop-body">
      <header class="pp-head">
        <div class="pp-ident">
          <span class="pp-code">{{ props.title || (isReturn ? '销售退货单' : '销售出库单') }}</span>
          <span v-if="props.party" class="pp-spec">{{ props.party }}</span>
        </div>
        <div class="pp-due">
          <span class="pp-due-num tnum">{{ yuanCents(props.totalCents) }}</span>
          <span class="pp-due-label">{{ text.due }}</span>
        </div>
      </header>

      <label class="pp-field" for="sales-pay-amount">
        <span class="pp-label">
          <span>{{ text.amountLabel }}</span>
          <span class="pp-quick">
            <button v-if="draftCents !== props.totalCents" type="button" class="sc-link" @click.prevent="draftAmount = dueYuan">{{ text.full }}</button>
            <button
              v-if="showRoundBtn && draftAmount !== roundedAmount"
              type="button" class="sc-link" @click.prevent="draftAmount = roundedAmount"
            >抹零 ¥{{ roundedAmount }}</button>
          </span>
        </span>
        <div class="pp-amount" :class="{ 'is-over': exceeds }">
          <span class="pp-amount-prefix">¥</span>
          <InputNumber
            ref="amountInput" v-model="draftAmount" input-id="sales-pay-amount"
            :min="0" :max-fraction-digits="2" mode="decimal" locale="zh-CN" placeholder="0.00"
            class="pp-amount-control"
            @input="onAmountInput"
            @keyup.enter="canSubmit && confirmPay()"
          />
        </div>
      </label>

      <p v-if="exceeds" class="pp-hint is-over" role="status">
        <FluentIcon name="warning" :size="12" />
        超出{{ text.due }} {{ yuanCents(draftDiff.overCents) }}，将按此金额记账
      </p>
      <p v-else-if="isExact" class="pp-hint is-clear" role="status">
        <FluentIcon name="checkmark" :size="12" /> {{ isReturn ? '本单退款结清' : '本单货款结清' }}
      </p>
      <p v-else-if="draftCents > 0" class="pp-hint is-short" role="status">
        还差 <strong class="tnum">{{ yuanCents(draftDiff.shortCents) }}</strong> 才够{{ text.due }}金额 · 差额按优惠 / 抹零处理，不记欠款
      </p>
      <p v-else class="pp-hint" role="status">按 Enter 直接保存</p>

      <!-- .po-method-* 是全局样式，和进货记录、采购单结算共用一套 -->
      <div class="po-method-grid" role="radiogroup" :aria-label="isReturn ? '退款方式' : '付款方式'">
        <button
          v-for="item in props.methods" :key="item"
          type="button" role="radio" class="po-method-btn" :class="{ active: draftMethod === item }"
          :aria-checked="draftMethod === item"
          :tabindex="draftMethod === item || (!draftMethod && props.methods[0] === item) ? 0 : -1"
          @click="selectMethod(item)" @keydown="onMethodKeydown($event, item)"
        >
          <FluentIcon :name="paymentMethodIcon(item)" :size="14" />
          <span>{{ item }}</span>
        </button>
      </div>

      <p v-if="popError" class="pp-error" role="alert">{{ popError }}</p>

      <footer class="pp-foot">
        <!-- 付款日期：默认今天，不抢眼，要改（客户前几天就付了）才去点 -->
        <label v-if="props.withDate" class="pp-date" title="客户实际付款的日期，默认今天">
          <span>付款日期</span>
          <input v-model="draftDate" type="date" :max="today" class="tnum">
        </label>
        <button type="button" class="pp-btn" @click="hide">取消</button>
        <button type="button" class="pp-btn is-primary" :class="{ 'is-warn': exceeds }" :disabled="!canSubmit" @click="confirmPay">
          {{ submitLabel }}
        </button>
      </footer>
    </div>
  </Popover>
</template>

<!-- 浮层挂在 body 下，但内容属于本组件模板，scoped 样式照样命中 -->
<style scoped>
.sc-pop-body {
  width: 340px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-family: var(--fui-font-base);
}
.pp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 9px;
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
.pp-due-num { color: var(--fui-text-1); font-family: var(--fui-font-number); font-size: var(--fui-fs-lg); font-weight: 700; }
.pp-due-label { color: var(--fui-text-3); font-size: var(--fui-fs-xs); }

.pp-field { display: flex; flex-direction: column; gap: 5px; }
.pp-label {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-height: 16px;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}
.pp-quick { display: inline-flex; gap: 8px; }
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
.pp-amount {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
}
.pp-amount:focus-within { border-color: var(--fui-brand); }
.pp-amount.is-over { border-color: var(--fui-warning-fg); }
.pp-amount-prefix { color: var(--fui-text-3); font-size: var(--fui-fs-base); }
.pp-amount-control { flex: 1; min-width: 0; }
.pp-amount-control :deep(.p-inputtext) {
  width: 100%;
  height: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-lg);
  font-weight: 600;
}
.pp-amount-control :deep(.p-inputtext:focus) { outline: 0; box-shadow: none; }

/* 提示行换行时要当普通文本流，不能用 flex（图标 + 文字 + 加粗会被拆成几列） */
.pp-hint {
  display: block;
  margin: 0;
  min-height: 17px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  line-height: 1.5;
}
.pp-hint.is-over { color: var(--fui-warning-fg); }
.pp-hint.is-clear { color: var(--fui-success-fg); }
.pp-hint.is-short { color: var(--fui-text-2); }
.pp-error { margin: 0; color: var(--fui-danger-fg); font-size: var(--fui-fs-sm); }

.pp-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 9px;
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
  gap: 5px;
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
.pp-btn.is-primary.is-warn { background: var(--fui-warning-fg); color: #fff; }
.pp-btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
