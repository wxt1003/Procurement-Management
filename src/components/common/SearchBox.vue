<script setup lang="ts">
import { onBeforeUnmount } from 'vue'
import InputText from 'primevue/inputtext'

const model = defineModel<string | undefined>()
const emit = defineEmits<{ search: [value?: string] }>()

const props = withDefaults(defineProps<{
  placeholder?: string
  icon?: string
  debounce?: number
}>(), {
  placeholder: '搜索...',
  icon: 'ti ti-search',
  debounce: 300,
})

let timer: ReturnType<typeof setTimeout> | null = null

function handleInput() {
  if (props.debounce > 0) {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      emit('search', model.value)
    }, props.debounce)
  } else {
    emit('search', model.value)
  }
}

function handleEnter() {
  if (timer) clearTimeout(timer)
  emit('search', model.value)
}

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <span class="pm-search-box">
    <i :class="icon"></i>
    <InputText v-model="model" :placeholder="placeholder" @input="handleInput" @keyup.enter="handleEnter" />
  </span>
</template>

<style scoped>
.pm-search-box { position: relative; display: inline-flex; align-items: center; flex: 1; max-width: 430px; }
.pm-search-box i { position: absolute; z-index: 1; left: 10px; color: var(--color-body-mid, #939084); font-size: 15px; pointer-events: none; }
.pm-search-box :deep(.p-inputtext) { width: 100%; height: 34px; padding-left: 32px; border-color: var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 6px); font-size: 11.5px; }
.pm-search-box :deep(.p-inputtext:focus) { border-color: var(--color-primary, #ff4f00); box-shadow: 0 0 0 2px rgba(255, 79, 0, .15); }
</style>
