<script setup lang="ts">
import LedgerKpiRow from './debt/LedgerKpiRow.vue'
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

/* Teleported ledger surfaces do not inherit from .ledger-workspace. */
.lf-dialog,
.ql-dialog,
.tx-dialog,
.deposit-picker-dialog {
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
  --font-number: var(--font-ui, "HarmonyOS Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);
  --font-mono: var(--font-ui, "HarmonyOS Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);
  --color-primary-glow: rgba(15, 108, 189, .14);
  --color-primary-shadow: rgba(15, 108, 189, .2);
}

.lf-dialog.p-dialog,
.ql-dialog.p-dialog,
.tx-dialog.p-dialog,
.deposit-picker-dialog.p-dialog {
  border-color: #E5E5E5 !important;
  border-radius: 8px !important;
  background: #FFFFFF;
  box-shadow: 0 0 8px rgba(0, 0, 0, 0.06), 0 16px 32px rgba(0, 0, 0, 0.08) !important;
}

/* 上面那组值写死了浅色：近白描边还带 !important，压过弹窗自己的
   var(--fui-stroke-2)，暗色下就在深色面板四周刷出一圈白边；根面板的白底
   同样压过弹窗的 background-color（0,2,0 > 0,1,0），只是被 header/content/
   footer 盖住，只剩描边露出来。浅色外观保持不动，这里只在 .dark 下覆盖。
   阴影不动：黑色投影在暗底上本就看不出来。 */
.dark .lf-dialog.p-dialog,
.dark .ql-dialog.p-dialog,
.dark .tx-dialog.p-dialog,
.dark .deposit-picker-dialog.p-dialog {
  border-color: var(--fui-stroke-2, #383838) !important;
  background: var(--fui-neutral-bg-1, #242424);
}

.lf-input-wrap:focus-within,
.lf-autocomplete-wrap:focus-within,
.ql-input-wrap:focus-within,
.dtx-input-wrap:focus-within {
  border-color: #0F6CBD !important;
  box-shadow: 0 0 0 1px #0F6CBD !important;
}

.lf-dialog .p-button:not(.p-button-outlined):not(.p-button-text),
.ql-dialog .p-button:not(.p-button-outlined):not(.p-button-text),
.deposit-picker-dialog .p-button:not(.p-button-outlined):not(.p-button-text) {
  border-color: #0F6CBD;
  background: #0F6CBD;
  color: #FFFFFF;
}

.lf-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover,
.ql-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover,
.deposit-picker-dialog .p-button:not(.p-button-outlined):not(.p-button-text):hover {
  border-color: #115EA3;
  background: #115EA3;
}

.dark .lf-dialog,
.dark .ql-dialog,
.dark .tx-dialog,
.dark .deposit-picker-dialog {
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
