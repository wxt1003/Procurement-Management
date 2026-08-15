<script setup lang="ts">
import LedgerKpiRow from './debt/LedgerKpiRow.vue'
import LedgerToolbar from './debt/LedgerToolbar.vue'
import LedgerListPanel from './debt/LedgerListPanel.vue'
import LedgerDetailPane from './debt/LedgerDetailPane.vue'
import LedgerWorkspaceOverlays from './debt/LedgerWorkspaceOverlays.vue'
import { provideLedgerWorkspace } from '../composables/useLedgerWorkspace'

const {
  totalReceivable,
  debtLedgerCount,
  activeLedgerCount,
  totalTxCount,
  creditLedgerCount,
} = provideLedgerWorkspace()
</script>

<template>
  <div class="ledger-workspace">

  <LedgerKpiRow
    :total-receivable="totalReceivable"
    :debt-ledger-count="debtLedgerCount"
    :active-ledger-count="activeLedgerCount"
    :total-tx-count="totalTxCount"
    :credit-ledger-count="creditLedgerCount"
  />

  <LedgerToolbar />

  <!-- Body: list + inline pane -->
  <div class="ledger-body">
    <LedgerListPanel />
    <LedgerDetailPane />
  </div>
  </div>

  <LedgerWorkspaceOverlays />
</template>

<style src="../styles/ledger-shared.css"></style>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Modern Warm ERP Theme — LedgerWorkspace
   ═══════════════════════════════════════════════════════════════ */

/* Workspace container */
.ledger-workspace {
  --ledger-primary: var(--color-primary, #ff4f00);
  --ledger-debt: var(--status-danger-solid, #dc2626);
  --ledger-credit: var(--color-primary, #ff4f00);
  --ledger-success: var(--status-success-solid, #16a34a);
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  overflow: hidden;
  position: relative;
  background: var(--color-canvas, #f8f6f0);
  color: var(--color-ink, #201515);
  font-family: inherit;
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
  gap: 24px;
  min-height: 0;
  overflow: hidden;
}

@media (max-width: 1180px) {
  .ledger-workspace { overflow-y: auto; }
  .ledger-body {
    flex-direction: column;
    overflow: visible;
  }
}
</style>
