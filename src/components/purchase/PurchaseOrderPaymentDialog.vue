<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import type { PurchaseOrder } from '../../types'

const props = defineProps<{
  target: PurchaseOrder | null
  methods: string[]
  saving: boolean
}>()

const emit = defineEmits<{
  close: []
  confirm: [payload: { amount: number; date: string; method: string | null }]
  /** 更正累计已付：paidAmount 是改写后的累计值，不是本次付款额 */
  correct: [payload: { paidAmount: number; date: string; method: string | null }]
}>()

function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const amount = ref<number | null>(null)
const date = ref(todayIso())
const method = ref<string | null>(null)
const error = ref('')
/** pay = 登记本次付款；correct = 直接改写累计已付（金额录错了才用） */
const mode = ref<'pay' | 'correct'>('pay')
const correctedPaid = ref<number | null>(null)

/** 结算看的是应付：货款 + 上车费 + 整单费用 */
const total = computed(() => props.target?.payableAmount ?? 0)
const goodsAmount = computed(() => props.target?.totalAmount ?? 0)
const feeAmount = computed(() => props.target?.feeAmount ?? 0)
const paid = computed(() => props.target?.payAmount ?? 0)
const unpaid = computed(() => props.target?.unpaidAmount ?? 0)
const entered = computed(() => Number(amount.value) || 0)
const exceeds = computed(() => entered.value > unpaid.value)
/** 本次付完之后还欠多少 —— 确认前就摆出来，省得心算 */
const afterUnpaid = computed(() => Math.max(0, unpaid.value - entered.value))
const willClear = computed(() => entered.value > 0 && !exceeds.value && afterUnpaid.value === 0)

/**
 * 已结清的单子只允许改付款方式/日期：金额区整块收起来，再记一笔只会记成多付。
 * 要继续付款得先把应付改上去（改单 / 加整单费用），那时它自然不再是结清状态。
 * 后端 payPurchaseOrder 也拦同一条规则，不只靠这里的界面。
 */
const settled = computed(() => !!props.target && unpaid.value <= 0 && paid.value > 0)

const correcting = computed(() => mode.value === 'correct')
/** 有钱进去过才谈得上「录错了」，一分没付的单子直接登记付款就行 */
const canCorrect = computed(() => paid.value > 0)
const nextPaid = computed(() => Math.max(0, Number(correctedPaid.value) || 0))
const nextUnpaid = computed(() => Math.max(0, total.value - nextPaid.value))
const nextOverpaid = computed(() => Math.max(0, nextPaid.value - total.value))
const correctionChanged = computed(() => Math.abs(nextPaid.value - paid.value) >= 0.005)

const paidPercent = computed(() => (total.value > 0 ? Math.min(100, (paid.value / total.value) * 100) : 0))
/** 本次付款在进度条上的增量段，和已付部分拼成一整条 */
const pendingPercent = computed(() => {
  if (!(total.value > 0) || exceeds.value) return 0
  return Math.min(100 - paidPercent.value, (entered.value / total.value) * 100)
})

// 默认填未结清余额——补齐尾款是最常见的动作
watch(() => props.target, target => {
  if (!target) return
  amount.value = target.unpaidAmount > 0 ? target.unpaidAmount : null
  date.value = todayIso()
  method.value = target.payMethod || props.methods[0] || null
  error.value = ''
  // 换单子就退回普通付款模式，免得上一单的更正状态被带过来
  mode.value = 'pay'
  correctedPaid.value = target.payAmount
})

function enterCorrectMode() {
  mode.value = 'correct'
  correctedPaid.value = paid.value
  // 清掉「本次付款」的预填值，否则顶部进度条还挂着一段不会发生的本次付款
  amount.value = null
  // 更正只改金额，日期保持这张单现有的值，不要默认跳到今天
  date.value = props.target?.payDate || todayIso()
  error.value = ''
}

function exitCorrectMode() {
  mode.value = 'pay'
  correctedPaid.value = paid.value
  amount.value = unpaid.value > 0 ? unpaid.value : null
  date.value = todayIso()
  error.value = ''
}

function fillUnpaid() {
  amount.value = unpaid.value > 0 ? unpaid.value : null
  error.value = ''
}

function submit() {
  if (correcting.value) {
    if (correctedPaid.value == null || !Number.isFinite(Number(correctedPaid.value))) {
      error.value = '请填写更正后的累计已付金额'
      return
    }
    if (Number(correctedPaid.value) < 0) {
      error.value = '累计已付金额不能为负数'
      return
    }
    error.value = ''
    emit('correct', { paidAmount: nextPaid.value, date: date.value, method: method.value })
    return
  }
  // 已结清：金额一律按 0 提交，只更新付款方式与日期
  const nextAmount = settled.value ? 0 : entered.value
  if (!nextAmount && !settled.value) {
    error.value = '付款金额不能为 0'
    return
  }
  error.value = ''
  emit('confirm', { amount: nextAmount, date: date.value, method: method.value })
}

function formatCurrency(value: number) {
  return Number(value ?? 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function getMethodIcon(name: string) {
  const lower = name.toLowerCase()
  if (lower.includes('现金') || lower.includes('备用金')) return 'cash'
  if (lower.includes('银行') || lower.includes('转账') || lower.includes('对公') || lower.includes('公户')) return 'building'
  if (lower.includes('挂账') || lower.includes('赊账') || lower.includes('未付')) return 'receipt'
  if (lower.includes('卡') || lower.includes('刷卡')) return 'credit-card'
  return 'payment'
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
        <div class="fui-header-badge">
          <FluentIcon name="credit-card" :size="18" />
        </div>
        <div class="fui-header-text">
          <div class="fui-title">采购单结算</div>
          <p class="fui-desc">
            {{ correcting
              ? '更正累计已付：直接改写金额，不产生付款流水'
              : settled
                ? '本单已结清，只能修改付款方式与付款日期'
                : '按整单登记付款，可分多次累加直至结清' }}
          </p>
        </div>
      </div>
    </template>

    <div v-if="props.target" class="fui-dialog-body pickup-body">
      <!-- ① 主视觉：这张单还欠多少 -->
      <section class="pickup-hero">
        <div class="pickup-hero-top">
          <div class="pickup-ident">
            <span class="pickup-code tnum">{{ props.target.orderNo }}</span>
            <span class="pickup-spec">
              {{ props.target.supplierName }} · {{ props.target.itemCount }} 个编号
            </span>
          </div>
          <div class="pickup-remaining">
            <span class="pickup-remaining-num tnum">¥{{ formatCurrency(unpaid) }}</span>
            <span class="pickup-remaining-label">{{ settled ? '已结清' : '未结清' }}</span>
          </div>
        </div>

        <div class="pickup-track">
          <div class="pickup-track-picked" :style="{ width: `${paidPercent}%` }"></div>
          <div class="pickup-track-pending" :style="{ width: `${pendingPercent}%` }"></div>
        </div>

        <div class="pickup-legend">
          <span><i class="dot is-picked"></i>已付 <strong class="tnum">¥{{ formatCurrency(paid) }}</strong></span>
          <span v-if="pendingPercent > 0">
            <i class="dot is-pending"></i>本次 <strong class="tnum">¥{{ formatCurrency(entered) }}</strong>
          </span>
          <span
            class="pickup-legend-total"
            :title="`货款 ¥${formatCurrency(goodsAmount)}　费用 ¥${formatCurrency(feeAmount)}`"
          >
            应付 <strong class="tnum">¥{{ formatCurrency(total) }}</strong>
            <template v-if="feeAmount !== 0">（含费 ¥{{ formatCurrency(feeAmount) }}）</template>
          </span>
        </div>
      </section>

      <!-- ② 本次付款 -->
      <section class="pickup-form">
        <!-- 更正模式：改写累计已付，不记流水 -->
        <template v-if="correcting">
          <div class="pickup-correct-warn">
            <FluentIcon name="warning" :size="16" />
            <div class="pickup-settled-text">
              <strong>将修改已付金额，不会产生新的付款流水</strong>
              <span>只在金额录错时使用；原值 ¥{{ formatCurrency(paid) }} 会写进操作日志</span>
            </div>
          </div>

          <label class="pickup-qty-field" for="order-pay-corrected">
            <span class="pickup-qty-label">
              <span class="po-field-label required">新的付款金额</span>
              <button type="button" class="po-inline-link" :disabled="props.saving" @click.prevent="exitCorrectMode">
                返回登记付款
              </button>
            </span>
            <div class="pickup-qty-box" :class="{ 'is-invalid': nextOverpaid > 0 }">
              <span class="pickup-qty-prefix">¥</span>
              <input
                id="order-pay-corrected"
                v-model.number="correctedPaid"
                type="number"
                step="0.01"
                min="0"
                class="tnum"
                :disabled="props.saving"
                autofocus
                @keydown.enter.prevent="submit"
              />
            </div>
          </label>

          <p v-if="nextOverpaid > 0" class="pickup-result is-over" role="status">
            超出应付 ¥{{ formatCurrency(nextOverpaid) }}，将记为多付
          </p>
          <p v-else-if="nextUnpaid > 0" class="pickup-result" role="status">
            更正后未结清 <strong class="tnum">¥{{ formatCurrency(nextUnpaid) }}</strong>，本单回到未结清状态
          </p>
          <p v-else class="pickup-result is-clear" role="status">
            <FluentIcon name="checkmark" :size="13" /> 更正后本单结清
          </p>
        </template>

        <!-- 已结清：金额区退成只读说明，不给输入的机会 -->
        <div v-else-if="settled" class="pickup-settled-box">
          <FluentIcon name="checkmark-circle" :size="16" />
          <div class="pickup-settled-text">
            <strong>本单已结清，累计已付 ¥{{ formatCurrency(paid) }}</strong>
            <span>已付金额不可再改，这里只更新付款方式与付款日期</span>
          </div>
          <button type="button" class="po-inline-link" :disabled="props.saving" @click.prevent="enterCorrectMode">
            修改已付金额
          </button>
        </div>

        <label v-else class="pickup-qty-field" for="order-pay-amount">
          <span class="pickup-qty-label">
            <span class="po-field-label required">本次付款金额</span>
            <span class="pickup-qty-actions">
              <button
                v-if="canCorrect"
                type="button"
                class="po-inline-link"
                :disabled="props.saving"
                @click.prevent="enterCorrectMode"
              >
                更正累计已付
              </button>
              <button
                type="button"
                class="po-inline-link"
                :disabled="props.saving || unpaid <= 0"
                @click.prevent="fillUnpaid"
              >
                付清全款
              </button>
            </span>
          </span>
          <div class="pickup-qty-box" :class="{ 'is-invalid': exceeds }">
            <span class="pickup-qty-prefix">¥</span>
            <input
              id="order-pay-amount"
              v-model.number="amount"
              type="number"
              step="0.01"
              class="tnum"
              :disabled="props.saving"
              autofocus
              @keydown.enter.prevent="submit"
            />
          </div>
        </label>

        <p v-if="exceeds" class="pickup-result is-over" role="status">
          超出未结清 ¥{{ formatCurrency(entered - unpaid) }}，将记为多付
        </p>
        <p v-else-if="willClear" class="pickup-result is-clear" role="status">
          <FluentIcon name="checkmark" :size="13" /> 付完后本单结清
        </p>
        <p v-else-if="entered > 0" class="pickup-result" role="status">
          付完后还欠 <strong class="tnum">¥{{ formatCurrency(afterUnpaid) }}</strong>
        </p>

        <label class="po-field" for="order-pay-date">
          <span class="po-field-label">付款日期</span>
          <input id="order-pay-date" v-model="date" type="date" class="fb-input" :disabled="props.saving" />
        </label>

        <div class="po-field">
          <span class="po-field-label">付款方式</span>
          <div class="po-method-grid">
            <button
              v-for="name in props.methods"
              :key="name"
              type="button"
              class="po-method-btn"
              :class="{ active: method === name }"
              :disabled="props.saving"
              @click="method = name"
            >
              <FluentIcon :name="getMethodIcon(name)" :size="14" />
              <span>{{ name }}</span>
            </button>
          </div>
        </div>

        <p v-if="error" class="po-field-error" role="alert">{{ error }}</p>
      </section>
    </div>

    <template #footer>
      <!-- 付款没有撤销入口，落库前把话说在前面 -->
      <span class="pay-footer-warn">
        <FluentIcon name="warning" :size="13" />
        {{ correcting
          ? '更正会改写累计已付，操作留痕但无法撤销'
          : settled
            ? '只更新付款方式与日期，不影响已付金额'
            : '仔细核对付款操作，该操作无法撤销' }}
      </span>
      <button type="button" class="fb-btn" :disabled="props.saving" @click="emit('close')">取消</button>
      <button
        type="button"
        class="fb-btn"
        :class="correcting ? 'danger' : 'primary'"
        :disabled="props.saving || (correcting && !correctionChanged)"
        @click="submit"
      >
        <FluentIcon v-if="props.saving" name="sync" :size="14" class="spin" />
        {{ correcting ? '确认更正' : settled ? '保存结算信息' : '确认付款' }}
      </button>
    </template>
  </Dialog>
</template>
