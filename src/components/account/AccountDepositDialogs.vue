<script setup lang="ts">
import { computed } from 'vue'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Dialog from 'primevue/dialog'
import DatePicker from 'primevue/datepicker'
import {
  paymentMethodIcon,
  paymentMethodPillStyle,
} from '../../domain/accountPresentation'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'

const {
  depositDialogVisible,
  depositSaving,
  depositStatusReasonVisible,
  depositStatusReasonSaving,
  depositStatusReason,
  depositStatusChangeTarget,
  depositForm,
  depositTargetRow,
  paymentOptions,
  depositDialogTitle,
  saveDepositDialog,
  confirmDepositStatusChange,
  handleDepositStatusReasonHide,
  handleDepositDialogHide,
} = useAccountWorkspace()

// 编辑的定金用的方式后来被停用了：补一个胶囊，仍显示成选中
const depositPaymentOptions = computed(() => {
  const current = depositForm.value.paymentMethod
  return current && !paymentOptions.value.some(opt => opt.value === current)
    ? [...paymentOptions.value, { label: current, value: current }]
    : paymentOptions.value
})

const depositDateModel = computed<Date | null>({
  get() {
    const raw: unknown = depositForm.value.date
    if (!raw) return null
    if (raw instanceof Date) return raw
    const parts = String(raw).split('-')
    if (parts.length === 3) {
      const y = Number(parts[0])
      const m = Number(parts[1]) - 1
      const d = Number(parts[2])
      if (!Number.isNaN(y) && !Number.isNaN(m) && !Number.isNaN(d)) {
        return new Date(y, m, d)
      }
    }
    const parsed = new Date(String(raw))
    return Number.isNaN(parsed.getTime()) ? null : parsed
  },
  set(val: Date | string | null) {
    if (!val) {
      depositForm.value.date = ''
      return
    }
    if (typeof val === 'string') {
      depositForm.value.date = val
      return
    }
    const y = val.getFullYear()
    const m = String(val.getMonth() + 1).padStart(2, '0')
    const d = String(val.getDate()).padStart(2, '0')
    depositForm.value.date = `${y}-${m}-${d}`
  },
})

const quickReasonPills = computed(() => {
  const target = depositStatusChangeTarget.value?.status
  if (target === 'DEDUCTED') {
    return ['已抵扣完成', '尾款合并扣减', '现场提货核销']
  }
  if (target === 'REFUNDED') {
    return ['客户取消订单', '商品缺货退款', '协商一致退定金']
  }
  return ['状态调整', '已核销']
})

function applyQuickReason(text: string) {
  depositStatusReason.value = text
}
</script>

<template>
  <!-- ── 1. 主定金新增/编辑弹窗 (Fluent 2 Cardless Flat Modal - 480px) ── -->
  <Dialog
    v-model:visible="depositDialogVisible"
    modal
    class="fui-deposit-dialog"
    :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="!depositSaving"
    :closable="!depositSaving"
    @hide="handleDepositDialogHide"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="f-header">
        <div class="f-header-text">
          <div class="f-title">{{ depositDialogTitle }}</div>
          <p class="f-desc">维护订单定金金额、付款方式及送货信息</p>
        </div>
      </div>
    </template>

    <!-- ── Body ── -->
    <div class="f-body">
      <!-- 贯穿分割线 1: 标题与第一组之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 1: 订单与结算信息 ── -->
      <div class="f-section">
        <!-- Row 1: OrderNo & Amount -->
        <div class="f-row-2col">
          <div class="f-field">
            <label class="f-label" for="deposit-order-no">订单编号 <span class="f-req">*</span></label>
            <InputText
              id="deposit-order-no"
              v-model="depositForm.orderNo"
              class="f-input"
              autofocus
              @keyup.enter="saveDepositDialog"
            />
          </div>

          <div class="f-field">
            <label class="f-label" for="deposit-amount">定金金额 <span class="f-req">*</span></label>
            <InputNumber
              inputId="deposit-amount"
              v-model="depositForm.depositAmount"
              mode="currency"
              currency="CNY"
              locale="zh-CN"
              :min="0.01"
              :max-fraction-digits="2"
              class="f-input"
              @keyup.enter="saveDepositDialog"
            />
          </div>
        </div>

        <!-- Row 2: 付款方式 (Flat Radio Chips) -->
        <div class="f-field">
          <label class="f-label">付款方式 <span class="f-req">*</span></label>
          <div class="f-payment-chips" role="radiogroup" aria-label="付款方式">
            <button
              v-for="opt in depositPaymentOptions"
              :key="opt.value"
              type="button"
              role="radio"
              :aria-checked="depositForm.paymentMethod === opt.value"
              class="f-payment-chip"
              :class="{ 'is-selected': depositForm.paymentMethod === opt.value }"
              :style="paymentMethodPillStyle(opt.value)"
              @click="depositForm.paymentMethod = opt.value"
            >
              <FluentIcon
                :name="paymentMethodIcon(opt.value)"
                :size="13"
                class="f-payment-icon"
                style="color: var(--method-pill-icon) !important;"
              />
              <span class="f-payment-name">{{ opt.label }}</span>
              <FluentIcon v-if="depositForm.paymentMethod === opt.value" name="checkmark" :size="12" class="f-payment-check" />
            </button>
          </div>
        </div>
      </div>

      <!-- 贯穿分割线 2: 结算与送货信息之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 2: 客户与送货信息 ── -->
      <div class="f-section">
        <!-- Row 1: Contact & Phone -->
        <div class="f-row-2col">
          <div class="f-field">
            <label class="f-label" for="deposit-contact">联系人</label>
            <InputText
              id="deposit-contact"
              v-model="depositForm.contact"
              class="f-input"
              @keyup.enter="saveDepositDialog"
            />
          </div>

          <div class="f-field">
            <label class="f-label" for="deposit-contact-phone">联系电话</label>
            <InputText
              id="deposit-contact-phone"
              v-model="depositForm.contactPhone"
              class="f-input"
              @keyup.enter="saveDepositDialog"
            />
          </div>
        </div>

        <!-- Row 2: 送货 / 项目地址 -->
        <div class="f-field">
          <label class="f-label" for="deposit-address">送货 / 项目地址 <span class="f-req">*</span></label>
          <InputText
            id="deposit-address"
            v-model="depositForm.address"
            class="f-input"
            @keyup.enter="saveDepositDialog"
          />
        </div>

        <!-- Row 3: 备注说明 -->
        <div class="f-field">
          <label class="f-label" for="deposit-remark">备注说明</label>
          <InputText
            id="deposit-remark"
            v-model="depositForm.remark"
            class="f-input"
            @keyup.enter="saveDepositDialog"
          />
        </div>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="f-footer-layout">
        <!-- Datepicker integrated cleanly on the left -->
        <label
          for="deposit-doc-date"
          class="f-footer-date-wrap"
          :class="{ 'is-disabled': Boolean(depositTargetRow) }"
          title="单据日期"
        >
          <FluentIcon name="calendar" :size="13" class="f-footer-date-icon" />
          <DatePicker
            inputId="deposit-doc-date"
            v-model="depositDateModel"
            date-format="yy-mm-dd"
            class="f-footer-datepicker"
            :disabled="Boolean(depositTargetRow)"
          />
        </label>

        <div class="f-footer-actions">
          <button
            type="button"
            class="f-btn f-btn-sec"
            :disabled="depositSaving"
            @click="depositDialogVisible = false"
          >
            取消
          </button>
          <button
            type="button"
            class="f-btn f-btn-pri"
            :disabled="depositSaving"
            @click="saveDepositDialog"
          >
            <FluentIcon v-if="depositSaving" name="sync" :size="14" class="f-spin" />
            <FluentIcon v-else name="checkmark-circle" :size="14" />
            <span>{{ depositSaving ? '保存中...' : '保存定金' }}</span>
          </button>
        </div>
      </div>
    </template>
  </Dialog>

  <!-- ── 2. 定金状态变更原因弹窗 (Fluent 2 Cardless Flat Modal - 420px) ── -->
  <Dialog
    v-model:visible="depositStatusReasonVisible"
    modal
    class="fui-reason-dialog"
    :style="{ width: '420px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :closable="!depositStatusReasonSaving"
    :close-on-escape="!depositStatusReasonSaving"
    @hide="handleDepositStatusReasonHide"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="f-header">
        <div class="f-header-text">
          <div class="f-title">填写状态变更原因</div>
          <p class="f-desc">定金状态流转记录</p>
        </div>
      </div>
    </template>

    <!-- ── Body ── -->
    <div class="f-body">
      <!-- 贯穿分割线: 标题与原因输入之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── 变更原因输入 ── -->
      <div class="f-section">
        <div class="f-field">
          <div class="f-field-hd">
            <label class="f-label" for="deposit-reason-input">
              变更原因
              <span class="f-req">*</span>
            </label>

            <!-- 快捷预设短语胶囊 -->
            <div class="f-quick-pills" role="toolbar" aria-label="快捷填入说明">
              <button
                v-for="pill in quickReasonPills"
                :key="pill"
                type="button"
                class="f-quick-pill-btn"
                :class="{ 'is-active': depositStatusReason === pill }"
                @click="applyQuickReason(pill)"
              >
                {{ pill }}
              </button>
            </div>
          </div>

          <InputText
            id="deposit-reason-input"
            v-model="depositStatusReason"
            autofocus
            class="f-input"
            @keydown.enter.prevent="confirmDepositStatusChange"
          />
        </div>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="f-footer-actions f-footer-actions--end">
        <button
          type="button"
          class="f-btn f-btn-sec"
          :disabled="depositStatusReasonSaving"
          @click="depositStatusReasonVisible = false"
        >
          取消
        </button>
        <button
          type="button"
          class="f-btn f-btn-pri"
          :disabled="depositStatusReasonSaving || !depositStatusReason.trim()"
          @click="confirmDepositStatusChange"
        >
          <FluentIcon v-if="depositStatusReasonSaving" name="sync" :size="14" class="f-spin" />
          <FluentIcon v-else name="checkmark-circle" :size="14" />
          <span>{{ depositStatusReasonSaving ? '提交中...' : '确认变更' }}</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Deposit Dialogs (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
/* ── 1. Header ── */
.f-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.f-header-text {
  flex: 1;
  min-width: 0;
}

.f-title {
  font-size: var(--fui-fs-lg);
  font-weight: 650;
  color: var(--fui-text-1, #242424);
  line-height: 22px;
}

.f-desc {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  margin: 2px 0 0;
  line-height: 17px;
}

/* ── 2. Body & Sections ── */
.f-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0;
}

/* ── 贯穿分割线 (Edge-to-Edge) ── */
.f-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 2px -20px;
  width: calc(100% + 40px);
  border: none;
  flex-shrink: 0;
}

.f-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.f-row-2col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  align-items: start;
}

.f-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.f-field-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 22px;
}

.f-label {
  display: flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-text-2, #424242);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 16px;
}

.f-req {
  color: var(--fui-danger-fg, #BC1010);
  font-weight: 700;
  margin-left: 1px;
}

/* ── 快捷原因胶囊按钮组 ── */
.f-quick-pills {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.f-quick-pill-btn {
  height: 20px;
  padding: 0 6px;
  border-radius: var(--fui-radius-sm, 2px);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  color: var(--fui-text-3, #616161);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  cursor: pointer;
  transition: all 80ms ease;
  user-select: none;
}

.f-quick-pill-btn:hover {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
  color: var(--fui-text-1, #242424);
}

.f-quick-pill-btn.is-active {
  background: var(--fui-brand-subtle, #EBF3FC);
  border-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
}

/* ── 3. Filled Subtle Input Controls ── */
.f-input {
  width: 100%;
}

/* ── 4. 付款方式选择组 (Payment Chips - Unified Subtle / Brand Focus) ── */
.f-payment-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  width: 100%;
}

.f-payment-chip {
  flex: 1 1 calc(25% - 6px);
  min-width: 84px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  color: var(--fui-text-2, #424242);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  cursor: pointer;
  transition: all 80ms ease;
  user-select: none;
  white-space: nowrap;
  box-sizing: border-box;
}

.f-payment-chip:hover:not(:disabled) {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
  color: var(--fui-text-1, #242424);
}

.f-payment-chip.is-selected {
  background: var(--fui-brand-subtle, #EBF3FC) !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  color: var(--fui-brand, #0F6CBD) !important;
  font-weight: 600;
}

.f-payment-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.f-payment-icon,
.f-payment-check {
  color: var(--fui-brand, #0F6CBD);
  margin-left: 2px;
  flex-shrink: 0;
}

/* ── 5. Footer 布局 ── */
.f-footer-layout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.f-footer-date-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  cursor: pointer;
  border-radius: var(--fui-radius-md, 4px);
  padding: 0 4px;
  transition: all 120ms ease;
  user-select: none;
}

.f-footer-date-wrap:hover:not(.is-disabled) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  color: var(--fui-text-1, #242424);
}

.f-footer-date-wrap:hover:not(.is-disabled) .f-footer-date-icon {
  color: var(--fui-brand, #0F6CBD);
}

.f-footer-date-wrap.is-disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.f-footer-date-icon {
  color: var(--fui-text-3, #616161);
  transition: color 120ms ease;
  flex-shrink: 0;
}

/* ── 去掉日历控件底色和边框，使其与弹窗 footer 融为一体 ── */
:deep(.f-footer-datepicker),
:deep(.f-footer-datepicker .p-inputtext) {
  background: transparent;
  border: 0;
  box-shadow: none;
  outline: none;
}

:deep(.f-footer-datepicker .p-inputtext) {
  width: 88px;
  height: 28px;
  line-height: 28px;
  padding: 0 2px;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  font-family: var(--fui-font-number, inherit);
  font-variant-numeric: tabular-nums;
  color: var(--fui-text-2, #424242);
  cursor: pointer;
}

:deep(.f-footer-datepicker .p-inputtext:hover),
:deep(.f-footer-datepicker .p-inputtext:focus),
:deep(.f-footer-datepicker .p-inputtext:focus-visible) {
  background: transparent;
  border: 0;
  box-shadow: none;
  outline: none;
  color: var(--fui-text-1, #242424) !important;
}

:deep(.f-footer-datepicker .p-inputtext:disabled) {
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  cursor: not-allowed !important;
  color: var(--fui-text-disabled, #A6A6A6) !important;
}

.f-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.f-footer-actions--end {
  width: 100%;
  justify-content: flex-end;
}

/* ── 7. Buttons ── */
.f-btn {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  font: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 80ms ease;
  user-select: none;
}

.f-btn-sec {
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
}
.f-btn-sec:hover:not(:disabled) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}

.f-btn-pri {
  border: 1px solid transparent;
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand, #FFFFFF);
}
.f-btn-pri:hover:not(:disabled) {
  background: var(--fui-brand-hover, #115EA3);
}
.f-btn-pri:disabled,
.f-btn-sec:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.f-spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  100% { transform: rotate(360deg); }
}
</style>
