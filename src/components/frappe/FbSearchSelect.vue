<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'

export type SearchSelectOption = string | { label: string; value: any; subtext?: string }

const props = withDefaults(defineProps<{
  modelValue: string | number | null | undefined
  options: SearchSelectOption[]
  id?: string
  ariaLabel?: string
  placeholder?: string
  disabled?: boolean
  allowCustom?: boolean
  searchPlaceholder?: string
  clearable?: boolean
}>(), {
  modelValue: '',
  id: undefined,
  ariaLabel: undefined,
  placeholder: '请选择或搜索...',
  disabled: false,
  allowCustom: true,
  searchPlaceholder: '输入关键字快速过滤...',
  clearable: true,
})

const emit = defineEmits<{
  'update:modelValue': [value: any]
  'change': [value: any]
  'select': [option: SearchSelectOption]
}>()

const isOpen = ref(false)
const searchQuery = ref('')
const searchInputRef = ref<HTMLInputElement | null>(null)
const containerRef = ref<HTMLDivElement | null>(null)
const highlightedIndex = ref(0)

const normalizedOptions = computed(() => {
  return props.options.map(opt => {
    if (typeof opt === 'string' || typeof opt === 'number') {
      return { label: String(opt), value: opt, subtext: '' }
    }
    return {
      label: opt.label,
      value: opt.value,
      subtext: opt.subtext || '',
    }
  })
})

const filteredOptions = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return normalizedOptions.value
  return normalizedOptions.value.filter(opt =>
    opt.label.toLowerCase().includes(q) ||
    String(opt.value).toLowerCase().includes(q) ||
    (opt.subtext && opt.subtext.toLowerCase().includes(q))
  )
})

const displayLabel = computed(() => {
  if (props.modelValue === null || props.modelValue === undefined || props.modelValue === '') {
    return ''
  }
  const match = normalizedOptions.value.find(opt => opt.value === props.modelValue)
  if (match) return match.label
  return String(props.modelValue)
})

function toggleDropdown() {
  if (props.disabled) return
  if (isOpen.value) {
    closeDropdown()
  } else {
    openDropdown()
  }
}

function openDropdown() {
  isOpen.value = true
  searchQuery.value = ''
  highlightedIndex.value = 0
  nextTick(() => {
    searchInputRef.value?.focus()
  })
}

function closeDropdown() {
  isOpen.value = false
  searchQuery.value = ''
}

function selectOption(opt: { label: string; value: any }) {
  emit('update:modelValue', opt.value)
  emit('change', opt.value)
  emit('select', opt)
  closeDropdown()
}

function handleCustomInput(val: string) {
  if (!props.allowCustom) return
  emit('update:modelValue', val)
  emit('change', val)
}

function clearValue(e: Event) {
  e.stopPropagation()
  emit('update:modelValue', '')
  emit('change', '')
  searchQuery.value = ''
}

function handleKeydown(e: KeyboardEvent) {
  if (!isOpen.value) {
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault()
      openDropdown()
    }
    return
  }

  if (e.key === 'Escape') {
    e.preventDefault()
    closeDropdown()
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (highlightedIndex.value < filteredOptions.value.length - 1) {
      highlightedIndex.value++
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (highlightedIndex.value > 0) {
      highlightedIndex.value--
    }
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (filteredOptions.value.length > 0 && highlightedIndex.value < filteredOptions.value.length) {
      selectOption(filteredOptions.value[highlightedIndex.value])
    } else if (props.allowCustom && searchQuery.value.trim()) {
      handleCustomInput(searchQuery.value.trim())
      closeDropdown()
    }
  }
}

function handleClickOutside(e: MouseEvent) {
  if (containerRef.value && !containerRef.value.contains(e.target as Node)) {
    closeDropdown()
  }
}

watch(filteredOptions, () => {
  highlightedIndex.value = 0
})

onMounted(() => {
  document.addEventListener('click', handleClickOutside)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleClickOutside)
})
</script>

<template>
  <div
    ref="containerRef"
    class="fb-search-select"
    :class="{ 'is-open': isOpen, 'is-disabled': disabled }"
    @keydown="handleKeydown"
  >
    <!-- Trigger Display Box -->
    <div
      :id="id"
      class="fb-search-select-trigger"
      role="combobox"
      :aria-label="ariaLabel || placeholder"
      :aria-expanded="isOpen"
      :aria-disabled="disabled"
      aria-haspopup="listbox"
      :tabindex="disabled ? -1 : 0"
      @click="toggleDropdown"
    >
      <span v-if="displayLabel" class="fb-search-select-value">{{ displayLabel }}</span>
      <span v-else class="fb-search-select-placeholder">{{ placeholder }}</span>

      <div class="fb-search-select-icons">
        <button
          v-if="clearable && modelValue && !disabled"
          type="button"
          class="fb-search-select-clear"
          title="清空"
          aria-label="清空供货商筛选"
          @click="clearValue"
        >
          <i class="ti ti-x"></i>
        </button>
        <i class="ti ti-chevron-down fb-search-select-arrow" :class="{ 'is-reversed': isOpen }"></i>
      </div>
    </div>

    <!-- Dropdown Panel -->
    <div v-if="isOpen" class="fb-search-select-dropdown">
      <!-- Search Input Header -->
      <div class="fb-search-select-filter-wrap">
        <i class="ti ti-search fb-search-select-filter-icon"></i>
        <input
          ref="searchInputRef"
          v-model="searchQuery"
          type="text"
          class="fb-search-select-filter-input"
          :placeholder="searchPlaceholder"
          :aria-label="searchPlaceholder"
          @input="allowCustom && handleCustomInput(searchQuery)"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="fb-search-select-clear-query"
          aria-label="清除搜索关键字"
          @click="searchQuery = ''"
        >
          <i class="ti ti-x"></i>
        </button>
      </div>

      <!-- Options List -->
      <div class="fb-search-select-list">
        <div
          v-for="(opt, idx) in filteredOptions"
          :key="String(opt.value)"
          class="fb-search-select-option"
          role="option"
          :aria-selected="opt.value === modelValue"
          :class="{
            'is-selected': opt.value === modelValue,
            'is-highlighted': idx === highlightedIndex,
          }"
          @click="selectOption(opt)"
          @mouseenter="highlightedIndex = idx"
        >
          <span class="fb-search-select-opt-label">{{ opt.label }}</span>
          <span v-if="opt.subtext" class="fb-search-select-opt-sub">{{ opt.subtext }}</span>
          <i v-if="opt.value === modelValue" class="ti ti-check fb-search-select-check"></i>
        </div>

        <div v-if="filteredOptions.length === 0" class="fb-search-select-empty">
          <template v-if="allowCustom && searchQuery.trim()">
            <span class="fb-search-select-custom-hint">按 Enter 直接使用当前输入:</span>
            <strong class="fb-search-select-custom-val">{{ searchQuery.trim() }}</strong>
          </template>
          <template v-else>
            <i class="ti ti-file-search"></i>
            <span>未找到匹配的选项</span>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fb-search-select {
  position: relative;
  width: 100%;
  font-family: var(--font-base);
  font-size: 12px;
  user-select: none;
}

.fb-search-select-trigger {
  height: var(--control-height, 32px);
  padding: 0 8px;
  border: 1px solid var(--border-strong, #E2E2E2);
  border-radius: var(--radius-md, 6px);
  background-color: var(--surface, #FFFFFF);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
  transition: border-color var(--transition-fast, 100ms ease), box-shadow var(--transition-fast, 100ms ease);
}

.fb-search-select:hover:not(.is-disabled) .fb-search-select-trigger {
  border-color: var(--border-focus, #525252);
}

.fb-search-select.is-open .fb-search-select-trigger {
  border-color: var(--border-focus, #525252);
  box-shadow: 0 0 0 1px var(--border-focus, #525252);
}

.fb-search-select.is-disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.fb-search-select-value {
  color: var(--text, #171717);
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-search-select-placeholder {
  color: var(--text-faint, #999999);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-search-select-icons {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.fb-search-select-clear {
  border: 0;
  background: transparent;
  padding: 2px;
  font-size: 12px;
  color: var(--text-faint, #999999);
  cursor: pointer;
  display: flex;
  align-items: center;
  border-radius: var(--radius-sm, 4px);
}

.fb-search-select-clear:hover {
  color: var(--text, #171717);
  background: var(--surface-hover, #F3F3F3);
}

.fb-search-select-arrow {
  font-size: 12px;
  color: var(--text-muted, #7C7C7C);
  transition: transform var(--transition-fast, 100ms ease);
}

.fb-search-select-arrow.is-reversed {
  transform: rotate(180deg);
}

/* Dropdown */
.fb-search-select-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  min-width: 220px;
  background: var(--surface, #FFFFFF);
  border: 1px solid var(--border-strong, #E2E2E2);
  border-radius: var(--radius-md, 6px);
  box-shadow: var(--shadow-lg, 0 12px 28px rgba(0, 0, 0, 0.12));
  z-index: 250;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  animation: fbFadeSlideIn 120ms ease;
}

.fb-search-select-filter-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  background: var(--surface-subtle, #FBFBFB);
  border-bottom: 1px solid var(--border, #EDEDED);
}

.fb-search-select-filter-icon {
  font-size: 12px;
  color: var(--text-faint, #999999);
}

.fb-search-select-filter-input {
  border: 0;
  outline: 0;
  background: transparent;
  font-size: 12px;
  color: var(--text, #171717);
  flex: 1;
  width: 100%;
}

.fb-search-select-clear-query {
  border: 0;
  background: transparent;
  color: var(--text-faint, #999999);
  cursor: pointer;
  padding: 2px;
  display: flex;
  align-items: center;
}

.fb-search-select-list {
  max-height: 220px;
  overflow-y: auto;
  padding: 4px;
}

.fb-search-select-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-sm, 4px);
  cursor: pointer;
  color: var(--text, #171717);
  font-size: 12px;
  transition: background-color var(--transition-fast, 100ms ease);
}

.fb-search-select-option.is-highlighted {
  background-color: var(--surface-hover, #F3F3F3);
}

.fb-search-select-option.is-selected {
  background-color: var(--surface-active, #EDEDED);
  font-weight: 600;
}

.fb-search-select-opt-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-search-select-opt-sub {
  font-size: 12px;
  color: var(--text-faint, #999999);
}

.fb-search-select-check {
  font-size: 12px;
  color: var(--primary-bg, #171717);
}

.fb-search-select-empty {
  padding: 14px 10px;
  text-align: center;
  color: var(--text-faint, #999999);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.fb-search-select-custom-hint {
  font-size: 12px;
  color: var(--text-muted, #7C7C7C);
}

.fb-search-select-custom-val {
  color: var(--blue-600, #1E8AE6);
  font-size: 12px;
}

@keyframes fbFadeSlideIn {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
