<script setup lang="ts">
import Dialog from 'primevue/dialog'

defineProps<{
  visible: boolean
  title: string
  width?: string
}>()

const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="title"
    :style="{ width: width || '520px', maxWidth: 'calc(100vw - 32px)' }"
    class="pm-entity-dialog"
    @update:visible="value => { if (!value) emit('close') }"
  >
    <slot />
  </Dialog>
</template>

<style scoped>
.pm-entity-dialog :deep(.p-dialog-header) { padding: 12px 16px; border-bottom: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-2); }
.pm-entity-dialog :deep(.p-dialog-title) { color: var(--fui-text-1); font-size: var(--fui-fs-lg); line-height: 24px; font-weight: 600; }
.pm-entity-dialog :deep(.p-dialog-content) { padding: 16px; color: var(--fui-text-2); background: var(--fui-neutral-bg-1); }
</style>
