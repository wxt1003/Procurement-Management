<script setup lang="ts">
import LedgerKpiRow from './debt/LedgerKpiRow.vue'
import LedgerToolbar from './debt/LedgerToolbar.vue'
import LedgerListPanel from './debt/LedgerListPanel.vue'
import LedgerDetailPane from './debt/LedgerDetailPane.vue'
import LedgerWorkspaceOverlays from './debt/LedgerWorkspaceOverlays.vue'
import { provideLedgerWorkspace } from '../composables/useLedgerWorkspace'

const {
  totalReceivable,
  monthDebt,
  monthDebtCount,
  monthPayment,
  monthPaymentCount,
  topCustomers,
  debtLedgerCount,
  activeLedgerCount,
  creditLedgerCount,
} = provideLedgerWorkspace()
</script>

<template>
  <main class="ledger-workspace" aria-label="客户欠款台账工作台">
    <section aria-label="台账概览">
      <LedgerKpiRow
        :total-receivable="totalReceivable"
        :month-debt="monthDebt"
        :month-debt-count="monthDebtCount"
        :month-payment="monthPayment"
        :month-payment-count="monthPaymentCount"
        :top-customers="topCustomers"
        :debt-ledger-count="debtLedgerCount"
        :active-ledger-count="activeLedgerCount"
        :credit-ledger-count="creditLedgerCount"
      />
    </section>

    <LedgerToolbar />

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
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-border: #B4D6FA;
  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E5E5E5;
  --fui-stroke-subtle: #F0F0F0;
  --fui-stroke-focus-1: #000000;
  --fui-stroke-focus-2: #FFFFFF;
  --fui-success-bg: #DFF6DD;
  --fui-success-fg: #0E700E;
  --fui-success-stroke: #B1E5AF;
  --fui-warning-bg: #FFF4CE;
  --fui-warning-fg: #835B00;
  --fui-warning-stroke: #FFE17B;
  --fui-danger-bg: #FDF3F4;
  --fui-danger-fg: #BC1010;
  --fui-danger-stroke: #F8B6BC;
  --fui-info-bg: #EFF6FC;
  --fui-info-fg: #0F6CBD;
  --fui-info-stroke: #B8D9F8;
  /* Feather-light clean elevation */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-full: 9999px;
  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --fui-font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  --color-primary: var(--fui-brand);
  --color-primary-hover: var(--fui-brand-hover);
  --color-primary-soft: var(--fui-brand-subtle);
  --color-canvas: var(--fui-neutral-bg-1);
  --color-canvas-soft: var(--fui-neutral-bg-2);
  --color-ink: var(--fui-text-1);
  --color-ink-faint: var(--fui-text-3);
  --color-body: var(--fui-text-2);
  --color-body-mid: var(--fui-text-3);
  --color-mute: var(--fui-stroke-1);
  --color-border-subtle: var(--fui-stroke-2);
  --text-primary: var(--fui-text-1);
  --text-secondary: var(--fui-text-2);
  --text-tertiary: var(--fui-text-3);
  --status-danger-solid: var(--fui-danger-fg);
  --status-danger-bg: var(--fui-danger-bg);
  --status-danger-border: var(--fui-danger-stroke);
  --status-success-solid: var(--fui-success-fg);
  --status-success-bg: var(--fui-success-bg);
  --status-success-border: var(--fui-success-stroke);
  --status-warning-text: var(--fui-warning-fg);
  --status-warning-bg: var(--fui-warning-bg);
  --status-warning-border: var(--fui-warning-stroke);
  --status-info-solid: var(--fui-info-fg);
  --status-info-text: var(--fui-info-fg);
  --status-info-bg: var(--fui-info-bg);
  --status-info-border: var(--fui-info-stroke);
  --radius-sm: var(--fui-radius-md);
  --radius-md: var(--fui-radius-md);
  --radius-lg: var(--fui-radius-lg);
  --radius-pill: var(--fui-radius-full);
  --shadow-card: var(--fui-shadow-card);
  --font-mono: var(--fui-font-number);
  --font-number: var(--fui-font-number);
  --ledger-primary: var(--fui-brand);
  --ledger-debt: var(--fui-danger-fg);
  --ledger-credit: var(--fui-brand);
  --ledger-success: var(--fui-success-fg);
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px 20px;
  overflow: hidden;
  position: relative;
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

.ledger-workspace :deep(.kpi-item) {
  align-items: flex-start;
  text-align: left;
}
.ledger-workspace :deep(.kpi-item .kpi-lbl),
.ledger-workspace :deep(.kpi-item .kpi-val),
.ledger-workspace :deep(.kpi-item .kpi-sub) {
  width: 100%;
  text-align: left;
}

/* Split pane — left list + right detail */
.ledger-body {
  display: flex;
  flex: 1;
  gap: 12px;
  min-height: 0;
  overflow: hidden;
}

:global(.dark) .ledger-workspace,
:global([data-theme="dark"]) .ledger-workspace {
  --fui-brand: #115EA3;
  --fui-brand-hover: #0F6CBD;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #0E2942;
  --fui-brand-border: #1E4976;
  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-bg-5: #2E2E2E;
  --fui-neutral-hover: rgba(255, 255, 255, .06);
  --fui-neutral-pressed: rgba(255, 255, 255, .09);
  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-stroke-1: #525252;
  --fui-stroke-2: #3D3D3D;
  --fui-stroke-subtle: #292929;
  --fui-success-bg: #0B2912;
  --fui-success-fg: #54B054;
  --fui-success-stroke: #1B5E28;
  --fui-warning-bg: #2B2004;
  --fui-warning-fg: #FCE183;
  --fui-warning-stroke: #6B531D;
  --fui-danger-bg: #381316;
  --fui-danger-fg: #F8727E;
  --fui-danger-stroke: #782229;
  --fui-info-bg: #0A243D;
  --fui-info-fg: #6EB3F7;
  --fui-info-stroke: #164877;
  --fui-stroke-focus-1: #FFFFFF;
  --fui-stroke-focus-2: #000000;
}

/* Clean focus styles for interactive elements */
.ledger-workspace :deep(button:focus),
.ledger-workspace :deep(button:focus-visible),
.ledger-workspace :deep([role="button"]:focus),
.ledger-workspace :deep([role="button"]:focus-visible),
.ledger-workspace :deep(.p-button:focus),
.ledger-workspace :deep(.p-button:focus-visible),
.ledger-workspace :deep(.p-select:focus),
.ledger-workspace :deep(.p-select:focus-visible) {
  outline: none !important;
  box-shadow: none !important;
}

/* Card keyboard navigation focus */
.ledger-workspace :deep(.ledger-card:focus-visible) {
  outline: 2px solid var(--fui-stroke-focus-1, #000000) !important;
  outline-offset: 2px !important;
}

/* Form text inputs & search boxes: 1px Fluent 2 Brand Blue border, zero extra box-shadow */
.ledger-workspace :deep(input:focus),
.ledger-workspace :deep(input:focus-visible),
.ledger-workspace :deep(textarea:focus),
.ledger-workspace :deep(textarea:focus-visible),
.ledger-workspace :deep(.p-inputtext:focus),
.ledger-workspace :deep(.p-inputtext:focus-visible) {
  outline: none !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  box-shadow: none !important;
}

@media (prefers-reduced-motion: reduce) {
  .ledger-workspace :deep(*) {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
}

@media (max-width: 1180px) {
  .ledger-workspace { overflow-y: auto; padding: 16px; }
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
:deep(.p-dialog-mask) {
  transition: background-color 150ms cubic-bezier(0.33, 0, 0.67, 1);
  will-change: background-color;
}

:deep(.p-dialog-mask.p-dialog-mask-leave-active) {
  transition: background-color 100ms cubic-bezier(0.33, 0, 0.67, 1);
}

/* Dialog enter/leave transition */
:deep(.p-dialog) {
  transition: transform 150ms cubic-bezier(0.33, 0, 0.67, 1),
              opacity 150ms cubic-bezier(0.33, 0, 0.67, 1);
  will-change: transform, opacity;
}

:deep(.p-dialog-mask-enter-from .p-dialog) {
  transform: scale(0.95);
  opacity: 0;
}

:deep(.p-dialog-mask-enter-active .p-dialog) {
  transition: transform 150ms cubic-bezier(0, 0, 0, 1),
              opacity 150ms cubic-bezier(0, 0, 0, 1);
}

:deep(.p-dialog-mask-leave-active .p-dialog) {
  transform: scale(0.98);
  opacity: 0;
  transition: transform 100ms cubic-bezier(0.33, 0, 0.67, 1),
              opacity 100ms cubic-bezier(0.33, 0, 0.67, 1);
}

/* Reduce motion support */
@media (prefers-reduced-motion: reduce) {
  :deep(.p-dialog-mask),
  :deep(.p-dialog) {
    transition-duration: 1ms !important;
  }
}

/* ═══════════════════════════════════════════════════════════════
   Teleported ledger surfaces
   ═══════════════════════════════════════════════════════════════ */

/* Teleported ledger surfaces do not inherit from .ledger-workspace. */
.lf-dialog,
.ql-dialog,
.cf-dialog,
.tx-dialog,
.deposit-picker-dialog,
.payment-reminder-panel {
  --color-primary: #0F6CBD;
  --color-primary-hover: #115EA3;
  --color-primary-soft: #EBF3FC;
  --color-canvas: #F5F5F5;
  --color-canvas-soft: #FAFAFA;
  --color-ink: #242424;
  --color-ink-faint: #616161;
  --color-body: #424242;
  --color-body-mid: #616161;
  --color-mute: #D1D1D1;
  --color-border-subtle: #E0E0E0;
  --text-primary: #242424;
  --text-secondary: #424242;
  --text-tertiary: #616161;
  --status-danger-solid: #BC1010;
  --status-danger-bg: #FDF3F4;
  --status-danger-border: #F8B6BC;
  --status-success-solid: #0E700E;
  --status-success-bg: #DFF6DD;
  --status-success-border: #B1E5AF;
  --status-warning-text: #835B00;
  --status-warning-bg: #FFF4CE;
  --status-warning-border: #FFE17B;
  --status-info-solid: #0F6CBD;
  --status-info-text: #0F6CBD;
  --status-info-bg: #EFF6FC;
  --status-info-border: #B8D9F8;
  --radius-sm: 4px;
  --radius-md: 4px;
  --radius-lg: 8px;
  --radius-pill: 9999px;
  --shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --shadow-modal: 0 0 8px rgba(0, 0, 0, 0.06), 0 16px 32px rgba(0, 0, 0, 0.08);
  --font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);
  --font-mono: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);
  --color-primary-glow: rgba(15, 108, 189, .14);
  --color-primary-shadow: rgba(15, 108, 189, .2);
}

.lf-dialog.p-dialog,
.ql-dialog.p-dialog,
.cf-dialog.p-dialog,
.tx-dialog.p-dialog,
.deposit-picker-dialog.p-dialog {
  border-color: #E5E5E5 !important;
  border-radius: 8px !important;
  background: #FFFFFF;
  box-shadow: 0 0 8px rgba(0, 0, 0, 0.06), 0 16px 32px rgba(0, 0, 0, 0.08) !important;
}

.lf-input-wrap:focus-within,
.lf-autocomplete-wrap:focus-within,
.ql-input-wrap:focus-within,
.cf-input-wrap:focus-within,
.dtx-input-wrap:focus-within {
  border-color: #0F6CBD !important;
  box-shadow: 0 0 0 1px #0F6CBD !important;
}

.lf-dialog .p-button:not(.p-button-outlined):not(.p-button-text),
.ql-dialog .p-button:not(.p-button-outlined):not(.p-button-text),
.cf-dialog .p-button:not(.p-button-outlined):not(.p-button-text),
.deposit-picker-dialog .p-button:not(.p-button-outlined):not(.p-button-text) {
  border-color: #0F6CBD;
  background: #0F6CBD;
  color: #FFFFFF;
}

.lf-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover,
.ql-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover,
.cf-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover,
.deposit-picker-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover {
  border-color: #115EA3;
  background: #115EA3;
}

.dark .lf-dialog,
.dark .ql-dialog,
.dark .cf-dialog,
.dark .tx-dialog,
.dark .deposit-picker-dialog,
.dark .payment-reminder-panel,
[data-theme="dark"] .lf-dialog,
[data-theme="dark"] .ql-dialog,
[data-theme="dark"] .cf-dialog,
[data-theme="dark"] .tx-dialog,
[data-theme="dark"] .deposit-picker-dialog,
[data-theme="dark"] .payment-reminder-panel {
  --color-primary: #479EF5;
  --color-primary-hover: #62ABF5;
  --color-primary-soft: #0E2942;
  --color-canvas: #141414;
  --color-canvas-soft: #1F1F1F;
  --color-ink: #FFFFFF;
  --color-ink-faint: #ADADAD;
  --color-body: #D6D6D6;
  --color-body-mid: #ADADAD;
  --color-mute: #525252;
  --color-border-subtle: #383838;
  --text-primary: #FFFFFF;
  --text-secondary: #D6D6D6;
  --text-tertiary: #ADADAD;
  --status-danger-solid: #F8727E;
  --status-danger-bg: #381316;
  --status-danger-border: #782229;
  --status-success-solid: #54B054;
  --status-success-bg: #0B2912;
  --status-success-border: #1B5E28;
  --status-warning-text: #FCE183;
  --status-warning-bg: #2B2004;
  --status-warning-border: #6B531D;
  --status-info-solid: #6EB3F7;
  --status-info-text: #6EB3F7;
  --status-info-bg: #0A243D;
  --status-info-border: #164877;
  --color-primary-glow: rgba(71, 158, 245, .2);
  --color-primary-shadow: rgba(71, 158, 245, .28);
}
</style>
