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
.pm-entity-dialog :deep(.p-dialog-header) { padding: 14px 16px; border-bottom: 1px solid var(--pm-color-border); }
.pm-entity-dialog :deep(.p-dialog-title) { color: var(--pm-color-heading); font-size: 14px; font-weight: 750; }
.pm-entity-dialog :deep(.p-dialog-content) { padding: 16px; color: var(--pm-color-body); }
</style>
