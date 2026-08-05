<script setup lang="ts">
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import Dialog from 'primevue/dialog'
import PaymentMethodPill from './PaymentMethodPill.vue'
import DepositStatusPill from './DepositStatusPill.vue'
import { DEPOSIT_STATUS_OPTIONS, depositStatusLabel, normalizeDepositStatus } from '../../domain/accountPresentation'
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
<Dialog
      v-model:visible="depositDialogVisible"
      modal
      :draggable="false"
      class="deposit-dialog"
      :style="{ width: '620px', maxWidth: 'calc(100vw - 32px)' }"
      @hide="handleDepositDialogHide"
    >
      <template #header>
        <div class="deposit-dialog-title">
          <strong>{{ depositDialogTitle }}</strong>
        </div>
      </template>

      <div class="deposit-editor">
        <section class="deposit-editor-section deposit-editor-section--primary">
          <div class="deposit-editor-section-head">
            <i class="ti ti-receipt"></i>
            <span>收款信息</span>
          </div>
          <div class="deposit-editor-grid deposit-editor-grid--primary">
            <label class="deposit-field">
              <span>日期</span>
              <InputText v-model="depositForm.date" placeholder="YYYY-MM-DD" />
            </label>
            <label class="deposit-field">
              <span>订单号</span>
              <InputText v-model="depositForm.orderNo" required placeholder="输入订单号" />
            </label>
            <label class="deposit-field deposit-field--amount">
              <span>定金金额</span>
              <InputNumber
                v-model="depositForm.depositAmount"
                mode="decimal"
                locale="zh-CN"
                :use-grouping="true"
                :min-fraction-digits="2"
                :max-fraction-digits="2"
                :min="0.01"
                :allow-empty="false"
                required
                placeholder="请输入定金金额"
              />
            </label>
            <label class="deposit-field">
              <span>付款方式</span>
              <Select
                v-model="depositForm.paymentMethod"
                :options="paymentOptions"
                option-label="label"
                option-value="value"
                placeholder="选择支付方式"
              >
                <template #value="{ value, placeholder }">
                  <PaymentMethodPill v-if="value" :method="value" />
                  <span v-else class="payment-placeholder">{{ placeholder }}</span>
                </template>
                <template #option="{ option }">
                  <PaymentMethodPill :method="option.value" :label="option.label" option />
                </template>
              </Select>
            </label>
            <label class="deposit-field">
              <span>状态</span>
              <Select
                v-model="depositForm.status"
                :options="DEPOSIT_STATUS_OPTIONS"
                option-label="label"
                option-value="value"
                placeholder="选择状态"
                :disabled="Boolean(depositTargetRow)"
              >
                <template #value="{ value }">
                  <DepositStatusPill :status="value" />
                </template>
                <template #option="{ option }">
                  <DepositStatusPill :status="option.value" :label="option.label" option />
                </template>
              </Select>
            </label>
            <label v-if="normalizeDepositStatus(depositForm.status) !== 'PENDING_DEDUCTION'" class="deposit-field deposit-field--wide">
              <span>状态变更原因</span>
              <InputText v-model="depositForm.statusChangeReason" placeholder="请填写手工设置状态的原因" />
            </label>
          </div>
        </section>

        <section class="deposit-editor-section">
          <div class="deposit-editor-section-head">
            <i class="ti ti-user"></i>
            <span>客户信息</span>
          </div>
          <div class="deposit-editor-grid">
            <label class="deposit-field">
              <span>联系人</span>
              <InputText v-model="depositForm.contact" placeholder="姓名" />
            </label>
            <label class="deposit-field">
              <span>联系电话</span>
              <InputText v-model="depositForm.contactPhone" placeholder="手机或固话" />
            </label>
            <label class="deposit-field deposit-field--wide">
              <span>地址</span>
              <InputText v-model="depositForm.address" required placeholder="输入地址" />
            </label>
            <label class="deposit-field deposit-field--wide">
              <span>备注</span>
              <InputText v-model="depositForm.remark" placeholder="额外信息..." />
            </label>
          </div>
        </section>
      </div>

      <template #footer>
        <div class="deposit-dialog-footer">
          <span class="deposit-dialog-hint">
            <i class="ti ti-info-circle"></i>
            保存后将同步更新定金管理列表
          </span>
          <div>
            <Button label="取消" severity="secondary" outlined @click="depositDialogVisible = false" />
            <Button label="保存定金" icon="ti ti-device-floppy" :loading="depositSaving" @click="saveDepositDialog" />
          </div>
        </div>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="depositStatusReasonVisible"
      header="填写状态变更原因"
      modal
      :draggable="false"
      :closable="!depositStatusReasonSaving"
      :close-on-escape="!depositStatusReasonSaving"
      :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
      @hide="handleDepositStatusReasonHide"
    >
      <div class="deposit-status-reason-editor">
        <p>
          定金「{{ depositStatusChangeTarget?.record.orderNo || '-' }}」将从
          {{ depositStatusLabel(depositStatusChangeTarget?.record.status) }}改为
          {{ depositStatusLabel(depositStatusChangeTarget?.status) }}。原因将与客户端、时间和修改前后状态一起写入审计记录。
        </p>
        <label class="deposit-field">
          <span>变更原因</span>
          <InputText
            v-model="depositStatusReason"
            autofocus
            placeholder="例如：线下已完成抵扣，补录状态"
            @keydown.enter.prevent="confirmDepositStatusChange"
          />
        </label>
      </div>
      <template #footer>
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
      </template>
    </Dialog>
</template>
