<script setup lang="ts">
/**
 * 直发进货的「登记付款 / 登记退款」。
 *
 * **刻意不用模态弹窗。** 这个操作真正的输入只有两项：金额、付款方式；
 * 编号 / 规格 / 应付金额在表格那一行本来就看得见——模态反而把那一行遮住了，
 * 用户为了确认"我在给哪条付款"还得回忆。而且登记付款是一条接一条点的高频动作，
 * 每条开关一次遮罩太重。
 *
 * 仍然保持模态的是**撤销付款**（`usePurchasePayment` 里的 ConfirmDialog）——那才是不可逆操作。
 *
 * 超额也不再弹二次确认：浮层上叠模态会把浮层顶掉，改成内联——
 * 警示行写清多出多少，主按钮文案变成「仍按 ¥X 付款」，点它本身就是确认。
 */
import { computed, nextTick, ref } from 'vue'
import Popover from 'primevue/popover'
import InputNumber from 'primevue/inputnumber'
import type { PurchaseRecord } from '../../types'

const props = defineProps<{
  target: PurchaseRecord | null
  amount: number | null
  defaultAmount: number
  method: string | null
  methods: string[]
  error: string
  saving: boolean
  isReturn: boolean
  exceeds: boolean
  overage: number
}>()

const emit = defineEmits<{
  close: []
  confirm: []
  fillDefault: []
  selectMethod: [method: string]
  methodKeydown: [event: KeyboardEvent, method: string]
  'update:amount': [value: number | null]
}>()

const popover = ref<InstanceType<typeof Popover> | null>(null)
/** InputNumber 的实例类型没有暴露 $el，这里只需要拿到根节点去 focus 里面的 input */
const amountInput = ref<{ $el?: HTMLElement } | null>(null)

/**
 * 锚点必须显式传：调用方在 `await` 之后才知道要不要弹（可能走的是撤销确认那条分支），
 * 而事件对象的 `currentTarget` 在那时已经被置空了。
 */
function show(event: Event, anchor?: HTMLElement | null) {
  popover.value?.show(event, anchor ?? undefined)
}

function hide() {
  popover.value?.hide()
}

/** 换行时只换锚点、不关闭重开，所以需要手动对齐一次（对齐本来只在进入动画里做） */
function alignOverlay() {
  popover.value?.alignOverlay()
}

defineExpose({ show, hide, alignOverlay })

function onShow() {
  nextTick(() => {
    const input = amountInput.value?.$el?.querySelector('input')
    input?.focus()
    input?.select()
  })
}

function formatCurrency(value: number) {
  return Math.abs(Number(value || 0)).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function getMethodIcon(methodName: string) {
  const name = methodName.toLowerCase()
  if (name.includes('现金') || name.includes('备用金')) return 'cash'
  if (name.includes('银行') || name.includes('转账') || name.includes('对公') || name.includes('公户')) return 'building'
  if (name.includes('挂账') || name.includes('赊账') || name.includes('未付')) return 'receipt'
  if (name.includes('卡') || name.includes('刷卡')) return 'credit-card'
  return 'payment'
}

/** 退款单的金额是负数，数字一律按绝对值展示，方向交给文案 */
const dueAmount = computed(() => Math.abs(Number(props.defaultAmount) || 0))
const entered = computed(() => Math.abs(Number(props.amount) || 0))
const dueLabel = computed(() => (props.isReturn ? '应退' : '应付'))
const shortfall = computed(() => Math.max(0, dueAmount.value - entered.value))
const isExact = computed(() => entered.value > 0 && !props.exceeds && shortfall.value < 0.005)

/** 智能抹零：舍去角分；整百以上再抹掉个位 */
const roundedAmount = computed(() => {
  const base = dueAmount.value
  if (base <= 0) return 0
  if (base % 1 !== 0) return Math.floor(base)
  if (base >= 100 && base % 10 !== 0) return Math.floor(base / 10) * 10
  return Math.floor(base)
})

const showRoundBtn = computed(() =>
  !props.isReturn && roundedAmount.value > 0 && roundedAmount.value !== props.defaultAmount)

const submitLabel = computed(() => {
  if (props.exceeds) return `仍按 ¥${formatCurrency(props.amount ?? 0)}${props.isReturn ? '退款' : '付款'}`
  return props.isReturn ? '确认退款' : '确认付款'
})

const canSubmit = computed(() => !props.saving && props.amount != null && !!props.method)
</script>

<template>
  <Popover
    ref="popover"
    class="pp-popover"
    :dismissable="!props.saving"
    @show="onShow"
    @hide="emit('close')"
  >
    <div v-if="props.target" class="pp-body">
      <!-- 摘要一行就够：这一行的编号、规格、金额，表格里本来就在旁边 -->
      <header class="pp-head">
        <div class="pp-ident">
          <span class="pp-code tnum">{{ props.target.code }}</span>
          <span class="pp-spec">
            {{ props.target.spec || '未填规格' }}<template v-if="props.target.supplierName"> · {{ props.target.supplierName }}</template>
          </span>
        </div>
        <div class="pp-due">
          <span class="pp-due-num tnum">¥{{ formatCurrency(props.defaultAmount) }}</span>
          <span class="pp-due-label">{{ dueLabel }}</span>
        </div>
      </header>

      <label class="pp-field" for="purchase-pay-amount">
        <span class="pp-label">
          <span>{{ props.isReturn ? '本次实退金额' : '本次实付金额' }}</span>
          <span class="pp-quick">
            <button
              v-if="props.amount !== props.defaultAmount"
              type="button"
              class="pp-link"
              :disabled="props.saving"
              @click.prevent="emit('fillDefault')"
            >{{ props.isReturn ? '全额退款' : '付清全款' }}</button>
            <button
              v-if="showRoundBtn && props.amount !== roundedAmount"
              type="button"
              class="pp-link"
              :disabled="props.saving"
              @click.prevent="emit('update:amount', roundedAmount)"
            >抹零 ¥{{ roundedAmount }}</button>
          </span>
        </span>
        <div class="pp-amount" :class="{ 'is-over': props.exceeds }">
          <span class="pp-amount-prefix">¥</span>
          <InputNumber
            ref="amountInput"
            input-id="purchase-pay-amount"
            :model-value="props.amount"
            :min="props.isReturn ? undefined : 0"
            :max="props.isReturn ? 0 : undefined"
            :max-fraction-digits="2"
            mode="decimal"
            locale="zh-CN"
            placeholder="0.00"
            :disabled="props.saving"
            class="pp-amount-control"
            @update:model-value="emit('update:amount', $event)"
            @keyup.enter="canSubmit && emit('confirm')"
          />
        </div>
      </label>

      <p v-if="props.exceeds" class="pp-hint is-over" role="status">
        <FluentIcon name="warning" :size="12" />
        超出{{ dueLabel }} ¥{{ formatCurrency(props.overage) }}，将按此金额记账
      </p>
      <p v-else-if="isExact" class="pp-hint is-clear" role="status">
        <FluentIcon name="checkmark" :size="12" /> {{ props.isReturn ? '本条退款结清' : '本条货款结清' }}
      </p>
      <p v-else-if="entered > 0" class="pp-hint" role="status">
        还差 <strong class="tnum">¥{{ formatCurrency(shortfall) }}</strong> 才够{{ dueLabel }}金额
      </p>
      <p v-else-if="props.isReturn" class="pp-hint" role="status">
        退货请输入 0 或负数表示实际退款
      </p>
      <p v-else class="pp-hint" role="status">按 Enter 直接保存</p>

      <!-- .po-method-* 是全局样式，和采购单结算弹窗共用一套；
           composable 里的方向键导航也是按这个类名找按钮的，别改名 -->
      <div class="po-method-grid" role="radiogroup" :aria-label="props.isReturn ? '退款接收账户' : '付款方式'">
        <button
          v-for="item in props.methods"
          :key="item"
          type="button"
          role="radio"
          :aria-checked="props.method === item"
          class="po-method-btn"
          :class="{ active: props.method === item }"
          :tabindex="props.method === item || (!props.method && props.methods[0] === item) ? 0 : -1"
          :disabled="props.saving"
          @click="emit('selectMethod', item)"
          @keydown="emit('methodKeydown', $event, item)"
        >
          <FluentIcon :name="getMethodIcon(item)" :size="14" />
          <span>{{ item }}</span>
        </button>
      </div>
      <p v-if="!props.methods.length" class="pp-hint" role="status">
        系统未配置付款方式，请前往「系统设置」添加
      </p>

      <p v-if="props.error" class="pp-error" role="alert">{{ props.error }}</p>

      <footer class="pp-foot">
        <button type="button" class="pp-btn" :disabled="props.saving" @click="hide">取消</button>
        <button
          type="button"
          class="pp-btn is-primary"
          :class="{ 'is-warn': props.exceeds }"
          :disabled="!canSubmit"
          @click="emit('confirm')"
        >
          <FluentIcon v-if="props.saving" name="sync" :size="13" class="spin" />
          <span>{{ submitLabel }}</span>
        </button>
      </footer>
    </div>
  </Popover>
</template>

<style scoped>
.pp-body {
  width: 340px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-family: var(--fui-font-base);
}

/* ── 摘要 ── */
.pp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 9px;
  border-bottom: 1px solid var(--fui-stroke-2);
}

.pp-ident {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pp-code {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 600;
}

.pp-spec {
  overflow: hidden;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pp-due {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
}

.pp-due-num {
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-lg);
  font-weight: 700;
}

.pp-due-label {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}

/* ── 金额 ── */
.pp-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.pp-label {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.pp-quick {
  display: inline-flex;
  gap: 8px;
}

.pp-link {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--fui-brand);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
}

.pp-link:hover { text-decoration: underline; }
.pp-link:disabled { opacity: .5; cursor: not-allowed; }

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

.pp-amount-prefix {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.pp-amount-control {
  flex: 1;
  min-width: 0;
}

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

.pp-amount-control :deep(.p-inputtext:focus) {
  outline: 0;
  box-shadow: none;
}

/* ── 提示行 ── */
.pp-hint {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  line-height: 1.4;
}

.pp-hint.is-over { color: var(--fui-warning-fg); }
.pp-hint.is-clear { color: var(--fui-success-fg); }

.pp-error {
  margin: 0;
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-sm);
}

/* ── 底部 ── */
.pp-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 9px;
  border-top: 1px solid var(--fui-stroke-2);
}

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

.pp-btn.is-primary {
  border-color: transparent;
  background: var(--fui-brand);
  color: var(--fui-on-brand);
}

.pp-btn.is-primary:hover:not(:disabled) { background: var(--fui-brand-hover); }

/* 超额时主按钮转警示色：文案已经写明「仍按 ¥X 付款」，颜色再提示一次 */
.pp-btn.is-primary.is-warn {
  background: var(--fui-warning-fg);
  color: #fff;
}

.pp-btn:disabled { opacity: .5; cursor: not-allowed; }
</style>
