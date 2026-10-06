<script setup lang="ts">
defineProps<{
  title: string
  value: string | number
  icon?: string
  tone?: 'default' | 'success' | 'warning' | 'danger' | 'info'
  trendText?: string
  trendDirection?: 'up' | 'down' | 'neutral'
  footerText?: string
}>()
</script>

<template>
  <div class="fb-metric-card" :class="`tone-${tone}`">
    <div class="fb-metric-header">
      <span class="fb-metric-title">{{ title }}</span>
      <i v-if="icon" class="fb-metric-icon" :class="icon"></i>
    </div>
    
    <div class="fb-metric-value tnum">
      {{ value }}
    </div>

    <div v-if="trendText || footerText" class="fb-metric-footer">
      <span 
        v-if="trendText" 
        class="fb-metric-trend" 
        :class="`dir-${trendDirection}`"
      >
        {{ trendText }}
      </span>
      <span v-if="footerText" class="fb-metric-note">{{ footerText }}</span>
    </div>
  </div>
</template>

<style scoped>
.fb-metric-card {
  background-color: var(--surface, #FFFFFF);
  border: 1px solid var(--border, #EDEDED);
  border-radius: var(--radius-md, 6px);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  box-shadow: var(--shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.04));
  position: relative;
  min-width: 0;
  transition: border-color var(--transition-fast, 100ms ease), box-shadow var(--transition-fast, 100ms ease);
}

.fb-metric-card:hover {
  border-color: var(--border-strong, #E2E2E2);
}

.fb-metric-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.fb-metric-title {
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  color: var(--text-muted, #7C7C7C);
}

.fb-metric-icon {
  font-size: var(--fui-fs-lg);
  color: var(--text-faint, #999999);
}

.fb-metric-value {
  font-size: var(--fui-fs-display);
  font-weight: 600;
  color: var(--text, #282828);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.5px;
  line-height: 1.2;
}

.tone-danger .fb-metric-value {
  color: var(--red-600, #C72525);
}

.tone-success .fb-metric-value {
  color: var(--green-600, #429E71);
}

.tone-warning .fb-metric-value {
  color: var(--orange-600, #CC5A09);
}

.fb-metric-footer {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--text-faint, #999999);
  margin-top: 2px;
}

.fb-metric-trend {
  font-weight: 600;
}

.fb-metric-trend.dir-down {
  color: var(--green-600, #429E71);
}

.fb-metric-trend.dir-up {
  color: var(--red-600, #C72525);
}

.fb-metric-trend.dir-neutral {
  color: var(--text-muted, #7C7C7C);
}
</style>
