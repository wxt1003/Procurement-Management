<script setup lang="ts">
const props = withDefaults(defineProps<{
  label: string
  tone?: 'info' | 'warning' | 'success' | 'danger' | 'neutral'
}>(), {
  tone: 'neutral',
})
</script>

<template>
  <span class="pm-status-pill" :class="`tone-${props.tone}`">{{ props.label }}</span>
</template>

<style scoped>
.pm-status-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: var(--radius-sm, 4px); font-size: var(--fui-fs-sm); font-weight: 600; white-space: nowrap; border: 1px solid transparent; }
.tone-info { color: var(--status-info-text, #1e40af); background: var(--status-info-bg, #eff6ff); border-color: var(--status-info-border, #bfdbfe); }
.tone-warning { color: var(--status-warning-text, #b06000); background: var(--status-warning-bg, #fef8eb); border-color: var(--status-warning-border, #f9e2af); }
.tone-success { color: var(--status-success-text, #14532d); background: var(--status-success-bg, #f0fdf4); border-color: var(--status-success-border, #bbf7d0); }
.tone-danger { color: var(--status-danger-text, #991b1b); background: var(--status-danger-bg, #fef2f2); border-color: var(--status-danger-border, #fecaca); }
.tone-neutral { color: var(--color-body, #383838); background: var(--color-canvas-soft, #f4efe9); border-color: var(--color-mute, #d8d3c5); }
</style>
