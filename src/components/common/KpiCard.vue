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
  --kpi-accent: var(--color-body-mid, #939084);
  min-width: 0;
  min-height: 112px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: "label icon" "value icon" "sub icon";
  gap: 2px 12px;
  padding: 14px 16px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-left: 4px solid var(--kpi-accent);
  border-radius: var(--radius-lg, 10px);
  background: var(--color-canvas-card, #ffffff);
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
  transition: transform .18s ease, box-shadow .18s ease, border-color .16s ease;
}
.pm-kpi-card:hover { transform: translateY(-1px); box-shadow: var(--shadow-card-hover, 0 4px 12px rgba(32, 21, 21, .08)); }
.pm-kpi-label { display: contents; }
.pm-kpi-label span { grid-area: label; min-width: 0; color: var(--color-body-mid, #939084); font-size: 11px; font-weight: 700; letter-spacing: .04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pm-kpi-label small { margin-left: 5px; color: var(--color-ink-faint, #b8b4a8); font-size: 10.5px; font-weight: 500; }
.pm-kpi-label i { grid-area: icon; align-self: start; color: var(--kpi-accent); font-size: 24px; opacity: .65; }
.pm-kpi-card strong { grid-area: value; min-width: 0; overflow: hidden; color: var(--kpi-accent); font-family: var(--font-mono); font-size: 20px; font-weight: 800; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }
.pm-kpi-card p { grid-area: sub; margin: 0; overflow: hidden; color: var(--color-body-mid, #939084); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.tone-primary { --kpi-accent: var(--color-primary, #ff4f00); }
.tone-info { --kpi-accent: var(--status-info-solid, #2563eb); }
.tone-warning { --kpi-accent: var(--status-warning-solid, #d97706); }
.tone-success { --kpi-accent: var(--status-success-solid, #16a34a); }
.tone-danger { --kpi-accent: var(--status-danger-solid, #dc2626); }
.tone-neutral { --kpi-accent: var(--color-body-mid, #939084); }
</style>
