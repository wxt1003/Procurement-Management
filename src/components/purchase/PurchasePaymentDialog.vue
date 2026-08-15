<script setup lang="ts">
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import InputNumber from 'primevue/inputnumber'
import { formatMoney } from '../../utils/money'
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
  return `¥${formatMoney(value)}`
}
</script>

<template>
  <Dialog
    :visible="!!props.target"
    @update:visible="(visible: boolean) => { if (!visible) emit('close') }"
    modal
    :style="{ width: '560px' }"
    :draggable="false"
    :dismissable-mask="!props.saving"
    :closable="!props.saving"
    :pt="{
      root: { class: 'payment-dialog' },
      header: { style: 'padding: 16px 20px; border-bottom: 1px solid #e5e7eb;' },
      content: { style: 'padding: 0; background: #f8fafc;' },
      footer: { style: 'padding: 12px 20px; border-top: 1px solid #e5e7eb; background: #fff;' },
    }"
  >
    <template #header>
      <div class="payment-dialog-hd">
        <span class="payment-dialog-hd-icon" :class="{ 'is-return': props.isReturn }">
          <i :class="props.isReturn ? 'ti ti-arrow-back-up' : 'ti ti-cash'"></i>
        </span>
        <div class="payment-dialog-hd-text">
          <span class="payment-dialog-hd-title">{{ props.isReturn ? '登记退款' : '登记付款' }}</span>
          <span class="payment-dialog-hd-sub">
            {{ props.isReturn ? '输入实际收到的退款金额（负数）并选择退款方式' : '输入实际付款金额并选择付款方式' }}
          </span>
        </div>
      </div>
    </template>

    <div v-if="props.target" class="payment-body">
      <section class="payment-summary">
        <div class="payment-summary-main">
          <span class="payment-summary-code">{{ props.target.code }}</span>
          <span class="payment-summary-spec">{{ props.target.spec }}</span>
        </div>
        <div class="payment-summary-meta">
          <span><i class="ti ti-calendar"></i>{{ props.target.date }}</span>
          <span><i class="ti ti-building-store"></i>{{ props.target.supplierName }}</span>
          <span><i class="ti ti-package"></i>{{ props.target.qty }} {{ props.target.unit }}</span>
        </div>
      </section>

      <section class="payment-section">
        <header class="payment-section-hd">
          <span class="payment-section-title">{{ props.isReturn ? '退款金额' : '付款金额' }}</span>
          <span class="payment-section-aside">
            {{ props.isReturn ? '应退' : '应付' }} <strong>{{ formatCurrency(props.defaultAmount) }}</strong>
          </span>
        </header>
        <div class="payment-amount-wrap" :class="{ 'is-over': props.exceeds, 'is-return': props.isReturn }">
          <span class="payment-amount-currency" aria-hidden="true">¥</span>
          <InputNumber
            :model-value="props.amount"
            :min="props.isReturn ? undefined : 0"
            :max="props.isReturn ? 0 : undefined"
            :max-fraction-digits="2"
            mode="decimal"
            locale="zh-CN"
            :input-style="{ width: '100%' }"
            autofocus
            class="payment-amount-input"
            @update:model-value="emit('update:amount', $event)"
            @keyup.enter="emit('confirm')"
          />
          <button
            type="button"
            class="payment-amount-reset"
            v-tooltip.top="`恢复默认 ${formatCurrency(props.defaultAmount)}`"
            :disabled="props.amount === props.defaultAmount"
            @click="emit('fillDefault')"
          >
            <i class="ti ti-rotate"></i>
            <span>恢复</span>
          </button>
        </div>
        <div class="payment-amount-foot">
          <span v-if="props.exceeds" class="payment-amount-warning">
            <i class="ti ti-alert-triangle"></i>
            高于{{ props.isReturn ? '应退' : '应付' }} {{ formatCurrency(props.overage) }}，保存时需再次确认
          </span>
          <span v-else-if="props.isReturn" class="payment-amount-foot-hint payment-amount-foot-return">
            <i class="ti ti-info-circle"></i>
            退货记录请输入 0 或负数表示实际退款
          </span>
          <span v-else class="payment-amount-foot-hint">
            <i class="ti ti-info-circle"></i>
            按 <kbd>Enter</kbd> 快速保存
          </span>
        </div>
      </section>

      <section class="payment-section">
        <header class="payment-section-hd">
          <span class="payment-section-title">付款方式</span>
          <span v-if="props.method" class="payment-section-aside payment-section-aside-active">
            <i class="ti ti-check"></i>已选择 {{ props.method }}
          </span>
        </header>
        <div class="payment-method-tags" role="radiogroup" aria-label="付款方式">
          <button
            v-for="method in props.methods"
            :key="method"
            type="button"
            role="radio"
            :aria-checked="props.method === method"
            class="payment-method-tag"
            :class="{ 'is-active': props.method === method }"
            :tabindex="props.method === method || (!props.method && props.methods[0] === method) ? 0 : -1"
            @click="emit('selectMethod', method)"
            @keydown="emit('methodKeydown', $event, method)"
          >
            <i class="ti ti-check payment-method-tag-check" aria-hidden="true"></i>
            <span class="payment-method-tag-label">{{ method }}</span>
          </button>
          <span v-if="!props.methods.length" class="payment-method-empty">未配置付款方式，请前往设置页添加</span>
        </div>
      </section>

      <p v-if="props.error" class="payment-error">
        <i class="ti ti-alert-circle"></i>{{ props.error }}
      </p>
    </div>

    <template #footer>
      <div class="payment-footer">
        <Button label="取消" severity="secondary" outlined :disabled="props.saving" @click="emit('close')" />
        <Button
          :label="props.saving ? '保存中…' : '保存付款'"
          icon="ti ti-device-floppy"
          :loading="props.saving"
          @click="emit('confirm')"
        />
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.payment-dialog-hd { display: flex; align-items: center; gap: 12px; }
.payment-dialog-hd-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px;
  border-radius: var(--radius-md, 8px);
  background: var(--color-primary, #ff4f00);
  color: #fff; font-size: 20px;
  flex-shrink: 0;
}
.payment-dialog-hd-icon.is-return { background: var(--status-success-solid, #16a34a); }
.payment-dialog-hd-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.payment-dialog-hd-title { font-size: 15px; font-weight: 750; color: var(--color-ink, #201515); line-height: 1.2; }
.payment-dialog-hd-sub { font-size: 12px; color: var(--color-body-mid, #939084); line-height: 1.2; }
.payment-body { display: flex; flex-direction: column; padding: 16px 20px 4px; gap: 14px; }
.payment-summary {
  padding: 12px 14px;
  background: #fff;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  display: flex; flex-direction: column; gap: 6px;
}
.payment-summary-main { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex-wrap: wrap; }
.payment-summary-code {
  font-size: 14px; font-weight: 700; color: var(--color-ink, #201515);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  padding: 1px 8px;
  background: var(--color-canvas-soft, #f4efe9);
  border-radius: 4px;
}
.payment-summary-spec { font-size: 13px; color: var(--color-body, #605d52); font-weight: 500; }
.payment-summary-meta { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; color: var(--color-body-mid, #939084); }
.payment-summary-meta span { display: inline-flex; align-items: center; gap: 4px; }
.payment-summary-meta i { font-size: 13px; opacity: .7; }
.payment-section {
  background: #fff;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  padding: 12px 14px;
  display: flex; flex-direction: column; gap: 8px;
}
.payment-section-hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.payment-section-title { font-weight: 700; color: var(--color-ink, #201515); letter-spacing: .02em; }
.payment-section-aside { font-size: 12px; color: var(--color-body-mid, #939084); font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.payment-section-aside strong { color: var(--color-ink, #201515); font-weight: 700; }
.payment-section-aside-active { display: inline-flex; align-items: center; gap: 4px; color: var(--color-primary, #ff4f00); font-weight: 600; }
.payment-section-aside-active i { font-size: 14px; }
.payment-amount-wrap {
  position: relative;
  display: flex; align-items: stretch;
  height: 56px;
  background: var(--color-canvas-soft, #f4efe9);
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 10px);
  transition: all .15s ease;
}
.payment-amount-wrap:focus-within { border-color: var(--color-primary, #ff4f00); background: #fff; box-shadow: 0 0 0 2px rgba(255, 79, 0, .12); }
.payment-amount-wrap.is-over { border-color: var(--status-warning-border, #fde68a); background: var(--status-warning-bg, #fffbeb); }
.payment-amount-wrap.is-over:focus-within { box-shadow: 0 0 0 2px rgba(217, 119, 6, .18); }
.payment-amount-wrap.is-return { background: var(--status-success-bg, #f0fdf4); border-color: var(--status-success-border, #86efac); }
.payment-amount-wrap.is-return:focus-within { border-color: var(--status-success-solid, #16a34a); box-shadow: 0 0 0 2px rgba(22, 163, 74, .18); }
.payment-amount-wrap.is-over.is-return { background: var(--status-warning-bg, #fffbeb); border-color: var(--status-warning-border, #fde68a); }
.payment-amount-currency {
  display: inline-flex; align-items: center; justify-content: center;
  width: 44px;
  font-size: 24px; font-weight: 700;
  color: var(--color-body-mid, #939084);
  border-right: 1px solid var(--color-border-subtle, #eae5d9);
  user-select: none;
}
.payment-amount-wrap.is-over .payment-amount-currency { color: var(--status-warning-text, #b45309); }
.payment-amount-wrap.is-return .payment-amount-currency { color: var(--status-success-text, #15803d); }
.payment-amount-wrap.is-over.is-return .payment-amount-currency { color: var(--status-warning-text, #b45309); }
.payment-amount-wrap:focus-within .payment-amount-currency { color: var(--color-primary, #ff4f00); }
:deep(.payment-amount-input.p-inputnumber) { flex: 1; min-width: 0; }
:deep(.payment-amount-input.p-inputnumber input) {
  width: 100%; height: 54px;
  padding: 0 14px;
  border: none !important;
  background: transparent !important;
  box-shadow: none !important;
  font-size: 26px; font-weight: 700;
  color: var(--color-ink, #201515);
  font-family: var(--font-mono);
  letter-spacing: .02em;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
:deep(.payment-amount-input.p-inputnumber input:focus) { box-shadow: none !important; }
.payment-amount-wrap.is-over :deep(.payment-amount-input.p-inputnumber input) { color: var(--status-warning-text, #92400e); }
.payment-amount-wrap.is-return :deep(.payment-amount-input.p-inputnumber input) { color: var(--status-success-text, #15803d); }
.payment-amount-wrap.is-over.is-return :deep(.payment-amount-input.p-inputnumber input) { color: var(--status-warning-text, #92400e); }
.payment-amount-reset {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  padding: 0 12px;
  border: none;
  background: transparent;
  color: var(--color-body-mid, #939084);
  font: inherit; font-size: 12px; font-weight: 600;
  cursor: pointer;
  border-left: 1px solid var(--color-border-subtle, #eae5d9);
  border-radius: 0 var(--radius-lg, 10px) var(--radius-lg, 10px) 0;
  transition: all .12s ease;
}
.payment-amount-reset:hover:not(:disabled) { background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); }
.payment-amount-reset:disabled { opacity: .35; cursor: default; }
.payment-amount-reset i { font-size: 15px; }
.payment-amount-foot { display: flex; align-items: center; min-height: 18px; font-size: 11px; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.payment-amount-foot-hint { display: inline-flex; align-items: center; gap: 4px; color: var(--color-body-mid, #939084); }
.payment-amount-foot-hint kbd { padding: 0 4px; font-size: 10px; background: var(--color-canvas-soft, #f4efe9); border: 1px solid var(--color-mute, #d8d3c5); border-radius: 3px; color: var(--color-body, #605d52); font-family: inherit; }
.payment-amount-foot-return { color: var(--status-success-text, #15803d); }
.payment-amount-warning {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 9px;
  background: var(--status-warning-bg, #fef3c7);
  border: 1px solid var(--status-warning-border, #fcd34d);
  border-radius: 11px;
  color: var(--status-warning-text, #92400e);
  font-weight: 600;
}
.payment-amount-warning i { font-size: 13px; }
.payment-method-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.payment-method-tag {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 6px 14px;
  background: #fff;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-pill, 9999px);
  font: inherit; font-size: 12px; font-weight: 600; color: var(--color-body, #605d52);
  cursor: pointer;
  transition: all .12s ease;
}
.payment-method-tag:hover { background: var(--color-primary-soft, #fff3ec); border-color: var(--color-primary, #ff4f00); color: var(--color-primary, #ff4f00); }
.payment-method-tag.is-active {
  background: var(--color-primary, #ff4f00);
  border-color: var(--color-primary, #ff4f00);
  color: #fff;
}
.payment-method-tag.is-active:hover { background: var(--color-primary-hover, #e04500); border-color: var(--color-primary-hover, #e04500); color: #fff; }
.payment-method-tag-check { font-size: 14px; width: 14px; flex-shrink: 0; opacity: 0; transition: opacity .12s; }
.payment-method-tag.is-active .payment-method-tag-check { opacity: 1; }
.payment-method-tag-label { line-height: 1; }
.payment-method-empty { font-size: 12px; color: var(--color-body-mid, #939084); font-style: italic; }
.payment-error {
  display: flex; align-items: center; gap: 6px;
  margin: 0;
  padding: 8px 12px;
  background: var(--status-danger-bg, #fef2f2);
  border: 1px solid var(--status-danger-border, #fecaca);
  border-radius: 6px;
  color: var(--status-danger-text, #b91c1c); font-size: 12px; font-weight: 600;
}
.payment-error i { font-size: 15px; }
.payment-footer { display: flex; justify-content: flex-start; gap: 8px; }
</style>
