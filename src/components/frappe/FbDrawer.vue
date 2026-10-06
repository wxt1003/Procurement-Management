<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  visible: boolean
  title?: string
  subtitle?: string
  width?: string
  closable?: boolean
}>(), {
  title: '',
  subtitle: '',
  width: '580px',
  closable: true,
})

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'close'): void
}>()

const drawerElement = ref<HTMLElement | null>(null)
let previouslyFocusedElement: HTMLElement | null = null

function close() {
  emit('update:visible', false)
  emit('close')
}

function handleKeydown(e: KeyboardEvent) {
  if (!props.visible) return

  if (e.key === 'Escape') {
    close()
    return
  }

  if (e.key !== 'Tab') return
  const focusable = drawerElement.value?.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )
  if (!focusable?.length) {
    e.preventDefault()
    drawerElement.value?.focus()
    return
  }

  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
}

watch(() => props.visible, async (val) => {
  if (val) {
    previouslyFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null
    document.body.style.overflow = 'hidden'
    await nextTick()
    drawerElement.value?.focus()
  } else {
    document.body.style.overflow = ''
    previouslyFocusedElement?.focus()
    previouslyFocusedElement = null
  }
})

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
  document.body.style.overflow = ''
})
</script>

<template>
  <Teleport to="body">
    <div
      class="fb-drawer-overlay" 
      :class="{ 'is-active': visible }"
      :aria-hidden="!visible"
      @click="close"
    >
      <div
        ref="drawerElement"
        class="fb-drawer" 
        :style="{ width, maxWidth: '92vw' }"
        role="dialog"
        aria-modal="true"
        :aria-label="title || '侧边抽屉'"
        tabindex="-1"
        @click.stop
      >
        <!-- Header -->
        <div class="fb-drawer-header">
          <div class="fb-drawer-title-group">
            <slot name="header">
              <span v-if="subtitle" class="fb-drawer-subtitle">{{ subtitle }}</span>
              <h3 class="fb-drawer-title">{{ title }}</h3>
            </slot>
          </div>
          <button 
            v-if="closable" 
            type="button" 
            class="fb-drawer-close" 
            title="关闭 (Esc)" 
            aria-label="关闭抽屉"
            @click="close"
          >
            <FluentIcon name="dismiss" :size="14" />
          </button>
        </div>

        <!-- Optional Tabs Bar -->
        <div v-if="$slots.tabs" class="fb-drawer-tabs">
          <slot name="tabs" />
        </div>

        <!-- Body -->
        <div class="fb-drawer-body">
          <slot />
        </div>

        <!-- Footer -->
        <div v-if="$slots.footer" class="fb-drawer-footer">
          <slot name="footer" :close="close" />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.fb-drawer-overlay {
  position: fixed;
  inset: 0;
  background-color: rgba(0, 0, 0, 0.42);
  z-index: var(--fui-z-drawer);
  display: flex;
  justify-content: flex-end;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--transition-normal, 150ms ease);
}

.fb-drawer-overlay.is-active {
  opacity: 1;
  pointer-events: auto;
}

.fb-drawer {
  height: 100%;
  background-color: var(--surface, #FFFFFF);
  box-shadow: var(--shadow-lg, 0 12px 28px rgba(0, 0, 0, 0.15));
  display: flex;
  flex-direction: column;
  transform: translateX(100%);
  transition: transform var(--transition-normal, 150ms ease);
  border-left: 1px solid var(--border, #EDEDED);
}

.fb-drawer-overlay.is-active .fb-drawer {
  transform: translateX(0);
}

.fb-drawer-header {
  padding: 14px 20px;
  border-bottom: 1px solid var(--border, #EDEDED);
  display: flex;
  justify-content: space-between;
  align-items: center;
  background-color: var(--surface-subtle, #FBFBFB);
  flex-shrink: 0;
}

.fb-drawer-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.fb-drawer-subtitle {
  font-size: var(--fui-fs-sm);
  color: var(--text-faint, #999999);
}

.fb-drawer-title {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--text, #282828);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-drawer-close {
  width: 28px;
  height: 28px;
  border: 0;
  background: transparent;
  border-radius: var(--radius-md, 6px);
  color: var(--text-muted, #7C7C7C);
  display: inline-grid;
  place-items: center;
  cursor: pointer;
  font-size: var(--fui-fs-lg);
  transition: background-color var(--transition-fast, 100ms ease), color var(--transition-fast, 100ms ease);
}

.fb-drawer-close:hover {
  background-color: var(--surface-hover, #F3F3F3);
  color: var(--text, #282828);
}

.fb-drawer-tabs {
  display: flex;
  align-items: center;
  border-bottom: 1px solid var(--border, #EDEDED);
  padding: 0 16px;
  background-color: var(--surface-subtle, #FBFBFB);
  flex-shrink: 0;
  gap: 4px;
}

.fb-drawer-body {
  flex: 1;
  padding: 20px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.fb-drawer-footer {
  padding: 12px 20px;
  border-top: 1px solid var(--border, #EDEDED);
  background-color: var(--surface-subtle, #FBFBFB);
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
</style>
