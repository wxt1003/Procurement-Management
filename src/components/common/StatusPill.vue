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
.pm-status-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: var(--fui-radius-md); font-size: var(--fui-fs-sm); font-weight: 600; white-space: nowrap; border: 1px solid transparent; }
.tone-info { color: var(--fui-info-fg); background: var(--fui-info-bg); border-color: var(--fui-info-stroke); }
.tone-warning { color: var(--fui-warning-fg); background: var(--fui-warning-bg); border-color: var(--fui-warning-stroke); }
.tone-success { color: var(--fui-success-fg); background: var(--fui-success-bg); border-color: var(--fui-success-stroke); }
.tone-danger { color: var(--fui-danger-fg); background: var(--fui-danger-bg); border-color: var(--fui-danger-stroke); }
.tone-neutral { color: var(--fui-text-2); background: var(--fui-neutral-bg-2); border-color: var(--fui-stroke-2); }
</style>
