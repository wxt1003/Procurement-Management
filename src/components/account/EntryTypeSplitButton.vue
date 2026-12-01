<script setup lang="ts">
import { EXPENSE_SUBTYPES, accountTypeLabel, expenseSubtypeOf } from '../../domain/accountExpense'
import type { AccountEntryType, ExpenseSubtype } from '../../types'
import { ref, computed, useId, onBeforeUnmount } from 'vue'
import Menu from 'primevue/menu'
import type { MenuItem } from 'primevue/menuitem'
import { ACCOUNT_ENTRY_TYPE_OPTIONS, entryTypeIcon, entryTypePillStyle } from '../../domain/accountPresentation'
import type { IconName, IconMenuItem } from '../common/icons'

interface TypeMenuItem extends IconMenuItem {
  hint?: string
  value?: AccountEntryType
  expenseSubtype?: ExpenseSubtype
  items?: TypeMenuItem[]
}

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

const wrapRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const menuRef = ref<InstanceType<typeof Menu> | null>(null)
const isMenuOpen = ref(false)
const menuId = `entry-type-menu-${useId()}`
const expenseIcons: Record<ExpenseSubtype, IconName> = {
  DAILY: 'receipt', PURCHASE: 'link', COST: 'calculator', LOGISTICS: 'vehicle-truck',
}
const expenseHints: Record<ExpenseSubtype, string> = {
  DAILY: '生活费、加油费等日常开销',
  PURCHASE: '调货记录/采购单，自动修改付款状态',
  COST: '运费/下车费等费用，记入成本项目',
  LOGISTICS: '记入成本项目的物流费用',
}
const otherIcons: Partial<Record<AccountEntryType, IconName>> = { 定金: 'money', 欠款入账: 'book', 其他: 'receipt' }
const currentSubtype = computed(() => expenseSubtypeOf({ entryType: props.type, expenseSubtype: props.expenseSubtype }))
const currentIcon = computed(() => currentSubtype.value ? expenseIcons[currentSubtype.value] : otherIcons[props.type as AccountEntryType] ?? entryTypeIcon(props.type))
let menuResizeObserver: ResizeObserver | null = null

function toggleMenu(event: MouseEvent) {
  if (props.disabled || props.typeLocked) return
  emit('select')
  menuRef.value?.toggle(event, triggerRef.value || undefined)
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
  if (!(el instanceof HTMLElement) || !wrapRef.value || !isMenuOpen.value) return

  const rect = wrapRef.value.getBoundingClientRect()
  const menuHeight = el.offsetHeight
  const menuWidth = el.offsetWidth
  const fitsAbove = rect.top >= menuHeight + 13
  const top = rect.bottom + menuHeight + 13 > window.innerHeight && fitsAbove
    ? rect.top - menuHeight - 5
    : Math.max(8, Math.min(rect.bottom + 5, window.innerHeight - menuHeight - 8))

  // Anchor to the split pill and stay fixed in the viewport across scrollable parents.
  el.style.position = 'fixed'
  el.style.inset = 'auto'
  el.style.margin = '0'
  el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8))}px`
  el.style.top = `${top}px`
}

function handleMenuShow() {
  isMenuOpen.value = true
  repositionMenu()
  requestAnimationFrame(repositionMenu)
  menuResizeObserver?.disconnect()
  const el = document.getElementById(menuId)
  if (el instanceof HTMLElement) {
    menuResizeObserver = new ResizeObserver(repositionMenu)
    menuResizeObserver.observe(el)
  }
}

function handleMenuHide() {
  isMenuOpen.value = false
  menuResizeObserver?.disconnect()
  menuResizeObserver = null
}
onBeforeUnmount(() => { menuResizeObserver?.disconnect() })

const style = computed(() => entryTypePillStyle(props.type))

const menuItems = computed<TypeMenuItem[]>(() => [
  {
    label: '费用',
    items: EXPENSE_SUBTYPES.map(item => ({
      label: item.label,
      hint: expenseHints[item.value],
      value: '费用',
      expenseSubtype: item.value,
      icon: expenseIcons[item.value],
      command: () => emit('expense-change', item.value),
    })),
  },
  { separator: true },
  {
    label: '其他类型',
    items: ACCOUNT_ENTRY_TYPE_OPTIONS.filter(type => type !== '费用').map(entryType => ({
      label: entryType,
      value: entryType,
      icon: otherIcons[entryType] ?? entryTypeIcon(entryType),
      command: () => emit('change', entryType),
    })),
  },
])

function isCurrentItem(item: MenuItem) {
  return item.expenseSubtype ? currentSubtype.value === item.expenseSubtype : props.type === item.value
}

const currentLabel = computed(() => accountTypeLabel({ entryType: props.type, expenseSubtype: props.expenseSubtype }))

const tooltipText = computed(() => {
  if (props.typeLocked) {
    return currentSubtype.value === 'PURCHASE' ? '已关联调货记录，点击重新编辑或撤销' : `当前类型：${currentLabel.value}（已锁定）`
  }
  if (props.type === '定金') return '定金（点击查看/编辑定金明细）'
  if (props.type === '欠款入账') return '欠款入账（点击关联欠款单）'
  return `当前类型：${currentLabel.value}`
})
</script>

<template>
  <button
    v-if="typeLocked"
    type="button"
    class="entry-type-locked-btn"
    :class="{ 'is-selected': selected }"
    :style="style"
    :title="tooltipText"
    :disabled="disabled"
    @click="handleMainClick"
    @dblclick="handleMainDblClick"
  >
    <FluentIcon :name="currentIcon" :size="12" class="entry-type-icon" />
    <span class="entry-type-label">{{ currentLabel }}</span>
    <span v-if="flowIcon" class="expense-flow-icon" :class="flowClass">
      <FluentIcon :name="flowIcon" :size="10" />
    </span>
    <FluentIcon name="lock" :size="12" class="entry-type-lock-icon" />
  </button>

  <div
    v-else
    ref="wrapRef"
    class="entry-type-split-wrap"
    :class="{ 'is-selected': selected, 'is-open': isMenuOpen, 'is-disabled': disabled }"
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
      <span class="entry-type-label">{{ currentLabel }}</span>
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
      :disabled="disabled"
      @click.stop="toggleMenu"
    >
      <FluentIcon name="chevron-down" :size="10" />
    </button>

    <Menu
      ref="menuRef"
      :id="menuId"
      :model="menuItems"
      popup
      class="entry-type-menu"
      aria-label="选择流水类型"
      @show="handleMenuShow"
      @hide="handleMenuHide"
    >
      <template #submenulabel="{ item }">
        <span class="entry-type-menu-group-label">{{ item.label }}</span>
      </template>
      <template #item="{ item, props: itemProps }">
        <a
          v-bind="itemProps.action"
          class="entry-type-menu-link"
          :class="{ 'is-current': isCurrentItem(item) }"
          :aria-current="isCurrentItem(item) ? 'true' : undefined"
        >
          <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="16" class="entry-type-menu-icon" />
          <span class="entry-type-menu-text">
            <span v-bind="itemProps.label" class="entry-type-menu-label">{{ item.label }}</span>
            <small v-if="item.hint" class="entry-type-menu-hint">{{ item.hint }}</small>
          </span>
          <FluentIcon v-if="isCurrentItem(item)" name="checkmark" :size="16" class="entry-type-menu-check" />
        </a>
      </template>
      <template #end>
        <div class="entry-type-menu-footer">保留当前流水的支付方式和备注</div>
      </template>
    </Menu>
  </div>
</template>

<style scoped>
.entry-type-locked-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  max-width: 100%;
  padding: 0 8px;
  box-sizing: border-box;
  border-radius: var(--fui-radius-md);
  border: 1px solid transparent;
  background: var(--method-pill-bg, var(--fui-neutral-bg-2));
  color: var(--method-pill-text, var(--fui-text-1));
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
  transition: border-color 80ms ease, background-color 80ms ease;
}

.entry-type-locked-btn:hover:not(:disabled) {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-hover);
}

.entry-type-locked-btn.is-selected,
.entry-type-locked-btn:not(:disabled):focus-visible {
  border-color: var(--fui-brand);
  outline: none;
}

.entry-type-locked-btn:focus-visible {
  outline: none;
}

.entry-type-locked-btn:disabled {
  cursor: default;
}

.entry-type-lock-icon {
  color: var(--fui-text-3);
  flex-shrink: 0;
}

.entry-type-split-wrap {
  display: inline-flex;
  align-items: stretch;
  height: 24px;
  max-width: 100%;
  box-sizing: border-box;
  border-radius: var(--fui-radius-md);
  border: 1px solid transparent;
  background: var(--method-pill-bg, var(--fui-neutral-bg-2));
  transition: border-color 80ms ease, background-color 80ms ease;
  user-select: none;
}

.entry-type-split-wrap:not(.is-disabled):hover {
  border-color: var(--fui-stroke-1);
}

.entry-type-split-wrap.is-selected,
.entry-type-split-wrap.is-open,
.entry-type-split-wrap:not(.is-disabled):focus-within {
  border-color: var(--fui-brand);
}

.entry-type-split-main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  padding: 0 6px 0 8px;
  border: none;
  background: transparent;
  color: var(--method-pill-text, var(--fui-text-1));
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  min-width: 0;
  border-top-left-radius: var(--fui-radius-md);
  border-bottom-left-radius: var(--fui-radius-md);
  transition: background-color 80ms ease;
}

.entry-type-split-main:hover:not(:disabled) {
  background: var(--fui-neutral-hover);
}

.entry-type-split-main:disabled,
.entry-type-split-trigger:disabled {
  cursor: default;
}

.entry-type-split-main:focus-visible {
  outline: none;
}

.entry-type-icon {
  font-size: var(--fui-fs-base);
  color: var(--method-pill-icon, var(--fui-text-2));
  flex-shrink: 0;
}

.entry-type-label {
  color: var(--method-pill-text, var(--fui-text-1));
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
  border-left: 1px solid transparent;
  background: transparent;
  color: var(--method-pill-text, var(--fui-text-2));
  cursor: pointer;
  border-top-right-radius: var(--fui-radius-md);
  border-bottom-right-radius: var(--fui-radius-md);
  transition: border-color 80ms ease, background-color 80ms ease;
}

.entry-type-split-wrap:not(.is-disabled):hover .entry-type-split-trigger {
  border-left-color: var(--fui-stroke-1);
}

.entry-type-split-wrap.is-selected:not(.is-disabled) .entry-type-split-trigger,
.entry-type-split-wrap.is-open .entry-type-split-trigger,
.entry-type-split-wrap:not(.is-disabled):focus-within .entry-type-split-trigger {
  border-left-color: var(--fui-brand);
}

.entry-type-split-trigger:hover:not(:disabled) {
  background: var(--fui-neutral-pressed);
}

.entry-type-split-trigger:focus-visible {
  outline: none;
}

.entry-type-split-trigger .fui-icon {
  font-size: var(--fui-fs-xs);
  color: var(--method-pill-icon, var(--fui-text-3));
}

@media (max-width: 560px) {
  .entry-type-locked-btn,
  .entry-type-split-wrap {
    min-height: 36px;
  }

  .entry-type-split-trigger {
    width: 28px;
  }
}
</style>
