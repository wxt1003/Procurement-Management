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
  const numberValue = Number(value || 0)
  const formatted = Math.abs(numberValue).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return numberValue < 0 ? `(¥${formatted})` : `¥${formatted}`
}

function getMethodIcon(methodName: string) {
  const name = methodName.toLowerCase()
  if (name.includes('现金') || name.includes('备用金')) return 'cash'
  if (name.includes('银行') || name.includes('转账') || name.includes('对公') || name.includes('公户')) return 'building'
  if (name.includes('挂账') || name.includes('赊账') || name.includes('未付')) return 'receipt'
  if (name.includes('卡') || name.includes('刷卡')) return 'credit-card'
  return 'payment'
}

// 智能抹零金额推算（舍去角分，若整百数抹去个位数）
const roundedAmount = computed(() => {
  const base = Math.abs(props.defaultAmount || 0)
  if (base <= 0) return 0
  if (base % 1 !== 0) return Math.floor(base)
  if (base >= 100 && base % 10 !== 0) return Math.floor(base / 10) * 10
  return Math.floor(base)
})

const showRoundBtn = computed(() => {
  return !props.isReturn && roundedAmount.value > 0 && roundedAmount.value !== props.defaultAmount
})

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
    :style="{ width: '460px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="!props.saving"
    :closable="!props.saving"
    class="fui-payment-dialog"
    @update:visible="(visible: boolean) => { if (!visible) emit('close') }"
  >
    <!-- ── 1. Header (Fluent 2 对话框标题栏) ── -->
    <template #header>
      <div class="fui-dialog-header">
        <div class="fui-header-icon" :class="{ 'is-return': props.isReturn }">
          <FluentIcon :name="props.isReturn ? 'arrow-undo' : 'credit-card'" :size="18" />
        </div>
        <div class="fui-header-text">
          <div class="fui-title-row">
            <span class="fui-title">{{ props.isReturn ? '登记退款' : '登记付款' }}</span>
          </div>
          <p class="fui-desc">
            {{ props.isReturn ? '确认实际退款金额并选择退款接收账户' : '核对实付金额并选择结算出账账户' }}
          </p>
        </div>
      </div>
    </template>

    <div v-if="props.target" class="fui-dialog-body">
      <!-- ── 2. 单据摘要卡片 (Receipt Card) ── -->
      <section class="fui-card fui-receipt-card">
        <div class="fui-receipt-top">
          <div class="fui-receipt-code-box" :title="props.target.code">
            <FluentIcon name="barcode" :size="14" class="fui-receipt-icon" />
            <span class="code-label">型号:</span>
            <span class="code-val tnum">{{ props.target.code }}</span>
          </div>
          <span class="fui-receipt-qty tnum" :class="{ 'is-return': props.isReturn }">
            {{ props.target.qty }} {{ props.target.unit }}
          </span>
        </div>

        <div class="fui-receipt-divider"></div>

        <div class="fui-receipt-bottom">
          <div class="fui-receipt-meta">
            <span class="meta-item brand-item" :title="props.target.supplierName || '未指定供货商/品牌'">
              <FluentIcon name="building-store" :size="12" />
              <span>{{ props.target.supplierName || '通用' }}</span>
            </span>
            <span v-if="props.target.spec" class="meta-item spec-item" :title="props.target.spec">
              <FluentIcon name="ruler" :size="12" />
              <span>{{ props.target.spec }}</span>
            </span>
            <span class="meta-item date-item">
              <FluentIcon name="calendar" :size="12" />
              <span class="tnum">{{ props.target.date }}</span>
            </span>
          </div>
          <div class="fui-receipt-calc">
            <span>单价: ¥{{ Number(props.target.price || 0).toFixed(2) }}</span>
          </div>
        </div>
      </section>

      <!-- ── 3. 实付金额录入与快捷抹零 (Amount Section) ── -->
      <section class="fui-card fui-amount-card">
        <div class="fui-amount-hd">
          <label class="fui-amount-title">
            {{ props.isReturn ? '本次实退金额' : '本次实付金额' }}
            <span class="fui-req">*</span>
          </label>
          <div class="fui-amount-actions">
            <div class="due-display">
              <span class="due-label">{{ props.isReturn ? '应退' : '应付' }}:</span>
              <span class="due-val tnum">{{ formatCurrency(props.defaultAmount) }}</span>
            </div>
            <button
              v-if="props.amount !== props.defaultAmount"
              type="button"
              class="fui-pill-btn primary"
              title="一键填入全额"
              @click="emit('fillDefault')"
            >
              一键全额
            </button>
            <button
              v-if="showRoundBtn && props.amount !== roundedAmount"
              type="button"
              class="fui-pill-btn warning"
              title="快速抹零到整数"
              @click="applyRoundOff"
            >
              <FluentIcon name="subtract" :size="11" />
              <span>抹零 ¥{{ roundedAmount }}</span>
            </button>
          </div>
        </div>

        <div
          class="fui-amount-input-box"
          :class="{ 'is-over': props.exceeds, 'is-return': props.isReturn }"
        >
          <span class="fui-currency-prefix">¥</span>
          <InputNumber
            :model-value="props.amount"
            :min="props.isReturn ? undefined : 0"
            :max="props.isReturn ? 0 : undefined"
            :max-fraction-digits="2"
            mode="decimal"
            locale="zh-CN"
            placeholder="0.00"
            autofocus
            class="fui-amount-control"
            @update:model-value="emit('update:amount', $event)"
            @keyup.enter="emit('confirm')"
          />
        </div>

        <!-- 提示信息 -->
        <div class="fui-amount-hint">
          <span v-if="props.exceeds" class="hint-warn">
            <FluentIcon name="warning" :size="13" />
            高于{{ props.isReturn ? '应退' : '应付' }} {{ formatCurrency(props.overage) }}
          </span>
          <span v-else-if="props.isReturn" class="hint-return">
            <FluentIcon name="info" :size="13" />
            退货请输入 0 或负数 (如 -100) 表示实际退款
          </span>
          <span v-else class="hint-tip">
            <FluentIcon name="keyboard" :size="13" />
            输入金额后可按 <kbd class="fui-kbd">Enter</kbd> 快速保存
          </span>
        </div>
      </section>

      <!-- ── 4. 结算账户 / 付款方式 (Payment Methods) ── -->
      <section class="fui-card fui-methods-card">
        <div class="fui-methods-hd">
          <span class="fui-methods-title">
            结算出账账户
            <span class="fui-req">*</span>
          </span>
          <span v-if="props.method" class="fui-methods-selected">
            已选: <strong>{{ props.method }}</strong>
          </span>
        </div>

        <div class="fui-methods-grid" role="radiogroup" aria-label="付款方式">
          <button
            v-for="item in props.methods"
            :key="item"
            type="button"
            role="radio"
            :aria-checked="props.method === item"
            class="fui-method-item"
            :class="{ 'is-selected': props.method === item }"
            :tabindex="props.method === item || (!props.method && props.methods[0] === item) ? 0 : -1"
            @click="emit('selectMethod', item)"
            @keydown="emit('methodKeydown', $event, item)"
          >
            <FluentIcon :name="getMethodIcon(item)" :size="14" class="fui-method-icon" />
            <span class="fui-method-name">{{ item }}</span>
            <FluentIcon v-if="props.method === item" name="check" :size="12" class="fui-check-icon" />
          </button>
        </div>

        <div v-if="!props.methods.length" class="fui-methods-empty">
          <FluentIcon name="warning" :size="14" />
          <span>系统未配置付款方式，请前往「系统设置」添加</span>
        </div>
      </section>

      <!-- 错误提示 -->
      <div v-if="props.error" class="fui-error-banner" role="alert" aria-live="assertive">
        <FluentIcon name="warning" :size="14" />
        <span>{{ props.error }}</span>
      </div>
    </div>

    <!-- ── 5. Footer 操作栏 (左侧放记录日期，右侧操作按钮) ── -->
    <template #footer>
      <div class="fui-dialog-footer">
        <div class="fui-footer-date">
          <FluentIcon name="calendar" :size="14" />
          <span>付款日期： <strong>{{ getTodayString() }}</strong></span>
        </div>
        <div class="fui-footer-actions">
          <button
            type="button"
            class="fui-btn-secondary"
            :disabled="props.saving"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            type="button"
            class="fui-btn-primary"
            :disabled="props.saving || props.amount == null || !props.method"
            @click="emit('confirm')"
          >
            <FluentIcon :name="props.saving ? 'sync' : 'checkmark-circle'" :size="14" :class="{ 'fui-spin': props.saving }" />
            <span>{{ props.saving ? '保存中…' : (props.isReturn ? '确认退款' : '确认付款') }}</span>
          </button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ── Fluent 2 Dialog 根容器 ── */
.fui-payment-dialog :deep(.p-dialog) {
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
  border: 1px solid var(--fui-stroke-1);
  overflow: hidden;
}

.fui-payment-dialog :deep(.p-dialog-header) {
  padding: 14px 18px 12px 18px;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
}

.fui-payment-dialog :deep(.p-dialog-content) {
  padding: 14px 18px;
  background: var(--fui-neutral-bg-1);
}

.fui-payment-dialog :deep(.p-dialog-footer) {
  padding: 10px 18px;
  background: var(--fui-neutral-bg-2);
  border-top: 1px solid var(--fui-stroke-2);
}

/* ── 1. Header ── */
.fui-dialog-header {
  display: flex;
  align-items: center;
  gap: 10px;
}

.fui-header-icon {
  width: 36px;
  height: 36px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  flex-shrink: 0;
}
.fui-header-icon.is-return {
  background: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
}

.fui-header-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fui-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 20px;
}

.fui-desc {
  font-size: 12px;
  color: var(--fui-text-3);
  margin: 0;
  line-height: 16px;
}

/* ── 弹窗主体布局 ── */
.fui-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* ── 基础卡片容器 ── */
.fui-card {
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fui-req {
  color: var(--fui-status-danger-fg);
  margin-left: 2px;
}

/* ── 2. 单据摘要卡片 ── */
.fui-receipt-card {
  background: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-2);
}

.fui-receipt-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.fui-receipt-code-box {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.fui-receipt-icon {
  font-size: 15px;
  color: var(--fui-brand);
  flex-shrink: 0;
}

.code-label {
  font-size: 11.5px;
  color: var(--fui-text-3);
  font-weight: 500;
}

.code-val {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--fui-text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fui-receipt-qty {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--fui-text-1);
  flex-shrink: 0;
}
.fui-receipt-qty.is-return {
  color: var(--fui-status-danger-fg);
}

.fui-receipt-divider {
  height: 1px;
  background: var(--fui-stroke-subtle);
}

.fui-receipt-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--fui-text-3);
}

.fui-receipt-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex-wrap: wrap;
}

.meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.brand-item {
  font-weight: 600;
  color: var(--fui-text-1);
}

.spec-item {
  color: var(--fui-text-2);
  background: var(--fui-neutral-bg-4);
  padding: 0 5px;
  border-radius: var(--fui-radius-sm);
}

.date-item {
  color: var(--fui-text-3);
}

.fui-receipt-calc {
  font-weight: 600;
  color: var(--fui-text-1);
  flex-shrink: 0;
}

/* ── 3. 实付金额录入 ── */
.fui-amount-card {
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-1);
}

.fui-amount-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.fui-amount-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-1);
}

.fui-amount-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.due-display {
  font-size: 11.5px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: 2px;
}
.due-label { color: var(--fui-text-3); }
.due-val { color: var(--fui-text-1); font-weight: 600; }

.fui-pill-btn {
  background: var(--fui-neutral-bg-3);
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  font-size: 11px;
  font-weight: 500;
  color: var(--fui-text-2);
  padding: 2px 7px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  transition: all 100ms ease;
}
.fui-pill-btn:hover {
  background: var(--fui-neutral-bg-5);
  color: var(--fui-text-1);
}
.fui-pill-btn.primary {
  background: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
  color: var(--fui-brand);
}
.fui-pill-btn.primary:hover {
  background: var(--fui-brand-subtle-hover);
}
.fui-pill-btn.warning {
  background: var(--fui-status-warning-bg);
  border-color: var(--fui-status-warning-stroke);
  color: var(--fui-status-warning-fg);
}
.fui-pill-btn.warning:hover {
  filter: brightness(0.96);
}

/* ── Hero Amount Input ── */
.fui-amount-input-box {
  display: flex;
  align-items: center;
  height: 42px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  padding: 0 10px;
  transition: all 120ms ease;
}

.fui-amount-input-box:focus-within {
  border-color: var(--fui-brand);
  box-shadow: 0 0 0 1px var(--fui-brand);
}
.fui-amount-input-box.is-over:focus-within {
  border-color: var(--fui-status-warning-fg);
  box-shadow: 0 0 0 1px var(--fui-status-warning-fg);
}
.fui-amount-input-box.is-return:focus-within {
  border-color: var(--fui-status-danger-fg);
  box-shadow: 0 0 0 1px var(--fui-status-danger-fg);
}

.fui-currency-prefix {
  font-size: 18px;
  font-weight: 600;
  color: var(--fui-text-3);
  margin-right: 6px;
  user-select: none;
}

:deep(.fui-amount-control.p-inputnumber),
:deep(.fui-amount-control input) {
  width: 100%;
  border: none !important;
  outline: none !important;
  box-shadow: none !important;
  background: transparent !important;
  font-size: 20px;
  font-weight: 700;
  color: var(--fui-text-1);
  font-family: inherit;
  padding: 0;
  text-align: left;
}

.fui-amount-hint {
  font-size: 11.5px;
  display: flex;
  align-items: center;
}
.hint-tip { color: var(--fui-text-3); display: inline-flex; align-items: center; gap: 4px; }
.hint-warn { color: var(--fui-status-warning-fg); font-weight: 500; display: inline-flex; align-items: center; gap: 4px; }
.hint-return { color: var(--fui-status-success-fg); font-weight: 500; display: inline-flex; align-items: center; gap: 4px; }

/* ── 4. 付款方式网格 ── */
.fui-methods-card {
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-1);
}

.fui-methods-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}

.fui-methods-title {
  font-weight: 600;
  color: var(--fui-text-1);
}

.fui-methods-selected {
  font-size: 11.5px;
  color: var(--fui-text-3);
}
.fui-methods-selected strong {
  color: var(--fui-brand);
}

.fui-methods-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.fui-method-item {
  height: 34px;
  padding: 0 8px;
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  color: var(--fui-text-2);
  transition: all 100ms ease;
  user-select: none;
  position: relative;
}

.fui-method-item:hover {
  background: var(--fui-neutral-bg-4);
  border-color: var(--fui-stroke-1);
  color: var(--fui-text-1);
}

.fui-method-item.is-selected {
  background: var(--fui-brand-subtle);
  border-color: var(--fui-brand);
  color: var(--fui-brand);
  font-weight: 600;
}

.fui-method-icon {
  font-size: 14px;
  color: var(--fui-text-3);
  flex-shrink: 0;
}
.fui-method-item.is-selected .fui-method-icon {
  color: var(--fui-brand);
}

.fui-method-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fui-check-icon {
  font-size: 11px;
  color: var(--fui-brand);
  margin-left: auto;
  flex-shrink: 0;
}

.fui-methods-empty {
  font-size: 11.5px;
  color: var(--fui-text-3);
  text-align: center;
  padding: 10px;
  background: var(--fui-neutral-bg-2);
  border: 1px dashed var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.fui-error-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  background: var(--fui-status-danger-bg);
  border: 1px solid var(--fui-status-danger-stroke);
  border-radius: var(--fui-radius-md);
  color: var(--fui-status-danger-fg);
  font-size: 11.5px;
}

/* ── 5. 底部操作栏 (左侧记录日期，右侧操作按钮) ── */
.fui-dialog-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.fui-footer-date {
  font-size: 12px;
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.fui-footer-date i {
  color: var(--fui-brand);
  font-size: 14px;
}
.fui-footer-date strong {
  color: var(--fui-text-1);
  font-family: inherit;
}

.fui-footer-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.fui-btn-secondary {
  height: 30px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 100ms ease;
}
.fui-btn-secondary:hover {
  background: var(--fui-neutral-bg-3);
  border-color: var(--fui-stroke-1);
}

.fui-btn-primary {
  height: 30px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md);
  border: none;
  background: var(--fui-brand);
  color: var(--fui-on-brand, #FFFFFF);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background 100ms ease;
}
.fui-btn-primary:hover:not(:disabled) {
  background: var(--fui-brand-hover);
}
.fui-btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.fui-spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  100% { transform: rotate(360deg); }
}
</style>
