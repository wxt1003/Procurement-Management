<script setup lang="ts">
import { ref, computed } from 'vue'
import Menu from 'primevue/menu'
import type { MenuItem } from 'primevue/menuitem'
import { paymentMethodIcon, paymentMethodPillStyle } from '../../domain/accountPresentation'

const props = withDefaults(defineProps<{
  method?: string | null
  options?: Array<{ label: string, value: string }> | string[]
  placeholder?: string
  selected?: boolean
  disabled?: boolean
}>(), {
  method: '',
  options: () => [],
  placeholder: '选择方式',
  selected: false,
  disabled: false,
})

const emit = defineEmits<{
  (e: 'change', newMethod: string): void
  (e: 'select'): void
}>()

const wrapRef = ref<HTMLElement | null>(null)
const menuRef = ref<InstanceType<typeof Menu> | null>(null)
const isMenuOpen = ref(false)

const currentMethod = computed(() => props.method || '')
const label = computed(() => currentMethod.value || props.placeholder)
const icon = computed(() => paymentMethodIcon(currentMethod.value))
const style = computed(() => paymentMethodPillStyle(currentMethod.value || label.value))

function toggleMenu(event: MouseEvent) {
  if (props.disabled) return
  emit('select')
  menuRef.value?.toggle(event, wrapRef.value || undefined)
}

function handleKeydown(event: KeyboardEvent) {
  if (props.disabled) return
  if (event.key === 'ArrowDown' && (event.altKey || event.metaKey)) {
    event.preventDefault()
    emit('select')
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

  // Align X with the left edge of the pill button
  let targetLeft = rect.left + scrollX
  if (targetLeft < scrollX + 8) {
    targetLeft = scrollX + 8
  }

  // Place directly below the button; flip above if not enough space at bottom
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

const menuItems = computed<MenuItem[]>(() => {
  const opts = props.options || []
  return opts.map(opt => {
    const val = typeof opt === 'string' ? opt : opt.value
    const lbl = typeof opt === 'string' ? opt : opt.label
    return {
      label: lbl,
      value: val,
      command: () => {
        emit('change', val)
      },
    }
  })
})
</script>

<template>
  <div
    ref="wrapRef"
    class="payment-method-dropdown-wrap"
    :class="{ 'is-selected': selected, 'is-open': isMenuOpen, 'is-empty': !currentMethod, 'is-disabled': disabled }"
    :style="style"
    @keydown="handleKeydown"
  >
    <button
      type="button"
      class="payment-method-dropdown-btn"
      :title="`支付方式：${label}`"
      :disabled="disabled"
      @click="toggleMenu"
    >
      <FluentIcon :name="icon" :size="12" class="payment-method-icon" />
      <span class="payment-method-label">{{ label }}</span>
      <FluentIcon name="chevron-down" :size="10" class="payment-dropdown-chevron" />
    </button>

    <Menu
      ref="menuRef"
      :model="menuItems"
      popup
      class="payment-method-menu"
      @show="handleMenuShow"
      @hide="isMenuOpen = false"
    >
      <template #item="{ item, props: itemProps }">
        <a
          v-bind="itemProps.action"
          class="payment-method-menu-link"
          :class="{ 'is-current': currentMethod === item.value }"
        >
          <FluentIcon
            :name="paymentMethodIcon(item.value)"
            :size="13"
            class="payment-method-menu-icon"
            :style="{ color: paymentMethodPillStyle(item.value)['--method-pill-icon'] }"
          />
          <span class="payment-method-menu-label">{{ item.label }}</span>
          <FluentIcon v-if="currentMethod === item.value" name="checkmark" :size="12" class="payment-method-menu-check" />
        </a>
      </template>
    </Menu>
  </div>
</template>

<style scoped>
.payment-method-dropdown-wrap {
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

.payment-method-dropdown-wrap:not(.is-disabled):hover {
  background: var(--fui-neutral-hover);
  border-color: var(--fui-stroke-1);
}

.payment-method-dropdown-wrap.is-selected,
.payment-method-dropdown-wrap.is-open,
.payment-method-dropdown-wrap:not(.is-disabled):focus-within {
  border-color: var(--fui-brand);
}

.payment-method-dropdown-btn {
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
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
  min-width: 0;
  border-radius: calc(var(--fui-radius-md) - 1px);
  transition: background-color 80ms ease;
}

.payment-method-dropdown-btn:disabled {
  cursor: default;
}

.payment-method-dropdown-btn:focus-visible {
  outline: none;
}

.payment-method-icon,
:deep(.fui-icon),
:deep(svg) {
  color: var(--method-pill-icon);
  fill: currentColor;
  font-size: var(--fui-fs-sm);
  flex-shrink: 0;
}

.payment-method-label {
  color: var(--method-pill-text, var(--fui-text-1, #111827));
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.payment-dropdown-chevron {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3, #616161) !important;
  fill: currentColor;
  margin-left: 2px;
  flex-shrink: 0;
}
</style>
