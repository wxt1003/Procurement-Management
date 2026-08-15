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
/* Inline pane — detail panel */
.inline-pane {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 12px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-canvas, #f8f6f0);
  box-shadow: var(--shadow-card);
}
.inline-pane-container {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  align-items: stretch;
  overflow: hidden;
  background: var(--color-canvas, #f8f6f0);
}
.inline-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--color-body-mid, #939084);
  font-family: inherit;
  font-size: 14px;
  background: transparent;
}
.inline-placeholder i { font-size: 40px; color: var(--color-ink-faint, #b8b4a8); }

@media (max-width: 1180px) {
  .inline-pane { min-height: 620px; }
}

@media (max-width: 820px) {
  .inline-pane-container { flex-direction: column; overflow-y: auto; }
}
</style>
