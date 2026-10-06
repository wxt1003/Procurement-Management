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
.pm-entity-dialog :deep(.p-dialog-header) { padding: 14px 18px; border-bottom: 1px solid var(--color-mute, #d8d3c5); background: var(--color-canvas-soft, #f4efe9); }
.pm-entity-dialog :deep(.p-dialog-title) { color: var(--text-primary, #272835); font-size: var(--fui-fs-lg); line-height: 24px; font-weight: 600; }
.pm-entity-dialog :deep(.p-dialog-content) { padding: 18px; color: var(--color-body, #383838); background: #ffffff; }
</style>
