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
  --kpi-accent: var(--pm-color-muted);
  min-width: 0;
  min-height: 112px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: "label icon" "value icon" "sub icon";
  gap: 2px 12px;
  padding: 14px 16px;
  border: 1px solid var(--pm-color-border);
  border-left: 4px solid var(--kpi-accent);
  border-radius: var(--pm-radius-lg);
  background: var(--pm-color-surface);
  box-shadow: var(--pm-shadow-sm);
  transition: var(--pm-transition-card);
}
.pm-kpi-card:hover { transform: translateY(-1px); box-shadow: 0 8px 18px rgba(15, 23, 42, .1); }
.pm-kpi-label { display: contents; }
.pm-kpi-label span { grid-area: label; min-width: 0; color: var(--pm-color-muted); font-size: 10.5px; font-weight: 700; letter-spacing: .04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pm-kpi-label small { margin-left: 5px; color: var(--pm-color-subtle); font-size: 10.5px; font-weight: 500; }
.pm-kpi-label i { grid-area: icon; align-self: start; color: var(--kpi-accent); font-size: 25px; opacity: .55; }
.pm-kpi-card strong { grid-area: value; min-width: 0; overflow: hidden; color: var(--kpi-accent); font-family: var(--pm-font-display); font-size: 20px; font-weight: 900; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; -webkit-text-stroke: .35px currentColor; }
.pm-kpi-card p { grid-area: sub; margin: 0; overflow: hidden; color: var(--pm-color-subtle); font-size: 10.5px; text-overflow: ellipsis; white-space: nowrap; }
.tone-primary { --kpi-accent: var(--pm-color-primary); }
.tone-info { --kpi-accent: var(--pm-color-info); }
.tone-warning { --kpi-accent: var(--pm-color-warning); }
.tone-success { --kpi-accent: var(--pm-color-success); }
.tone-danger { --kpi-accent: var(--pm-color-danger); }
.tone-neutral { --kpi-accent: var(--pm-color-muted); }
</style>
