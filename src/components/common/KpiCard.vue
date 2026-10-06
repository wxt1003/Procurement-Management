<script setup lang="ts">
import type { IconName } from './icons'
const props = withDefaults(defineProps<{
  title: string
  subtitle?: string
  value: string | number
  description?: string
  icon?: IconName | ''
  tone?: 'primary' | 'info' | 'warning' | 'success' | 'danger' | 'neutral'
}>(), {
  subtitle: '',
  description: '',
  icon: '',
  tone: 'neutral',
})
</script>

<template>
  <article class="pm-kpi-card" :class="`tone-${props.tone}`">
    <div class="pm-kpi-header">
      <div class="pm-kpi-titles">
        <span class="pm-kpi-title">{{ props.title }}</span>
        <small v-if="props.subtitle" class="pm-kpi-subtitle">{{ props.subtitle }}</small>
      </div>
      <div v-if="props.icon" class="pm-kpi-icon-wrap" :class="`icon-tone-${props.tone}`">
        <FluentIcon :name="props.icon" :size="16" />
      </div>
    </div>
    <div class="pm-kpi-body">
      <strong class="pm-kpi-value" :class="`val-tone-${props.tone}`">{{ props.value }}</strong>
      <p v-if="props.description" class="pm-kpi-desc">{{ props.description }}</p>
    </div>
  </article>
</template>

<style scoped>
.pm-kpi-card {
  --kpi-brand: var(--fui-brand, #0F6CBD);
  --kpi-brand-subtle: var(--fui-brand-subtle, #EBF3FC);
  --kpi-brand-border: var(--fui-brand-border, #B4D6FA);

  --kpi-success-fg: var(--fui-status-success-fg, #0E700E);
  --kpi-success-bg: var(--fui-status-success-bg, #DFF6DD);
  --kpi-success-stroke: var(--fui-status-success-stroke, #A8E5A4);

  --kpi-warning-fg: var(--fui-status-warning-fg, #8A6600);
  --kpi-warning-bg: var(--fui-status-warning-bg, #FFF4CE);
  --kpi-warning-stroke: var(--fui-status-warning-stroke, #FCE183);

  --kpi-danger-fg: var(--fui-status-danger-fg, #C42B1C);
  --kpi-danger-bg: var(--fui-status-danger-bg, #FDF3F4);
  --kpi-danger-stroke: var(--fui-status-danger-stroke, #F1B2B8);

  --kpi-info-fg: var(--fui-status-info-fg, #0F6CBD);
  --kpi-info-bg: var(--fui-status-info-bg, #EBF3FC);
  --kpi-info-stroke: var(--fui-status-info-stroke, #B4D6FA);

  min-width: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 12px 16px;
  min-height: 104px;
  border: 1px solid var(--fui-stroke-2, #E5E5E5);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card, 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04));
  transition: box-shadow 0.15s ease, border-color 0.15s ease;
  font-family: var(--fui-font-base, "Segoe UI", -apple-system, BlinkMacSystemFont, "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif);
}

.pm-kpi-card:hover {
  border-color: var(--fui-stroke-1, #D1D1D1);
  box-shadow: var(--fui-shadow-flyout, 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04));
}

.pm-kpi-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.pm-kpi-titles {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
}

.pm-kpi-title {
  color: var(--fui-text-2, #424242);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pm-kpi-subtitle {
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pm-kpi-icon-wrap {
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: var(--fui-radius-md, 4px);
  border: 1px solid transparent;
  font-size: var(--fui-fs-lg);
}

.icon-tone-primary {
  background: var(--kpi-brand-subtle);
  color: var(--kpi-brand);
  border-color: var(--kpi-brand-border);
}

.icon-tone-info {
  background: var(--kpi-info-bg);
  color: var(--kpi-info-fg);
  border-color: var(--kpi-info-stroke);
}

.icon-tone-warning {
  background: var(--kpi-warning-bg);
  color: var(--kpi-warning-fg);
  border-color: var(--kpi-warning-stroke);
}

.icon-tone-success {
  background: var(--kpi-success-bg);
  color: var(--kpi-success-fg);
  border-color: var(--kpi-success-stroke);
}

.icon-tone-danger {
  background: var(--kpi-danger-bg);
  color: var(--kpi-danger-fg);
  border-color: var(--kpi-danger-stroke);
}

.icon-tone-neutral {
  background: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-2, #424242);
  border-color: var(--fui-stroke-2, #E0E0E0);
}

.pm-kpi-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 4px;
}

.pm-kpi-value {
  min-width: 0;
  overflow: hidden;
  color: var(--fui-text-1, #242424);
  font-family: var(--fui-font-number, "Segoe UI Variable Display", -apple-system, "SF Pro Text", tabular-nums, sans-serif);
  font-size: var(--fui-fs-display);
  font-weight: 600;
  line-height: 28px;
  letter-spacing: -0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.pm-kpi-value.val-tone-danger {
  color: var(--kpi-danger-fg);
}

.pm-kpi-value.val-tone-warning {
  color: var(--kpi-warning-fg);
}

.pm-kpi-value.val-tone-success {
  color: var(--kpi-success-fg);
}

.pm-kpi-value.val-tone-primary {
  color: var(--kpi-brand);
}

.pm-kpi-value.val-tone-info {
  color: var(--kpi-info-fg);
}

.pm-kpi-desc {
  margin: 0;
  overflow: hidden;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  line-height: 16px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
