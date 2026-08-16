<script setup lang="ts">
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import Dialog from 'primevue/dialog'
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
</script>

<template>
  <!-- 主定金编辑/新增弹窗 -->
  <Dialog
    v-model:visible="depositDialogVisible"
    modal
    class="ad-dialog"
    :style="{ width: '640px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      header: { class: 'ad-dlg-header' },
      content: { class: 'ad-dlg-content' },
      footer: { class: 'ad-dlg-footer' },
    }"
    @hide="handleDepositDialogHide"
  >
    <template #header>
      <div class="ad-header">
        <span class="ad-header-icon">
          <i class="ti ti-receipt"></i>
        </span>
        <div class="ad-header-text">
          <span class="ad-header-title">{{ depositDialogTitle }}</span>
          <span class="ad-header-sub">记录与更新客户定金抵扣资料，支持同步联动财务账本</span>
        </div>
      </div>
    </template>

    <div class="ad-body">
      <!-- 收款与订单信息 -->
      <section class="ad-section">
        <header class="ad-section-hd">
          <span class="ad-section-title"><i class="ti ti-receipt"></i>收款与订单信息</span>
          <span class="ad-section-aside">单据日期、订单编号、定金金额与结算状态</span>
        </header>

        <div class="field-grid-3">
          <div class="field">
            <label class="lbl"><span>单据日期 <span class="req">*</span></span></label>
            <div class="ad-input-wrap">
              <i class="ti ti-calendar"></i>
              <InputText v-model="depositForm.date" placeholder="YYYY-MM-DD" class="ad-input" />
            </div>
          </div>

          <div class="field">
            <label class="lbl"><span>订单编号 <span class="req">*</span></span></label>
            <div class="ad-input-wrap">
              <i class="ti ti-file-text"></i>
              <InputText v-model="depositForm.orderNo" required placeholder="输入订单号" class="ad-input" />
            </div>
          </div>

          <div class="field">
            <label class="lbl"><span>定金金额 <span class="req">*</span></span></label>
            <div class="ad-input-wrap">
              <i class="ti ti-currency-yen"></i>
              <InputNumber
                v-model="depositForm.depositAmount"
                mode="decimal"
                locale="zh-CN"
                :use-grouping="true"
                :min-fraction-digits="2"
                :max-fraction-digits="2"
                :min="0.01"
                :allow-empty="true"
                required
                placeholder="请输入定金金额"
                class="ad-input-number"
              />
            </div>
          </div>
        </div>

        <div class="field-grid">
          <div class="field">
            <label class="lbl"><span>付款方式 <span class="req">*</span></span></label>
            <div class="ad-input-wrap">
              <i class="ti ti-wallet"></i>
              <Select
                v-model="depositForm.paymentMethod"
                :options="paymentOptions"
                option-label="label"
                option-value="value"
                placeholder="选择支付方式"
                class="ad-select"
              >
                <template #value="{ value, placeholder }">
                  <PaymentMethodPill v-if="value" :method="value" />
                  <span v-else class="payment-placeholder">{{ placeholder }}</span>
                </template>
                <template #option="{ option }">
                  <PaymentMethodPill :method="option.value" :label="option.label" option />
                </template>
              </Select>
            </div>
          </div>

          <div class="field">
            <label class="lbl"><span>核销状态 <span class="req">*</span></span></label>
            <div class="ad-input-wrap">
              <i class="ti ti-badge"></i>
              <Select
                v-model="depositForm.status"
                :options="DEPOSIT_STATUS_OPTIONS"
                option-label="label"
                option-value="value"
                placeholder="选择状态"
                :disabled="Boolean(depositTargetRow)"
                class="ad-select"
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
        </div>

        <div v-if="normalizeDepositStatus(depositForm.status) !== 'PENDING_DEDUCTION'" class="field">
          <label class="lbl"><span>状态变更原因 <span class="req">*</span></span></label>
          <div class="ad-input-wrap">
            <i class="ti ti-info-circle"></i>
            <InputText v-model="depositForm.statusChangeReason" placeholder="请填写手工设置状态的原因说明" class="ad-input" />
          </div>
        </div>
      </section>

      <!-- 客户与送货信息 -->
      <section class="ad-section">
        <header class="ad-section-hd">
          <span class="ad-section-title"><i class="ti ti-user"></i>客户与联系信息</span>
          <span class="ad-section-aside">包含客户联系人、电话及送货详细地址</span>
        </header>

        <div class="field-grid">
          <div class="field">
            <label class="lbl"><span>联系人</span><small>选填</small></label>
            <div class="ad-input-wrap">
              <i class="ti ti-user"></i>
              <InputText v-model="depositForm.contact" placeholder="联系人姓名" class="ad-input" />
            </div>
          </div>

          <div class="field">
            <label class="lbl"><span>联系电话</span><small>选填</small></label>
            <div class="ad-input-wrap">
              <i class="ti ti-phone"></i>
              <InputText v-model="depositForm.contactPhone" placeholder="手机号或固话" class="ad-input" />
            </div>
          </div>
        </div>

        <div class="field">
          <label class="lbl"><span>送货/项目地址 <span class="req">*</span></span></label>
          <div class="ad-input-wrap">
            <i class="ti ti-map-pin"></i>
            <InputText v-model="depositForm.address" required placeholder="请输入项目名称或送货详细地址" class="ad-input" />
          </div>
        </div>

        <div class="field">
          <label class="lbl"><span>备注说明</span><small>选填</small></label>
          <div class="ad-input-wrap">
            <i class="ti ti-note"></i>
            <InputText v-model="depositForm.remark" placeholder="填写定金相关的补充条款或备注" class="ad-input" />
          </div>
        </div>
      </section>
    </div>

    <template #footer>
      <div class="ad-footer">
        <div class="ad-tip">
          <i class="ti ti-info-circle"></i>
          <span>保存后将同步更新定金管理列表及相关统计数据</span>
        </div>
        <div class="ad-footer-actions">
          <Button label="取消" severity="secondary" outlined @click="depositDialogVisible = false" />
          <Button label="保存定金" icon="ti ti-device-floppy" :loading="depositSaving" @click="saveDepositDialog" />
        </div>
      </div>
    </template>
  </Dialog>

  <!-- 定金状态变更原因弹窗 -->
  <Dialog
    v-model:visible="depositStatusReasonVisible"
    modal
    class="ad-dialog"
    :style="{ width: '500px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :closable="!depositStatusReasonSaving"
    :close-on-escape="!depositStatusReasonSaving"
    :pt="{
      header: { class: 'ad-dlg-header' },
      content: { class: 'ad-dlg-content' },
      footer: { class: 'ad-dlg-footer' },
    }"
    @hide="handleDepositStatusReasonHide"
  >
    <template #header>
      <div class="ad-header">
        <span class="ad-header-icon warn-icon">
          <i class="ti ti-alert-triangle"></i>
        </span>
        <div class="ad-header-text">
          <span class="ad-header-title">填写状态变更原因</span>
          <span class="ad-header-sub">修改定金状态需要记录审计原因，此操作将写入日志</span>
        </div>
      </div>
    </template>

    <div class="ad-body">
      <div class="ad-target-card">
        <div class="ad-target-row">
          <span class="ad-target-lbl">订单号：</span>
          <strong class="ad-target-order">{{ depositStatusChangeTarget?.record.orderNo || '-' }}</strong>
        </div>
        <div class="ad-target-flow">
          <DepositStatusPill :status="depositStatusChangeTarget?.record.status" />
          <i class="ti ti-arrow-right"></i>
          <DepositStatusPill :status="depositStatusChangeTarget?.status" />
        </div>
        <div class="ad-target-desc">
          <i class="ti ti-info-circle"></i>
          <span>变更原因将与客户端、时间和修改前后状态一起写入系统审计记录。</span>
        </div>
      </div>

      <div class="field">
        <label class="lbl"><span>变更原因 <span class="req">*</span></span></label>
        <div class="ad-input-wrap">
          <i class="ti ti-notes"></i>
          <InputText
            v-model="depositStatusReason"
            autofocus
            placeholder="例如：线下已完成抵扣，补录状态"
            class="ad-input"
            @keydown.enter.prevent="confirmDepositStatusChange"
          />
        </div>
      </div>
    </div>

    <template #footer>
      <div class="ad-footer">
        <div class="ad-tip">
          <i class="ti ti-shield-check"></i>
          <span>状态变更录入后将不可撤销</span>
        </div>
        <div class="ad-footer-actions">
          <Button
            label="取消"
            severity="secondary"
            outlined
            :disabled="depositStatusReasonSaving"
            @click="depositStatusReasonVisible = false"
          />
          <Button
            label="确认变更"
            icon="ti ti-check"
            :loading="depositStatusReasonSaving"
            :disabled="!depositStatusReason.trim()"
            @click="confirmDepositStatusChange"
          />
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
:global(.ad-dialog) {
  overflow: hidden;
  border: 1px solid #E5E7EB !important;
  border-radius: 6px !important;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.12) !important;
}
:global(.ad-dlg-header) {
  padding: 0 !important;
  border-bottom: 1px solid #E5E7EB !important;
  background: #FFFFFF !important;
}
:global(.ad-dlg-header .p-dialog-header-actions) {
  position: absolute;
  right: 14px;
  top: 14px;
}
:global(.ad-dialog .p-dialog-header-actions .p-button),
:global(.ad-dialog .p-dialog-close-button),
:global(.ad-dialog .p-dialog-header-icon) {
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

:global(.ad-dialog .p-dialog-header-actions .p-button:hover),
:global(.ad-dialog .p-dialog-close-button:hover),
:global(.ad-dialog .p-dialog-header-icon:hover) {
  background: #F3F4F6 !important;
  color: #111827 !important;
  border-color: #E5E7EB !important;
  border-radius: 6px !important;
}

:global(.ad-dlg-content) {
  padding: 16px 20px !important;
  background: #FFFFFF !important;
}
:global(.ad-dlg-footer) {
  padding: 12px 20px 16px !important;
  border-top: 1px solid #E5E7EB !important;
  background: #FFFFFF !important;
}

.ad-header {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 16px 20px 14px;
}
.ad-header-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  background: #F9FAFB;
  color: #111827;
  font-size: 18px;
}
.ad-header-icon.warn-icon {
  border-color: #FED7AA;
  background: #FFF7ED;
  color: #C2410C;
}
.ad-header-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.ad-header-title {
  color: #111827;
  font-family: inherit;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
}
.ad-header-sub {
  color: #6B7280;
  font-size: 11px;
  line-height: 1.35;
}

.ad-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ad-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  background: #FAFAFA;
}
.ad-section-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 2px;
}
.ad-section-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #111827;
  font-size: 12px;
  font-weight: 700;
}
.ad-section-title i {
  color: #4B5563;
  font-size: 14px;
}
.ad-section-aside {
  color: #6B7280;
  font-size: 11px;
}

.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.field-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.lbl {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: #374151;
  font-size: 11.5px;
  font-weight: 600;
}
.lbl .req {
  color: #DC2626;
  font-size: 12px;
  font-weight: 700;
  margin-left: 2px;
}
.lbl small {
  padding: 1px 5px;
  border-radius: 3px;
  font-size: 9.5px;
  font-style: normal;
  font-weight: 600;
  background: #E5E7EB;
  color: #4B5563;
}

.ad-input-wrap {
  display: flex;
  align-items: center;
  min-width: 0;
  height: 32px;
  overflow: hidden;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  background: #FFFFFF;
  transition: all .12s ease;
}
.ad-input-wrap:hover {
  border-color: #9CA3AF;
}
.ad-input-wrap:focus-within {
  border-color: #171717;
  box-shadow: 0 0 0 2px rgba(23, 23, 23, 0.08);
}
.ad-input-wrap > i {
  width: 30px;
  flex: 0 0 30px;
  color: #9CA3AF;
  text-align: center;
  font-size: 14px;
  transition: color .12s ease;
}
.ad-input-wrap:focus-within > i {
  color: #111827;
}

:deep(.ad-input) {
  box-sizing: border-box;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  border: 0 !important;
  border-radius: 0;
  outline: 0;
  background: transparent !important;
  color: #111827;
  font-size: 12px;
  box-shadow: none !important;
}
:deep(input.ad-input) {
  height: 30px;
  padding: 0 10px 0 0;
}
:deep(.ad-input::placeholder) {
  color: #9CA3AF;
}

:deep(.ad-select.p-select) {
  display: flex;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  border: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
}
:deep(.ad-select .p-select-label) {
  height: 30px;
  padding: 0 8px 0 0;
  display: flex;
  align-items: center;
  color: #111827;
  font-size: 12px;
}
:deep(.ad-select .p-select-dropdown) {
  width: 28px;
  height: 30px;
  border: 0;
  background: transparent;
  color: #6B7280;
}
.payment-placeholder {
  color: #9CA3AF;
  font-size: 12px;
}

:deep(.ad-input-number.p-inputnumber) {
  display: flex;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
}
:deep(.ad-input-number .p-inputnumber-input) {
  width: 100%;
  min-width: 0;
  height: 30px;
  padding: 0 10px 0 0;
  border: 0 !important;
  background: transparent !important;
  color: #111827;
  font-weight: 750;
  font-size: 12.5px;
  font-family: var(--font-mono, monospace);
  font-variant-numeric: tabular-nums;
  box-shadow: none !important;
}

.ad-target-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid #FED7AA;
  border-radius: 6px;
  background: #FFFBEB;
}
.ad-target-row {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #374151;
  font-size: 12px;
}
.ad-target-lbl {
  color: #6B7280;
}
.ad-target-order {
  color: #111827;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.ad-target-flow {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ad-target-flow i {
  color: #D97706;
  font-size: 13px;
}
.ad-target-desc {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  color: #92400E;
  font-size: 11px;
  line-height: 1.4;
}
.ad-target-desc i {
  font-size: 13px;
  flex-shrink: 0;
  margin-top: 1px;
}

.ad-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}
.ad-tip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #6B7280;
  font-size: 11px;
}
.ad-tip i {
  color: #9CA3AF;
  font-size: 13px;
}
.ad-footer-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
.ad-footer-actions :deep(.p-button) {
  min-width: 76px;
  height: 32px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
}

@media (max-width: 680px) {
  :global(.ad-dialog) { width: calc(100vw - 24px) !important; }
  :global(.ad-dlg-content) { padding: 14px !important; }
  .field-grid-3, .field-grid { grid-template-columns: 1fr; }
  .ad-section-hd { align-items: flex-start; flex-direction: column; gap: 3px; }
  .ad-footer { align-items: flex-end; flex-direction: column; }
  .ad-tip { align-self: flex-start; }
}
</style>
