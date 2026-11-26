<script setup lang="ts">
/**
 * 全站统一的顶部统计通栏（PageStatBar）。
 *
 * 布局结构：
 * · 第一行：左侧放若干 StatBarItem（自动加 1px 竖分隔线），右侧 #actions 插槽放页头动作按钮；
 * · 第二行（可选）：#tabs 插槽放 PageTabs，页签选中蓝线压在通栏底边上。
 *
 * 默认 bleed=true，通过 --psb-px（默认 20px）负 margin 与带左右内边距的页面容器对齐实现纯白通栏；
 * 无左右内边距的外壳（如 PurchaseWorkspace）传 :bleed="false"。
 */
withDefaults(defineProps<{
  ariaLabel?: string
  bleed?: boolean
}>(), {
  ariaLabel: '页面统计概览',
  bleed: true,
})
</script>

<template>
  <header
    class="psb-bar"
    :class="{ 'is-bleed': bleed, 'has-tabs': Boolean($slots.tabs) }"
    role="region"
    :aria-label="ariaLabel"
  >
    <div class="psb-row">
      <div class="psb-items">
        <slot />
      </div>
      <div v-if="$slots.actions" class="psb-actions">
        <slot name="actions" />
      </div>
    </div>
    <div v-if="$slots.tabs" class="psb-tabs">
      <slot name="tabs" />
    </div>
  </header>
</template>

<style scoped>
.psb-bar {
  position: relative;
  z-index: 20;
  flex: 0 0 auto;
  padding-top: 10px;
  padding-bottom: 10px;
  padding-inline: var(--psb-px, 20px);
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  flex-direction: column;
}

.psb-bar.is-bleed {
  margin-inline: calc(var(--psb-px, 20px) * -1);
}

.psb-bar.has-tabs {
  padding-bottom: 0;
}

.psb-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 32px;
}

.psb-items {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  row-gap: 4px;
  min-width: 0;
  margin-left: -8px;
}

.psb-items :deep(.psb-item + .psb-item) {
  margin-left: 20px;
}

.psb-items :deep(.psb-item + .psb-item::before) {
  content: '';
  position: absolute;
  left: -10px;
  top: 50%;
  transform: translateY(-50%);
  width: 1px;
  height: 14px;
  background-color: var(--fui-stroke-1);
  pointer-events: none;
}

.psb-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex-shrink: 0;
}

.psb-actions :deep(.p-button) {
  gap: 6px;
}

.psb-tabs {
  margin-top: 4px;
}

.psb-tabs :deep(.page-tabs) {
  gap: 20px;
}

.psb-tabs :deep(.page-tab) {
  height: 36px;
  padding: 0 2px;
  border-radius: 0;
  color: var(--fui-text-3);
  font-weight: 500;
}

.psb-tabs :deep(.page-tab:hover) {
  background: transparent;
  color: var(--fui-text-1);
}

.psb-tabs :deep(.page-tab.on) {
  color: var(--fui-brand);
  font-weight: 600;
}

.psb-tabs :deep(.page-tab.on::after) {
  left: 0;
  right: 0;
}

@media (max-width: 760px) {
  .psb-bar {
    padding-top: 8px;
    padding-bottom: 8px;
  }

  .psb-bar.has-tabs {
    padding-bottom: 0;
  }

  .psb-row {
    flex-wrap: wrap;
    gap: 8px;
  }

  .psb-actions {
    flex-wrap: wrap;
  }
}
</style>
