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
}>()

function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const amount = ref<number | null>(null)
const date = ref(todayIso())
const method = ref<string | null>(null)
const error = ref('')

const total = computed(() => props.target?.totalAmount ?? 0)
const paid = computed(() => props.target?.payAmount ?? 0)
const unpaid = computed(() => props.target?.unpaidAmount ?? 0)
const entered = computed(() => Number(amount.value) || 0)
const exceeds = computed(() => entered.value > unpaid.value)
/** 本次付完之后还欠多少 —— 确认前就摆出来，省得心算 */
const afterUnpaid = computed(() => Math.max(0, unpaid.value - entered.value))
const willClear = computed(() => entered.value > 0 && !exceeds.value && afterUnpaid.value === 0)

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
})

function fillUnpaid() {
  amount.value = unpaid.value > 0 ? unpaid.value : null
  error.value = ''
}

function submit() {
  if (!entered.value) {
    error.value = '付款金额不能为 0'
    return
  }
  error.value = ''
  emit('confirm', { amount: entered.value, date: date.value, method: method.value })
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
          <p class="fui-desc">按整单登记付款，可分多次累加直至结清</p>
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
            <span class="pickup-remaining-label">未结清</span>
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
          <span class="pickup-legend-total">单据总额 <strong class="tnum">¥{{ formatCurrency(total) }}</strong></span>
        </div>
      </section>

      <!-- ② 本次付款 -->
      <section class="pickup-form">
        <label class="pickup-qty-field" for="order-pay-amount">
          <span class="pickup-qty-label">
            <span class="po-field-label required">本次付款金额</span>
            <button
              type="button"
              class="po-inline-link"
              :disabled="props.saving || unpaid <= 0"
              @click.prevent="fillUnpaid"
            >
              付清全款
            </button>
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
      <button type="button" class="fb-btn" :disabled="props.saving" @click="emit('close')">取消</button>
      <button type="button" class="fb-btn primary" :disabled="props.saving" @click="submit">
        <FluentIcon v-if="props.saving" name="sync" :size="14" class="spin" />
        确认付款
      </button>
    </template>
  </Dialog>
</template>
