<script setup lang="ts">
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Menu from 'primevue/menu'
import { ref } from 'vue'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { TYPE_OPTIONS, SORT_OPTIONS } from '../../composables/useLedgerFilters'

const {
  ledgers,
  filters,
  hideSettledActiveLedgers,
  sortMode,
  filtered,
  newLedgerVisible,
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
</script>

<template>
  <div class="ledger-toolbar-row">
    <section class="ledger-filter-card">
      <div class="pv-filter">
        <!-- 左侧：搜索框与结清筛选复选框 -->
        <div class="pv-filter-left">
          <span class="ledger-search-wrap">
            <i class="ti ti-search" aria-hidden="true"></i>
            <InputText v-model="filters.search" placeholder="搜索地址、客户或电话..." class="ledger-search" />
            <button
              v-if="filters.search"
              type="button"
              class="ledger-search-reset"
              title="重置搜索"
              aria-label="重置搜索"
              @click="filters.search = ''"
            >重置</button>
          </span>

          <label class="ledger-zero-toggle" :class="{ 'is-checked': hideSettledActiveLedgers }">
            <input v-model="hideSettledActiveLedgers" type="checkbox" class="fui-sr-only" />
            <span class="fui-check-box" aria-hidden="true">
              <i v-if="hideSettledActiveLedgers" class="ti ti-check"></i>
            </span>
            <span class="fui-check-label">隐藏已结清未归档</span>
          </label>
        </div>

        <!-- 右侧：分段控件、排序与固定位宽数量统计 -->
        <div class="pv-filter-right">
          <div class="filter-segments">
            <div class="status-segment" role="radiogroup" aria-label="账本状态">
              <button type="button" role="radio" :aria-checked="filters.status === 'ACTIVE'" :class="{ active: filters.status === 'ACTIVE' }" @click="filters.status = 'ACTIVE'">记账中</button>
              <button type="button" role="radio" :aria-checked="filters.status === 'ARCHIVED'" :class="{ active: filters.status === 'ARCHIVED' }" @click="filters.status = 'ARCHIVED'">已归档</button>
              <button type="button" role="radio" :aria-checked="filters.status === ''" :class="{ active: filters.status === '' }" @click="filters.status = ''">全部</button>
            </div>
            <div class="filter-segment type-segment" role="radiogroup" aria-label="客户类型">
              <button
                v-for="option in TYPE_OPTIONS"
                :key="option.value || 'all'"
                type="button"
                role="radio"
                :aria-checked="filters.type === option.value"
                :class="{ active: filters.type === option.value }"
                @click="filters.type = option.value"
              >{{ option.label }}</button>
            </div>
            <Select
              v-model="sortMode"
              :options="SORT_OPTIONS"
              option-label="label"
              option-value="value"
              aria-label="排序方式"
              class="sort-select"
            />
          </div>
          <span class="pv-count">共 {{ filtered.length }} / {{ ledgers.length }} 个账本</span>
        </div>
      </div>
    </section>

    <section class="ledger-actions-card">
      <div class="ledger-page-actions">
        <Button icon="ti ti-dots-vertical" size="small" severity="secondary" outlined @click="toggleMoreMenu" aria-haspopup="true" aria-controls="more_actions_menu" v-tooltip.top="'更多操作'" />
        <Button icon="ti ti-bolt" label="零售客户快速建档" size="small" severity="secondary" outlined class="quick-ledger-btn" @click="openQuickLedger" />
        <Button icon="ti ti-plus" label="已有客户建档" size="small" @click="newLedgerVisible = true" />
      </div>
    </section>
  </div>
  <Menu id="more_actions_menu" ref="moreActionMenu" :model="moreActionItems" popup />
</template>

<style scoped>
/* Toolbar / filter */
.ledger-toolbar-row { display: flex; align-items: stretch; gap: 8px; padding: 0; flex-shrink: 0; }
.ledger-filter-card,
.ledger-actions-card {
  display: flex; align-items: center; gap: 10px; padding: 6px 10px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0); border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card);
}
.ledger-filter-card { flex: 1; min-width: 0; }
.ledger-actions-card { flex-shrink: 0; }
.ledger-page-actions { display: flex; align-items: center; gap: 8px; }
.ledger-page-actions :deep(.p-button) {
  height: 34px;
  min-height: 34px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0;
  outline: none !important;
  box-shadow: none !important;
}
.ledger-page-actions :deep(.p-button:focus),
.ledger-page-actions :deep(.p-button:focus-visible) {
  outline: none !important;
  box-shadow: none !important;
}
.ledger-page-actions :deep(.p-button .p-button-icon) {
  font-size: 14px;
}
.ledger-page-actions :deep(.quick-ledger-btn.p-button) {
  background: var(--fui-brand-subtle, #EBF3FC);
  border-color: var(--fui-brand-border, #B4D6FA);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 500;
  box-shadow: none;
}
.ledger-page-actions :deep(.quick-ledger-btn.p-button:hover) {
  background: var(--fui-brand, #0F6CBD);
  border-color: var(--fui-brand, #0F6CBD);
  color: #fff;
}
.ledger-page-actions :deep(.quick-ledger-btn.p-button .p-button-icon) { font-size: 14px; }
.ledger-page-actions :deep(.p-button:not(.p-button-outlined)) {
  border-color: var(--fui-brand, #0F6CBD);
  background: var(--fui-brand, #0F6CBD);
  color: #fff;
}
.ledger-page-actions :deep(.p-button:not(.p-button-outlined):hover) {
  border-color: var(--fui-brand-hover, #115EA3);
  background: var(--fui-brand-hover, #115EA3);
}
.ledger-page-actions :deep(.p-button.p-button-outlined:not(.quick-ledger-btn)) {
  border-color: var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
}
.ledger-page-actions :deep(.p-button.p-button-outlined:not(.quick-ledger-btn):hover) {
  border-color: var(--fui-text-3, #616161);
  background: var(--fui-neutral-hover, rgba(0, 0, 0, .04));
  color: var(--fui-text-1, #242424);
}

.pv-filter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-width: 0;
  height: auto;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  overflow: visible;
  flex-shrink: 0;
  flex-wrap: wrap;
}

.pv-filter-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 auto;
  min-width: 0;
}

.pv-filter-right {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 0 0 auto;
  margin-left: auto;
}

.pv-count {
  min-width: 125px;
  text-align: right;
  color: var(--fui-text-3, #616161);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  letter-spacing: 0;
  flex-shrink: 0;
}

.status-segment,
.filter-segment {
  display: inline-flex;
  flex-shrink: 0;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-4, #F0F0F0);
}

/* Fluent 2 Checkbox Toggle */
.ledger-zero-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  flex-shrink: 0;
  transition: border-color 0.12s ease, background-color 0.12s ease, color 0.12s ease;
}

.ledger-zero-toggle:hover {
  border-color: var(--fui-text-3, #616161);
  background: var(--fui-neutral-hover, rgba(0, 0, 0, .04));
  color: var(--fui-text-1, #242424);
}

.ledger-zero-toggle.is-checked {
  border-color: var(--fui-brand-border, #B4D6FA);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 500;
}

.fui-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border-width: 0;
}

.fui-check-box {
  width: 15px;
  height: 15px;
  flex: 0 0 15px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-sm, 2px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  transition: all 0.12s ease;
}

.ledger-zero-toggle:hover .fui-check-box {
  border-color: var(--fui-text-3, #616161);
}

.ledger-zero-toggle.is-checked .fui-check-box {
  border-color: var(--fui-brand, #0F6CBD);
  background: var(--fui-brand, #0F6CBD);
  color: #FFFFFF;
}

.fui-check-box i {
  font-size: 11px;
  font-weight: 700;
  color: #FFFFFF;
  line-height: 1;
}

.fui-check-label {
  font-size: 12px;
  line-height: 1;
}

.filter-segments {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 0 0 auto;
}

.status-segment button,
.filter-segment button {
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--fui-radius-sm, 2px);
  background: transparent;
  color: var(--fui-text-3, #616161);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: all .15s ease;
}
.status-segment button:hover,
.filter-segment button:hover { background: var(--fui-neutral-hover, rgba(0, 0, 0, .04)); color: var(--fui-text-1, #242424); }
.status-segment button.active,
.filter-segment button.active { background: var(--fui-neutral-bg-1, #FFFFFF); color: var(--fui-brand, #0F6CBD); box-shadow: var(--fui-shadow-card); font-weight: 600; }
.type-segment button { min-width: 44px; padding: 0 10px; }

:deep(.sort-select) {
  width: 150px;
  flex-shrink: 0;
}
:deep(.sort-select.p-select) {
  height: 34px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
}
:deep(.sort-select.p-select:hover) {
  border-color: var(--fui-text-3, #616161);
}
:deep(.sort-select.p-select:focus),
:deep(.sort-select.p-select:focus-visible),
:deep(.sort-select.p-select.p-focus),
:deep(.sort-select.p-select:not(.p-disabled).p-focus) {
  border-color: var(--fui-brand, #0F6CBD) !important;
  box-shadow: none !important;
  outline: none !important;
}
:deep(.sort-select .p-select-label) {
  display: flex;
  align-items: center;
  padding-top: 0;
  padding-bottom: 0;
  font-family: inherit;
  font-size: 13px;
  font-weight: 400;
  color: var(--fui-text-1, #242424);
}
.ledger-search-wrap { position: relative; display: inline-flex; align-items: center; flex: 1; max-width: 420px; min-width: 160px; }
.ledger-search-wrap > i { position: absolute; left: 10px; z-index: 1; color: var(--fui-text-3, #616161); font-size: 16px; pointer-events: none; transition: color 0.12s ease; }
.ledger-search-wrap:focus-within > i { color: var(--fui-brand, #0F6CBD); }

:deep(.ledger-search) {
  width: 100%;
  height: 34px;
  padding-left: 34px;
  padding-right: 58px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  font-family: inherit;
  font-size: 13px;
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-1, #242424);
  outline: none !important;
  box-shadow: none !important;
  transition: border-color 0.12s ease;
}
:deep(.ledger-search:hover) { border-color: var(--fui-text-3, #616161); }
:deep(.ledger-search:focus),
:deep(.ledger-search:focus-visible) {
  outline: none !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  box-shadow: none !important;
}
.ledger-search-reset {
  position: absolute;
  right: 6px;
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--fui-radius-sm, 2px);
  background: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-3, #616161);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all .15s ease;
}
.ledger-search-reset:hover { background: var(--fui-neutral-pressed, rgba(0, 0, 0, .07)); color: var(--fui-text-1, #242424); }

@media (max-width: 1280px) {
  .pv-filter { flex-wrap: wrap; }
  .pv-filter-left { width: 100%; }
  .pv-filter-right { width: 100%; justify-content: space-between; margin-left: 0; }
}

@media (max-width: 820px) {
  .ledger-toolbar-row { flex-direction: column; }
  .ledger-actions-card { width: 100%; }
  .ledger-page-actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
}
</style>
