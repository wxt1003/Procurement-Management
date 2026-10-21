<script setup lang="ts">
import { ref, computed } from 'vue'
import Menu from 'primevue/menu'
import { ACCOUNT_ENTRY_TYPE_OPTIONS, entryTypeIcon, entryTypePillStyle } from '../../domain/accountPresentation'
import type { AccountEntryType } from '../../types'
import type { IconName, IconMenuItem } from '../common/icons'

const props = withDefaults(defineProps<{
  type: AccountEntryType | string
  flowIcon?: IconName | ''
  flowClass?: string | Record<string, boolean>
  selected?: boolean
  disabled?: boolean
}>(), {
  flowIcon: '',
  flowClass: '',
  selected: false,
  disabled: false,
})

const emit = defineEmits<{
  (e: 'change', newType: AccountEntryType): void
  (e: 'click-main', event: MouseEvent): void
  (e: 'dblclick-main', event: MouseEvent): void
  (e: 'select'): void
}>()

const wrapRef = ref<HTMLElement | null>(null)
const menuRef = ref<InstanceType<typeof Menu> | null>(null)
const isMenuOpen = ref(false)

function toggleMenu(event: MouseEvent) {
  if (props.disabled) return
  menuRef.value?.toggle(event, wrapRef.value || undefined)
}

function handleMainClick(event: MouseEvent) {
  emit('select')
  emit('click-main', event)
}

function handleMainDblClick(event: MouseEvent) {
  emit('dblclick-main', event)
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' && (event.altKey || event.metaKey)) {
    event.preventDefault()
    menuRef.value?.toggle(event as unknown as MouseEvent, wrapRef.value || undefined)
  }
}

function repositionMenu() {
  const el = ((menuRef.value as any)?.container || (menuRef.value as any)?.$el) as HTMLElement | null
  if (!el || !wrapRef.value) return

  const rect = wrapRef.value.getBoundingClientRect()
  const menuHeight = el.offsetHeight || 180
  const scrollX = window.scrollX || window.pageXOffset || 0
  const scrollY = window.scrollY || window.pageYOffset || 0
  const viewportHeight = window.innerHeight

  // Align X with the left edge of the split button (below the button, not covering it)
  let targetLeft = rect.left + scrollX
  if (targetLeft < scrollX + 8) {
    targetLeft = scrollX + 8
  }

  // Place directly below the button; flip above if not enough space at bottom of viewport
  let targetTop: number
  if (rect.bottom + menuHeight + 8 > viewportHeight && rect.top - menuHeight - 8 > 0) {
    targetTop = rect.top + scrollY - menuHeight - 4
  } else {
    targetTop = rect.bottom + scrollY + 4
  }

  el.style.left = `${targetLeft}px`
  el.style.top = `${targetTop}px`
}

function handleMenuShow() {
  isMenuOpen.value = true
  repositionMenu()
  requestAnimationFrame(repositionMenu)
}

const style = computed(() => entryTypePillStyle(props.type))

const menuItems = computed<IconMenuItem[]>(() => {
  return ACCOUNT_ENTRY_TYPE_OPTIONS.map(entryType => ({
    label: entryType,
    value: entryType,
    icon: entryTypeIcon(entryType),
    command: () => {
      emit('change', entryType)
    },
  }))
})

const tooltipText = computed(() => {
  if (props.type === '定金') return '定金（点击查看/编辑定金明细）'
  if (props.type === '欠款入账') return '欠款入账（点击关联欠款单）'
  return `当前类型：${props.type}`
})
</script>

<template>
  <div
    ref="wrapRef"
    class="entry-type-split-wrap"
    :class="{ 'is-selected': selected, 'is-open': isMenuOpen }"
    :style="style"
    @keydown="handleKeydown"
  >
    <button
      type="button"
      class="entry-type-split-main"
      :title="tooltipText"
      :disabled="disabled"
      @click="handleMainClick"
      @dblclick="handleMainDblClick"
    >
      <FluentIcon :name="entryTypeIcon(type)" :size="12" class="entry-type-icon" />
      <span class="entry-type-label">{{ type }}</span>
      <span v-if="flowIcon" class="expense-flow-icon" :class="flowClass">
        <FluentIcon :name="flowIcon" :size="10" />
      </span>
    </button>
    <button
      type="button"
      class="entry-type-split-trigger"
      title="切换流水类型"
      aria-label="切换流水类型"
      aria-haspopup="true"
      :aria-expanded="isMenuOpen"
      :disabled="disabled"
      @click.stop="toggleMenu"
    >
      <FluentIcon name="chevron-down" :size="10" />
    </button>

    <Menu
      ref="menuRef"
      :model="menuItems"
      popup
      class="entry-type-menu"
      @show="handleMenuShow"
      @hide="isMenuOpen = false"
    >
      <template #item="{ item, props: itemProps }">
        <a
          v-bind="itemProps.action"
          class="entry-type-menu-link"
          :class="{ 'is-current': type === item.value }"
        >
          <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="13" class="entry-type-menu-icon" />
          <span class="entry-type-menu-label">{{ item.label }}</span>
          <FluentIcon v-if="type === item.value" name="checkmark" :size="12" class="entry-type-menu-check" />
        </a>
      </template>
    </Menu>
  </div>
</template>

<style scoped>
.entry-type-split-wrap {
  display: inline-flex;
  align-items: stretch;
  height: 24px;
  max-width: 100%;
  box-sizing: border-box;
  border-radius: var(--fui-radius-md, 4px);
  border: 1px solid var(--method-pill-border, var(--fui-stroke-2, #E0E0E0));
  background: var(--method-pill-bg, var(--fui-neutral-bg-2, #FAFAFA));
  transition: all 80ms ease;
  user-select: none;
}

.entry-type-split-wrap:hover {
  border-color: var(--fui-stroke-1, #D1D1D1);
}

.entry-type-split-wrap.is-selected {
  outline: 2px solid var(--fui-brand, #0F6CBD);
  outline-offset: -1px;
}

.entry-type-split-wrap.is-open {
  border-color: var(--fui-brand, #0F6CBD);
}

.entry-type-split-main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  padding: 0 6px 0 8px;
  border: none;
  background: transparent;
  color: var(--method-pill-text, var(--fui-text-1, #242424));
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  min-width: 0;
  border-top-left-radius: calc(var(--fui-radius-md) - 1px);
  border-bottom-left-radius: calc(var(--fui-radius-md) - 1px);
  transition: background-color 80ms ease;
}

.entry-type-split-main:hover:not(:disabled) {
  background: var(--fui-neutral-hover);
}

.entry-type-split-main:focus-visible {
  outline: none;
}

.entry-type-split-main .entry-type-icon {
  font-size: var(--fui-fs-base);
  color: var(--method-pill-icon, var(--fui-text-2, #4B5563));
  flex-shrink: 0;
}

.entry-type-split-main .entry-type-label {
  color: var(--method-pill-text, var(--fui-text-1, #111827));
  font-weight: 500;
  white-space: nowrap;
}

.entry-type-split-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 100%;
  padding: 0;
  border: none;
  border-left: 1px solid var(--method-pill-border, var(--fui-stroke-2, #E0E0E0));
  background: transparent;
  color: var(--method-pill-text, var(--fui-text-2, #616161));
  cursor: pointer;
  border-top-right-radius: calc(var(--fui-radius-md) - 1px);
  border-bottom-right-radius: calc(var(--fui-radius-md) - 1px);
  transition: background-color 80ms ease;
}

.entry-type-split-trigger:hover:not(:disabled) {
  background: var(--fui-neutral-pressed);
}

.entry-type-split-trigger:focus-visible {
  outline: none;
}

.entry-type-split-trigger .fui-icon {
  font-size: var(--fui-fs-xs);
  color: var(--method-pill-icon, var(--fui-text-3, #616161));
}
</style>
