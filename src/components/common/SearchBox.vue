<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import InputText from 'primevue/inputtext'
import type { IconName } from './icons'

const model = defineModel<string | undefined>()
const emit = defineEmits<{ search: [value?: string] }>()

const props = withDefaults(defineProps<{
  placeholder?: string
  icon?: IconName
  debounce?: number
}>(), {
  placeholder: '搜索...',
  icon: 'search',
  debounce: 300,
})

const inputRef = ref<{ $el: HTMLInputElement } | HTMLInputElement | null>(null)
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

function handleClear() {
  if (timer) clearTimeout(timer)
  model.value = ''
  emit('search', '')
  const el = (inputRef.value as any)?.$el ?? inputRef.value
  el?.focus?.()
}

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <span class="pm-search-box" :class="{ 'has-value': Boolean(model) }">
    <FluentIcon :name="icon" :size="16" class="pm-search-icon" />
    <InputText
      ref="inputRef"
      v-model="model"
      :placeholder="placeholder"
      @input="handleInput"
      @keyup.enter="handleEnter"
    />
    <button
      v-if="Boolean(model)"
      type="button"
      class="pm-search-clear"
      aria-label="清空搜索内容"
      title="清空"
      @click.stop="handleClear"
    >
      <FluentIcon name="dismiss" :size="12" />
    </button>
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

.pm-search-icon {
  position: absolute;
  z-index: 1;
  left: 10px;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-md);
  pointer-events: none;
  transition: color 0.12s ease;
}

.pm-search-box:focus-within .pm-search-icon {
  color: var(--fui-brand, #0F6CBD);
}

.pm-search-box :deep(.p-inputtext) {
  /* 布局/宽度交给这里；观感(边框/圆角/颜色/focus)由全局 Aura token 接管 */
  width: 100%;
  height: 32px;
  padding-left: 32px;
  padding-right: 12px;
}

.pm-search-box.has-value :deep(.p-inputtext) {
  padding-right: 28px;
}


/* Fluent 2 Clear/Dismiss Button */
.pm-search-clear {
  position: absolute;
  right: 5px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-full, 9999px);
  background: transparent;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  line-height: 1;
  cursor: pointer;
  outline: none;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.pm-search-clear i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-sm);
  line-height: 1;
  pointer-events: none;
}

.pm-search-clear:hover {
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-1, #242424);
}

.pm-search-clear:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1, #0F6CBD);
  outline-offset: 2px;
}

/* Dark Theme（仅保留业务自定义按钮的暗色；输入框观感随 PrimeVue 暗色 token） */
.dark .pm-search-clear {
  color: #8D8D8D;
}

.dark .pm-search-clear:hover {
  background-color: #383838;
  color: #FFFFFF;
}
</style>
