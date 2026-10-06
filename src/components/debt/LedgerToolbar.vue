<script setup lang="ts">
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Menu from 'primevue/menu'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import LedgerPaymentReminderPanel from './LedgerPaymentReminderPanel.vue'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { TYPE_OPTIONS } from '../../composables/useLedgerFilters'
import type { IconName } from '../common/icons'

const {
  filters,
  quickLedgerVisible,
  moreActionItems,
} = useLedgerWorkspace()

const router = useRouter()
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
        </div>
      </div>
    </section>

    <section class="ledger-actions-card">
      <div class="ledger-page-actions">
        <LedgerPaymentReminderPanel />
        <span class="ledger-actions-divider" aria-hidden="true"></span>
        <Button size="small" severity="secondary" outlined @click="toggleMoreMenu" aria-haspopup="true" aria-controls="more_actions_menu" v-tooltip.top="'更多操作'">
          <FluentIcon name="more-vertical" :size="14" />
        </Button>
        <Button size="small" class="quick-ledger-btn" @click="openQuickLedger">
          <FluentIcon name="flash" :size="14" />
          <span>快速建档</span>
        </Button>
        <Button size="small" severity="secondary" outlined @click="router.push('/debt/customer-profile')">
          <FluentIcon name="add" :size="14" />
          <span>详细建档</span>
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
.ledger-filter-card,
.ledger-actions-card {
  display: flex; align-items: center; gap: 10px;
}
.ledger-filter-card { flex: 1; min-width: 0; }
.ledger-actions-card { flex-shrink: 0; }
.ledger-page-actions { display: flex; align-items: center; gap: 8px; }
/* 把「流水待办」这个通知类入口和右边的主操作分开，免得读成第四个动作按钮 */
.ledger-actions-divider {
  width: 1px;
  height: 20px;
  flex-shrink: 0;
  background: var(--fui-stroke-2, #E0E0E0);
}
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
  background: var(--fui-brand-subtle-pressed, #B4D6FA) !important;
  border-color: var(--fui-brand-pressed, #0F548C) !important;
}
.pv-filter {
  display: flex;
  align-items: center;
  gap: 8px;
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

.status-segment,
.filter-segment {
  display: inline-flex;
  flex-shrink: 0;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-segmented-bg, var(--bg-app, #F8F8F8));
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
  font-size: var(--fui-fs-sm);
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
/* 分段控件外壳只有 2px 内边距，焦点环用 1px offset 才不会顶出容器边框 */
.status-segment button:focus-visible,
.filter-segment button:focus-visible { outline-offset: 1px; }

.ledger-search-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 0 1 300px;
  min-width: 160px;
}

.ledger-search-wrap .ledger-search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 1;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-md);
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

@media (max-width: 820px) {
  .ledger-toolbar-row { flex-direction: column; }
  .ledger-actions-card { width: 100%; }
  .ledger-page-actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
}
</style>
