<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import AppSidebar from './components/layout/AppSidebar.vue'
import AppTopBar from './components/layout/AppTopBar.vue'
import Toast from 'primevue/toast'
import ConfirmDialog from 'primevue/confirmdialog'
import { FbCommandPalette } from './components/frappe'

const isPaletteOpen = ref(false)
const route = useRoute()
const isAuthView = computed(() => Boolean(route.meta?.public || route.path === '/login' || route.path === '/setup'))

const cachedViews = [
  'PurchaseView',
  'AccountView',
  'SupplierView',
  'GoodsView',
  'QuoteView',
  'CustomerView',
]

function toastIconName(severity?: string) {
  if (severity === 'success') return 'checkmark-circle'
  if (severity === 'warn') return 'warning'
  if (severity === 'error') return 'dismiss-circle'
  return 'info'
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
    e.preventDefault()
    isPaletteOpen.value = !isPaletteOpen.value
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <template v-if="isAuthView">
    <router-view />
  </template>

  <template v-else>
    <div class="shell">
      <AppSidebar />
      <div class="main">
        <AppTopBar @open-palette="isPaletteOpen = true" />
        <div class="main-viewport">
          <router-view v-slot="{ Component }">
            <KeepAlive :include="cachedViews">
              <component :is="Component" />
            </KeepAlive>
          </router-view>
        </div>
      </div>
    </div>
  </template>

  <Toast position="bottom-right" :auto-z-index="true" :base-z-index="10000">
    <template #container="{ message, closeCallback }">
      <div
        class="fb-toast"
        :class="`fb-toast-${message.severity || 'info'}`"
      >
        <FluentIcon class="fb-toast-icon" :name="toastIconName(message.severity)" :size="16" />
        <div class="fb-toast-text">
          <span class="fb-toast-summary">{{ message.summary }}</span>
          <span v-if="message.detail" class="fb-toast-detail">· {{ message.detail }}</span>
        </div>
        <button v-if="message.closable !== false" type="button" class="fb-toast-close" aria-label="关闭提示" @click="closeCallback">
          <FluentIcon name="dismiss" :size="14" />
        </button>
      </div>
    </template>
  </Toast>
  <ConfirmDialog />
  <FbCommandPalette v-model:visible="isPaletteOpen" />
</template>

<style scoped>
/* ─── PrimeVue Toast Wrapper Global Resets ─── */
:global(.p-toast.p-toast-bottom-right) {
  width: auto !important;
  max-width: 440px !important;
  right: 20px !important;
  bottom: 20px !important;
  z-index: 1200 !important;
}

:global(.p-toast-message) {
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  padding: 0 !important;
  margin: 0 0 8px 0 !important;
  border-radius: 0 !important;
}

:global(.p-toast-message-content) {
  padding: 0 !important;
  border: none !important;
  background: transparent !important;
  box-shadow: none !important;
}

/* ─── Compact Frappe Books Toast (Single Clean Layer) ─── */
.fb-toast {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  background: #171717;
  color: #FFFFFF;
  border-radius: 6px;
  font-size: 12px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.08);
  min-width: 200px;
  max-width: 420px;
  animation: fbToastFadeIn 150ms ease;
  user-select: none;
}

.fb-toast-success .fb-toast-icon { color: #59BA8B; }
.fb-toast-warn { background: #2A1D15; color: #FFF6EE; border: 1px solid #CC5A09; }
.fb-toast-warn .fb-toast-icon { color: #E86C13; }
.fb-toast-error { background: #2D1717; color: #FFF1F1; border: 1px solid #E03636; }
.fb-toast-error .fb-toast-icon { color: #E03636; }
.fb-toast-info .fb-toast-icon { color: #33A1FF; }

.fb-toast-icon {
  font-size: 15px;
  flex-shrink: 0;
}

.fb-toast-text {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 6px;
  overflow: hidden;
}

.fb-toast-summary {
  font-weight: 600;
  font-size: 12px;
  white-space: nowrap;
}

.fb-toast-detail {
  font-size: 12px;
  color: #BDBDBD;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-toast-close {
  padding: 2px;
  border: 0;
  background: transparent;
  color: #999999;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  transition: color 100ms ease;
  margin-left: 4px;
}

.fb-toast-close:hover {
  color: #FFFFFF;
}

@keyframes fbToastFadeIn {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
