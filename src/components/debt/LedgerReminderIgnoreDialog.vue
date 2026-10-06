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
      <!-- 系统查过什么：让用户知道这个弹窗不是走过场 -->
      <section class="rig-block">
        <h4 class="rig-block-head">
          <FluentIcon name="search" :size="16" />
          <span>已经查过了</span>
        </h4>
        <p class="rig-block-text">
          在<strong>「{{ props.reminder.ledgerAddress }}」</strong>的账本里<strong>没有</strong>找到金额正好是<strong>{{ amountText }}</strong>的付款记录，搜索日期<span class="rig-num">{{ windowText }}</span> 。
        </p>
      </section>

      <!-- 后果：分成「会变的」和「不会变的」，避免用户以为忽略等于记账 -->
      <section class="rig-block rig-block--warn">
        <h4 class="rig-block-head">
          <FluentIcon name="warning" :size="16" />
          <span>忽略之后</span>
        </h4>
        <ul class="rig-list">
          <li>这条提醒不再出现，请仔细<strong>核对账目</strong>再决定是否真的要忽略。</li>
          <li>
            <strong>忽略后账本余额不会有任何变化</strong>——只是不再提醒。
          </li>
          <li>
            如果这笔钱已收款，<strong>但没有</strong>记进账本，那么客户欠款会多算
            {{ amountText }}。
          </li>
          <li>点错了可以找回：待办面板底部的「已忽略」里能把它恢复回来。</li>
        </ul>
      </section>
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
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 1.4;
}

.rig-desc {
  margin: 4px 0 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  line-height: 1.5;
}

.rig-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2, #424242);
}

.rig-num {
  font-family: var(--fui-font-number, inherit);
  font-variant-numeric: tabular-nums;
}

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
  font-size: var(--fui-fs-sm);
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
  font-size: var(--fui-fs-sm);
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
  font-size: var(--fui-fs-base);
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

.dark .rig-block { border-color: #383838; }
</style>
