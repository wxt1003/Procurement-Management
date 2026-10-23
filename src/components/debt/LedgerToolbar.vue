<script setup lang="ts">
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import { computed, ref } from 'vue'
import FilterBar from '../common/FilterBar.vue'
import SegFilter from '../common/SegFilter.vue'
import SearchBox from '../common/SearchBox.vue'
import LedgerPaymentReminderPanel from './LedgerPaymentReminderPanel.vue'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { TYPE_OPTIONS } from '../../composables/useLedgerFilters'
import type { IconName } from '../common/icons'
import type { CustomerType, LedgerStatus } from '../../types'

const {
  filters,
  quickLedgerVisible,
  moreActionItems,
} = useLedgerWorkspace()

const moreActionMenu = ref()
function toggleMoreMenu(event: Event) {
  moreActionMenu.value.toggle(event)
}
function openQuickLedger() {
  quickLedgerVisible.value = true
}

/* 过滤栏（FilterBar，2026-10-16 全站统一）：默认看「记账中」，偏离默认才出「清除筛选」 */
const STATUS_OPTIONS: Array<{ label: string; value: LedgerStatus | '' }> = [
  { label: '记账中', value: 'ACTIVE' },
  { label: '已归档', value: 'ARCHIVED' },
  { label: '全部', value: '' },
]
const hasFilters = computed(() => Boolean(filters.value.search || filters.value.type || filters.value.status !== 'ACTIVE'))
function clearFilters() {
  filters.value.search = ''
  filters.value.type = ''
  filters.value.status = 'ACTIVE'
}
</script>

<template>
  <div class="ledger-toolbar-row">
    <FilterBar class="ledger-fbar" aria-label="账本筛选" clear-title="回到「记账中」、全部类型" :clearable="hasFilters" @clear="clearFilters">
      <SegFilter
        :model-value="filters.status" :options="STATUS_OPTIONS" label="账本状态"
        @update:model-value="value => (filters.status = value as LedgerStatus | '')"
      />
      <SegFilter
        :model-value="filters.type" :options="TYPE_OPTIONS" label="客户类型"
        @update:model-value="value => (filters.type = value as CustomerType | '')"
      />
      <template #search>
        <LedgerPaymentReminderPanel />
        <SearchBox v-model="filters.search" placeholder="搜索地址、客户或电话..." />
      </template>
    </FilterBar>

    <section class="ledger-actions-card">
      <div class="ledger-page-actions">
        <Button size="small" severity="secondary" outlined @click="toggleMoreMenu" aria-haspopup="true" aria-controls="more_actions_menu" v-tooltip.top="'更多操作'">
          <FluentIcon name="more-vertical" :size="14" />
        </Button>
        <Button size="small" class="quick-ledger-btn" @click="openQuickLedger">
          <FluentIcon name="flash" :size="14" />
          <span>新建客户档案</span>
        </Button>
      </div>
    </section>
  </div>
  <Menu id="more_actions_menu" ref="moreActionMenu" :model="moreActionItems" popup>
    <template #item="{ item, props }">
      <a v-bind="props.action" class="p-menu-item-link">
        <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="14" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>
</template>

<style scoped>
/* Toolbar / filter */
/* 工具栏不做成卡片，控件直接落在画布上（2026-09-08 全局统一） */
.ledger-toolbar-row { display: flex; align-items: center; gap: 8px; padding: 0; flex-shrink: 0; }
.ledger-fbar { flex: 1; min-width: 0; }
/* 搜索区前面多了流水待办的铃铛（34px + 间距 8px）：不折行，宽度加上铃铛这一截，搜索框保持原宽 */
.ledger-fbar :deep(.fbar-search) { flex: 0 1 432px; flex-wrap: nowrap; }
.ledger-fbar :deep(.lrt-slot) { flex-shrink: 0; }
.ledger-actions-card { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
.ledger-page-actions { display: flex; align-items: center; gap: 8px; }
.ledger-page-actions :deep(.p-button) {
  height: 34px;
  min-height: 34px;
  padding: 0 16px;
}
.ledger-page-actions :deep(.quick-ledger-btn.p-button) {
  background: var(--fui-brand-subtle, #EBF3FC);
  border: 1px solid var(--fui-brand-border, #B4D6FA);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
  box-shadow: none;
  transition: all 0.12s ease;
}
.ledger-page-actions :deep(.quick-ledger-btn.p-button:hover) {
  background: var(--fui-brand-subtle-hover, #CFE4FA) !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  color: var(--fui-brand-hover, #115EA3) !important;
}
.ledger-page-actions :deep(.quick-ledger-btn.p-button:active) {
  background: var(--fui-brand-border) !important;
  border-color: var(--fui-brand-pressed, #0F548C) !important;
}
@media (max-width: 820px) {
  .ledger-toolbar-row { flex-direction: column; }
  .ledger-actions-card { width: 100%; }
  .ledger-page-actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
}
</style>
