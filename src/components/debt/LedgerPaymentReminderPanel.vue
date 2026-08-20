<script setup lang="ts">
import { ref } from 'vue'
import Button from 'primevue/button'
import type { AccountPaymentReminder } from '../../types'

defineProps<{
  reminders: AccountPaymentReminder[]
  loading?: boolean
}>()

const emit = defineEmits<{
  select: [reminder: AccountPaymentReminder]
}>()

const collapsed = ref(false)
</script>

<template>
  <aside v-if="reminders.length || loading" class="payment-reminder-panel" aria-live="polite">
    <!-- Panel Header -->
    <button type="button" class="payment-reminder-header" @click="collapsed = !collapsed">
      <div class="payment-reminder-title-wrap">
        <i class="ti ti-bell-ringing header-bell-icon"></i>
        <span class="payment-reminder-title">账本流水待办</span>
        <span v-if="reminders.length" class="payment-reminder-badge">{{ reminders.length }}</span>
      </div>
      <div class="payment-reminder-toggle">
        <span class="toggle-text">{{ collapsed ? '展开' : '折叠' }}</span>
        <i :class="collapsed ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i>
      </div>
    </button>

    <!-- Panel Body -->
    <div v-if="!collapsed" class="payment-reminder-body">
      <div v-if="loading && !reminders.length" class="payment-reminder-loading">
        <i class="ti ti-loader animate-spin"></i>
        <span>正在读取待办流水记录…</span>
      </div>

      <article
        v-for="reminder in reminders"
        :key="`${reminder.action}:${reminder.syncKey}`"
        class="payment-reminder-item"
        :class="{ 'payment-reminder-item--delete': reminder.action === 'DELETE_PAYMENT' }"
      >
        <div class="payment-reminder-main">
          <!-- Top Row: Address -->
          <div class="payment-reminder-address" :title="reminder.ledgerAddress">
            <i class="ti ti-map-pin"></i>
            <span class="address-text">{{ reminder.ledgerAddress }}</span>
          </div>

          <!-- Middle Row 1: Meta Tags -->
          <div class="payment-reminder-meta">
            <span class="meta-tag"><i class="ti ti-calendar"></i>{{ reminder.date }}</span>
            <span class="meta-tag"><i class="ti ti-user"></i>{{ reminder.customer }}</span>
            <span class="meta-tag"><i class="ti ti-wallet"></i>{{ reminder.paymentMethod || '未填写支付方式' }}</span>
          </div>

          <!-- Middle Row 2: Message Box -->
          <div class="payment-reminder-message">
            <i :class="reminder.action === 'DELETE_PAYMENT' ? 'ti ti-alert-triangle' : 'ti ti-info-circle'"></i>
            <span>{{ reminder.action === 'DELETE_PAYMENT' ? '资金流水已删除或变更，请同步删除此收款' : '资金流水已登记，请及时补录账本收款' }}</span>
          </div>

          <!-- Bottom Row: Amount & Action Button -->
          <div class="payment-reminder-footer">
            <div class="payment-reminder-amount-wrap">
              <span class="amount-lbl">待办金额</span>
              <span class="amount-val">￥{{ reminder.amount.toLocaleString() }}</span>
            </div>

            <Button
              v-if="reminder.ledgerStatus === 'ACTIVE'"
              :label="reminder.action === 'DELETE_PAYMENT' ? '去删除流水' : '去记收款'"
              :icon="reminder.action === 'DELETE_PAYMENT' ? 'ti ti-trash' : 'ti ti-cash'"
              :severity="reminder.action === 'DELETE_PAYMENT' ? 'danger' : undefined"
              size="small"
              class="payment-reminder-action"
              @click="emit('select', reminder)"
            />
            <span v-else class="payment-reminder-disabled">账本已归档</span>
          </div>
        </div>
      </article>
    </div>
  </aside>
</template>

<style scoped>
.payment-reminder-panel {
  position: absolute;
  right: 22px;
  bottom: 22px;
  z-index: 15;
  width: min(440px, calc(100% - 44px));
  border: 1px solid var(--color-border-subtle, #E0E0E0);
  border-radius: var(--radius-lg, 8px);
  background: #FFFFFF;
  box-shadow: var(--shadow-modal);
  overflow: hidden;
  font-family: var(--font-ui);
}

/* Header */
.payment-reminder-header {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border: 0;
  background: #FFFFFF;
  color: var(--text-primary, #272835);
  cursor: pointer;
  font: inherit;
  border-bottom: 1px solid var(--color-border-subtle, #E0E0E0);
}

.payment-reminder-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.header-bell-icon {
  font-size: 16px;
  color: var(--color-primary, #0F6CBD);
}

.payment-reminder-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary, #272835);
}

.payment-reminder-badge {
  min-width: 20px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--color-primary, #0F6CBD);
  color: #fff;
  font-size: 11px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.payment-reminder-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary, #525866);
}

/* Body */
.payment-reminder-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 340px;
  padding: 12px;
  overflow-y: auto;
  background: var(--color-canvas-soft, #f4efe9);
}

.payment-reminder-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 8px;
  color: var(--color-body-mid, #525252);
  font-size: 13px;
  font-weight: 400;
}

/* Item Card */
.payment-reminder-item {
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 8px);
  background: #ffffff;
  box-shadow: var(--shadow-card);
  transition: all .2s ease;
}
.payment-reminder-item:hover {
  border-color: var(--color-primary, #0F6CBD);
  box-shadow: var(--shadow-card);
}

.payment-reminder-main {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

/* Address Header */
.payment-reminder-address {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-ink, #201515);
  font-size: 14px;
  font-weight: 600;
}

.payment-reminder-address i {
  font-size: 15px;
  color: var(--color-primary, #0F6CBD);
  flex-shrink: 0;
}

.address-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Meta Tags */
.payment-reminder-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}

.meta-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--radius-sm, 6px);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body, #383838);
  font-size: 12px;
  font-weight: 600;
}
.meta-tag i {
  font-size: 13px;
  color: var(--color-body-mid, #525252);
}

/* Message Banner */
.payment-reminder-message {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 10px;
  border-radius: var(--radius-md, 4px);
  background: var(--status-info-bg, #eff6ff);
  border: 1px solid var(--status-info-border, #bfdbfe);
  color: var(--status-info-text, #1e40af);
  font-size: 12px;
  line-height: 1.45;
}

.payment-reminder-message i {
  margin-top: 2px;
  font-size: 14px;
  color: var(--status-info-solid, #2563eb);
  flex-shrink: 0;
}

/* Footer: Amount & Action */
.payment-reminder-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 4px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
}

.payment-reminder-amount-wrap {
  display: flex;
  flex-direction: column;
}

.amount-lbl {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-body-mid, #525252);
}

.amount-val {
  font-family: var(--font-mono);
  color: var(--color-ink, #201515);
  font-size: 16px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.payment-reminder-action {
  height: 32px;
  padding: 0 14px;
  font-size: 12.5px;
  font-weight: 500;
  border-radius: var(--radius-md, 4px);
  flex-shrink: 0;
}

.payment-reminder-disabled {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-secondary, #525866);
  padding: 4px 8px;
  background: var(--color-canvas-soft, #f4efe9);
  border-radius: var(--radius-sm, 6px);
}

/* Delete Action Card Overrides */
.payment-reminder-item--delete {
  border-color: var(--status-danger-border, #fecaca);
  background: #ffffff;
}
.payment-reminder-item--delete:hover {
  border-color: var(--status-danger-solid, #dc2626);
  box-shadow: 0 4px 14px rgba(220, 38, 38, 0.08);
}
.payment-reminder-item--delete .payment-reminder-address {
  color: var(--status-danger-solid, #dc2626);
}
.payment-reminder-item--delete .payment-reminder-address i {
  color: var(--status-danger-solid, #dc2626);
}
.payment-reminder-item--delete .payment-reminder-message {
  background: var(--status-danger-bg, #fef2f2);
  border-color: var(--status-danger-border, #fecaca);
  color: var(--status-danger-solid, #dc2626);
}
.payment-reminder-item--delete .payment-reminder-message i {
  color: var(--status-danger-solid, #dc2626);
}
.payment-reminder-item--delete .amount-val {
  color: var(--status-danger-solid, #dc2626);
}
</style>
