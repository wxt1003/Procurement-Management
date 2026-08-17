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
      <section class="f-card">
        <header class="f-card-header">
          <i class="ti ti-receipt"></i>
          <span>订单与结算信息</span>
        </header>

        <div class="f-card-body">
          <!-- Row 1: OrderNo & Amount -->
          <div class="f-row f-row--2">
            <div class="f-field">
              <label class="f-label">订单编号 <span class="req">*</span></label>
              <InputText v-model="depositForm.orderNo" placeholder="输入订单号" class="f-input" />
            </div>
            <div class="f-field">
              <label class="f-label">定金金额 <span class="req">*</span></label>
              <InputNumber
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
              />
            </div>
          </div>

          <!-- Row 2: Payment & Status -->
          <div class="f-row f-row--2">
            <div class="f-field">
              <label class="f-label">付款方式 <span class="req">*</span></label>
              <Select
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
              <label class="f-label">核销状态 <span class="req">*</span></label>
              <Select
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

          <!-- Status Reason (if changed) -->
          <div v-if="normalizeDepositStatus(depositForm.status) !== 'PENDING_DEDUCTION'" class="f-field">
            <label class="f-label">状态变更原因 <span class="req">*</span></label>
            <InputText v-model="depositForm.statusChangeReason" placeholder="填写变更说明" class="f-input" />
          </div>
        </div>
      </section>

      <!-- 卡片 2: 客户与送货信息 -->
      <section class="f-card">
        <header class="f-card-header">
          <i class="ti ti-user"></i>
          <span>客户与送货信息</span>
        </header>

        <div class="f-card-body">
          <!-- Row 1: Contact & Phone -->
          <div class="f-row f-row--2">
            <div class="f-field">
              <label class="f-label">联系人 <span class="opt">选填</span></label>
              <InputText v-model="depositForm.contact" placeholder="联系人姓名" class="f-input" />
            </div>
            <div class="f-field">
              <label class="f-label">联系电话 <span class="opt">选填</span></label>
              <InputText v-model="depositForm.contactPhone" placeholder="手机号或固话" class="f-input" />
            </div>
          </div>

          <!-- Row 2: Address (Full width) -->
          <div class="f-field">
            <label class="f-label">送货 / 项目地址 <span class="req">*</span></label>
            <InputText v-model="depositForm.address" placeholder="请输入项目名称或送货详细地址" class="f-input" />
          </div>

          <!-- Row 3: Remark (Full width) -->
          <div class="f-field">
            <label class="f-label">备注说明 <span class="opt">选填</span></label>
            <InputText v-model="depositForm.remark" placeholder="填写定金相关的补充条款或备注" class="f-input" />
          </div>
        </div>
      </section>
    </div>

    <template #footer>
      <div class="f-dialog-footer-layout">
        <!-- Datepicker seamlessly integrated on the left -->
        <div class="f-footer-date-wrap" title="点击选择或修改单据日期">
          <i class="ti ti-calendar f-footer-date-icon"></i>
          <DatePicker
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
        <label class="f-label">变更原因 <span class="req">*</span></label>
        <InputText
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
/* ── Frappe Books Dialog Base & PrimeVue Overrides ── */
:global(.f-dialog) {
  overflow: hidden;
  border: 1px solid #E5E7EB !important;
  border-radius: 8px !important;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.14) !important;
  background: #FFFFFF !important;
}

/* No backdrop-filter: the dialog is a child of the mask, so a compositing
   layer here degrades dialog text antialiasing. */
:global(.p-dialog-mask) {
  background-color: rgba(17, 24, 39, 0.28) !important;
}

:global(.f-dialog-header) {
  padding: 16px 20px 14px !important;
  border-bottom: 1px solid #E5E7EB !important;
  background: #FFFFFF !important;
  position: relative;
}

:global(.f-dialog-header .p-dialog-header-actions) {
  position: absolute;
  right: 16px;
  top: 14px;
}

:global(.f-dialog .p-dialog-header-actions .p-button),
:global(.f-dialog .p-dialog-close-button),
:global(.f-dialog .p-dialog-header-icon) {
  width: 28px !important;
  height: 28px !important;
  min-width: 28px !important;
  border: 1px solid transparent !important;
  border-radius: 6px !important;
  outline: none !important;
  background: transparent !important;
  color: #6B7280 !important;
  box-shadow: none !important;
  transition: all 0.12s ease !important;
}

:global(.f-dialog .p-dialog-header-actions .p-button:hover),
:global(.f-dialog .p-dialog-close-button:hover),
:global(.f-dialog .p-dialog-header-icon:hover) {
  background: #F3F4F6 !important;
  color: #111827 !important;
  border-radius: 6px !important;
}

:global(.f-dialog-content) {
  padding: 16px 20px !important;
  background: #FFFFFF !important;
  overflow-y: auto;
}

:global(.f-dialog-footer) {
  padding: 12px 20px 14px !important;
  border-top: 1px solid #E5E7EB !important;
  background: #FFFFFF !important;
}

/* ── Header Typography ── */
.f-dialog-header-inner {
  display: flex;
  align-items: center;
  min-width: 0;
}

.f-dialog-title {
  margin: 0;
  color: #111827;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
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
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  background: #FFFFFF;
}

.f-card-header {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #111827;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.25;
}

.f-card-header i {
  color: #6B7280;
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
  color: #374151;
  font-size: 12px;
  font-weight: 400;
  line-height: 16px;
}

.f-label .req {
  color: #DC2626;
  font-size: 12px;
  font-weight: 600;
}

.f-label .opt {
  color: #9CA3AF;
  font-size: 12px;
  font-weight: 400;
}

/* ── Input Controls ── */
:deep(.f-input) {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 1px solid #D1D5DB !important;
  border-radius: 5px !important;
  background: #FFFFFF !important;
  color: #111827;
  font-size: 13px;
  box-shadow: none !important;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

:deep(.f-input:hover) {
  border-color: #9CA3AF !important;
}

:deep(.f-input:focus) {
  border-color: #6B7280 !important;
  box-shadow: 0 0 0 2px rgba(107, 114, 128, 0.15) !important;
  outline: none;
}

:deep(.f-input::placeholder) {
  color: #9CA3AF;
  font-size: 13px;
}

/* ── Select Component ── */
:deep(.f-select.p-select) {
  width: 100%;
  height: 32px;
  border: 1px solid #D1D5DB !important;
  border-radius: 5px !important;
  background: #FFFFFF !important;
  box-shadow: none !important;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

:deep(.f-select.p-select:hover) {
  border-color: #9CA3AF !important;
}

:deep(.f-select.p-select:focus-within),
:deep(.f-select.p-select.p-focus) {
  border-color: #6B7280 !important;
  box-shadow: 0 0 0 2px rgba(107, 114, 128, 0.15) !important;
  outline: none;
}

:deep(.f-select .p-select-label) {
  height: 100%;
  padding: 0 0 0 9px;
  display: flex;
  align-items: center;
  color: #111827;
  font-size: 13px;
}

:deep(.f-select .p-select-dropdown) {
  width: 26px;
  color: #6B7280;
}

.f-placeholder {
  color: #9CA3AF;
  font-size: 13px;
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
  border: 1px solid #D1D5DB !important;
  border-radius: 5px !important;
  background: #FFFFFF !important;
  color: #111827;
  font-size: 13px;
  font-family: var(--font-mono, monospace);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  box-shadow: none !important;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

:deep(.f-input-number .p-inputnumber-input:hover) {
  border-color: #9CA3AF !important;
}

:deep(.f-input-number .p-inputnumber-input:focus) {
  border-color: #6B7280 !important;
  box-shadow: 0 0 0 2px rgba(107, 114, 128, 0.15) !important;
  outline: none;
}

:deep(.f-input-number .p-inputnumber-input::placeholder) {
  color: #9CA3AF;
  font-size: 13px;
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
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  transition: all 0.12s ease;
  cursor: pointer;
}

.f-footer-date-wrap:hover {
  background: #F3F4F6;
  border-color: #E5E7EB;
}

.f-footer-date-wrap:focus-within {
  background: #FFFFFF;
  border-color: #6B7280;
  box-shadow: 0 0 0 2px rgba(107, 114, 128, 0.15);
}

.f-footer-date-icon {
  color: #6B7280;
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
  color: #374151 !important;
  font-size: 13px !important;
  font-family: var(--font-mono, monospace) !important;
  font-variant-numeric: tabular-nums !important;
  cursor: pointer !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.f-footer-datepicker .p-inputtext:focus) {
  color: #111827 !important;
}

:deep(.f-footer-datepicker .p-inputtext::placeholder) {
  color: #9CA3AF !important;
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
  border-radius: 6px;
  font-size: 13px;
  font-weight: 400;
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

.f-btn--secondary {
  border: 1px solid transparent;
  background: #F3F4F6;
  color: #374151;
}

.f-btn--secondary:hover:not(:disabled) {
  background: #E5E7EB;
  color: #111827;
}

.f-btn--primary {
  border: 1px solid #0F172A;
  background: #0F172A;
  color: #FFFFFF;
}

.f-btn--primary:hover:not(:disabled) {
  background: #020617;
  border-color: #020617;
}

.f-btn--primary:active:not(:disabled) {
  background: #000000;
  border-color: #000000;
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
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  background: #F9FAFB;
}

.f-reason-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.f-reason-lbl {
  color: #6B7280;
}

.f-reason-val {
  color: #111827;
  font-family: var(--font-mono, monospace);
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
  color: #9CA3AF;
  font-size: 12px;
}

@media (max-width: 520px) {
  .f-row--2 {
    grid-template-columns: 1fr;
  }
}
</style>
