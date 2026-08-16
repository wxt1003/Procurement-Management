<script setup lang="ts">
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
  const numberValue = Number(value || 0)
  const formatted = Math.abs(numberValue).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return numberValue < 0 ? `(¥${formatted})` : `¥${formatted}`
}

function getMethodIcon(methodName: string) {
  const name = methodName.toLowerCase()
  if (name.includes('微信')) return 'ti-brand-wechat'
  if (name.includes('支付宝')) return 'ti-brand-alipay'
  if (name.includes('现金')) return 'ti-cash'
  if (name.includes('银行') || name.includes('转账') || name.includes('对公')) return 'ti-building-bank'
  if (name.includes('挂账') || name.includes('赊账') || name.includes('未付')) return 'ti-receipt-tax'
  if (name.includes('卡') || name.includes('刷卡')) return 'ti-credit-card'
  return 'ti-wallet'
}
</script>

<template>
  <Dialog
    :visible="!!props.target"
    @update:visible="(visible: boolean) => { if (!visible) emit('close') }"
    modal
    :style="{ width: '440px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="!props.saving"
    :closable="!props.saving"
    class="fb-payment-dialog"
  >
    <template #header>
      <div class="fb-dialog-header-text">
        <div class="fb-dialog-title">{{ props.isReturn ? '登记退款' : '登记付款' }}</div>
        <div class="fb-dialog-desc">
          {{ props.isReturn ? '确认实退金额并选择退款原路或结算账户' : '确认实付金额并选择结算出账账户' }}
        </div>
      </div>
    </template>

    <div v-if="props.target" class="fb-dialog-body">
      <!-- 1. 商品明细核对条 (Receipt Item Card) -->
      <section class="receipt-card">
        <div class="receipt-card-row top">
          <div class="receipt-product">
            <span class="receipt-code tnum">{{ props.target.code }}</span>
            <span class="receipt-spec" :title="props.target.spec">{{ props.target.spec }}</span>
          </div>
          <div class="receipt-qty-box">
            <span class="receipt-qty tnum" :class="{ 'is-return': props.isReturn }">
              {{ props.target.qty }} {{ props.target.unit }}
            </span>
          </div>
        </div>

        <div class="receipt-card-divider"></div>

        <div class="receipt-card-row bottom">
          <div class="receipt-meta">
            <span class="receipt-supplier" :title="props.target.supplierName || '未指定供货商'">
              <i class="ti ti-building-store"></i>
              <span>{{ props.target.supplierName || '未指定供货商' }}</span>
            </span>
            <span class="receipt-date">
              <i class="ti ti-calendar"></i>
              <span>{{ props.target.date }}</span>
            </span>
          </div>
          <div class="receipt-calc">
            <span class="receipt-unit-price">单价 ¥{{ Number(props.target.price || 0).toFixed(2) }}</span>
          </div>
        </div>
      </section>

      <!-- 2. 金额结算录入区 (Amount Section) -->
      <section class="amount-card">
        <div class="amount-card-hd">
          <span class="amount-card-title">{{ props.isReturn ? '本次实退金额' : '本次实付金额' }}</span>
          <div class="amount-due-box">
            <span class="amount-due-label">{{ props.isReturn ? '应退' : '应付' }}</span>
            <span class="amount-due-val tnum">{{ formatCurrency(props.defaultAmount) }}</span>
            <button
              type="button"
              class="amount-full-btn"
              :disabled="props.amount === props.defaultAmount"
              title="一键填入全额"
              @click="emit('fillDefault')"
            >
              一键全额
            </button>
          </div>
        </div>

        <div class="amount-input-wrap" :class="{ 'is-over': props.exceeds, 'is-return': props.isReturn }">
          <span class="amount-prefix">¥</span>
          <InputNumber
            :model-value="props.amount"
            :min="props.isReturn ? undefined : 0"
            :max="props.isReturn ? 0 : undefined"
            :max-fraction-digits="2"
            mode="decimal"
            locale="zh-CN"
            :input-style="{ width: '100%' }"
            autofocus
            class="amount-input-control"
            @update:model-value="emit('update:amount', $event)"
            @keyup.enter="emit('confirm')"
          />
        </div>

        <div class="amount-card-hint">
          <span v-if="props.exceeds" class="amount-warning-text">
            <i class="ti ti-alert-triangle"></i>
            高于{{ props.isReturn ? '应退' : '应付' }} {{ formatCurrency(props.overage) }}
          </span>
          <span v-else-if="props.isReturn" class="amount-return-text">
            <i class="ti ti-info-circle"></i>
            退货请输入 0 或负数 (如 -100) 表示实际退款
          </span>
          <span v-else class="amount-tip-text">
            <i class="ti ti-keyboard"></i>
            可直接按 <kbd class="fb-kbd">Enter</kbd> 快速保存
          </span>
        </div>
      </section>

      <!-- 3. 结算账户 / 付款方式 (Grid Payment Method Cards) -->
      <section class="payment-method-section">
        <div class="payment-method-hd">
          <span class="payment-method-title">结算账户 / 付款方式</span>
          <span v-if="props.method" class="payment-method-chosen">
            已选: <strong>{{ props.method }}</strong>
          </span>
        </div>

        <div class="payment-method-grid" role="radiogroup" aria-label="付款方式">
          <button
            v-for="method in props.methods"
            :key="method"
            type="button"
            role="radio"
            :aria-checked="props.method === method"
            class="method-grid-card"
            :class="{ 'is-selected': props.method === method }"
            :tabindex="props.method === method || (!props.method && props.methods[0] === method) ? 0 : -1"
            @click="emit('selectMethod', method)"
            @keydown="emit('methodKeydown', $event, method)"
          >
            <i class="ti method-icon" :class="getMethodIcon(method)"></i>
            <span class="method-name">{{ method }}</span>
            <i v-if="props.method === method" class="ti ti-check method-check-icon"></i>
          </button>
        </div>

        <div v-if="!props.methods.length" class="payment-method-empty">
          未配置付款方式，可在系统设置中添加
        </div>
      </section>

      <p v-if="props.error" class="payment-error">
        <i class="ti ti-alert-circle"></i>{{ props.error }}
      </p>
    </div>

    <template #footer>
      <div class="fb-dialog-actions">
        <button
          type="button"
          class="fb-btn"
          :disabled="props.saving"
          @click="emit('close')"
        >
          取消
        </button>
        <button
          type="button"
          class="fb-btn primary"
          :disabled="props.saving"
          @click="emit('confirm')"
        >
          <i :class="props.saving ? 'ti ti-loader' : 'ti ti-device-floppy'"></i>
          <span>{{ props.saving ? '保存中…' : (props.isReturn ? '保存退款' : '保存付款') }}</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.fb-dialog-header-text {
  display: flex;
  flex-direction: column;
}

.fb-dialog-title {
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
  color: #111827;
}

.fb-dialog-desc {
  font-size: 13px;
  font-weight: 400;
  line-height: 20px;
  color: #6B7280;
  margin-top: 4px;
}

.fb-dialog-body {
  padding-top: 4px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* ── 1. Receipt Item Card ── */
.receipt-card {
  background: #F9FAFB;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.receipt-card-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.receipt-product {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.receipt-code {
  font-size: 12px;
  font-weight: 600;
  color: #111827;
  padding: 1px 6px;
  background: #FFFFFF;
  border: 1px solid #D1D5DB;
  border-radius: 4px;
  flex-shrink: 0;
}

.receipt-spec {
  font-size: 13px;
  font-weight: 600;
  color: #111827;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.receipt-qty {
  font-size: 13px;
  font-weight: 600;
  color: #111827;
}
.receipt-qty.is-return {
  color: #DC2626;
}

.receipt-card-divider {
  height: 1px;
  background: #E5E7EB;
}

.receipt-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11.5px;
  color: #6B7280;
  min-width: 0;
  flex: 1;
}

.receipt-supplier {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.receipt-date {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.receipt-calc {
  font-size: 12px;
  color: #6B7280;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

/* ── 2. Amount Section ── */
.amount-card {
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.amount-card-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.amount-card-title {
  font-size: 12.5px;
  font-weight: 600;
  color: #111827;
}

.amount-due-box {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.amount-due-label {
  font-size: 12px;
  color: #6B7280;
}

.amount-due-val {
  font-size: 12.5px;
  font-weight: 600;
  color: #111827;
}

.amount-full-btn {
  border: 1px solid #D1D5DB;
  background: #F9FAFB;
  color: #374151;
  font-size: 11px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 4px;
  cursor: pointer;
  transition: all 100ms ease;
}
.amount-full-btn:hover:not(:disabled) {
  background: #F3F4F6;
  border-color: #9CA3AF;
  color: #111827;
}
.amount-full-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.amount-input-wrap {
  position: relative;
  display: flex;
  align-items: stretch;
  height: 44px;
  background: #F9FAFB;
  border: 1px solid #D1D5DB;
  border-radius: 6px;
  transition: all 120ms ease;
}

.amount-input-wrap:focus-within {
  border-color: #6B7280;
  background: #FFFFFF;
  box-shadow: 0 0 0 2px rgba(107, 114, 128, 0.15);
}

.amount-prefix {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  font-size: 18px;
  font-weight: 600;
  color: #6B7280;
  border-right: 1px solid #E5E7EB;
  user-select: none;
}

:deep(.amount-input-control.p-inputnumber) {
  flex: 1;
  min-width: 0;
}

:deep(.amount-input-control.p-inputnumber input) {
  width: 100%;
  height: 42px;
  padding: 0 12px;
  border: none !important;
  background: transparent !important;
  box-shadow: none !important;
  font-size: 20px;
  font-weight: 600;
  color: #111827;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.amount-card-hint {
  display: flex;
  align-items: center;
  font-size: 11.5px;
}

.amount-tip-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #6B7280;
}

.amount-return-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #15803D;
  font-weight: 500;
}

.amount-warning-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #B45309;
  font-weight: 500;
}

/* ── 3. Payment Method Section ── */
.payment-method-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.payment-method-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
}

.payment-method-title {
  font-weight: 600;
  color: #111827;
}

.payment-method-chosen {
  font-size: 11.5px;
  color: #6B7280;
}
.payment-method-chosen strong {
  color: #111827;
}

.payment-method-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.method-grid-card {
  height: 36px;
  padding: 0 8px;
  background: #FFFFFF;
  border: 1px solid #D1D5DB;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  color: #374151;
  transition: all 120ms ease;
  user-select: none;
  position: relative;
}

.method-grid-card:hover {
  background: #F9FAFB;
  border-color: #9CA3AF;
  color: #111827;
}

.method-grid-card.is-selected {
  background: #F3F4F6;
  border-color: #111827;
  color: #111827;
  font-weight: 600;
  box-shadow: 0 0 0 1px #111827;
}

.method-icon {
  font-size: 14px;
  color: #6B7280;
  flex-shrink: 0;
}
.method-grid-card.is-selected .method-icon {
  color: #111827;
}

.method-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.method-check-icon {
  font-size: 12px;
  color: #111827;
  margin-left: auto;
  flex-shrink: 0;
}

.payment-method-empty {
  font-size: 12px;
  color: #9CA3AF;
  text-align: center;
  padding: 12px;
  background: #F9FAFB;
  border: 1px dashed #E5E7EB;
  border-radius: 6px;
}

.payment-error {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  background: #FEF2F2;
  border: 1px solid #DC2626;
  border-radius: 6px;
  color: #DC2626;
  font-size: 12px;
}

.fb-dialog-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}
</style>

