<script setup lang="ts">
import { computed } from 'vue'
import Dialog from 'primevue/dialog'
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

/** 退款单的金额是负数，主视觉一律按绝对值展示，方向交给文案表达 */
const dueAmount = computed(() => Math.abs(Number(props.defaultAmount) || 0))
const entered = computed(() => Math.abs(Number(props.amount) || 0))
const dueLabel = computed(() => (props.isReturn ? '应退' : '应付'))

/** 本次金额在进度条上占的比例，和采购单结算弹窗同一个视觉语言 */
const pendingPercent = computed(() => {
  if (!(dueAmount.value > 0) || props.exceeds) return 0
  return Math.min(100, (entered.value / dueAmount.value) * 100)
})
/** 差额：本次少付/少退多少 */
const shortfall = computed(() => Math.max(0, dueAmount.value - entered.value))
const isExact = computed(() => entered.value > 0 && !props.exceeds && shortfall.value < 0.005)

// 智能抹零金额推算（舍去角分，若整百数抹去个位数）
const roundedAmount = computed(() => {
  const base = dueAmount.value
  if (base <= 0) return 0
  if (base % 1 !== 0) return Math.floor(base)
  if (base >= 100 && base % 10 !== 0) return Math.floor(base / 10) * 10
  return Math.floor(base)
})

const showRoundBtn = computed(() =>
  !props.isReturn && roundedAmount.value > 0 && roundedAmount.value !== props.defaultAmount)

function applyRoundOff() {
  emit('update:amount', roundedAmount.value)
}

function getTodayString() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
</script>

<template>
  <Dialog
    :visible="!!props.target"
    modal
    :style="{ width: '520px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="!props.saving"
    :closable="!props.saving"
    class="fui-payment-dialog pickup-dialog"
    @update:visible="(visible: boolean) => { if (!visible) emit('close') }"
  >
    <template #header>
      <div class="fui-dialog-header">
        <div class="fui-header-badge" :class="{ 'is-return': props.isReturn }">
          <FluentIcon :name="props.isReturn ? 'arrow-undo' : 'credit-card'" :size="18" />
        </div>
        <div class="fui-header-text">
          <div class="fui-title">{{ props.isReturn ? '登记退款' : '登记付款' }}</div>
          <p class="fui-desc">
            {{ props.isReturn ? '确认实际退款金额并选择退款接收账户' : '核对实付金额并选择结算出账账户' }}
          </p>
        </div>
      </div>
    </template>

    <div v-if="props.target" class="fui-dialog-body pickup-body">
      <!-- ① 主视觉：这条记录该付多少 -->
      <section class="pickup-hero">
        <div class="pickup-hero-top">
          <div class="pickup-ident">
            <span class="pickup-code tnum">{{ props.target.code }}</span>
            <span class="pickup-spec">
              {{ props.target.spec || '未填规格' }}<template v-if="props.target.supplierName"> · {{ props.target.supplierName }}</template>
            </span>
          </div>
          <div class="pickup-remaining">
            <span class="pickup-remaining-num tnum">¥{{ formatCurrency(props.defaultAmount) }}</span>
            <span class="pickup-remaining-label">{{ dueLabel }}</span>
          </div>
        </div>

        <div class="pickup-track">
          <div class="pickup-track-pending" :style="{ width: `${pendingPercent}%` }"></div>
        </div>

        <div class="pickup-legend">
          <span>数量 <strong class="tnum">{{ props.target.qty }}</strong> {{ props.target.unit }}</span>
          <span>单价 <strong class="tnum">¥{{ formatCurrency(props.target.price) }}</strong></span>
          <span v-if="entered > 0" class="pickup-legend-total">
            <i class="dot is-pending"></i>本次 <strong class="tnum">¥{{ formatCurrency(entered) }}</strong>
          </span>
        </div>
      </section>

      <!-- ② 本次付款 -->
      <section class="pickup-form">
        <label class="pickup-qty-field" for="purchase-pay-amount">
          <span class="pickup-qty-label">
            <span class="po-field-label required">{{ props.isReturn ? '本次实退金额' : '本次实付金额' }}</span>
            <span class="pickup-qty-actions">
              <button
                v-if="props.amount !== props.defaultAmount"
                type="button"
                class="po-inline-link"
                :title="`一键填入${dueLabel}全额`"
                :disabled="props.saving"
                @click.prevent="emit('fillDefault')"
              >
                {{ props.isReturn ? '全额退款' : '付清全款' }}
              </button>
              <button
                v-if="showRoundBtn && props.amount !== roundedAmount"
                type="button"
                class="po-inline-link"
                title="快速抹零到整数"
                :disabled="props.saving"
                @click.prevent="applyRoundOff"
              >
                抹零 ¥{{ roundedAmount }}
              </button>
            </span>
          </span>
          <div class="pickup-qty-box" :class="{ 'is-invalid': props.exceeds }">
            <span class="pickup-qty-prefix">¥</span>
            <InputNumber
              input-id="purchase-pay-amount"
              :model-value="props.amount"
              :min="props.isReturn ? undefined : 0"
              :max="props.isReturn ? 0 : undefined"
              :max-fraction-digits="2"
              mode="decimal"
              locale="zh-CN"
              placeholder="0.00"
              autofocus
              :disabled="props.saving"
              class="pickup-amount-control"
              @update:model-value="emit('update:amount', $event)"
              @keyup.enter="emit('confirm')"
            />
          </div>
        </label>

        <p v-if="props.exceeds" class="pickup-result is-over" role="status">
          超出{{ dueLabel }} ¥{{ formatCurrency(props.overage) }}，将按此金额记账
        </p>
        <p v-else-if="isExact" class="pickup-result is-clear" role="status">
          <FluentIcon name="checkmark" :size="13" /> {{ props.isReturn ? '本条退款结清' : '本条货款结清' }}
        </p>
        <p v-else-if="entered > 0" class="pickup-result" role="status">
          还差 <strong class="tnum">¥{{ formatCurrency(shortfall) }}</strong> 才够{{ dueLabel }}金额
        </p>
        <p v-else-if="props.isReturn" class="pickup-result" role="status">
          退货请输入 0 或负数表示实际退款
        </p>
        <p v-else class="pickup-result" role="status">
          输入金额后按 Enter 可直接保存
        </p>

        <label class="po-field" for="purchase-pay-date">
          <span class="po-field-label">付款日期</span>
          <input
            id="purchase-pay-date"
            type="date"
            class="fb-input"
            :value="getTodayString()"
            disabled
            title="直发进货按当天记账"
          />
        </label>

        <div class="po-field">
          <span class="po-field-label required">{{ props.isReturn ? '退款接收账户' : '结算出账账户' }}</span>
          <div class="po-method-grid" role="radiogroup" aria-label="付款方式">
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
          <p v-if="!props.methods.length" class="pickup-result" role="status">
            系统未配置付款方式，请前往「系统设置」添加
          </p>
        </div>

        <p v-if="props.error" class="po-field-error" role="alert">{{ props.error }}</p>
      </section>
    </div>

    <template #footer>
      <button type="button" class="fb-btn" :disabled="props.saving" @click="emit('close')">取消</button>
      <button
        type="button"
        class="fb-btn primary"
        :disabled="props.saving || props.amount == null || !props.method"
        @click="emit('confirm')"
      >
        <FluentIcon v-if="props.saving" name="sync" :size="14" class="spin" />
        {{ props.isReturn ? '确认退款' : '确认付款' }}
      </button>
    </template>
  </Dialog>
</template>
