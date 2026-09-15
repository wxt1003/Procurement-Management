<script setup lang="ts">
/**
 * 「忽略收款待办」的最后一道门。
 *
 * 只在**找不到证据**时才会出现：账本里凡有一笔同地址同金额、日期在 ±7 天内、
 * 又没被认领的收款，后端会直接把两边接上，用户根本看不到这个框。
 * 走到这里意味着系统找过、没找着，接下来纯靠用户自己担保 —— 所以这里不说
 * 「确定吗？」这种没有信息量的话，而是把**查了什么、忽略之后会怎样、
 * 如果判断错了该怎么办**三件事摊开写清楚。
 */
import { computed } from 'vue'
import Dialog from 'primevue/dialog'
import type { AccountPaymentReminder } from '../../types'

const props = defineProps<{
  visible: boolean
  reminder: AccountPaymentReminder | null
  /** 请求处理中：防连点，也让用户知道按钮已经响应了 */
  busy?: boolean
}>()

const emit = defineEmits<{
  close: []
  confirm: []
  register: []
}>()

const MATCH_WINDOW_DAYS = 7

function shiftDate(iso: string, days: number) {
  const base = new Date(`${iso}T00:00:00`)
  if (Number.isNaN(base.getTime())) return iso
  base.setDate(base.getDate() + days)
  const month = String(base.getMonth() + 1).padStart(2, '0')
  const day = String(base.getDate()).padStart(2, '0')
  return `${base.getFullYear()}-${month}-${day}`
}

const amountText = computed(() => `¥${(props.reminder?.amount ?? 0).toLocaleString()}`)
const windowText = computed(() => {
  const date = props.reminder?.date ?? ''
  if (!date) return ''
  return `${shiftDate(date, -MATCH_WINDOW_DAYS)} ～ ${shiftDate(date, MATCH_WINDOW_DAYS)}`
})
</script>

<template>
  <Dialog
    :visible="props.visible"
    modal
    class="rig-dialog"
    :style="{ width: '520px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    @update:visible="v => { if (!v) emit('close') }"
  >
    <template #header>
      <div class="rig-header">
        <div class="rig-title">确认忽略这笔收款待办？</div>
        <p class="rig-desc">账本里没找到对得上的收款记录，忽略前请先确认下面的内容</p>
      </div>
    </template>

    <div v-if="props.reminder" class="rig-body">
      <!-- 这笔待办说的是哪笔钱：把用户要判断的事实先摆全 -->
      <section class="rig-card">
        <h4 class="rig-card-head">这笔资金流水</h4>
        <dl class="rig-facts">
          <div class="rig-fact">
            <dt>欠款地址</dt>
            <dd>{{ props.reminder.ledgerAddress }}</dd>
          </div>
          <div class="rig-fact">
            <dt>客户</dt>
            <dd>{{ props.reminder.customer }}</dd>
          </div>
          <div class="rig-fact">
            <dt>入账日期</dt>
            <dd class="rig-num">{{ props.reminder.date }}</dd>
          </div>
          <div class="rig-fact">
            <dt>金额</dt>
            <dd class="rig-num rig-amount">{{ amountText }}</dd>
          </div>
          <div v-if="props.reminder.paymentMethod" class="rig-fact">
            <dt>收款方式</dt>
            <dd>{{ props.reminder.paymentMethod }}</dd>
          </div>
          <div v-if="props.reminder.remark" class="rig-fact rig-fact--wide">
            <dt>备注</dt>
            <dd>{{ props.reminder.remark }}</dd>
          </div>
        </dl>
      </section>

      <!-- 系统查过什么：让用户知道这个弹窗不是走过场 -->
      <section class="rig-block">
        <h4 class="rig-block-head">
          <FluentIcon name="search" :size="16" />
          <span>已经查过了</span>
        </h4>
        <p class="rig-block-text">
          在「{{ props.reminder.ledgerAddress }}」的账本里找过：<strong>没有</strong>金额正好是
          {{ amountText }}、日期落在 <span class="rig-num">{{ windowText }}</span> 之间、
          且尚未与资金流水关联的收款记录。
        </p>
      </section>

      <!-- 后果：分成「会变的」和「不会变的」，避免用户以为忽略等于记账 -->
      <section class="rig-block rig-block--warn">
        <h4 class="rig-block-head">
          <FluentIcon name="warning" :size="16" />
          <span>忽略之后</span>
        </h4>
        <ul class="rig-list">
          <li>这条提醒不再出现，工具栏待办角标里也不再计它。</li>
          <li>
            <strong>账本余额不会有任何变化</strong>——忽略只是不再提醒，
            并不等于把这笔钱记进了账本。
          </li>
          <li>
            如果这笔钱其实<strong>没有</strong>记进账本，那么客户欠款会一直多算
            {{ amountText }}，对账时才会发现。
          </li>
          <li>点错了可以找回：待办面板底部的「已忽略」里能把它恢复回来。</li>
        </ul>
      </section>

      <p class="rig-tip">
        拿不准的话，选「去登记这笔收款」更稳妥：登记后金额若与资金流水一致，待办同样会消失。
      </p>
    </div>

    <template #footer>
      <div class="rig-footer">
        <button type="button" class="rig-btn rig-btn--ghost" :disabled="props.busy" @click="emit('close')">
          取消
        </button>
        <button type="button" class="rig-btn rig-btn--primary" :disabled="props.busy" @click="emit('register')">
          去登记这笔收款
        </button>
        <button type="button" class="rig-btn rig-btn--warn" :disabled="props.busy" @click="emit('confirm')">
          {{ props.busy ? '处理中…' : '仍然忽略' }}
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.rig-header { min-width: 0; }

.rig-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 1.4;
}

.rig-desc {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  line-height: 1.5;
}

.rig-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-family: var(--fui-font-base);
  font-size: 13px;
  color: var(--fui-text-2, #424242);
}

/* ── 事实卡片 ── */
.rig-card {
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
}

.rig-card-head {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-3, #616161);
}

.rig-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
  margin: 0;
}

.rig-fact { min-width: 0; }
.rig-fact--wide { grid-column: 1 / -1; }

.rig-fact dt {
  font-size: 11px;
  color: var(--fui-text-3, #616161);
  line-height: 1.4;
}

.rig-fact dd {
  margin: 2px 0 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.rig-num {
  font-family: var(--fui-font-number, inherit);
  font-variant-numeric: tabular-nums;
}

.rig-amount { font-size: 15px; }

/* ── 说明区块 ── */
.rig-block {
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-left: 3px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
}

.rig-block--warn {
  border-color: var(--fui-warning-stroke, #FFE17B);
  border-left-color: var(--fui-warning-fg, #835B00);
  background: var(--fui-warning-bg, #FFF4CE);
}

.rig-block-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.rig-block-text {
  margin: 0;
  line-height: 1.6;
}

.rig-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  line-height: 1.6;
}

.rig-tip {
  margin: 0;
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  line-height: 1.6;
}

/* ── 按钮 ── */
.rig-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.rig-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md, 4px);
  border: 1px solid transparent;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.rig-btn:disabled { opacity: 0.6; cursor: default; }

.rig-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1, #0F6CBD);
  outline-offset: 2px;
}

.rig-btn--ghost {
  border-color: var(--fui-stroke-1, #D1D1D1);
  background: transparent;
  color: var(--fui-text-2, #424242);
}

.rig-btn--ghost:hover:not(:disabled) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, .04));
}

/* 「去登记」才是多数情况下的正解，给它主按钮的分量 */
.rig-btn--primary {
  border-color: var(--fui-brand, #0F6CBD);
  background: var(--fui-brand, #0F6CBD);
  color: #FFFFFF;
}

.rig-btn--primary:hover:not(:disabled) {
  border-color: var(--fui-brand-hover, #115EA3);
  background: var(--fui-brand-hover, #115EA3);
}

/* 忽略是有代价的动作：留成描边的警示态，不做成一眼就想点的实心按钮 */
.rig-btn--warn {
  border-color: var(--fui-warning-fg, #835B00);
  background: transparent;
  color: var(--fui-warning-fg, #835B00);
}

.rig-btn--warn:hover:not(:disabled) {
  background: var(--fui-warning-bg, #FFF4CE);
}

:global(.dark) .rig-card {
  background: #242424;
  border-color: #383838;
}

:global(.dark) .rig-block { border-color: #383838; }
</style>
