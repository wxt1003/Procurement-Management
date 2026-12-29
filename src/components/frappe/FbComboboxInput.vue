<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { dropdownLayer } from './dropdownLayer'

export interface FbComboboxOption {
  value: string
  label?: string
  badge?: string
  badgeTone?: 'brand' | 'warning' | 'success' | 'neutral'
  badgeTitle?: string
}

export type FbComboboxOptionItem = string | FbComboboxOption

interface NormalizedComboboxOption {
  value: string
  label: string
  badge?: string
  badgeTone?: 'brand' | 'warning' | 'success' | 'neutral'
  badgeTitle?: string
}

const props = withDefaults(defineProps<{
  modelValue: string | null | undefined
  options: FbComboboxOptionItem[]
  id?: string
  ariaLabel?: string
  ariaDescribedby?: string
  placeholder?: string
  disabled?: boolean
  readonly?: boolean
}>(), {
  modelValue: '',
  id: undefined,
  ariaLabel: undefined,
  ariaDescribedby: undefined,
  placeholder: '输入或下拉选择...',
  disabled: false,
  readonly: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'change': [value: string]
  'enter': [event: KeyboardEvent]
}>()

const isOpen = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)
const containerRef = ref<HTMLDivElement | null>(null)
const highlightedIndex = ref(-1)

const normalizedOptions = computed<NormalizedComboboxOption[]>(() =>
  props.options.map(opt =>
    typeof opt === 'string'
      ? { value: opt, label: opt }
      : {
          value: opt.value,
          label: opt.label ?? opt.value,
          badge: opt.badge,
          badgeTone: opt.badgeTone,
          badgeTitle: opt.badgeTitle,
        },
  ),
)

const hasBadges = computed(() => normalizedOptions.value.some(opt => Boolean(opt.badge)))

const filteredOptions = computed(() => {
  const current = (props.modelValue || '').trim().toLowerCase()
  if (!current) return normalizedOptions.value
  const matches = normalizedOptions.value.filter(opt =>
    opt.value.toLowerCase().includes(current) || opt.label.toLowerCase().includes(current),
  )
  if (matches.length > 0) return matches
  return normalizedOptions.value
})

const dropdownRef = ref<HTMLDivElement | null>(null)
const dropdownStyle = ref<Record<string, string>>({})

function updateDropdownPosition() {
  if (!containerRef.value || !isOpen.value) return
  const rect = containerRef.value.getBoundingClientRect()
  const viewportHeight = window.innerHeight
  const spaceBelow = viewportHeight - rect.bottom
  const spaceAbove = rect.top
  const minDropdownHeight = 180
  const openUpwards = spaceBelow < minDropdownHeight && spaceAbove > spaceBelow

  const top = openUpwards
    ? Math.max(8, rect.top - Math.min(spaceAbove - 10, 220) - 4)
    : rect.bottom + 4
  const maxHeight = openUpwards
    ? Math.min(spaceAbove - 16, 220)
    : Math.min(spaceBelow - 16, 220)
  const minDropdownWidth = hasBadges.value ? 240 : 180
  const dropdownWidth = Math.max(Math.round(rect.width), minDropdownWidth)
  const left = Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - dropdownWidth - 8))

  dropdownStyle.value = {
    position: 'fixed',
    top: `${Math.round(top)}px`,
    left: `${left}px`,
    width: `${dropdownWidth}px`,
    minWidth: `${minDropdownWidth}px`,
    maxHeight: `${Math.max(140, Math.round(maxHeight))}px`,
    zIndex: dropdownLayer(containerRef.value),
  }
}

watch(hasBadges, () => {
  if (isOpen.value) nextTick(updateDropdownPosition)
})

function openDropdown() {
  if (props.disabled || props.readonly || props.options.length === 0) return
  isOpen.value = true
  highlightedIndex.value = -1
  updateDropdownPosition()
  nextTick(() => {
    updateDropdownPosition()
  })
}

function closeDropdown() {
  isOpen.value = false
  highlightedIndex.value = -1
}

function toggleDropdown() {
  if (props.disabled || props.readonly) return
  if (isOpen.value) {
    closeDropdown()
  } else {
    openDropdown()
    inputRef.value?.focus()
  }
}

function onInput(e: Event) {
  const target = e.target as HTMLInputElement
  emit('update:modelValue', target.value)
  emit('change', target.value)
  openDropdown()
}

function onFocus() {
  if (props.disabled || props.readonly) return
  openDropdown()
}

function selectOption(opt: string) {
  emit('update:modelValue', opt)
  emit('change', opt)
  closeDropdown()
  nextTick(() => {
    inputRef.value?.focus()
  })
}

function handleKeydown(e: KeyboardEvent) {
  if (props.disabled || props.readonly || e.isComposing) return
  if (!isOpen.value) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      openDropdown()
      return
    }
    if (e.key === 'Enter') {
      emit('enter', e)
      return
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
    if (highlightedIndex.value >= 0 && highlightedIndex.value < filteredOptions.value.length) {
      e.preventDefault()
      selectOption(filteredOptions.value[highlightedIndex.value].value)
    } else {
      closeDropdown()
      emit('enter', e)
    }
  }
}

function handleClickOutside(e: MouseEvent) {
  const target = e.target as Node
  if (
    containerRef.value && !containerRef.value.contains(target) &&
    dropdownRef.value && !dropdownRef.value.contains(target)
  ) {
    closeDropdown()
  }
}

function handleWindowChange(e: Event) {
  if (!isOpen.value) return
  if (dropdownRef.value && e.target && dropdownRef.value.contains(e.target as Node)) {
    return
  }
  updateDropdownPosition()
}

function focus() {
  inputRef.value?.focus()
}

function select() {
  inputRef.value?.select()
}

defineExpose({ focus, select, inputRef })

onMounted(() => {
  document.addEventListener('click', handleClickOutside)
  window.addEventListener('resize', handleWindowChange)
  window.addEventListener('scroll', handleWindowChange, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleClickOutside)
  window.removeEventListener('resize', handleWindowChange)
  window.removeEventListener('scroll', handleWindowChange, true)
})
</script>

<template>
  <div
    ref="containerRef"
    class="fb-combobox-wrap"
    :class="{ 'is-open': isOpen, 'is-disabled': disabled, 'is-readonly': readonly }"
    @keydown="handleKeydown"
  >
    <div class="fb-combobox-input-inner">
      <input
        ref="inputRef"
        :id="id"
        :value="modelValue"
        type="text"
        class="fb-input fb-combobox-input"
        :placeholder="placeholder"
        :aria-label="ariaLabel || placeholder"
        :aria-describedby="ariaDescribedby"
        :disabled="disabled"
        :readonly="readonly"
        @input="onInput"
        @focus="onFocus"
      />
      <button
        v-if="options.length > 0 && !readonly && !disabled"
        type="button"
        class="fb-combobox-toggle"
        tabindex="-1"
        :disabled="disabled"
        title="下拉选择历史选项"
        @click.stop="toggleDropdown"
      >
        <FluentIcon name="chevron-down" :size="12" :class="{ 'is-reversed': isOpen }" />
      </button>
    </div>

    <!-- Dropdown List Teleported to body -->
    <Teleport to="body">
      <div
        v-if="isOpen && filteredOptions.length > 0"
        ref="dropdownRef"
        class="fb-combobox-dropdown"
        :style="dropdownStyle"
      >
        <div class="fb-combobox-list">
          <div
            v-for="(opt, idx) in filteredOptions"
            :key="opt.value"
            class="fb-combobox-option"
            :class="{
              'is-selected': opt.value === modelValue,
              'is-highlighted': idx === highlightedIndex,
            }"
            @mousedown.prevent="selectOption(opt.value)"
            @mouseenter="highlightedIndex = idx"
          >
            <FluentIcon name="tag" :size="12" class="fb-combobox-opt-icon" />
            <span class="fb-combobox-opt-label" :title="opt.label">{{ opt.label }}</span>
            <span
              v-if="opt.badge"
              class="fb-combobox-opt-badge"
              :class="opt.badgeTone ? `is-${opt.badgeTone}` : ''"
              :title="opt.badgeTitle"
            >{{ opt.badge }}</span>
            <FluentIcon v-if="opt.value === modelValue" name="checkmark" :size="12" class="fb-combobox-check" />
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.fb-combobox-wrap {
  position: relative;
  width: 100%;
}

.fb-combobox-input-inner {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
}

.fb-combobox-input {
  width: 100%;
  padding-right: 32px;
}

.fb-combobox-wrap.is-readonly .fb-combobox-input {
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  border-color: var(--fui-stroke-2, #E0E0E0);
  color: var(--fui-text-2, #424242);
  cursor: default;
  padding-right: 8px !important;
}

.fb-combobox-wrap.is-readonly .fb-combobox-input:hover,
.fb-combobox-wrap.is-readonly .fb-combobox-input:focus {
  border-color: var(--fui-stroke-2, #E0E0E0) !important;
  box-shadow: none !important;
}

.fb-combobox-wrap.is-disabled .fb-combobox-input {
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  border-color: var(--fui-stroke-2, #E0E0E0);
  color: var(--fui-text-2, #424242);
  cursor: not-allowed;
  padding-right: 8px !important;
}

.fb-combobox-wrap.is-disabled .fb-combobox-input:hover,
.fb-combobox-wrap.is-disabled .fb-combobox-input:focus {
  border-color: var(--fui-stroke-2, #E0E0E0) !important;
  box-shadow: none !important;
}

.fb-combobox-toggle {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  width: 22px;
  height: 22px;
  border: none;
  background: transparent;
  color: var(--fui-text-2);
  border-radius: var(--fui-radius-md);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-base);
  transition: all 100ms ease;
}

.fb-combobox-toggle:hover {
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.fb-combobox-toggle i {
  transition: transform 100ms ease;
}
.fb-combobox-toggle i.is-reversed {
  transform: rotate(180deg);
}

.fb-combobox-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  min-width: 180px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-flyout);
  z-index: var(--fui-z-drawer);
  max-height: 220px;
  overflow-y: auto;
  padding: 4px;
}

.fb-combobox-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fb-combobox-option {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--fui-radius-md);
  cursor: pointer;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  transition: background-color 100ms ease;
}

.fb-combobox-option:hover,
.fb-combobox-option.is-highlighted {
  background-color: var(--fui-neutral-bg-3);
}

.fb-combobox-option.is-selected {
  background-color: var(--fui-neutral-bg-4);
  font-weight: 600;
}

.fb-combobox-opt-icon {
  font-size: var(--fui-fs-base);
  color: var(--fui-text-3);
  flex-shrink: 0;
}

.fb-combobox-opt-label {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-combobox-opt-badge {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border: none;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.fb-combobox-opt-badge.is-warning {
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.fb-combobox-opt-badge.is-success {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.fb-combobox-opt-badge.is-neutral {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
}

.fb-combobox-option:hover .fb-combobox-opt-badge.is-neutral,
.fb-combobox-option.is-highlighted .fb-combobox-opt-badge.is-neutral {
  background-color: var(--fui-neutral-bg-4);
}

.fb-combobox-option.is-selected .fb-combobox-opt-badge.is-neutral {
  background-color: var(--fui-neutral-bg-2);
}

.fb-combobox-check {
  font-size: var(--fui-fs-sm);
  color: var(--fui-brand);
  flex-shrink: 0;
}
</style>
