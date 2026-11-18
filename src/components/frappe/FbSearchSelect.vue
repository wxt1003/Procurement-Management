<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import type { IconName } from '../common/icons'
import { dropdownLayer } from './dropdownLayer'

/**
 * keywords：只参与搜索、不显示的文字（比如另一个电话）。
 * icon：标签前的小图标；divider：这一项下面画一道分隔线（置顶的特殊项和普通项隔开，如开单的「散客」）
 */
export type SearchSelectOption = string | {
  label: string; value: any; subtext?: string; keywords?: string; icon?: IconName; divider?: boolean
}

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
  /** 候选项两行显示：主行 label，副行 subtext（默认是同一行、副文字靠右） */
  stacked?: boolean
  /**
   * 远程搜索：候选项由父组件按关键字去后端取（数据量大，不能整表下发），这里不再本地过滤。
   * 打开下拉和输入关键字时发 search 事件；父组件自己防抖、丢弃过期的响应。
   */
  remote?: boolean
  /** 远程搜索进行中，空列表时显示「正在搜索…」而不是「未找到」 */
  loading?: boolean
  /** 触发器上显示的文字。远程搜索时选中项不一定在当前候选里，只能由父组件告诉我们它叫什么 */
  selectedLabel?: string
}>(), {
  modelValue: '',
  id: undefined,
  ariaLabel: undefined,
  placeholder: '请选择或搜索...',
  disabled: false,
  allowCustom: true,
  searchPlaceholder: '输入关键字快速过滤...',
  clearable: true,
  stacked: false,
  remote: false,
  loading: false,
  selectedLabel: '',
})

const emit = defineEmits<{
  'update:modelValue': [value: any]
  'change': [value: any]
  'select': [option: SearchSelectOption]
  'search': [query: string]
}>()

const isOpen = ref(false)
const searchQuery = ref('')
const searchInputRef = ref<HTMLInputElement | null>(null)
const containerRef = ref<HTMLDivElement | null>(null)
const listRef = ref<HTMLDivElement | null>(null)
const highlightedIndex = ref(0)

const normalizedOptions = computed(() => {
  return props.options.map(opt => {
    if (typeof opt === 'string' || typeof opt === 'number') {
      return { label: String(opt), value: opt, subtext: '', keywords: '', icon: undefined, divider: false }
    }
    return {
      label: opt.label,
      value: opt.value,
      subtext: opt.subtext || '',
      keywords: opt.keywords || '',
      icon: opt.icon,
      divider: Boolean(opt.divider),
    }
  })
})

/** 空格分隔的多个词要同时命中（label / value / subtext / keywords 拼在一起找），比如「龙湖 702」 */
const filteredOptions = computed(() => {
  if (props.remote) return normalizedOptions.value
  const tokens = searchQuery.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return normalizedOptions.value
  return normalizedOptions.value.filter(opt => {
    const haystack = `${opt.label} ${opt.value} ${opt.subtext} ${opt.keywords}`.toLowerCase()
    return tokens.every(token => haystack.includes(token))
  })
})

const displayLabel = computed(() => {
  if (props.modelValue === null || props.modelValue === undefined || props.modelValue === '') {
    return ''
  }
  if (props.selectedLabel) return props.selectedLabel
  const match = normalizedOptions.value.find(opt => opt.value === props.modelValue)
  if (match) return match.label
  return String(props.modelValue)
})

const dropdownRef = ref<HTMLDivElement | null>(null)
const dropdownStyle = ref<Record<string, string>>({})

function updateDropdownPosition() {
  if (!containerRef.value || !isOpen.value) return
  const rect = containerRef.value.getBoundingClientRect()
  const viewportHeight = window.innerHeight
  const spaceBelow = viewportHeight - rect.bottom
  const spaceAbove = rect.top
  const minDropdownHeight = 220
  const openUpwards = spaceBelow < minDropdownHeight && spaceAbove > spaceBelow

  const top = openUpwards
    ? Math.max(8, rect.top - Math.min(spaceAbove - 10, 260) - 4)
    : rect.bottom + 4
  const maxHeight = openUpwards
    ? Math.min(spaceAbove - 16, 260)
    : Math.min(spaceBelow - 16, 260)

  dropdownStyle.value = {
    position: 'fixed',
    top: `${Math.round(top)}px`,
    left: `${Math.round(rect.left)}px`,
    width: `${Math.round(rect.width)}px`,
    minWidth: '220px',
    maxHeight: `${Math.max(160, Math.round(maxHeight))}px`,
    zIndex: dropdownLayer(containerRef.value),
  }
}

/** 当前选中项在给定列表里的下标，-1 表示列表里没有它（被搜索过滤掉，或压根没选） */
function selectedIndexIn(list: { value: any }[]) {
  return list.findIndex(opt => opt.value === props.modelValue)
}

/**
 * 把高亮项滚进可视区。列表限高 220px，供货商多的时候选中项往往在滚动区外面——
 * 不滚过去的话，面板打开后看到的是列表顶部，选中项根本不在画面里，
 * 看起来就像「没选中」。
 */
function scrollHighlightedIntoView() {
  if (filteredOptions.value.length === 0) return
  const nodes = listRef.value?.querySelectorAll<HTMLElement>('.fb-search-select-option')
  nodes?.[highlightedIndex.value]?.scrollIntoView({ block: 'nearest' })
}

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
  if (props.remote) emit('search', '')
  // 高亮落在当前选中项上。原来固定写 0：选中第 5 家再打开，视觉上「活跃」的是第 1 行，
  // 而且此时直接回车会把选择改成第 1 家。
  highlightedIndex.value = Math.max(0, selectedIndexIn(filteredOptions.value))
  updateDropdownPosition()
  nextTick(() => {
    updateDropdownPosition()
    scrollHighlightedIntoView()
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
      scrollHighlightedIntoView()
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (highlightedIndex.value > 0) {
      highlightedIndex.value--
      scrollHighlightedIntoView()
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

// 过滤结果变了就重新对齐高亮：选中项还在列表里就跟着它，否则退回第一条
watch(filteredOptions, list => {
  highlightedIndex.value = Math.max(0, selectedIndexIn(list))
})

// 远程搜索：关键字一变就通知父组件（打开时的空关键字在 openDropdown 里发）
watch(searchQuery, query => {
  if (props.remote && isOpen.value) emit('search', query.trim())
})

/** 页面打开时把光标放到触发器上（不展开下拉），回车 / 方向键再展开 */
function focus() {
  containerRef.value?.querySelector<HTMLElement>('.fb-search-select-trigger')?.focus()
}
defineExpose({ open: openDropdown, focus })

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
          <FluentIcon name="dismiss" :size="12" />
        </button>
        <FluentIcon name="chevron-down" :size="12" class="fb-search-select-arrow" :class="{ 'is-reversed': isOpen }" />
      </div>
    </div>

    <!-- Dropdown Panel Teleported to body -->
    <Teleport to="body">
      <div
        v-if="isOpen"
        ref="dropdownRef"
        class="fb-search-select-dropdown"
        :style="dropdownStyle"
        @keydown="handleKeydown"
      >
        <!-- Search Input Header -->
        <div class="fb-search-select-filter-wrap">
          <FluentIcon name="search" :size="12" class="fb-search-select-filter-icon" />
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
            <FluentIcon name="dismiss" :size="12" />
          </button>
        </div>

        <slot name="dropdown-header" />

        <!-- Options List -->
        <div ref="listRef" class="fb-search-select-list">
          <div
            v-for="(opt, idx) in filteredOptions"
            :key="String(opt.value)"
            class="fb-search-select-option"
            role="option"
            :aria-selected="opt.value === modelValue"
            :class="{
              'is-selected': opt.value === modelValue,
              'is-highlighted': idx === highlightedIndex,
              'is-stacked': stacked,
              'has-divider': opt.divider,
            }"
            @click="selectOption(opt)"
            @mouseenter="highlightedIndex = idx"
          >
            <span class="fb-search-select-opt-label">
              <FluentIcon v-if="opt.icon" :name="opt.icon" :size="12" class="fb-search-select-opt-icon" />{{ opt.label }}
            </span>
            <span v-if="opt.subtext" class="fb-search-select-opt-sub">{{ opt.subtext }}</span>
            <FluentIcon v-if="opt.value === modelValue" name="checkmark" :size="12" class="fb-search-select-check" />
          </div>

          <div v-if="filteredOptions.length === 0" class="fb-search-select-empty">
            <template v-if="allowCustom && searchQuery.trim()">
              <span class="fb-search-select-custom-hint">按 Enter 直接使用当前输入:</span>
              <strong class="fb-search-select-custom-val">{{ searchQuery.trim() }}</strong>
            </template>
            <template v-else>
              <FluentIcon name="search" :size="16" />
              <span>{{ loading ? '正在搜索…' : '未找到匹配的选项' }}</span>
            </template>
          </div>
        </div>

        <!-- 列表下面固定的一条（如「＋ 新建客户」）：close 用来点完收起下拉 -->
        <div v-if="$slots['dropdown-footer']" class="fb-search-select-footer">
          <slot name="dropdown-footer" :close="closeDropdown" />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.fb-search-select {
  position: relative;
  width: 100%;
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-sm);
  user-select: none;
}

.fb-search-select-trigger {
  /* 默认 32px；放在紧凑的筛选栏里时由外层设 --fb-select-height（如进货页筛选栏 28px） */
  height: var(--fb-select-height, 32px);
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
  box-sizing: border-box;
  transition: border-color 100ms ease;
}

.fb-search-select:hover:not(.is-disabled) .fb-search-select-trigger {
  border-color: var(--fui-stroke-focus-1);
}

.fb-search-select.is-open .fb-search-select-trigger,
.fb-search-select-trigger:focus-visible {
  border-color: var(--fui-brand);
  box-shadow: none;
  outline: none;
}

.fb-search-select.is-disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.fb-search-select-value {
  color: var(--fui-text-1);
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-search-select-placeholder {
  color: var(--fui-text-3);
  font-weight: 400;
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
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  cursor: pointer;
  display: flex;
  align-items: center;
  border-radius: var(--fui-radius-md);
}

.fb-search-select-clear:hover {
  color: var(--fui-text-1);
  background: var(--fui-neutral-bg-3);
}

.fb-search-select-arrow {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  transition: transform 100ms ease;
}

.fb-search-select-arrow.is-reversed {
  transform: rotate(180deg);
}

.fb-search-select-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: var(--fui-z-drawer);
  /* 面板 Teleport 到 body，拿不到触发器那边的字体，这里得自己声明一次 */
  font-family: var(--fui-font-base, var(--fui-font-base));
  font-size: var(--fui-fs-sm);
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-flyout);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.fb-search-select-filter-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
}

.fb-search-select-filter-icon {
  font-size: var(--fui-fs-base);
  color: var(--fui-text-3);
}

.fb-search-select-filter-input {
  flex: 1;
  border: 0;
  outline: 0;
  background: transparent;
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  color: var(--fui-text-1);
  padding: 0;
}

.fb-search-select-clear-query {
  border: 0;
  background: transparent;
  padding: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  cursor: pointer;
}

.fb-search-select-list {
  max-height: 220px;
  overflow-y: auto;
  padding: 4px 0;
}

.fb-search-select-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  cursor: pointer;
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  color: var(--fui-text-1);
  transition: background-color 100ms ease;
}

.fb-search-select-option.is-highlighted,
.fb-search-select-option:hover {
  background-color: var(--fui-neutral-bg-3);
}

/*
 * 选中态走 --fui-brand 那套，不用 --primary-bg / --surface-active：
 * 后者在暗色下被 variables.css 反色成近白（--primary-bg: #EDEDED），和普通选项的
 * 文字色 --text (#F3F3F3) 几乎同色，品牌色这个"我被选中了"的信号整个消失；
 * 底色 --surface-active (#383838) 和 hover 的 --surface-hover (#282828) 也难分。
 * 浅色下这两个灰同样只差 #EDEDED / #F3F3F3 —— 一直是靠蓝字和对勾在撑。
 * --fui-brand / --fui-brand-subtle 两种主题下都有独立取值，不会被反色。
 */
.fb-search-select-option.is-selected {
  font-weight: 600;
  color: var(--fui-brand, #0F6CBD);
  background-color: var(--fui-brand-subtle, #EBF3FC);
}

/* 选中项同时被高亮/悬浮时，别让 hover 的灰盖掉品牌底，只加深一档 */
.fb-search-select-option.is-selected.is-highlighted,
.fb-search-select-option.is-selected:hover {
  background-color: var(--fui-brand-subtle-hover, #CFE4FA);
}

.fb-search-select-opt-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-search-select-opt-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.fb-search-select-opt-icon {
  margin-right: 6px;
  color: var(--fui-text-3);
}
.fb-search-select-option.is-selected .fb-search-select-opt-icon { color: inherit; }

/* 置顶的特殊项（散客）和普通客户之间的分隔线 */
.fb-search-select-option.has-divider {
  position: relative;
  margin-bottom: 8px;
}
.fb-search-select-option.has-divider::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -4px;
  border-bottom: 1px solid var(--fui-stroke-2);
}

.fb-search-select-footer {
  padding: 4px;
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
}

/* 两行：主行 label、副行 subtext，对勾占右侧两行居中 */
.fb-search-select-option.is-stacked {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: 8px;
  row-gap: 2px;
  align-items: center;
}
.fb-search-select-option.is-stacked .fb-search-select-opt-sub {
  grid-column: 1;
  grid-row: 2;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fb-search-select-option.is-stacked .fb-search-select-check { grid-column: 2; grid-row: 1 / span 2; }

.fb-search-select-check {
  font-size: var(--fui-fs-sm);
  flex-shrink: 0;
  color: var(--fui-brand, #0F6CBD);
}

.fb-search-select-empty {
  padding: 16px 12px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.fb-search-select-custom-hint {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-2);
}

.fb-search-select-custom-val {
  font-size: var(--fui-fs-sm);
  color: var(--fui-brand);
}
</style>
