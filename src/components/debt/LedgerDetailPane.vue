<script setup lang="ts">
import LedgerDetailOverview from './LedgerDetailOverview.vue'
import LedgerTransactionPanel from './LedgerTransactionPanel.vue'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'

const { inlineLedger } = useLedgerWorkspace()
</script>

<template>
  <aside class="inline-pane">
    <template v-if="inlineLedger">
      <div class="inline-pane-container">
        <LedgerDetailOverview />
        <LedgerTransactionPanel />
      </div>
    </template>

    <div v-else class="inline-placeholder">
      <i class="ti ti-book-2"></i>
      <span>选择左侧账本查看流水</span>
    </div>
  </aside>
</template>

<style scoped>
/* Inline pane — glass card detail panel */
.inline-pane {
  flex: 1;
  min-width: 0;
  border: 1px solid #dfe5ee;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #f8fafc;
  box-shadow: 0 8px 24px rgba(15, 23, 42, .06);
}
.inline-pane-container {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  align-items: stretch;
  overflow: hidden;
  background: #f8fafc;
}
.inline-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: #94a3b8;
  font-family: var(--font-sans);
  font-size: 14px;
  background: rgba(255,255,255,.2);
}
.inline-placeholder i { font-size: 40px; color: #cbd5e1; }

@media (max-width: 1180px) {
  .inline-pane { min-height: 620px; }
}

@media (max-width: 820px) {
  .inline-pane-container { flex-direction: column; overflow-y: auto; }
}
</style>
