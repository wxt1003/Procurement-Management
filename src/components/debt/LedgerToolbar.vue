<script setup lang="ts">
import { computed } from 'vue'
import FilterBar from '../common/FilterBar.vue'
import SegFilter from '../common/SegFilter.vue'
import SearchBox from '../common/SearchBox.vue'
import LedgerPaymentReminderPanel from './LedgerPaymentReminderPanel.vue'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { TYPE_OPTIONS } from '../../composables/useLedgerFilters'
import type { CustomerType, LedgerStatus } from '../../types'

const { filters } = useLedgerWorkspace()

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
</template>

<style scoped>
/* 搜索区前面多了流水待办的铃铛（34px + 间距 8px）：不折行，宽度加上铃铛这一截，搜索框保持原宽 */
.ledger-fbar :deep(.fbar-search) { flex: 0 1 432px; flex-wrap: nowrap; }
.ledger-fbar :deep(.lrt-slot) { flex-shrink: 0; }
</style>
