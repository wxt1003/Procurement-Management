<script setup lang="ts">
const props = withDefaults(defineProps<{
  title: string
  subtitle?: string
  value: string | number
  description?: string
  icon?: string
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
    <div class="pm-kpi-label">
      <span>{{ props.title }}<small v-if="props.subtitle">{{ props.subtitle }}</small></span>
      <i v-if="props.icon" :class="props.icon"></i>
    </div>
    <strong>{{ props.value }}</strong>
    <p v-if="props.description">{{ props.description }}</p>
  </article>
</template>

<style scoped>
.pm-kpi-card {
  --kpi-accent: var(--color-body-mid, #525252);
  min-width: 0;
  height: 128px;
  min-height: 128px;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: "label icon" "value icon" "sub icon";
  align-content: space-between;
  gap: 2px 12px;
  padding: 12px 14px;
  border: 1px solid var(--border, #E5E7EB);
  border-left: 4px solid var(--kpi-accent);
  border-radius: 6px;
  background: var(--color-canvas-card, #ffffff);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: transform .18s ease, box-shadow .18s ease, border-color .16s ease;
}
.pm-kpi-card:hover { transform: translateY(-1px); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06); }
.pm-kpi-label { display: contents; }
.pm-kpi-label span { grid-area: label; min-width: 0; color: var(--text-secondary, #525866); font-size: 12px; line-height: 16px; font-weight: 500; letter-spacing: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pm-kpi-label small { margin-left: 5px; color: var(--text-tertiary, #868C98); font-size: 12px; font-weight: 400; }
.pm-kpi-label i { grid-area: icon; align-self: start; color: var(--kpi-accent); font-size: 20px; opacity: .75; }
.pm-kpi-card strong { grid-area: value; min-width: 0; overflow: hidden; color: var(--kpi-accent); font-family: var(--font-mono, monospace); font-size: 20px; font-weight: 600; line-height: 24px; letter-spacing: 0; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }
.pm-kpi-card p { grid-area: sub; margin: 0; overflow: hidden; color: var(--text-secondary, #525866); font-size: 12px; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; }
.tone-primary { --kpi-accent: var(--color-primary, #ff4f00); }
.tone-info { --kpi-accent: var(--status-info-solid, #2563eb); }
.tone-warning { --kpi-accent: var(--status-warning-solid, #d97706); }
.tone-success { --kpi-accent: var(--status-success-solid, #16a34a); }
.tone-danger { --kpi-accent: var(--status-danger-solid, #dc2626); }
.tone-neutral { --kpi-accent: var(--color-body-mid, #525252); }
</style>
