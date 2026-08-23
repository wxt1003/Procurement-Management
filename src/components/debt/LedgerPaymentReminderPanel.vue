<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import Button from 'primevue/button'
import type { AccountPaymentReminder } from '../../types'

const props = defineProps<{
  reminders: AccountPaymentReminder[]
  loading?: boolean
}>()

const emit = defineEmits<{
  select: [reminder: AccountPaymentReminder]
}>()

// ═══════════════════════════════════════════════════════════════
//  智能提醒交互逻辑
// ═══════════════════════════════════════════════════════════════
// 策略：
// 1. 新待办出现时：自动展开面板，显示 8 秒后收起
// 2. 如果待办数量增加：触发脉冲动画（无论是否展开）
// 3. 用户手动展开/收起后：停止自动行为，尊重用户意图
// 4. 胶囊按钮闪烁提示用户注意

const isCollapsed = ref(true)
const isPulsing = ref(false) // 胶囊脉冲动画
const userInteracted = ref(false)
let autoCollapseTimer: ReturnType<typeof setTimeout> | null = null
let pulseTimer: ReturnType<typeof setTimeout> | null = null
let previousReminderCount = 0

const totalAmount = computed(() => {
  return props.reminders.reduce((sum, r) => sum + (r.amount || 0), 0)
})

const createCount = computed(() => {
  return props.reminders.filter(r => r.action === 'CREATE_PAYMENT').length
})

const deleteCount = computed(() => {
  return props.reminders.filter(r => r.action === 'DELETE_PAYMENT').length
})

function formatMoney(val: number) {
  return val.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

// 清理定时器
function clearTimers() {
  if (autoCollapseTimer) {
    clearTimeout(autoCollapseTimer)
    autoCollapseTimer = null
  }
  if (pulseTimer) {
    clearTimeout(pulseTimer)
    pulseTimer = null
  }
}

// 用户手动展开
function handleExpand() {
  userInteracted.value = true
  isCollapsed.value = false
  isPulsing.value = false
  clearTimers()
}

// 用户手动收起
function handleCollapse() {
  userInteracted.value = true
  isCollapsed.value = true
  clearTimers()
}

// 触发脉冲动画（提示有新待办）
function triggerPulse() {
  isPulsing.value = true
  clearTimers()
  pulseTimer = setTimeout(() => {
    isPulsing.value = false
  }, 3000) // 脉冲动画持续 3 秒
}

// 自动展开并设置定时收起
function autoExpandAndCollapse() {
  if (userInteracted.value) return // 用户操作过，不自动展开

  isCollapsed.value = false
  clearTimers()

  // 8 秒后自动收起
  autoCollapseTimer = setTimeout(() => {
    if (!userInteracted.value) {
      isCollapsed.value = true
      triggerPulse() // 收起时触发脉冲，提醒用户待办还在
    }
  }, 8000)
}

// 监听待办数量变化
watch(() => props.reminders.length, (newCount) => {
  if (newCount === 0) {
    // 没有待办了，重置状态
    isCollapsed.value = true
    isPulsing.value = false
    userInteracted.value = false
    previousReminderCount = 0
    clearTimers()
    return
  }

  // 有新待办出现
  if (newCount > previousReminderCount && previousReminderCount > 0) {
    if (isCollapsed.value) {
      triggerPulse() // 如果已收起，触发脉冲
    }
    if (!userInteracted.value) {
      autoExpandAndCollapse() // 自动展开
    }
  }

  // 首次有待办
  if (previousReminderCount === 0 && newCount > 0) {
    autoExpandAndCollapse()
  }

  previousReminderCount = newCount
}, { immediate: true })

onBeforeUnmount(() => {
  clearTimers()
})
</script>

<template>
  <aside v-if="reminders.length || loading" class="fui-reminder-wrapper" aria-label="账本流水待办通知">
    <Transition name="fui-reminder-fade" mode="out-in">
      <!-- ── 1. Collapsed Mode: Floating Capsule Pill (折叠胶囊态) ── -->
      <button
        v-if="isCollapsed"
        key="capsule"
        type="button"
        class="fui-reminder-capsule"
        :class="{ 'has-delete': deleteCount > 0, 'is-pulsing': isPulsing }"
        title="展开账本流水待办面板"
        aria-expanded="false"
        @click="handleExpand"
      >
        <div class="fui-capsule-icon-wrap">
          <FluentIcon :name="deleteCount > 0 ? 'warning' : 'alert'" :size="16" />
          <span class="fui-capsule-dot"></span>
        </div>
        <div class="fui-capsule-text">
          <span class="fui-capsule-title">流水待办</span>
          <span class="fui-capsule-badge">{{ reminders.length }}</span>
          <span v-if="totalAmount > 0" class="fui-capsule-sum">¥{{ formatMoney(totalAmount) }}</span>
        </div>
        <FluentIcon name="chevron-up" :size="12" class="fui-capsule-arrow" aria-hidden="true" />
      </button>

      <!-- ── 2. Expanded Mode: Fluent 2 Flyout Card (展开面板态) ── -->
      <div
        v-else
        key="panel"
        class="fui-reminder-panel"
        role="region"
        aria-label="账本流水待办详情"
      >
        <!-- Panel Header -->
        <header class="fui-reminder-header">
          <div class="fui-header-left">
            <div class="fui-header-badge-icon" :class="{ 'is-danger': deleteCount > 0 }">
              <FluentIcon :name="deleteCount > 0 ? 'warning' : 'alert'" :size="16" />
            </div>
            <div class="fui-header-info">
              <div class="fui-header-title-row">
                <h3 class="fui-header-title">账本流水待办</h3>
                <span class="fui-header-counter">{{ reminders.length }} 笔</span>
              </div>
              <p class="fui-header-subtitle">
                <template v-if="deleteCount > 0 && createCount > 0">
                  {{ createCount }} 笔待补录 · {{ deleteCount }} 笔待删除 · 共 ¥{{ formatMoney(totalAmount) }}
                </template>
                <template v-else-if="deleteCount > 0">
                  {{ deleteCount }} 笔收款已在流水删除，待同步清理
                </template>
                <template v-else>
                  共 ¥{{ formatMoney(totalAmount) }} 资金收款待登记至账本
                </template>
              </p>
            </div>
          </div>

          <div class="fui-header-actions">
            <button
              type="button"
              class="fui-header-btn"
              title="收起为悬浮胶囊"
              aria-label="收起为悬浮胶囊"
              @click="handleCollapse"
            >
              <FluentIcon name="chevron-down" :size="14" />
            </button>
          </div>
        </header>

        <!-- Panel Body / List -->
        <div class="fui-reminder-body">
          <!-- Loading State -->
          <div v-if="loading && !reminders.length" class="fui-reminder-loading">
            <FluentIcon name="sync" :size="20" class="spin" />
            <span>正在读取待办流水记录…</span>
          </div>

          <!-- Empty State -->
          <div v-else-if="!reminders.length" class="fui-reminder-empty">
            <FluentIcon name="checkmark-circle" :filled="true" :size="24" />
            <span>暂无待处理流水待办</span>
          </div>

          <!-- Reminder Cards -->
          <article
            v-for="reminder in reminders"
            :key="`${reminder.action}:${reminder.syncKey}`"
            class="fui-reminder-card"
            :class="{ 'is-action-delete': reminder.action === 'DELETE_PAYMENT' }"
          >
            <!-- Card Header: Type Tag & Address -->
            <div class="fui-card-top">
              <span
                class="fui-status-tag"
                :class="reminder.action === 'DELETE_PAYMENT' ? 'fui-status-tag--danger' : 'fui-status-tag--brand'"
              >
                <FluentIcon :name="reminder.action === 'DELETE_PAYMENT' ? 'delete' : 'add'" :size="12" />
                {{ reminder.action === 'DELETE_PAYMENT' ? '待删除流水' : '待补录收款' }}
              </span>

              <div class="fui-card-address" :title="reminder.ledgerAddress">
                <FluentIcon name="location" :size="12" />
                <span class="fui-address-text">{{ reminder.ledgerAddress }}</span>
              </div>
            </div>

            <!-- Card Meta Pills (Customer, Date, Payment Method) -->
            <div class="fui-card-meta">
              <span class="fui-meta-pill">
                <FluentIcon name="person" :size="12" />
                <span>{{ reminder.customer }}</span>
              </span>
              <span class="fui-meta-pill">
                <FluentIcon name="calendar" :size="12" />
                <span>{{ reminder.date }}</span>
              </span>
              <span v-if="reminder.paymentMethod" class="fui-meta-pill">
                <FluentIcon name="wallet" :size="12" />
                <span>{{ reminder.paymentMethod }}</span>
              </span>
            </div>

            <!-- Card Info Message Callout -->
            <div
              class="fui-card-callout"
              :class="reminder.action === 'DELETE_PAYMENT' ? 'fui-callout--danger' : 'fui-callout--info'"
            >
              <FluentIcon :name="reminder.action === 'DELETE_PAYMENT' ? 'warning' : 'info'" :size="14" />
              <span>{{ reminder.action === 'DELETE_PAYMENT' ? '对应资金流水已被删除，请同步删除此收款' : '资金流水已记录收款，请及时补录至账本' }}</span>
            </div>

            <!-- Card Footer: Amount & Action Button -->
            <footer class="fui-card-footer">
              <div class="fui-amount-block">
                <span class="fui-amount-lbl">待办金额</span>
                <span class="fui-amount-val">
                  <span class="fui-currency">¥</span>{{ formatMoney(reminder.amount) }}
                </span>
              </div>

              <div class="fui-card-btn-wrap">
                <Button
                  v-if="reminder.ledgerStatus === 'ACTIVE'"
                  :class="reminder.action === 'DELETE_PAYMENT' ? 'fui-btn-action-danger' : 'fui-btn-action-primary'"
                  size="small"
                  @click="emit('select', reminder)"
                >
                  <FluentIcon :name="reminder.action === 'DELETE_PAYMENT' ? 'delete' : 'save'" :size="14" />
                  <span>{{ reminder.action === 'DELETE_PAYMENT' ? '去删除流水' : '去记收款' }}</span>
                </Button>
                <span v-else class="fui-archived-tag">账本已归档</span>
              </div>
            </footer>
          </article>
        </div>
      </div>
    </Transition>
  </aside>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 — Payment Reminder Widget (Flyout & Capsule)
   ═══════════════════════════════════════════════════════════════ */

.fui-reminder-wrapper {
  position: absolute;
  right: 20px;
  bottom: 20px;
  z-index: 25;
  pointer-events: none; /* children re-enable pointer-events */
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-family: var(--fui-font-base, "Segoe UI", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif);
}

/* ── 1. Floating Capsule Pill (折叠胶囊) ── */
.fui-reminder-capsule {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  height: 38px;
  padding: 0 14px 0 10px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-full, 9999px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-1, #242424);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12), 0 0 2px rgba(0, 0, 0, 0.08);
  cursor: pointer;
  outline: none;
  transition: transform 0.12s ease, box-shadow 0.12s ease, border-color 0.12s ease, background-color 0.12s ease;
}

.fui-reminder-capsule:hover {
  border-color: var(--fui-brand, #0F6CBD);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15), 0 0 2px rgba(15, 108, 189, 0.2);
  transform: translateY(-2px);
}

.fui-reminder-capsule:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #000000);
  outline-offset: 2px;
}

/* 脉冲动画 - 提示有新待办 */
.fui-reminder-capsule.is-pulsing {
  animation: fui-pulse-scale 1.5s ease-in-out infinite;
}

.fui-reminder-capsule.is-pulsing::before {
  content: '';
  position: absolute;
  inset: -4px;
  border-radius: inherit;
  background: var(--fui-brand, #0F6CBD);
  opacity: 0;
  animation: fui-pulse-ring 1.5s ease-out infinite;
  pointer-events: none;
}

.fui-reminder-capsule.is-pulsing.has-delete::before {
  background: var(--fui-danger-fg, #BC1010);
}

@keyframes fui-pulse-scale {
  0%, 100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.02);
  }
}

@keyframes fui-pulse-ring {
  0% {
    opacity: 0.4;
    transform: scale(1);
  }
  100% {
    opacity: 0;
    transform: scale(1.15);
  }
}

.fui-capsule-icon-wrap {
  position: relative;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-full, 9999px);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-size: 13px;
}

.fui-reminder-capsule.has-delete .fui-capsule-icon-wrap {
  background-color: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
}

.fui-capsule-dot {
  position: absolute;
  top: -1px;
  right: -1px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: var(--fui-danger-fg, #BC1010);
  border: 1.5px solid var(--fui-neutral-bg-1, #FFFFFF);
}

.fui-capsule-text {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.fui-capsule-title {
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.fui-capsule-badge {
  padding: 0 6px;
  height: 18px;
  border-radius: 9999px;
  background-color: var(--fui-brand, #0F6CBD);
  color: #FFFFFF;
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.fui-reminder-capsule.has-delete .fui-capsule-badge {
  background-color: var(--fui-danger-fg, #BC1010);
}

.fui-capsule-sum {
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: var(--fui-text-2, #424242);
  font-size: 12px;
}

.fui-capsule-arrow {
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  margin-left: 2px;
}

/* ── 2. Fluent 2 Flyout Panel (展开卡片) ── */
.fui-reminder-panel {
  pointer-events: auto;
  width: min(420px, calc(100vw - 40px));
  max-height: 520px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: 0 0 2px rgba(0, 0, 0, 0.12), 0 12px 28px rgba(0, 0, 0, 0.16);
  overflow: hidden;
  will-change: transform, opacity;
}

/* Header */
.fui-reminder-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
}

.fui-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.fui-header-badge-icon {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-size: 16px;
}

.fui-header-badge-icon.is-danger {
  background-color: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
}

.fui-header-info {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.fui-header-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-header-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 1.3;
}

.fui-header-counter {
  padding: 0 6px;
  height: 18px;
  border-radius: 9999px;
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-2, #424242);
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.fui-header-subtitle {
  margin: 0;
  font-size: 11.5px;
  color: var(--fui-text-3, #616161);
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fui-header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.fui-header-btn {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  color: var(--fui-text-3, #616161);
  font-size: 14px;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.fui-header-btn:hover {
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-1, #242424);
}

/* Body / List */
.fui-reminder-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 380px;
  padding: 12px;
  overflow-y: auto;
  background-color: var(--fui-neutral-bg-3, #F5F5F5);
}

.fui-reminder-loading,
.fui-reminder-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px 12px;
  color: var(--fui-text-3, #616161);
  font-size: 13px;
}

.fui-spin {
  animation: fui-spin-anim 1s linear infinite;
}

@keyframes fui-spin-anim {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* Single Reminder Card */
.fui-reminder-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 6px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card, 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14));
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.fui-reminder-card:hover {
  border-color: var(--fui-stroke-1, #D1D1D1);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
}

.fui-reminder-card.is-action-delete {
  border-left: 3px solid var(--fui-danger-fg, #BC1010);
}

/* Card Top: Tag + Address */
.fui-card-top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.fui-status-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 6px;
  border-radius: var(--fui-radius-sm, 2px);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  flex-shrink: 0;
}

.fui-status-tag--brand {
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  border: 1px solid var(--fui-brand-border, #B4D6FA);
}

.fui-status-tag--danger {
  background-color: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
  border: 1px solid var(--fui-danger-stroke, #F8B6BC);
}

.fui-card-address {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
  color: var(--fui-text-1, #242424);
  font-size: 13px;
  font-weight: 600;
}

.fui-card-address i {
  color: var(--fui-brand, #0F6CBD);
  font-size: 14px;
  flex-shrink: 0;
}

.fui-reminder-card.is-action-delete .fui-card-address i {
  color: var(--fui-danger-fg, #BC1010);
}

.fui-address-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Card Meta Pills */
.fui-card-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}

.fui-meta-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
}

.fui-meta-pill i {
  font-size: 12px;
  color: var(--fui-text-3, #616161);
}

/* Card Callout */
.fui-card-callout {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 10px;
  border-radius: var(--fui-radius-sm, 2px);
  font-size: 11.5px;
  line-height: 1.4;
}

.fui-card-callout i {
  font-size: 13px;
  margin-top: 1px;
  flex-shrink: 0;
}

.fui-callout--info {
  background-color: var(--fui-info-bg, #EFF6FC);
  border: 1px solid var(--fui-info-stroke, #B8D9F8);
  color: var(--fui-info-fg, #0F6CBD);
}

.fui-callout--danger {
  background-color: var(--fui-danger-bg, #FDF3F4);
  border: 1px solid var(--fui-danger-stroke, #F8B6BC);
  color: var(--fui-danger-fg, #BC1010);
}

/* Card Footer */
.fui-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 6px;
  border-top: 1px solid var(--fui-stroke-subtle, #F0F0F0);
}

.fui-amount-block {
  display: flex;
  flex-direction: column;
}

.fui-amount-lbl {
  font-size: 11px;
  color: var(--fui-text-3, #616161);
  font-weight: 500;
}

.fui-amount-val {
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  font-size: 15px;
  font-weight: 700;
  color: var(--fui-text-1, #242424);
  line-height: 1.2;
}

.fui-currency {
  font-size: 12px;
  font-weight: 600;
  margin-right: 1px;
}

.fui-reminder-card.is-action-delete .fui-amount-val {
  color: var(--fui-danger-fg, #BC1010);
}

.fui-card-btn-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}

:deep(.fui-btn-action-primary.p-button) {
  height: 28px;
  padding: 0 12px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand, #0F6CBD) !important;
  border: 1px solid var(--fui-brand, #0F6CBD) !important;
  color: #FFFFFF !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  box-shadow: none !important;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

:deep(.fui-btn-action-primary.p-button:hover) {
  background: var(--fui-brand-hover, #115EA3) !important;
  border-color: var(--fui-brand-hover, #115EA3) !important;
}

:deep(.fui-btn-action-danger.p-button) {
  height: 28px;
  padding: 0 12px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-danger-fg, #BC1010) !important;
  border: 1px solid var(--fui-danger-fg, #BC1010) !important;
  color: #FFFFFF !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  box-shadow: none !important;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

:deep(.fui-btn-action-danger.p-button:hover) {
  background: #A80000 !important;
  border-color: #A80000 !important;
}

.fui-archived-tag {
  font-size: 11px;
  font-weight: 500;
  color: var(--fui-text-3, #616161);
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm, 2px);
  background: var(--fui-neutral-bg-4, #F0F0F0);
}

/* ── 3. Smooth Morph Transitions (zero layout jump) ── */
.fui-reminder-fade-enter-active,
.fui-reminder-fade-leave-active {
  transition: opacity 80ms ease, transform 80ms cubic-bezier(0, 0, 0.2, 1);
  will-change: opacity, transform;
}

.fui-reminder-fade-enter-from {
  opacity: 0;
  transform: translateY(4px) scale(0.97);
}

.fui-reminder-fade-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.97);
}

/* ── 4. Dark Theme Adaptations ── */
:global(.dark) .fui-reminder-panel,
:global([data-theme="dark"]) .fui-reminder-panel {
  background-color: #1F1F1F;
  border-color: #383838;
  box-shadow: 0 0 2px rgba(0, 0, 0, 0.3), 0 12px 28px rgba(0, 0, 0, 0.4);
}

:global(.dark) .fui-reminder-header,
:global([data-theme="dark"]) .fui-reminder-header {
  background-color: #1F1F1F;
  border-color: #383838;
}

:global(.dark) .fui-reminder-body,
:global([data-theme="dark"]) .fui-reminder-body {
  background-color: #141414;
}

:global(.dark) .fui-reminder-card,
:global([data-theme="dark"]) .fui-reminder-card {
  background-color: #242424;
  border-color: #383838;
}

:global(.dark) .fui-reminder-capsule,
:global([data-theme="dark"]) .fui-reminder-capsule {
  background-color: #242424;
  border-color: #383838;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
}

:global(.dark) .fui-card-footer,
:global([data-theme="dark"]) .fui-card-footer {
  border-color: #333333;
}
</style>
