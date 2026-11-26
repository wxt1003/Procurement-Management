<script setup lang="ts">
import LedgerKpiRow from './debt/LedgerKpiRow.vue'
import PageStatBar from './common/PageStatBar.vue'
import LedgerToolbar from './debt/LedgerToolbar.vue'
import LedgerReminderBar from './debt/LedgerReminderBar.vue'
import LedgerListPanel from './debt/LedgerListPanel.vue'
import LedgerDetailPane from './debt/LedgerDetailPane.vue'
import LedgerWorkspaceOverlays from './debt/LedgerWorkspaceOverlays.vue'
import { provideLedgerWorkspace } from '../composables/useLedgerWorkspace'

const {
  totalReceivable,
  monthDebt,
  monthDebtCount,
  monthLedgerReduction,
  monthAccountReceipt,
  monthAccountReceiptCount,
  topCustomers,
  debtLedgerCount,
  activeLedgerCount,
  creditLedgerCount,
} = provideLedgerWorkspace()
</script>

<template>
  <main class="ledger-workspace" aria-label="客户欠款台账工作台">
    <PageStatBar aria-label="台账概览">
      <LedgerKpiRow
        :total-receivable="totalReceivable"
        :month-debt="monthDebt"
        :month-debt-count="monthDebtCount"
        :month-ledger-reduction="monthLedgerReduction"
        :month-account-receipt="monthAccountReceipt"
        :month-account-receipt-count="monthAccountReceiptCount"
        :top-customers="topCustomers"
        :debt-ledger-count="debtLedgerCount"
        :active-ledger-count="activeLedgerCount"
        :credit-ledger-count="creditLedgerCount"
      />
    </PageStatBar>

    <LedgerToolbar />

    <LedgerReminderBar />

    <section class="ledger-body" aria-label="账本列表与流水详情">
      <LedgerListPanel />
      <LedgerDetailPane />
    </section>
  </main>

  <LedgerWorkspaceOverlays />
</template>

<style src="../styles/ledger-shared.css"></style>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 — LedgerWorkspace
   ═══════════════════════════════════════════════════════════════ */

/* Workspace container */
.ledger-workspace {
  /* --fui-* 由 src/styles/fluent-tokens.css 统一提供；此处只保留
     业务别名与布局。 */

  --radius-pill: var(--fui-radius-full);
  --shadow-card: var(--fui-shadow-card);
  --ledger-primary: var(--fui-brand);
  --ledger-debt: var(--fui-danger-fg);
  --ledger-credit: var(--fui-brand);
  --ledger-success: var(--fui-success-fg);
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 0 20px 16px;
  overflow: hidden;
  position: relative;
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

/* Split pane — left list + right detail */
.ledger-body {
  display: flex;
  flex: 1;
  gap: 12px;
  min-height: 0;
  overflow: hidden;
}


/* 原生 button / [role=button] 的焦点环 —— 与 Aura 的 focusRing token 对齐（1px solid, offset 2px）。
   PrimeVue 控件排除在外：它们自带 Aura 焦点环，这里再画一层会叠成粗环。
   只用 :focus-visible，鼠标点击不再留环。 */
.ledger-workspace :deep(button:not(.p-button):focus-visible),
.ledger-workspace :deep([role="button"]:not(.p-button):focus-visible) {
  outline: 1px solid var(--fui-brand, #0F6CBD);
  outline-offset: 2px;
}

/* 原生 input/textarea 焦点（PrimeVue .p-* 控件焦点已由全局 Aura token 接管） */
.ledger-workspace input:focus,
.ledger-workspace input:focus-visible,
.ledger-workspace textarea:focus,
.ledger-workspace textarea:focus-visible {
  outline: none !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  box-shadow: none !important;
}

@media (max-width: 1180px) {
  .ledger-workspace {
    overflow-y: auto;
    padding: 0 16px 16px;
    --psb-px: 16px;
  }
  .ledger-body {
    flex-direction: column;
    overflow: visible;
  }
}
</style>

<style>
/* ═══════════════════════════════════════════════════════════════
   Dialog & Mask Transitions — Fluent 2 smooth animations
   ═══════════════════════════════════════════════════════════════ */

/* Dialog mask fade transition */
.p-dialog-mask {
  transition: background-color 150ms cubic-bezier(0.33, 0, 0.67, 1);
  will-change: background-color;
}

.p-dialog-mask.p-dialog-mask-leave-active {
  transition: background-color 100ms cubic-bezier(0.33, 0, 0.67, 1);
}

/* Dialog enter/leave transition */
.p-dialog {
  transition: transform 150ms cubic-bezier(0.33, 0, 0.67, 1),
              opacity 150ms cubic-bezier(0.33, 0, 0.67, 1);
  will-change: transform, opacity;
}

.p-dialog-mask-enter-from .p-dialog {
  transform: scale(0.95);
  opacity: 0;
}

.p-dialog-mask-enter-active .p-dialog {
  transition: transform 150ms cubic-bezier(0, 0, 0, 1),
              opacity 150ms cubic-bezier(0, 0, 0, 1);
}

.p-dialog-mask-leave-active .p-dialog {
  transform: scale(0.98);
  opacity: 0;
  transition: transform 100ms cubic-bezier(0.33, 0, 0.67, 1),
              opacity 100ms cubic-bezier(0.33, 0, 0.67, 1);
}

/* Reduce motion support */
@media (prefers-reduced-motion: reduce) {
  .ledger-workspace,
  .ledger-workspace *,
  .p-dialog-mask,
  .p-dialog {
    animation-duration: 1ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 1ms !important;
  }
}

/* ═══════════════════════════════════════════════════════════════
   Teleported ledger surfaces
   ═══════════════════════════════════════════════════════════════ */

/* 弹窗被 Teleport 到 body，不在 .ledger-workspace 里面；--fui-* 定义在 :root 上，直接可用。
   以前这里抄了一份浅色字面值，暗色再单独打补丁（白边问题），现在跟 token 走。 */
.lf-dialog.p-dialog,
.ql-dialog.p-dialog,
.tx-dialog.p-dialog,
.deposit-picker-dialog.p-dialog {
  border-color: var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
}

.lf-input-wrap:focus-within,
.lf-autocomplete-wrap:focus-within,
.ql-input-wrap:focus-within,
.dtx-input-wrap:focus-within {
  border-color: var(--fui-brand) !important;
  box-shadow: 0 0 0 1px var(--fui-brand) !important;
}

.lf-dialog .p-button:not(.p-button-outlined):not(.p-button-text),
.ql-dialog .p-button:not(.p-button-outlined):not(.p-button-text),
.deposit-picker-dialog .p-button:not(.p-button-outlined):not(.p-button-text) {
  border-color: var(--fui-brand);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
}

.lf-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover,
.ql-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover,
.deposit-picker-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover {
  border-color: var(--fui-brand-hover);
  background: var(--fui-brand-hover);
}
</style>
