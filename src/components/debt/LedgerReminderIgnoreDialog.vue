<script setup lang="ts">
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

const amountText = computed(() => `¥${(props.reminder?.amount ?? 0).toLocaleString()}`)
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

      </div>
    </template>

    <div v-if="props.reminder" class="rig-body">
      <p class="rig-block-text">
        隐藏「{{ props.reminder.ledgerAddress }}」{{ props.reminder.date }}的 {{ amountText }} 收款待办。
        可在待办面板的「已忽略」中恢复。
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
          {{ props.busy ? '处理中…' : '确认忽略' }}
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

.rig-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2, #424242);
}

/* ── 说明区块 ── */
.rig-block-text {
  margin: 0;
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
  padding: 0 12px;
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
  color: var(--fui-on-brand);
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

</style>
