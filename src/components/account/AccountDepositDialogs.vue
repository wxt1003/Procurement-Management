<script setup lang="ts">
import { computed } from 'vue'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import Dialog from 'primevue/dialog'
import DatePicker from 'primevue/datepicker'
import PaymentMethodPill from './PaymentMethodPill.vue'
import DepositStatusPill from './DepositStatusPill.vue'
import { DEPOSIT_STATUS_OPTIONS, normalizeDepositStatus } from '../../domain/accountPresentation'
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
</script>

<template>
  <!-- 主定金编辑/新增弹窗 (Frappe Books 风格 Form Dialog) -->
  <Dialog
    v-model:visible="depositDialogVisible"
    modal
    class="f-dialog f-dialog--deposit"
    :style="{ width: '520px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      header: { class: 'f-dialog-header' },
      content: { class: 'f-dialog-content' },
      footer: { class: 'f-dialog-footer' },
    }"
    @hide="handleDepositDialogHide"
  >
    <template #header>
      <div class="f-dialog-header-inner">
        <h2 class="f-dialog-title">{{ depositDialogTitle }}</h2>
      </div>
    </template>

    <div class="f-form">
      <!-- 卡片 1: 订单与结算信息 -->
      <section class="f-card" role="group" aria-label="订单与结算信息">
        <header class="f-card-header">
          <i class="ti ti-receipt"></i>
          <span>订单与结算信息</span>
        </header>

        <div class="f-card-body">
          <!-- Row 1: OrderNo & Amount -->
          <div class="f-row f-row--2">
            <div class="f-field">
              <label class="f-label" for="deposit-order-no">订单编号 <span class="req">*</span></label>
              <InputText
                id="deposit-order-no"
                v-model="depositForm.orderNo"
                placeholder="输入订单号"
                class="f-input"
                @keyup.enter="saveDepositDialog"
              />
            </div>
            <div class="f-field">
              <label class="f-label" for="deposit-amount">定金金额 <span class="req">*</span></label>
              <InputNumber
                inputId="deposit-amount"
                v-model="depositForm.depositAmount"
                mode="decimal"
                locale="zh-CN"
                :use-grouping="true"
                :min-fraction-digits="2"
                :max-fraction-digits="2"
                :min="0.01"
                :allow-empty="true"
                placeholder="0.00"
                class="f-input-number"
                @keyup.enter="saveDepositDialog"
              />
            </div>
          </div>

          <!-- Row 2: Payment & Status -->
          <div class="f-row f-row--2">
            <div class="f-field">
              <label class="f-label" for="deposit-payment-method">付款方式 <span class="req">*</span></label>
              <Select
                inputId="deposit-payment-method"
                v-model="depositForm.paymentMethod"
                :options="paymentOptions"
                option-label="label"
                option-value="value"
                placeholder="选择方式"
                class="f-select"
              >
                <template #value="{ value, placeholder }">
                  <PaymentMethodPill v-if="value" :method="value" />
                  <span v-else class="f-placeholder">{{ placeholder }}</span>
                </template>
                <template #option="{ option }">
                  <PaymentMethodPill :method="option.value" :label="option.label" option />
                </template>
              </Select>
            </div>
            <div class="f-field">
              <label class="f-label" for="deposit-status">核销状态 <span class="req">*</span></label>
              <Select
                inputId="deposit-status"
                v-model="depositForm.status"
                :options="DEPOSIT_STATUS_OPTIONS"
                option-label="label"
                option-value="value"
                placeholder="选择状态"
                :disabled="Boolean(depositTargetRow)"
                class="f-select"
              >
                <template #value="{ value }">
                  <DepositStatusPill :status="value" />
                </template>
                <template #option="{ option }">
                  <DepositStatusPill :status="option.value" :label="option.label" option />
                </template>
              </Select>
            </div>
          </div>

          <!-- Status Reason (only when changing status via 定金管理) -->
          <div v-if="!depositTargetRow && normalizeDepositStatus(depositForm.status) !== 'PENDING_DEDUCTION'" class="f-field">
            <label class="f-label" for="deposit-status-reason">状态变更原因 <span class="req">*</span></label>
            <InputText
              id="deposit-status-reason"
              v-model="depositForm.statusChangeReason"
              placeholder="填写变更说明"
              class="f-input"
              @keyup.enter="saveDepositDialog"
            />
          </div>
        </div>
      </section>

      <!-- 卡片 2: 客户与送货信息 -->
      <section class="f-card" role="group" aria-label="客户与送货信息">
        <header class="f-card-header">
          <i class="ti ti-user"></i>
          <span>客户与送货信息</span>
        </header>

        <div class="f-card-body">
          <!-- Row 1: Contact & Phone -->
          <div class="f-row f-row--2">
            <div class="f-field">
              <label class="f-label" for="deposit-contact">联系人 <span class="opt">选填</span></label>
              <InputText
                id="deposit-contact"
                v-model="depositForm.contact"
                placeholder="联系人姓名"
                class="f-input"
                @keyup.enter="saveDepositDialog"
              />
            </div>
            <div class="f-field">
              <label class="f-label" for="deposit-contact-phone">联系电话 <span class="opt">选填</span></label>
              <InputText
                id="deposit-contact-phone"
                v-model="depositForm.contactPhone"
                placeholder="手机号或固话"
                class="f-input"
                @keyup.enter="saveDepositDialog"
              />
            </div>
          </div>

          <!-- Row 2: Address (Full width) -->
          <div class="f-field">
            <label class="f-label" for="deposit-address">送货 / 项目地址 <span class="req">*</span></label>
            <InputText
              id="deposit-address"
              v-model="depositForm.address"
              placeholder="请输入项目名称或送货详细地址"
              class="f-input"
              @keyup.enter="saveDepositDialog"
            />
          </div>

          <!-- Row 3: Remark (Full width) -->
          <div class="f-field">
            <label class="f-label" for="deposit-remark">备注说明 <span class="opt">选填</span></label>
            <InputText
              id="deposit-remark"
              v-model="depositForm.remark"
              placeholder="填写定金相关的补充条款或备注"
              class="f-input"
              @keyup.enter="saveDepositDialog"
            />
          </div>
        </div>
      </section>
    </div>

    <template #footer>
      <div class="f-dialog-footer-layout">
        <!-- Datepicker seamlessly integrated on the left -->
        <div class="f-footer-date-wrap" title="点击选择或修改单据日期" aria-label="单据日期">
          <i class="ti ti-calendar f-footer-date-icon"></i>
          <DatePicker
            inputId="deposit-doc-date"
            v-model="depositDateModel"
            date-format="yy-mm-dd"
            placeholder="YYYY-MM-DD"
            class="f-footer-datepicker"
            :disabled="Boolean(depositTargetRow)"
          />
        </div>

        <div class="f-dialog-actions">
          <button
            type="button"
            class="f-btn f-btn--secondary"
            @click="depositDialogVisible = false"
          >
            取消
          </button>
          <button
            type="button"
            class="f-btn f-btn--primary"
            :disabled="depositSaving"
            @click="saveDepositDialog"
          >
            <i v-if="depositSaving" class="ti ti-loader-2 f-spinner"></i>
            <span>{{ depositSaving ? '保存中...' : '保存定金' }}</span>
          </button>
        </div>
      </div>
    </template>
  </Dialog>

  <!-- 定金状态变更原因弹窗 (Frappe Books 风格 400px Confirm Dialog) -->
  <Dialog
    v-model:visible="depositStatusReasonVisible"
    modal
    class="f-dialog f-dialog--reason"
    :style="{ width: '400px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :closable="!depositStatusReasonSaving"
    :close-on-escape="!depositStatusReasonSaving"
    :pt="{
      header: { class: 'f-dialog-header' },
      content: { class: 'f-dialog-content' },
      footer: { class: 'f-dialog-footer' },
    }"
    @hide="handleDepositStatusReasonHide"
  >
    <template #header>
      <div class="f-dialog-header-inner">
        <h2 class="f-dialog-title">填写状态变更原因</h2>
      </div>
    </template>

    <div class="f-form">
      <div class="f-reason-target">
        <div class="f-reason-row">
          <span class="f-reason-lbl">订单号</span>
          <strong class="f-reason-val">{{ depositStatusChangeTarget?.record.orderNo || '-' }}</strong>
        </div>
        <div class="f-reason-flow">
          <DepositStatusPill :status="depositStatusChangeTarget?.record.status" />
          <i class="ti ti-arrow-right f-reason-arrow"></i>
          <DepositStatusPill :status="depositStatusChangeTarget?.status" />
        </div>
      </div>

      <div class="f-field">
        <label class="f-label" for="deposit-reason-input">变更原因 <span class="req">*</span></label>
        <InputText
          id="deposit-reason-input"
          v-model="depositStatusReason"
          autofocus
          placeholder="例如：线下已完成抵扣，补录状态"
          class="f-input"
          @keydown.enter.prevent="confirmDepositStatusChange"
        />
      </div>
    </div>

    <template #footer>
      <div class="f-dialog-actions">
        <button
          type="button"
          class="f-btn f-btn--secondary"
          :disabled="depositStatusReasonSaving"
          @click="depositStatusReasonVisible = false"
        >
          取消
        </button>
        <button
          type="button"
          class="f-btn f-btn--primary"
          :disabled="depositStatusReasonSaving || !depositStatusReason.trim()"
          @click="confirmDepositStatusChange"
        >
          <i v-if="depositStatusReasonSaving" class="ti ti-loader-2 f-spinner"></i>
          <span>{{ depositStatusReasonSaving ? '提交中...' : '确认变更' }}</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ── Fluent 2 Dialog Base & PrimeVue Overrides ── */
:global(.f-dialog) {
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2) !important;
  border-radius: var(--fui-radius-lg) !important;
  box-shadow: var(--fui-shadow-dialog) !important;
  background: var(--fui-neutral-bg-1) !important;
}

:global(.p-dialog-mask) {
  background-color: var(--fui-dialog-overlay, rgba(0, 0, 0, 0.32)) !important;
}

:global(.f-dialog-header) {
  padding: 14px 20px 12px !important;
  border-bottom: 1px solid var(--fui-stroke-2) !important;
  background: var(--fui-neutral-bg-1) !important;
  position: relative;
}

:global(.f-dialog-header .p-dialog-header-actions) {
  position: absolute;
  right: 16px;
  top: 12px;
}

:global(.f-dialog .p-dialog-header-actions .p-button),
:global(.f-dialog .p-dialog-close-button),
:global(.f-dialog .p-dialog-header-icon) {
  width: 28px !important;
  height: 28px !important;
  min-width: 28px !important;
  border: 1px solid transparent !important;
  border-radius: var(--fui-radius-md) !important;
  outline: none !important;
  background: transparent !important;
  color: var(--fui-text-3) !important;
  box-shadow: none !important;
  transition: all 0.12s ease !important;
}

:global(.f-dialog .p-dialog-header-actions .p-button:hover),
:global(.f-dialog .p-dialog-close-button:hover),
:global(.f-dialog .p-dialog-header-icon:hover) {
  background: var(--fui-neutral-hover) !important;
  color: var(--fui-text-1) !important;
}

:global(.f-dialog .p-dialog-close-button:focus-visible) {
  outline: 2px solid var(--fui-stroke-focus-1, #000000) !important;
  outline-offset: 1px !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

:global(.f-dialog-content) {
  padding: 16px 20px !important;
  background: var(--fui-neutral-bg-3) !important;
  overflow-y: auto;
}

:global(.f-dialog-footer) {
  padding: 12px 20px !important;
  border-top: 1px solid var(--fui-stroke-2) !important;
  background: var(--fui-neutral-bg-1) !important;
}

/* ── Header Typography ── */
.f-dialog-header-inner {
  display: flex;
  align-items: center;
  min-width: 0;
}

.f-dialog-title {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
}

/* ── Form Layout & Cards ── */
.f-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.f-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.f-card-header {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-1);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.25;
}

.f-card-header i {
  color: var(--fui-brand);
  font-size: 14px;
}

.f-card-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.f-row {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
}

.f-row--2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.f-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.f-label {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}

.f-label .req {
  color: var(--fui-status-danger-fg);
  font-size: 12px;
  font-weight: 600;
}

.f-label .opt {
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 400;
}

/* ── Input Controls (Fluent 2 32px Standard: identical 13px font size across value & placeholder) ── */
:deep(.f-input) {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
}

:deep(.f-input:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.f-input:focus) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.f-input::placeholder) {
  color: var(--fui-text-3) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

/* ── Select Component ── */
:deep(.f-select.p-select) {
  width: 100%;
  height: 32px;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
}

:deep(.f-select.p-select:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.f-select.p-select:focus-within),
:deep(.f-select.p-select.p-focus) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.f-select .p-select-label) {
  height: 100%;
  padding: 0 0 0 9px;
  display: flex;
  align-items: center;
  color: var(--fui-text-1);
  font-size: 13px !important;
  font-weight: 400;
}

:deep(.f-select .p-select-dropdown) {
  width: 26px;
  color: var(--fui-text-3);
}

.f-placeholder {
  color: var(--fui-text-3);
  font-size: 13px;
  font-weight: 400;
}

/* ── InputNumber Component ── */
:deep(.f-input-number.p-inputnumber) {
  width: 100%;
  height: 32px;
}

:deep(.f-input-number .p-inputnumber-input) {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  font-family: var(--fui-font-number) !important;
  font-weight: 600 !important;
  font-variant-numeric: tabular-nums !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
}

:deep(.f-input-number .p-inputnumber-input:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.f-input-number .p-inputnumber-input:focus) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.f-input-number .p-inputnumber-input::placeholder) {
  color: var(--fui-text-3) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

/* ── Footer Actions & DatePicker ── */
.f-dialog-footer-layout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}

.f-footer-date-wrap {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  transition: all 0.12s ease;
  cursor: pointer;
}

.f-footer-date-wrap:hover {
  background: var(--fui-neutral-hover);
  border-color: var(--fui-text-3);
}

.f-footer-date-wrap:focus-within {
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand);
  box-shadow: none;
}

.f-footer-date-icon {
  color: var(--fui-text-3);
  font-size: 14px;
  flex-shrink: 0;
  pointer-events: none;
}

:deep(.f-footer-datepicker.p-datepicker) {
  width: 90px;
  height: 26px;
  border: none !important;
  background: transparent !important;
  box-shadow: none !important;
  display: inline-flex;
}

:deep(.f-footer-datepicker .p-inputtext) {
  width: 90px !important;
  height: 26px !important;
  padding: 0 !important;
  border: none !important;
  background: transparent !important;
  color: var(--fui-text-1) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  font-family: var(--fui-font-number) !important;
  font-variant-numeric: tabular-nums !important;
  cursor: pointer !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.f-footer-datepicker .p-inputtext:focus) {
  color: var(--fui-brand) !important;
}

:deep(.f-footer-datepicker .p-inputtext::placeholder) {
  color: var(--fui-text-3) !important;
  font-size: 12px !important;
}

.f-dialog-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.f-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  outline: none;
  transition: all 0.12s ease;
  user-select: none;
  font-family: inherit;
}

.f-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #000000);
  outline-offset: 1px;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

.f-btn--secondary {
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
}

.f-btn--secondary:hover:not(:disabled) {
  background: var(--fui-neutral-hover);
  border-color: var(--fui-text-3);
}

.f-btn--primary {
  border: 1px solid var(--fui-brand);
  background: var(--fui-brand);
  color: var(--fui-on-brand, #FFFFFF);
}

.f-btn--primary:hover:not(:disabled) {
  background: var(--fui-brand-hover);
  border-color: var(--fui-brand-hover);
}

.f-btn--primary:active:not(:disabled) {
  background: var(--fui-brand-pressed);
  border-color: var(--fui-brand-pressed);
}

.f-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.f-spinner {
  font-size: 14px;
  animation: f-spin 0.8s linear infinite;
}

@keyframes f-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* ── Reason Target Card ── */
.f-reason-target {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.f-reason-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.f-reason-lbl {
  color: var(--fui-text-3);
  font-size: 12px;
}

.f-reason-val {
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.f-reason-flow {
  display: flex;
  align-items: center;
  gap: 6px;
}

.f-reason-arrow {
  color: var(--fui-text-3);
  font-size: 12px;
}

@media (prefers-reduced-motion: reduce) {
  .f-dialog,
  .f-spinner,
  .f-btn {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}

@media (max-width: 520px) {
  .f-row--2 {
    grid-template-columns: 1fr;
  }
}
</style>
