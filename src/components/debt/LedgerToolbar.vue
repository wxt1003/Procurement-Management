<script setup lang="ts">
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Menu from 'primevue/menu'
import ToggleSwitch from 'primevue/toggleswitch'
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
          <span class="ledger-search-wrap" :class="{ 'has-value': Boolean(filters.search) }">
            <FluentIcon name="search" :size="14" class="ledger-search-icon" aria-hidden="true" />
            <InputText v-model="filters.search" placeholder="搜索地址、客户或电话..." class="ledger-search" />
            <button
              v-if="filters.search"
              type="button"
              class="ledger-search-reset"
              title="清空搜索"
              aria-label="清空搜索"
              @click="filters.search = ''"
            >
              <FluentIcon name="dismiss" :size="12" />
            </button>
          </span>

          <label class="ledger-zero-toggle" :class="{ 'is-checked': hideSettledActiveLedgers }">
            <ToggleSwitch v-model="hideSettledActiveLedgers" aria-label="隐藏已结清未归档" />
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
        <Button size="small" severity="secondary" outlined @click="toggleMoreMenu" aria-haspopup="true" aria-controls="more_actions_menu" v-tooltip.top="'更多操作'">
          <FluentIcon name="more-vertical" :size="14" />
        </Button>
        <Button size="small" severity="secondary" outlined class="quick-ledger-btn" @click="openQuickLedger">
          <FluentIcon name="flash" :size="14" />
          <span>零售客户快速建档</span>
        </Button>
        <Button size="small" @click="newLedgerVisible = true">
          <FluentIcon name="add" :size="14" />
          <span>已有客户建档</span>
        </Button>
      </div>
    </section>
  </div>
  <Menu id="more_actions_menu" ref="moreActionMenu" :model="moreActionItems" popup>
    <template #item="{ item, props }">
      <a v-bind="props.action" class="p-menu-item-link">
        <FluentIcon v-if="item.icon" :name="item.icon" :size="14" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>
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
/* Fluent 2 ToggleSwitch */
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
}

.ledger-zero-toggle :deep(.p-toggleswitch) {
  width: 34px;
  height: 18px;
}

.ledger-zero-toggle :deep(.p-toggleswitch-slider) {
  background: var(--fui-neutral-bg-5, #EBEBEB);
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
}

.ledger-zero-toggle :deep(.p-toggleswitch-slider::before) {
  width: 12px;
  height: 12px;
  margin-top: -6px;
  background: #FFFFFF;
}

.ledger-zero-toggle :deep(.p-toggleswitch-checked .p-toggleswitch-slider) {
  background: var(--fui-brand, #0F6CBD) !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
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
:deep(.sort-select .p-select-label.p-placeholder),
:deep(.sort-select .p-placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3, #616161) !important;
}
:deep(.p-select-option) {
  font-family: inherit !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}
.ledger-search-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 1;
  max-width: 420px;
  min-width: 160px;
}

.ledger-search-wrap .ledger-search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 1;
  color: var(--fui-text-3, #616161);
  font-size: 14px;
  pointer-events: none;
  transition: color 0.12s ease;
}

.ledger-search-wrap:focus-within .ledger-search-icon {
  color: var(--fui-brand, #0F6CBD);
}

:deep(.ledger-search) {
  width: 100%;
  height: 34px;
  padding-left: 32px;
  padding-right: 30px;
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
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: var(--fui-radius-circular, 9999px);
  background: transparent;
  color: var(--fui-text-3, #707070);
  cursor: pointer;
  transition: all .12s ease;
}
.ledger-search-reset:hover {
  background: var(--fui-neutral-bg-5, #E1DFDD);
  color: var(--fui-text-1, #242424);
}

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
