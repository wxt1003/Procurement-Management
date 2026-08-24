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
    :style="{ width: '440px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="!props.saving"
    :closable="!props.saving"
    class="fui-payment-dialog"
    @update:visible="(visible: boolean) => { if (!visible) emit('close') }"
  >
    <!-- ── 1. Header ── -->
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

    <div v-if="props.target" class="fui-dialog-body">
      <!-- 贯穿分割线 1: 标题与单据摘要之间 -->
      <div class="fui-divider" role="separator"></div>

      <!-- ── 2. 单据摘要 (Receipt Summary) ── -->
      <div class="fui-section fui-receipt-section">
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
          </div>
          <div class="fui-receipt-calc">
            <span class="calc-price tnum">¥{{ Number(props.target.price || 0).toFixed(2) }}</span>
          </div>
        </div>
      </div>

      <!-- 贯穿分割线 2: 单据摘要与金额之间 -->
      <div class="fui-divider" role="separator"></div>

      <!-- ── 3. 实付金额录入与快捷抹零 (Amount Section) ── -->
      <div class="fui-section fui-amount-section">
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

        <!-- 提示信息 (固定高度，防止切换状态时拉伸弹窗) -->
        <div class="fui-amount-hint">
          <span v-if="props.exceeds" class="hint-warn">
            <FluentIcon name="warning" :size="13" />
            高于{{ props.isReturn ? '应退' : '应付' }} {{ formatCurrency(props.overage) }}
          </span>
          <span v-else-if="props.isReturn" class="hint-return">
            <FluentIcon name="info" :size="13" />
            退货请输入 0 或负数表示实际退款
          </span>
          <span v-else class="hint-tip">
            <FluentIcon name="keyboard" :size="13" />
            输入金额后可按 <kbd class="fui-kbd">Enter</kbd> 快速保存
          </span>
        </div>
      </div>

      <!-- 贯穿分割线 3: 金额与付款方式之间 -->
      <div class="fui-divider" role="separator"></div>

      <!-- ── 4. 结算账户 / 付款方式 (Payment Methods) ── -->
      <div class="fui-section fui-methods-section">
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
      </div>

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
          <FluentIcon name="calendar" :size="13" />
          <span class="tnum">{{ getTodayString() }}</span>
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
/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Payment Dialog (Divider + Filled Subtle Input Style)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
.fui-payment-dialog :deep(.p-dialog-header) {
  padding: 14px 20px 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-bottom: none !important;
}

.fui-payment-dialog :deep(.p-dialog-content) {
  padding: 0 20px 14px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  overflow-x: hidden !important;
}

.fui-payment-dialog :deep(.p-dialog-footer) {
  padding: 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}

/* ── 1. Header ── */
.fui-dialog-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.fui-header-badge {
  width: 36px;
  height: 36px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.fui-header-badge.is-return {
  background: var(--fui-status-danger-bg, #FDF3F3);
  color: var(--fui-status-danger-fg, #BC1010);
}

.fui-header-text {
  flex: 1;
  min-width: 0;
}

.fui-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--fui-text-1, #242424);
  line-height: 22px;
}

.fui-desc {
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  margin: 2px 0 0;
  line-height: 17px;
}

/* ── 弹窗主体布局 ── */
.fui-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0;
}

/* ── 贯穿分割线 (Edge-to-Edge) ── */
.fui-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 2px -20px;
  width: calc(100% + 40px);
  border: none;
  flex-shrink: 0;
}

/* ── 结构分区 ── */
.fui-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fui-req {
  color: var(--fui-status-danger-fg, #BC1010);
  font-weight: 700;
  margin-left: 2px;
}

/* ── 2. 单据摘要区域 ── */
.fui-receipt-section {
  gap: 6px;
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
  color: var(--fui-brand, #0F6CBD);
  flex-shrink: 0;
}

.code-label {
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  font-weight: 500;
}

.code-val {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--fui-text-1, #242424);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fui-receipt-qty {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--fui-text-1, #242424);
  flex-shrink: 0;
}
.fui-receipt-qty.is-return {
  color: var(--fui-status-danger-fg, #BC1010);
}

.fui-receipt-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--fui-text-3, #616161);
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
  font-weight: 500;
  color: var(--fui-text-2, #424242);
}

.spec-item {
  color: var(--fui-text-3, #616161);
}

.fui-receipt-calc {
  flex-shrink: 0;
}

.calc-price {
  font-size: 13px;
  font-weight: 650;
  color: var(--fui-text-1, #242424);
}

/* ── 3. 实付金额录入 ── */
.fui-amount-hd {
  height: 26px;
  min-height: 26px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.fui-amount-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-2, #424242);
  white-space: nowrap;
  flex-shrink: 0;
}

.fui-amount-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.due-display {
  font-size: 11.5px;
  height: 22px;
  line-height: 22px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: 2px;
  white-space: nowrap;
}
.due-label { color: var(--fui-text-3, #616161); }
.due-val { color: var(--fui-text-1, #242424); font-weight: 650; }

.fui-pill-btn {
  height: 22px;
  line-height: 20px;
  box-sizing: border-box;
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  font-size: 11px;
  font-weight: 500;
  color: var(--fui-text-2, #424242);
  padding: 0 7px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
  transition: all 80ms ease;
}
.fui-pill-btn:hover {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
  color: var(--fui-text-1, #242424);
}
.fui-pill-btn.primary {
  background: var(--fui-brand-subtle, #EBF3FC);
  border-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
}
.fui-pill-btn.primary:hover {
  background: #DEECF9;
}
.fui-pill-btn.warning {
  background: var(--fui-status-warning-bg, #FFF6EE);
  border-color: #F8C39B;
  color: var(--fui-status-warning-fg, #835B00);
}
.fui-pill-btn.warning:hover {
  filter: brightness(0.96);
}

/* ── Hero Amount Input (Filled Subtle Style) ── */
.fui-amount-input-box {
  display: flex;
  align-items: center;
  height: 42px;
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  padding: 0 12px;
  transition: all 80ms ease;
}

.fui-amount-input-box:hover {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
}

.fui-amount-input-box:focus-within {
  background: var(--fui-neutral-bg-1, #FFFFFF);
  border-color: var(--fui-brand, #0F6CBD);
  box-shadow: none;
}
.fui-amount-input-box.is-over:focus-within {
  border-color: var(--fui-status-warning-fg, #835B00);
}
.fui-amount-input-box.is-return:focus-within {
  border-color: var(--fui-status-danger-fg, #BC1010);
}

.fui-currency-prefix {
  font-size: 18px;
  font-weight: 600;
  color: var(--fui-text-3, #616161);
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
  font-size: 22px;
  font-weight: 700;
  color: var(--fui-text-1, #242424);
  font-family: inherit;
  padding: 0;
  text-align: left;
}

/* 固定提示行高度，避免高出应付金额提示出现时弹窗高度拉伸抖动 */
.fui-amount-hint {
  height: 18px;
  min-height: 18px;
  line-height: 18px;
  display: flex;
  align-items: center;
  font-size: 11.5px;
  overflow: hidden;
}
.hint-tip,
.hint-warn,
.hint-return {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  line-height: 18px;
  white-space: nowrap;
}
.hint-tip { color: var(--fui-text-3, #616161); }
.hint-warn { color: var(--fui-status-warning-fg, #835B00); font-weight: 550; }
.hint-return { color: var(--fui-status-success-fg, #0E700E); font-weight: 550; }

.fui-kbd {
  display: inline-block;
  padding: 0 4px;
  font-size: 10px;
  font-family: inherit;
  line-height: 14px;
  color: var(--fui-text-2, #424242);
  background: var(--fui-neutral-bg-4, #F0F0F0);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: 2px;
}

/* ── 4. 付款方式网格 ── */
.fui-methods-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}

.fui-methods-title {
  font-weight: 600;
  color: var(--fui-text-2, #424242);
}

.fui-methods-selected {
  font-size: 11.5px;
  color: var(--fui-text-3, #616161);
}
.fui-methods-selected strong {
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
}

.fui-methods-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.fui-method-item {
  height: 32px;
  padding: 0 8px;
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  color: var(--fui-text-2, #424242);
  transition: all 80ms ease;
  user-select: none;
  position: relative;
}

.fui-method-item:hover {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
  color: var(--fui-text-1, #242424);
}

.fui-method-item.is-selected {
  background: var(--fui-brand-subtle, #EBF3FC);
  border-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
}

.fui-method-icon {
  font-size: 14px;
  color: var(--fui-text-3, #616161);
  flex-shrink: 0;
}
.fui-method-item.is-selected .fui-method-icon {
  color: var(--fui-brand, #0F6CBD);
}

.fui-method-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fui-check-icon {
  font-size: 11px;
  color: var(--fui-brand, #0F6CBD);
  margin-left: auto;
  flex-shrink: 0;
}

.fui-methods-empty {
  font-size: 11.5px;
  color: var(--fui-text-3, #616161);
  text-align: center;
  padding: 10px;
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px dashed var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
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
  background: var(--fui-status-danger-bg, #FDF3F3);
  border: 1px solid var(--fui-status-danger-stroke, #F1BBBB);
  border-radius: var(--fui-radius-md, 4px);
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 11.5px;
}

/* ── 5. 底部操作栏 ── */
.fui-dialog-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.fui-footer-date {
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.fui-footer-date i {
  color: var(--fui-text-3, #616161);
  font-size: 13px;
}

.fui-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-btn-secondary {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 80ms ease;
}
.fui-btn-secondary:hover {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}

.fui-btn-primary {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  border: 1px solid transparent;
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand, #FFFFFF);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: background 80ms ease;
}
.fui-btn-primary:hover:not(:disabled) {
  background: var(--fui-brand-hover, #115EA3);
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
