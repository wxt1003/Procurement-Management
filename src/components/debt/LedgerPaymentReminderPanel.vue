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
    <button type="button" class="payment-reminder-header" @click="collapsed = !collapsed">
      <span class="payment-reminder-title">
        <i class="ti ti-bell-ringing"></i>
        <span>账本流水待办</span>
        <strong v-if="reminders.length">{{ reminders.length }}</strong>
      </span>
      <i :class="collapsed ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i>
    </button>

    <div v-if="!collapsed" class="payment-reminder-body">
      <div v-if="loading && !reminders.length" class="payment-reminder-loading">加载提醒中…</div>
      <article
        v-for="reminder in reminders"
        :key="`${reminder.action}:${reminder.syncKey}`"
        class="payment-reminder-item"
        :class="{ 'payment-reminder-item--delete': reminder.action === 'DELETE_PAYMENT' }"
      >
        <div class="payment-reminder-main">
          <div class="payment-reminder-address" :title="reminder.ledgerAddress">
            <i class="ti ti-map-pin"></i>
            <span>{{ reminder.ledgerAddress }}</span>
          </div>
          <div class="payment-reminder-meta">
            <span>{{ reminder.date }}</span>
            <span>{{ reminder.customer }}</span>
            <span>{{ reminder.paymentMethod || '未填写支付方式' }}</span>
          </div>
          <div class="payment-reminder-message">
            <i :class="reminder.action === 'DELETE_PAYMENT' ? 'ti ti-alert-triangle' : 'ti ti-info-circle'"></i>
            <span>{{ reminder.action === 'DELETE_PAYMENT' ? '资金流水已删除或变更，请同步删除此收款' : '资金流水已登记，请及时补录账本收款' }}</span>
          </div>
          <div class="payment-reminder-amount">￥{{ reminder.amount.toLocaleString() }}</div>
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
  width: min(390px, calc(100% - 44px));
  border: 1px solid #f5c58b;
  border-radius: 14px;
  background: rgba(255, 251, 235, .98);
  box-shadow: 0 16px 34px rgba(120, 53, 15, .18);
  overflow: hidden;
}

.payment-reminder-header {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 0;
  background: transparent;
  color: #92400e;
  cursor: pointer;
  font: inherit;
}

.payment-reminder-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 13px;
  font-weight: 800;
}

.payment-reminder-title strong {
  min-width: 20px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #f59e0b;
  color: #fff;
  font-size: 11px;
  text-align: center;
}

.payment-reminder-body {
  display: grid;
  gap: 8px;
  max-height: 300px;
  padding: 0 10px 10px;
  overflow-y: auto;
}

.payment-reminder-loading,
.payment-reminder-disabled {
  padding: 8px 4px;
  color: #a16207;
  font-size: 12px;
}

.payment-reminder-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px;
  border: 1px solid #fde68a;
  border-radius: 10px;
  background: #fff;
}

.payment-reminder-main {
  min-width: 0;
  flex: 1;
}

.payment-reminder-address {
  display: flex;
  align-items: center;
  gap: 5px;
  color: #78350f;
  font-size: 12px;
  font-weight: 800;
}

.payment-reminder-address span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.payment-reminder-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 8px;
  margin-top: 4px;
  color: #a16207;
  font-size: 10px;
}

.payment-reminder-message {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  margin-top: 5px;
  color: #a16207;
  font-size: 10px;
  line-height: 1.4;
}

.payment-reminder-message i {
  margin-top: 1px;
  flex-shrink: 0;
}

.payment-reminder-amount {
  margin-top: 5px;
  color: #b45309;
  font-size: 15px;
  font-weight: 800;
}

.payment-reminder-action {
  flex-shrink: 0;
}

.payment-reminder-item--delete {
  border-color: #fecaca;
  background: #fffafa;
}

.payment-reminder-item--delete .payment-reminder-address,
.payment-reminder-item--delete .payment-reminder-amount,
.payment-reminder-item--delete .payment-reminder-message {
  color: #b91c1c;
}
</style>
