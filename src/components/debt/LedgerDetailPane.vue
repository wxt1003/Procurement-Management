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
      <FluentIcon name="book-2" :size="36" />
      <span>选择左侧账本查看流水</span>
    </div>
  </aside>
</template>

<style scoped>
/* Inline pane — detail panel */
.inline-pane {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card);
}
.inline-pane-container {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}
.inline-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--fui-text-3, #616161);
  font-family: inherit;
  font-size: var(--fui-fs-md);
  background: transparent;
}
.inline-placeholder i { font-size: var(--fui-icon-xl); color: var(--fui-stroke-1, #D1D1D1); }

@media (max-width: 1180px) {
  .inline-pane { min-height: 620px; }
}

@media (max-width: 820px) {
  .inline-pane-container { flex-direction: column; overflow-y: auto; }
}
</style>
