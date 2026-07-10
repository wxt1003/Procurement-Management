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
.pm-status-pill { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: var(--pm-radius-sm); font-size: 9px; font-weight: 650; white-space: nowrap; }
.tone-info { color: var(--pm-color-info); background: #e0f2fe; }
.tone-warning { color: var(--pm-color-warning); background: #fef3c7; }
.tone-success { color: var(--pm-color-success); background: #d1fae5; }
.tone-danger { color: var(--pm-color-danger); background: #fee2e2; }
.tone-neutral { color: var(--pm-color-muted); background: #e2e8f0; }
</style>
