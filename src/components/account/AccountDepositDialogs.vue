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
:global(.ad-dialog) { overflow: hidden; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-xl, 16px); box-shadow: var(--shadow-modal, 0 16px 40px rgba(32, 21, 21, .14)); }
:global(.ad-dlg-header) { padding: 0 !important; border-bottom: 1px solid var(--color-border-subtle, #eae5d9); background: #fff; }
:global(.ad-dlg-header .p-dialog-header-actions) { position: absolute; right: 14px; top: 14px; }
:global(.ad-dialog .p-dialog-header-actions .p-button),
:global(.ad-dialog .p-dialog-close-button),
:global(.ad-dialog .p-dialog-header-icon) {
  width: 32px !important;
  height: 32px !important;
  min-width: 32px !important;
  border: 0 !important;
  border-style: none !important;
  outline: none !important;
  background: transparent !important;
  color: var(--color-body-mid, #939084) !important;
  box-shadow: none !important;
  transition: background-color 0.15s ease, color 0.15s ease !important;
}

:global(.ad-dialog .p-dialog-header-actions .p-button:hover),
:global(.ad-dialog .p-dialog-close-button:hover),
:global(.ad-dialog .p-dialog-header-icon:hover) {
  border: 0 !important;
  border-style: none !important;
  outline: none !important;
  background: var(--color-canvas-soft, #f4efe9) !important;
  color: var(--color-ink, #201515) !important;
  box-shadow: none !important;
}

:global(.ad-dlg-content) { padding: 14px 18px !important; background: var(--color-canvas, #f8f6f0); }
:global(.ad-dlg-footer) { padding: 11px 18px !important; border-top: 1px solid var(--color-border-subtle, #eae5d9); background: #fff; }

.ad-header { display: flex; align-items: center; gap: 12px; width: 100%; padding: 15px 20px 13px; }
.ad-header-icon { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; flex: 0 0 40px; border: 1px solid var(--color-primary-soft, #fff3ec); border-radius: var(--radius-lg, 12px); background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); font-size: 20px; }
.ad-header-icon.warn-icon { border-color: var(--status-warning-border, #fde68a); background: var(--status-warning-bg, #fffbeb); color: var(--status-warning-text, #d97706); }
.ad-header-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.ad-header-title { color: var(--color-ink, #201515); font-family: inherit; font-size: 16px; font-weight: 750; line-height: 1.25; }
.ad-header-sub { color: var(--color-body-mid, #939084); font-size: 11.5px; line-height: 1.35; }

.ad-body { display: flex; flex-direction: column; gap: 12px; }
.ad-section { display: flex; flex-direction: column; gap: 10px; padding: 13px 14px; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-lg, 12px); background: #fff; box-shadow: var(--shadow-card, 0 1px 2px rgba(32, 21, 21, .04)); }
.ad-section-hd { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 2px; }
.ad-section-title { display: inline-flex; align-items: center; gap: 6px; color: var(--color-ink, #201515); font-size: 12.5px; font-weight: 750; }
.ad-section-title i { color: var(--color-primary, #ff4f00); font-size: 15px; }
.ad-section-aside { color: var(--color-body-mid, #939084); font-size: 11.5px; }

.field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.field-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }

.field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.lbl { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--color-body, #605d52); font-size: 12px; font-weight: 700; }
.lbl .req { color: var(--status-danger-solid, #dc2626); font-size: 13px; font-weight: 700; margin-left: 2px; }
.lbl small { padding: 2px 6px; border-radius: 999px; font-size: 9px; font-style: normal; font-weight: 700; line-height: 1.25; background: var(--color-canvas-soft, #f4efe9); color: var(--color-body-mid, #939084); }

.ad-input-wrap { display: flex; align-items: center; min-width: 0; min-height: 40px; overflow: hidden; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 9px); background: #fff; transition: border-color .16s ease, background-color .16s ease, box-shadow .16s ease; }
.ad-input-wrap:hover { border-color: var(--color-body-mid, #939084); background: #fff; }
.ad-input-wrap:focus-within { border-color: var(--color-primary, #ff4f00); background: #fff; box-shadow: 0 0 0 2px rgba(255, 79, 0, .12); }
.ad-input-wrap > i { width: 36px; flex: 0 0 36px; color: var(--color-body-mid, #939084); text-align: center; font-size: 15px; transition: color .16s ease; }
.ad-input-wrap:focus-within > i { color: var(--color-primary, #ff4f00); }

:deep(.ad-input) { box-sizing: border-box; flex: 1 1 auto; width: 100%; min-width: 0; border: 0 !important; border-radius: 0; outline: 0; background: transparent !important; color: var(--color-ink, #201515); font-size: 12.5px; box-shadow: none !important; }
:deep(input.ad-input) { height: 38px; padding: 0 12px 0 0; }
:deep(.ad-input::placeholder) { color: var(--color-ink-faint, #b8b4a8); }

:deep(.ad-select.p-select) { display: flex; flex: 1 1 auto; width: 100%; min-width: 0; border: 0 !important; background: transparent !important; box-shadow: none !important; }
:deep(.ad-select .p-select-label) { height: 38px; padding: 0 10px 0 0; display: flex; align-items: center; color: var(--color-ink, #201515); font-size: 12.5px; }
:deep(.ad-select .p-select-dropdown) { width: 32px; height: 38px; border: 0; background: transparent; color: var(--color-body-mid, #939084); }
.payment-placeholder { color: var(--color-ink-faint, #b8b4a8); font-size: 12.5px; }

:deep(.ad-input-number.p-inputnumber) { display: flex; flex: 1 1 auto; width: 100%; min-width: 0; }
:deep(.ad-input-number .p-inputnumber-input) { width: 100%; min-width: 0; height: 38px; padding: 0 12px 0 0; border: 0 !important; background: transparent !important; color: var(--color-ink, #201515); font-weight: 750; font-size: 13px; font-family: var(--font-mono); font-variant-numeric: tabular-nums; box-shadow: none !important; }

.ad-target-card { display: flex; flex-direction: column; gap: 10px; padding: 13px 15px; border: 1px solid var(--status-warning-border, #fde68a); border-radius: var(--radius-lg, 12px); background: var(--status-warning-bg, #fffbeb); }
.ad-target-row { display: flex; align-items: center; gap: 6px; color: var(--color-body, #605d52); font-size: 12.5px; }
.ad-target-lbl { color: var(--color-body-mid, #939084); }
.ad-target-order { color: var(--color-ink, #201515); font-family: var(--font-mono); font-size: 13px; font-weight: 750; font-variant-numeric: tabular-nums; }
.ad-target-flow { display: flex; align-items: center; gap: 10px; }
.ad-target-flow i { color: var(--status-warning-text, #d97706); font-size: 14px; }
.ad-target-desc { display: flex; align-items: flex-start; gap: 6px; color: var(--status-warning-text, #92400e); font-size: 11px; line-height: 1.4; }
.ad-target-desc i { font-size: 14px; flex-shrink: 0; margin-top: 1px; }

.ad-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; }
.ad-tip { display: inline-flex; align-items: center; gap: 6px; color: var(--color-body-mid, #939084); font-size: 11px; }
.ad-tip i { color: var(--color-ink-faint, #b8b4a8); font-size: 14px; }
.ad-footer-actions { display: flex; gap: 8px; flex-shrink: 0; }
.ad-footer-actions :deep(.p-button) { min-width: 80px; height: 36px; border-radius: var(--radius-md, 8px); font-size: 12px; font-weight: 700; }

@media (max-width: 680px) {
  :global(.ad-dialog) { width: calc(100vw - 24px) !important; }
  :global(.ad-dlg-content) { padding: 14px !important; }
  .field-grid-3, .field-grid { grid-template-columns: 1fr; }
  .ad-section-hd { align-items: flex-start; flex-direction: column; gap: 3px; }
  .ad-footer { align-items: flex-end; flex-direction: column; }
  .ad-tip { align-self: flex-start; }
}
</style>
