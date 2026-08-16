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
.pm-search-box {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 1;
  max-width: 430px;
}

.pm-search-box i {
  position: absolute;
  z-index: 1;
  left: 10px;
  color: #9CA3AF;
  font-size: 14px;
  pointer-events: none;
  transition: color 0.12s ease;
}

.pm-search-box:focus-within i {
  color: #4B5563;
}

.pm-search-box :deep(.p-inputtext) {
  width: 100%;
  height: 32px;
  padding-left: 32px;
  padding-right: 10px;
  border: 1px solid #D1D5DB !important;
  border-radius: 6px !important;
  background: #FFFFFF !important;
  color: #111827;
  font-size: 12px;
  box-shadow: none !important;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.pm-search-box :deep(.p-inputtext:hover) {
  border-color: #9CA3AF !important;
}

.pm-search-box :deep(.p-inputtext:focus) {
  border-color: #6B7280 !important;
  box-shadow: 0 0 0 2px rgba(107, 114, 128, 0.15) !important;
  outline: none !important;
}

.pm-search-box :deep(.p-inputtext::placeholder) {
  color: #9CA3AF;
  font-size: 12px;
}
</style>
