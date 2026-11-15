<script setup lang="ts">
import { EXPENSE_SUBTYPES, accountTypeLabel, expenseSubtypeOf } from '../../domain/accountExpense'
import type { ExpenseSubtype } from '../../types'
import { ref, computed, useId, onBeforeUnmount } from 'vue'
import TieredMenu from 'primevue/tieredmenu'
import type { MenuItem } from 'primevue/menuitem'
import { ACCOUNT_ENTRY_TYPE_OPTIONS, entryTypeIcon, entryTypePillStyle } from '../../domain/accountPresentation'
import type { AccountEntryType } from '../../types'
import type { IconName, IconMenuItem } from '../common/icons'

const props = withDefaults(defineProps<{
  type: AccountEntryType | string
  expenseSubtype?: ExpenseSubtype | null
  typeLocked?: boolean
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
  (e: 'expense-change', subtype: ExpenseSubtype): void
  (e: 'click-main', event: MouseEvent): void
  (e: 'dblclick-main', event: MouseEvent): void
  (e: 'select'): void
}>()

const triggerRef = ref<HTMLButtonElement | null>(null)
const menuRef = ref<InstanceType<typeof TieredMenu> | null>(null)
const isMenuOpen = ref(false)
const menuId = `entry-type-menu-${useId()}`
const expenseIcons: Record<ExpenseSubtype, IconName> = {
  DAILY: 'receipt', PURCHASE: 'link', COST: 'calculator', LOGISTICS: 'vehicle-truck',
}
const otherIcons: Partial<Record<AccountEntryType, IconName>> = { 定金: 'money', 欠款入账: 'book', 其他: 'receipt' }
const currentSubtype = computed(() => expenseSubtypeOf({ entryType: props.type, expenseSubtype: props.expenseSubtype }))
const currentIcon = computed(() => currentSubtype.value ? expenseIcons[currentSubtype.value] : otherIcons[props.type as AccountEntryType] ?? entryTypeIcon(props.type))
let menuResizeObserver: ResizeObserver | null = null
let stopPointerBridge: (() => void) | null = null

function toggleMenu(event: MouseEvent) {
  if (props.disabled || props.typeLocked) return
  menuRef.value?.toggle(event)
}

function handleMainClick(event: MouseEvent) {
  emit('select')
  emit('click-main', event)
}

function handleMainDblClick(event: MouseEvent) {
  emit('dblclick-main', event)
}

function handleKeydown(event: KeyboardEvent) {
  if (props.disabled || props.typeLocked) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (!isMenuOpen.value) triggerRef.value?.click()
    else document.getElementById(`${menuId}_list`)?.focus()
  }
}

function repositionMenu() {
  const el = document.getElementById(menuId)
  if (!(el instanceof HTMLElement) || !triggerRef.value || !isMenuOpen.value) return

  const rect = triggerRef.value.getBoundingClientRect()
  const menuHeight = el.offsetHeight
  const menuWidth = el.offsetWidth
  const fitsAbove = rect.top >= menuHeight + 13
  const top = rect.bottom + menuHeight + 13 > window.innerHeight && fitsAbove
    ? rect.top - menuHeight - 5
    : Math.max(8, Math.min(rect.bottom + 5, window.innerHeight - menuHeight - 8))

  // Align with the arrow and keep the popup in view when a touch submenu expands inline.
  el.style.position = 'fixed'
  el.style.inset = 'auto'
  el.style.margin = '0'
  el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8))}px`
  el.style.top = `${top}px`
}

function handleMenuShow() {
  isMenuOpen.value = true
  repositionMenu()
  menuResizeObserver?.disconnect()
  const el = document.getElementById(menuId)
  if (el instanceof HTMLElement) {
    menuResizeObserver = new ResizeObserver(repositionMenu)
    menuResizeObserver.observe(el)
  }
}

function handleMenuHide() {
  isMenuOpen.value = false
  stopPointerBridge?.()
  menuResizeObserver?.disconnect()
  menuResizeObserver = null
}
onBeforeUnmount(() => { menuResizeObserver?.disconnect(); stopPointerBridge?.() })

function previewSubmenu(event: PointerEvent, hasSubmenu: boolean) {
  if (!hasSubmenu || event.pointerType === 'touch' || !window.matchMedia('(hover: hover) and (min-width: 561px)').matches) return
  const link = event.currentTarget as HTMLElement
  if (link.closest('[aria-haspopup="menu"]')?.getAttribute('aria-expanded') === 'false') link.click()
}

function bridgeSubmenu(event: PointerEvent, hasSubmenu: boolean) {
  stopPointerBridge?.()
  if (!hasSubmenu || event.pointerType === 'touch' || !window.matchMedia('(hover: hover) and (min-width: 561px)').matches) return
  const link = event.currentTarget as HTMLElement
  const submenu = link.closest('li')?.querySelector<HTMLElement>('.p-tieredmenu-submenu')
  if (!submenu || link.closest('li')?.getAttribute('aria-expanded') !== 'true') return
  const rect = submenu.getBoundingClientRect()
  const x = event.clientX - rect.left, y = event.clientY - rect.top
  if (x >= 0 && x <= rect.width) return
  const fromLeft = x < 0, slack = 6
  const left = Math.min(0, x - slack), top = Math.min(0, y - slack)
  const width = Math.max(rect.width, x + slack) - left, height = Math.max(rect.height, y + slack) - top
  const edge = (fromLeft ? 0 : rect.width) - left
  submenu.style.setProperty('--menu-bridge-left', `${left}px`)
  submenu.style.setProperty('--menu-bridge-top', `${top}px`)
  submenu.style.setProperty('--menu-bridge-width', `${width}px`)
  submenu.style.setProperty('--menu-bridge-height', `${height}px`)
  submenu.style.setProperty('--menu-bridge-path', `polygon(${x-left}px ${y-top-slack}px, ${edge}px ${-top}px, ${edge}px ${rect.height-top}px, ${x-left}px ${y-top+slack}px)`)
  submenu.setAttribute('data-pointer-bridge', '')
  let lastX = event.clientX
  let timer = setTimeout(stop, 300)
  function stop() {
    clearTimeout(timer)
    submenu!.removeAttribute('data-pointer-bridge')
    submenu!.removeEventListener('pointermove', move)
    stopPointerBridge = null
  }
  function move(pointer: PointerEvent) {
    if (pointer.target !== submenu || (fromLeft ? pointer.clientX < lastX : pointer.clientX > lastX)) { stop(); return }
    lastX = pointer.clientX
    clearTimeout(timer)
    timer = setTimeout(stop, 300)
  }
  submenu.addEventListener('pointermove', move)
  stopPointerBridge = stop
}

function ignoreCoveredItem(event: MouseEvent) {
  const content = (event.target as HTMLElement).closest('.p-tieredmenu-item-content')
  // The pointer event that creates the bridge was hit-tested before it existed.
  if (content && !content.contains(document.elementFromPoint(event.clientX, event.clientY))) event.stopImmediatePropagation()
}

function handleMenuKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopImmediatePropagation()
  const root = document.getElementById(`${menuId}_list`)
  if (root?.querySelector('.p-tieredmenu-item[aria-expanded="true"] > .p-tieredmenu-submenu')) {
    // TieredMenu closes the whole popup on Escape; close only the child level first.
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', bubbles: true }))
  } else {
    menuRef.value?.hide()
    triggerRef.value?.focus()
  }
}

const style = computed(() => entryTypePillStyle(props.type))

const menuItems = computed<IconMenuItem[]>(() => {
  return [
    {
      label: '费用',
      value: '费用', icon: 'receipt',
      items: EXPENSE_SUBTYPES.map(item => ({
        label: item.label, value: '费用', expenseSubtype: item.value,
        icon: expenseIcons[item.value],
        command: () => emit('expense-change', item.value),
      })),
    },
    { separator: true },
    ...ACCOUNT_ENTRY_TYPE_OPTIONS.filter(type => type !== '费用').map(entryType => ({
        label: entryType, value: entryType,
        icon: otherIcons[entryType] ?? entryTypeIcon(entryType),
        command: () => emit('change', entryType),
    })),
  ]
})

function isCurrentItem(item: MenuItem) {
  return item.expenseSubtype ? currentSubtype.value === item.expenseSubtype : props.type === item.value
}

const tooltipText = computed(() => {
  if (props.type === '定金') return '定金（点击查看/编辑定金明细）'
  if (props.type === '欠款入账') return '欠款入账（点击关联欠款单）'
  return `当前类型：${accountTypeLabel({entryType:props.type,expenseSubtype:props.expenseSubtype})}`
})
</script>

<template>
  <div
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
      <FluentIcon :name="currentIcon" :size="12" class="entry-type-icon" />
      <span class="entry-type-label">{{ accountTypeLabel({entryType:type,expenseSubtype}) }}</span>
      <span v-if="flowIcon" class="expense-flow-icon" :class="flowClass">
        <FluentIcon :name="flowIcon" :size="10" />
      </span>
    </button>
    <button
      ref="triggerRef"
      type="button"
      class="entry-type-split-trigger"
      title="切换流水类型"
      aria-label="切换流水类型"
      aria-haspopup="menu"
      :aria-controls="`${menuId}_list`"
      :aria-expanded="isMenuOpen"
      :disabled="disabled || typeLocked"
      @click.stop="toggleMenu"
    >
      <FluentIcon name="chevron-down" :size="10" />
    </button>

    <TieredMenu
      ref="menuRef"
      :id="menuId"
      :model="menuItems"
      popup
      class="entry-type-menu"
      breakpoint="560px"
      aria-label="选择流水类型"
      :pt="{ rootList: { role: 'menu' }, submenu: { 'aria-label': '费用子类', 'aria-labelledby': undefined } }"
      @show="handleMenuShow"
      @hide="handleMenuHide"
      @keydown.capture="handleMenuKeydown"
      @mouseenter.capture="ignoreCoveredItem"
      @mousemove.capture="ignoreCoveredItem"
    >
      <template #item="{ item, hasSubmenu, props: itemProps }">
        <a
          v-bind="itemProps.action"
          class="entry-type-menu-link"
          :class="{ 'is-current': isCurrentItem(item) }"
          :aria-current="isCurrentItem(item) ? 'true' : undefined"
          @pointerenter="previewSubmenu($event, hasSubmenu)"
          @pointerleave="bridgeSubmenu($event, hasSubmenu)"
        >
          <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="17" class="entry-type-menu-icon" />
          <span v-bind="itemProps.label" class="entry-type-menu-label">{{ item.label }}</span>
          <FluentIcon v-if="hasSubmenu" name="chevron-right" :size="12" class="entry-type-menu-chevron" />
          <FluentIcon v-else-if="isCurrentItem(item)" name="checkmark" :size="16" class="entry-type-menu-check" />
        </a>
      </template>
    </TieredMenu>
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
  transition: border-color 80ms ease;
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
  outline: 2px solid var(--fui-brand);
  outline-offset: 2px;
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
  outline: 2px solid var(--fui-brand);
  outline-offset: 2px;
}

.entry-type-split-trigger .fui-icon {
  font-size: var(--fui-fs-xs);
  color: var(--method-pill-icon, var(--fui-text-3, #616161));
}
</style>
