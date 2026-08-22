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
  color: var(--fui-text-3, #616161);
  font-size: 14px;
  pointer-events: none;
  transition: color 0.12s ease;
}

.pm-search-box:focus-within i {
  color: var(--fui-brand, #0F6CBD);
}

.pm-search-box :deep(.p-inputtext) {
  width: 100%;
  height: 32px;
  padding-left: 32px;
  padding-right: 10px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
}

.pm-search-box :deep(.p-inputtext:hover) {
  border-color: var(--fui-text-3, #616161) !important;
}

.pm-search-box :deep(.p-inputtext:focus),
.pm-search-box :deep(.p-inputtext:focus-visible) {
  border-color: var(--fui-brand, #0F6CBD) !important;
  box-shadow: none !important;
  outline: none !important;
}

.pm-search-box :deep(.p-inputtext::placeholder) {
  color: var(--fui-text-3, #616161) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}
</style>
