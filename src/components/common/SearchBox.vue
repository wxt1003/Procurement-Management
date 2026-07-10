<script setup lang="ts">
import InputText from 'primevue/inputtext'

const model = defineModel<string | undefined>()
const emit = defineEmits<{ search: [] }>()

withDefaults(defineProps<{
  placeholder?: string
  icon?: string
}>(), {
  placeholder: '搜索...',
  icon: 'ti ti-search',
})
</script>

<template>
  <span class="pm-search-box">
    <i :class="icon"></i>
    <InputText v-model="model" :placeholder="placeholder" @keyup.enter="emit('search')" />
  </span>
</template>

<style scoped>
.pm-search-box { position: relative; display: inline-flex; align-items: center; flex: 1; max-width: 430px; }
.pm-search-box i { position: absolute; z-index: 1; left: 10px; color: var(--pm-color-subtle); font-size: 15px; pointer-events: none; }
.pm-search-box :deep(.p-inputtext) { width: 100%; height: 34px; padding-left: 32px; border-color: var(--pm-color-border); border-radius: var(--pm-radius-md); font-size: 11px; }
</style>
